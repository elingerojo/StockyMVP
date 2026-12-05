"""Servicio de vision (Python 3.12 + FastAPI).

Referencia: `plans/00-referencia.md` §3 y §5, `plans/03-operacion.md` §4 y §7.

Superficie deliberadamente minima. El servicio **no** publica nada al exterior:
sus unicas rutas son `/health`, `/ready` y `/internal/embed`, y solo lo alcanzan
`api` y `worker` por la red privada del proveedor.

F3 implementa la inferencia real:
- segmentacion BEN2 (backend `onnx`) o estimacion de fondo (`heuristic`),
- embedding DINOv3 ViT-B/16 768d normalizado L2 (backend `onnx`) o
  representaciones deterministas (`dev` / `heuristic`),
- firma CIELAB y control de calidad con rechazo temprano.

Los modelos se cargan **una sola vez** en el `lifespan`. `/ready` responde 503
mientras no esten cargados y publica el par de modelos que el servicio produce;
`api` lo compara con la fila activa de `modelos_vision` en
`GET /health/model-pair`.
"""

from __future__ import annotations

import logging
import os
import threading
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from anyio import to_thread
from fastapi import FastAPI, File, Request, UploadFile
from fastapi.responses import JSONResponse

from .config import Settings, load_settings
from .embedding import DevEmbedder, HeuristicEmbedder, OnnxEmbedder
from .observability import capture_exception, configure_logging
from .pipeline import AnalysisResult, ImageInvalid, analyze_bytes
from .segmentation import HeuristicSegmenter, OnnxSegmenter
from .weights import WeightsError, ensure_weight

BACKENDS_SIN_PESOS = frozenset({"heuristic", "dev"})
BACKENDS_CONOCIDOS = frozenset({"heuristic", "dev", "onnx"})

logger = logging.getLogger("stocky.vision")

_estado_lock = threading.Lock()
estado: dict[str, Any] = {
    "cargado": False,
    "publico": False,
    "motivo": None,
    "segmentacion": None,
    "embedding": None,
    "segmenter": None,
    "embedder": None,
    "pair": None,
    "settings": None,
}


def _build_segmenter(settings: Settings) -> object:
    backend = settings.segmentation_backend
    if backend in BACKENDS_SIN_PESOS:
        return HeuristicSegmenter()
    if backend == "onnx":
        import onnxruntime as ort  # type: ignore[import-not-found]

        path = ensure_weight(
            settings.seg_file,
            url=settings.seg_url,
            repo=settings.seg_repo,
            filename=settings.seg_filename,
            expected_sha256=settings.seg_sha256,
        )
        options = ort.SessionOptions()
        if settings.onnx_threads > 0:
            options.intra_op_num_threads = settings.onnx_threads
        if not settings.onnx_arena:
            options.enable_cpu_mem_arena = False
        session = ort.InferenceSession(
            path,
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        return OnnxSegmenter(session, settings.seg_input_size)
    raise ValueError(f"backend de segmentacion desconocido: {backend}")


def _build_embedder(settings: Settings) -> object:
    backend = settings.embedding_backend
    if backend == "dev":
        return DevEmbedder(settings.embed_dim)
    if backend == "heuristic":
        return HeuristicEmbedder(settings.embed_dim)
    if backend == "onnx":
        import onnxruntime as ort  # type: ignore[import-not-found]

        path = ensure_weight(
            settings.embed_file,
            url=settings.embed_url,
            repo=settings.embed_repo,
            filename=settings.embed_filename,
            expected_sha256=settings.embed_sha256,
        )
        options = ort.SessionOptions()
        if settings.onnx_threads > 0:
            options.intra_op_num_threads = settings.onnx_threads
        if not settings.onnx_arena:
            options.enable_cpu_mem_arena = False
        session = ort.InferenceSession(
            path,
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        return OnnxEmbedder(session, settings.embed_dim, settings.embed_pooling)
    raise ValueError(f"backend de embedding desconocido: {backend}")


def _load_models(settings: Settings) -> None:
    """Carga los backends. En error deja el servicio en 503 con el motivo."""
    try:
        segmenter = _build_segmenter(settings)
        embedder = _build_embedder(settings)
    except (WeightsError, ImportError, ValueError, OSError) as error:
        logger.error("vision no pudo cargar los backends: %s", error)
        with _estado_lock:
            estado["cargado"] = False
            estado["motivo"] = f"{type(error).__name__}: {error}"
        return
    except Exception as error:  # pragma: no cover - defensa ante un ONNX raro
        logger.exception("vision: fallo inesperado al cargar backends")
        with _estado_lock:
            estado["cargado"] = False
            estado["motivo"] = type(error).__name__
        return

    with _estado_lock:
        estado["segmenter"] = segmenter
        estado["embedder"] = embedder
        estado["cargado"] = True
        estado["motivo"] = None
    logger.info(
        "vision lista: segmentacion=%s embedding=%s par=%s",
        settings.segmentation_backend,
        settings.embedding_backend,
        settings.pair_name,
    )


def _validar_backends(settings: Settings) -> str | None:
    for name, backend in (
        ("VISION_SEGMENTATION_BACKEND", settings.segmentation_backend),
        ("VISION_EMBEDDING_BACKEND", settings.embedding_backend),
    ):
        if backend not in BACKENDS_CONOCIDOS:
            return f"{name} desconocido: {backend}"
    return None


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Carga los modelos una sola vez, al arrancar, y los libera al salir."""
    # F9: desde el arranque los logs son JSON y Sentry queda listo si hay DSN.
    configure_logging()
    settings = load_settings()

    # Guarda de borde (00-referencia §3): el servicio no debe tener hostname
    # publico. Railway solo inyecta RAILWAY_PUBLIC_DOMAIN cuando existe un
    # dominio publico, asi que su presencia delata la mala configuracion.
    publico = bool(os.getenv("RAILWAY_PUBLIC_DOMAIN"))
    with _estado_lock:
        estado["settings"] = settings
        estado["publico"] = publico
        estado["pair"] = settings.model_pair()
        estado["segmentacion"] = settings.segmentation_backend
        estado["embedding"] = settings.embedding_backend
        estado["cargado"] = False
        estado["motivo"] = None
        estado["segmenter"] = None
        estado["embedder"] = None

    if publico:
        logger.error(
            "vision tiene dominio publico (%s): retirar el dominio. "
            "/internal/embed queda cerrado y /ready en 503.",
            os.getenv("RAILWAY_PUBLIC_DOMAIN"),
        )
        with _estado_lock:
            estado["motivo"] = "dominio_publico"
    else:
        invalid = _validar_backends(settings)
        if invalid is not None:
            logger.error("vision: %s", invalid)
            with _estado_lock:
                estado["motivo"] = invalid
        elif settings.load_background:
            threading.Thread(
                target=_load_models, args=(settings,), name="vision-load", daemon=True
            ).start()
        else:
            _load_models(settings)

    try:
        yield
    finally:
        with _estado_lock:
            estado["cargado"] = False
            estado["segmenter"] = None
            estado["embedder"] = None


app = FastAPI(title="Stocky vision", version="3.0.0", lifespan=lifespan)


@app.middleware("http")
async def observabilidad(request: Request, call_next: Any) -> Any:
    """F9: `request_id` en la respuesta y captura de errores no manejados.

    `api` manda `x-request-id`; si no viene, se genera uno. El pixel y el
    vector nunca se registran: `capture_exception` solo recibe la excepcion.
    """
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    request.state.request_id = request_id
    try:
        response = await call_next(request)
    except Exception as error:  # noqa: BLE001 - frontera unica de observabilidad
        logger.exception("vision: error no manejado")
        capture_exception(
            error,
            request_id=request_id,
            route=f"{request.method} {request.url.path}",
        )
        response = JSONResponse(
            status_code=500,
            content={"error": "VISION_ERROR", "request_id": request_id},
        )
    response.headers["x-request-id"] = request_id
    response.headers["cache-control"] = "no-store"
    return response


@app.get("/health")
def health() -> dict[str, str]:
    """Salud del proceso. Responde 200 aunque la inferencia este cerrada.

    Es el healthcheck del servicio: mide que el proceso vive, no que pueda
    atender inferencias. La disponibilidad se publica en `/ready`.
    """
    return {"status": "ok"}


@app.get("/ready")
def ready() -> JSONResponse:
    """Disponibilidad de inferencia y par de modelos que el servicio produce."""
    cargado = bool(estado["cargado"])
    pair = estado["pair"]
    if not cargado:
        return JSONResponse(
            status_code=503,
            content={
                "status": "not_ready",
                "reason": estado["motivo"],
                "segmentacion": estado["segmentacion"],
                "embedding": estado["embedding"],
                "model_pair": pair,
            },
        )
    return JSONResponse(
        status_code=200,
        content={
            "status": "ready",
            "segmentacion": estado["segmentacion"],
            "embedding": estado["embedding"],
            "model_pair": pair,
        },
    )


def _embed_sync(raw: bytes, settings: Settings) -> AnalysisResult:
    segmenter = estado["segmenter"]
    embedder = estado["embedder"]
    if segmenter is None or embedder is None:
        raise ImageInvalid("backends no cargados")
    return analyze_bytes(raw, settings, segmenter, embedder)


@app.post("/internal/embed")
async def embed(request: Request, photo: UploadFile = File(...)) -> JSONResponse:
    """Segmentacion + embedding 768d + firma CIELAB.

    Solo para `api` y `worker` por la red privada. Si el servicio tiene dominio
    publico la ruta responde 403: el fallo se corrige en la plataforma, no
    exponiendo inferencia.
    """
    if estado["publico"]:
        return JSONResponse(
            status_code=403, content={"error": "ACCESO_PUBLICO_NO_PERMITIDO"}
        )
    if not estado["cargado"]:
        return JSONResponse(
            status_code=503,
            content={"error": "VISION_NOT_READY", "reason": estado["motivo"]},
        )

    settings = estado["settings"]
    if settings is None:  # pragma: no cover - el lifespan siempre lo fija
        return JSONResponse(status_code=503, content={"error": "VISION_NOT_READY"})

    raw = await photo.read()
    try:
        result = await to_thread.run_sync(_embed_sync, raw, settings)
    except ImageInvalid as error:
        return JSONResponse(
            status_code=422,
            content={
                "error": "IMAGE_INVALID",
                "message": str(error),
                **({"calidad": error.calidad} if error.calidad else {}),
            },
        )
    except Exception as error:  # nunca se registra el pixel ni el vector
        logger.error("vision: fallo al embeber (%s)", type(error).__name__)
        capture_exception(
            error,
            request_id=getattr(request.state, "request_id", None),
            route="POST /internal/embed",
        )
        return JSONResponse(status_code=500, content={"error": "VISION_ERROR"})

    return JSONResponse(
        status_code=200,
        content={
            "embedding": result.embedding,
            "color_lab": list(result.color_lab),
            "calidad": result.calidad,
            "recorte_key": None,
            "latencia_ms": result.latencia_ms,
        },
    )
