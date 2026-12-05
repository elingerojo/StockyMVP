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

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException

BACKENDS_SIN_PESOS = frozenset({"heuristic", "dev"})

estado: dict[str, Any] = {"cargado": False, "segmentacion": None, "embedding": None}


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Carga los modelos una sola vez, al arrancar, y los libera al salir."""
    segmentacion = os.getenv("VISION_SEGMENTATION_BACKEND", "heuristic")
    embedding = os.getenv("VISION_EMBEDDING_BACKEND", "dev")

    # F3 sustituye este bloque por la carga real de BEN2 y DINOv3, con pesos
    # verificados por checksum. En F0 solo se registra que backend se eligio.
    estado["segmentacion"] = segmentacion
    estado["embedding"] = embedding
    estado["cargado"] = segmentacion in BACKENDS_SIN_PESOS and embedding in BACKENDS_SIN_PESOS

    try:
        yield
    finally:
        estado["cargado"] = False
        estado["segmentacion"] = None
        estado["embedding"] = None


app = FastAPI(title="Stocky vision", version="0.0.0", lifespan=lifespan)


@app.get("/health")
def health() -> dict[str, str]:
    """Salud del proceso. Responde 200 aunque los modelos no esten listos.

    Es el healthcheck del servicio: mide que el proceso vive, no que pueda
    atender inferencias. La disponibilidad de inferencia se publica en `/ready`.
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

    F3 implementa el contrato completo. Hasta entonces responde 501 para que
    ningun cliente confunda un vector vacio con una identificacion valida.
    """
    raise HTTPException(status_code=501, detail={"error": "EMBED_NO_IMPLEMENTADO"})
