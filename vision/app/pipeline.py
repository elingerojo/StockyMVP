"""Orquestacion de una captura: decodificar, medir calidad, segmentar, embeber.

El contrato JSON es el mismo para todos los backends. La unica diferencia es
quien calcula cada pieza; el orden y las reglas no cambian.
"""

from __future__ import annotations

import io
import time
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageOps

from .color import mean_lab
from .config import Settings
from .quality import evaluate_quality


class ImageInvalid(ValueError):
    """La imagen no se puede procesar o no supera el control de calidad."""

    def __init__(self, message: str, calidad: dict[str, object] | None = None) -> None:
        super().__init__(message)
        self.calidad = calidad or {}


class VisionNotReady(RuntimeError):
    """Los backends no estan cargados; el llamador debe responder 503."""


@dataclass
class AnalysisResult:
    embedding: list[float]
    color_lab: tuple[float, float, float]
    calidad: dict[str, object]
    bbox: tuple[int, int, int, int]
    latencia_ms: dict[str, float]


def _decode(raw: bytes, settings: Settings) -> Image.Image:
    if not raw:
        raise ImageInvalid("imagen vacia")
    if len(raw) > settings.max_bytes:
        raise ImageInvalid("imagen demasiado grande")
    try:
        with Image.open(io.BytesIO(raw)) as opened:
            opened.load()
            image = ImageOps.exif_transpose(opened)
            rgb = image.convert("RGB")
    except Exception as error:  # decodificacion: un formato roto es del cliente
        raise ImageInvalid("imagen ilegible") from error

    width, height = rgb.size
    if width < 8 or height < 8:
        raise ImageInvalid("imagen demasiado pequena")

    longest = max(width, height)
    if longest > settings.max_side:
        scale = settings.max_side / float(longest)
        rgb = rgb.resize(
            (max(1, int(round(width * scale))), max(1, int(round(height * scale)))),
            Image.Resampling.LANCZOS,
        )
    return rgb


def analyze_bytes(
    raw: bytes,
    settings: Settings,
    segmenter: object,
    embedder: object,
) -> AnalysisResult:
    started = time.perf_counter()
    image = _decode(raw, settings)
    decoded_ms = (time.perf_counter() - started) * 1000.0

    rgb = np.asarray(image, dtype=np.uint8)
    calidad = evaluate_quality(
        rgb,
        min_laplacian=settings.min_laplacian,
        min_brightness=settings.min_brightness,
        max_brightness=settings.max_brightness,
    )
    if settings.reject_low_quality and not bool(calidad["aceptable"]):
        raise ImageInvalid("calidad insuficiente", calidad)

    segment_started = time.perf_counter()
    segmented = segmenter.segment(image)  # type: ignore[attr-defined]
    segment_ms = (time.perf_counter() - segment_started) * 1000.0

    embed_started = time.perf_counter()
    embedding = np.asarray(
        embedder.embed(segmented.cropped), dtype=np.float32  # type: ignore[attr-defined]
    )
    embed_ms = (time.perf_counter() - embed_started) * 1000.0

    color = mean_lab(segmented.foreground_rgb)
    total_ms = (time.perf_counter() - started) * 1000.0

    return AnalysisResult(
        embedding=[float(value) for value in embedding.tolist()],
        color_lab=(float(color[0]), float(color[1]), float(color[2])),
        calidad=calidad,
        bbox=segmented.bbox,
        latencia_ms={
            "decode": round(decoded_ms, 2),
            "segmentacion": round(segment_ms, 2),
            "embedding": round(embed_ms, 2),
            "total": round(total_ms, 2),
        },
    )
