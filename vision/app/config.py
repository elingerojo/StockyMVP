"""Configuracion del servicio de vision, resuelta una sola vez al arrancar.

Todo lo que cambia por ambiente vive aqui y se lee de variables de entorno (ver
`plans/03-operacion.md` §5 y §7). Los umbrales de decision **no** viven aqui:
estan en `backend/src/decision/parameters.ts`.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any


def _read_int(name: str, fallback: int) -> int:
    value = os.getenv(name)
    if value is None or value.strip() == "":
        return fallback
    try:
        return int(value)
    except ValueError:
        return fallback


def _read_float(name: str, fallback: float) -> float:
    value = os.getenv(name)
    if value is None or value.strip() == "":
        return fallback
    try:
        return float(value)
    except ValueError:
        return fallback


def _read_bool(name: str, fallback: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return fallback
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _read_text(name: str, fallback: str) -> str:
    value = os.getenv(name)
    return value if value is not None and value.strip() != "" else fallback


@dataclass(frozen=True)
class Settings:
    """Snapshot inmutable de la configuracion del proceso."""

    segmentation_backend: str
    embedding_backend: str

    # Pesos del backend `onnx` (descarga/verificacion en `weights.py`).
    seg_file: str | None
    embed_file: str | None
    seg_repo: str | None
    embed_repo: str | None
    seg_filename: str | None
    embed_filename: str | None
    seg_url: str | None
    embed_url: str | None
    seg_sha256: str | None
    embed_sha256: str | None

    # Identidad del par que el servicio produce. Debe coincidir con la fila
    # activa de `modelos_vision`; el API compara ambos en /health/model-pair.
    pair_name: str
    seg_model_id: str
    seg_input_size: int
    seg_quant: str
    embed_model_id: str
    embed_dim: int
    embed_pooling: str

    # Limites de imagen y calidad.
    max_bytes: int
    max_side: int
    reject_low_quality: bool
    min_laplacian: float
    min_brightness: float
    max_brightness: float

    onnx_threads: int
    onnx_arena: bool
    load_background: bool

    @property
    def uses_weights(self) -> bool:
        return "onnx" in {self.segmentation_backend, self.embedding_backend}

    def model_pair(self) -> dict[str, Any]:
        """Par de modelos en la forma de una fila de `modelos_vision`."""
        return {
            "nombre": self.pair_name,
            "seg_model_id": self.seg_model_id,
            "seg_input_size": self.seg_input_size,
            "seg_quant": self.seg_quant,
            "embed_model_id": self.embed_model_id,
            "embed_dim": self.embed_dim,
            "embed_pooling": self.embed_pooling,
        }


def load_settings() -> Settings:
    return Settings(
        segmentation_backend=_read_text("VISION_SEGMENTATION_BACKEND", "heuristic").lower(),
        embedding_backend=_read_text("VISION_EMBEDDING_BACKEND", "dev").lower(),
        seg_file=os.getenv("SEG_FILE") or None,
        embed_file=os.getenv("EMBED_FILE") or None,
        seg_repo=os.getenv("SEG_REPO") or None,
        embed_repo=os.getenv("EMBED_REPO") or None,
        # Vacio por defecto: si no esta definido, manda SEG_FILE/EMBED_FILE,
        # que puede ser el nombre o la ruta dentro del repo de Hugging Face.
        seg_filename=os.getenv("SEG_FILENAME") or None,
        embed_filename=os.getenv("EMBED_FILENAME") or None,
        seg_url=os.getenv("SEG_URL") or None,
        embed_url=os.getenv("EMBED_URL") or None,
        seg_sha256=os.getenv("SEG_SHA256") or None,
        embed_sha256=os.getenv("EMBED_SHA256") or None,
        pair_name=_read_text("VISION_MODEL_PAIR_NAME", "dino_v3_vitb16_ben2"),
        seg_model_id=_read_text("SEG_REPO", "PramaLLC/BEN2"),
        seg_input_size=_read_int("VISION_SEG_INPUT_SIZE", 1024),
        seg_quant=_read_text("VISION_SEG_QUANT", "fp32"),
        embed_model_id=_read_text(
            "EMBED_REPO", "onnx-community/dinov3-vitb16-pretrain-lvd1689m-ONNX"
        ),
        embed_dim=_read_int("VISION_EMBED_DIM", 768),
        embed_pooling=_read_text("VISION_EMBED_POOLING", "cls"),
        max_bytes=_read_int("VISION_MAX_BYTES", 15 * 1024 * 1024),
        max_side=_read_int("VISION_MAX_SIDE", 1600),
        reject_low_quality=_read_bool("VISION_REJECT_LOW_QUALITY", True),
        min_laplacian=_read_float("VISION_MIN_LAPLACIAN", 30.0),
        min_brightness=_read_float("VISION_MIN_BRIGHTNESS", 0.12),
        max_brightness=_read_float("VISION_MAX_BRIGHTNESS", 0.95),
        onnx_threads=_read_int("VISION_ONNX_THREADS", 0),
        onnx_arena=_read_bool("VISION_ONNX_ARENA", False),
        load_background=_read_bool("VISION_LOAD_BACKGROUND", False),
    )
