"""Servicio de vision (Python 3.12 + FastAPI).

Referencia: `plans/00-referencia.md` §3 y §5, `plans/03-operacion.md` §4.

Superficie deliberadamente minima. El servicio **no** publica nada al exterior:
sus unicas rutas son `/health`, `/ready` y `/internal/embed`, y solo lo alcanzan
`api` y `worker` por la red privada del proveedor.

F0 solo exige que el servicio exista, arranque y responda salud. La
segmentacion (BEN2) y el embedding (DINOv3 ViT-B/16 768d) se cargan una sola vez
en el `lifespan` a partir de F3; hasta entonces los backends `heuristic` y `dev`
responden sin pesos, tal como declara `.env.example.vision`.
"""

from __future__ import annotations

import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException

BACKENDS_SIN_PESOS = frozenset({"heuristic", "dev"})

logger = logging.getLogger("stocky.vision")

estado: dict[str, Any] = {
    "cargado": False,
    "publico": False,
    "segmentacion": None,
    "embedding": None,
}


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Carga los modelos una sola vez, al arrancar, y los libera al salir."""
    segmentacion = os.getenv("VISION_SEGMENTATION_BACKEND", "heuristic")
    embedding = os.getenv("VISION_EMBEDDING_BACKEND", "dev")

    # Guarda de borde (00-referencia §3): el servicio no debe tener hostname
    # publico. Railway solo inyecta RAILWAY_PUBLIC_DOMAIN cuando existe un
    # dominio publico, asi que su presencia delata la mala configuracion.
    # No se aborta el arranque: `/health` debe seguir midiendo el proceso, pero
    # la inferencia queda cerrada y el servicio nunca se declara listo.
    publico = bool(os.getenv("RAILWAY_PUBLIC_DOMAIN"))
    estado["publico"] = publico
    if publico:
        logger.error(
            "vision tiene dominio publico (%s): retirar el dominio. "
            "/internal/embed queda cerrado y /ready en 503.",
            os.getenv("RAILWAY_PUBLIC_DOMAIN"),
        )

    # F3 sustituye este bloque por la carga real de BEN2 y DINOv3, con pesos
    # verificados por checksum. En F0 solo se registra que backend se eligio.
    estado["segmentacion"] = segmentacion
    estado["embedding"] = embedding
    estado["cargado"] = (
        not publico
        and segmentacion in BACKENDS_SIN_PESOS
        and embedding in BACKENDS_SIN_PESOS
    )

    try:
        yield
    finally:
        estado["cargado"] = False
        estado["segmentacion"] = None
        estado["embedding"] = None


app = FastAPI(title="Stocky vision", version="0.0.0", lifespan=lifespan)


@app.get("/health")
def health() -> dict[str, str]:
    """Salud del proceso. Responde 200 aunque la inferencia este cerrada.

    Es el healthcheck del servicio: mide que el proceso vive, no que pueda
    atender inferencias. La disponibilidad se publica en `/ready`.
    """
    return {"status": "ok"}


@app.get("/ready")
def ready() -> dict[str, str]:
    """Disponibilidad de inferencia; 503 hasta que los backends esten cargados."""
    if not estado["cargado"]:
        raise HTTPException(status_code=503, detail={"status": "not-loaded"})
    return {
        "status": "ready",
        "segmentacion": str(estado["segmentacion"]),
        "embedding": str(estado["embedding"]),
    }


@app.post("/internal/embed")
def embed() -> dict[str, str]:
    """Segmentacion + embedding 768d + firma CIELAB.

    Solo para `api` y `worker` por la red privada. Si el servicio tiene dominio
    publico la ruta responde 403: el fallo se corrige en la plataforma, no
    exponiendo inferencia. En F0, sin dominio publico, responde 501 para que
    ningun cliente confunda un vector vacio con una identificacion valida.
    """
    if estado["publico"]:
        raise HTTPException(
            status_code=403,
            detail={"error": "ACCESO_PUBLICO_NO_PERMITIDO"},
        )
    raise HTTPException(status_code=501, detail={"error": "EMBED_NO_IMPLEMENTADO"})
