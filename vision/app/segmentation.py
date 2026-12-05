"""Segmentacion de la pieza y relleno con gris `#808080`.

Dos implementaciones del mismo contrato:
- `HeuristicSegmenter`: sin pesos; estima el fondo por el borde y separa por
  distancia de color con umbral de Otsu. Es la referencia `heuristic`.
- `OnnxSegmenter`: BEN2 en ONNX, cargado una sola vez por el `lifespan`.

Ninguna de las dos decide identidad: solo devuelven el recorte y los pixeles de
primer plano que alimentan la firma CIELAB.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from PIL import Image

BACKGROUND = (128, 128, 128)


@dataclass
class Segmented:
    cropped: Image.Image
    mask: np.ndarray
    foreground_rgb: np.ndarray
    bbox: tuple[int, int, int, int]


def _otsu_threshold(values: np.ndarray) -> float:
    """Umbral de Otsu sobre un histograma de 64 bins, sin dependencias externas."""
    flat = np.asarray(values, dtype=np.float64).reshape(-1)
    if flat.size == 0:
        return 0.0
    lo = float(flat.min())
    hi = float(flat.max())
    if hi <= lo:
        return hi
    hist, edges = np.histogram(flat, bins=64, range=(lo, hi))
    hist = hist.astype(np.float64)
    centers = (edges[:-1] + edges[1:]) / 2.0
    total = hist.sum()
    if total == 0:
        return hi
    weight1 = np.cumsum(hist)
    weight2 = total - weight1
    cum_mean = np.cumsum(hist * centers)
    total_mean = cum_mean[-1]
    denominator = weight1 * weight2
    numerator = (total_mean * weight1 - cum_mean * total) ** 2
    between = np.where(denominator > 0, numerator / np.maximum(denominator, 1e-9), 0.0)
    index = int(np.argmax(between))
    return float(centers[index])


def _bounding_box(mask: np.ndarray) -> tuple[int, int, int, int] | None:
    rows = np.any(mask, axis=1)
    cols = np.any(mask, axis=0)
    if not rows.any() or not cols.any():
        return None
    y0, y1 = np.where(rows)[0][[0, -1]]
    x0, x1 = np.where(cols)[0][[0, -1]]
    return int(x0), int(y0), int(x1) + 1, int(y1) + 1


def _finish(rgb: np.ndarray, raw_mask: np.ndarray) -> Segmented:
    """Recorta al objeto, compone el fondo gris y devuelve el primer plano."""
    height, width = raw_mask.shape
    mask = raw_mask.astype(bool)
    fraction = float(mask.mean()) if mask.size else 0.0
    # Si el umbral separa casi nada o casi todo, no hay objeto distinguible:
    # se usa la imagen entera y se compone con el mismo contrato.
    if fraction < 0.02 or fraction > 0.98:
        mask = np.ones((height, width), dtype=bool)

    box = _bounding_box(mask)
    if box is None:
        box = (0, 0, width, height)
    x0, y0, x1, y1 = box

    # Margen del 4% para no cortar el borde del objeto.
    pad_x = max(2, int(round((x1 - x0) * 0.04)))
    pad_y = max(2, int(round((y1 - y0) * 0.04)))
    x0 = max(0, x0 - pad_x)
    y0 = max(0, y0 - pad_y)
    x1 = min(width, x1 + pad_x)
    y1 = min(height, y1 + pad_y)

    original = Image.fromarray(rgb)
    cropped = original.crop((x0, y0, x1, y1))
    mask_crop = mask[y0:y1, x0:x1]

    composed = np.asarray(cropped).copy()
    if composed.size and not mask_crop.all():
        composed[~mask_crop] = BACKGROUND
    cropped_composed = Image.fromarray(composed)

    foreground = rgb[y0:y1, x0:x1][mask_crop]
    if foreground.size == 0:
        foreground = rgb[y0:y1, x0:x1].reshape(-1, 3)

    return Segmented(
        cropped=cropped_composed,
        mask=mask_crop,
        foreground_rgb=foreground,
        bbox=(x0, y0, x1, y1),
    )


class HeuristicSegmenter:
    """Separacion por distancia al color del borde, sin pesos."""

    name = "heuristic"

    def segment(self, image: Image.Image) -> Segmented:
        rgb = np.asarray(image.convert("RGB"), dtype=np.float32)
        height, width = rgb.shape[:2]

        ring = max(2, min(height, width) // 20)
        border_pixels = np.concatenate(
            [
                rgb[:ring, :, :].reshape(-1, 3),
                rgb[-ring:, :, :].reshape(-1, 3),
                rgb[:, :ring, :].reshape(-1, 3),
                rgb[:, -ring:, :].reshape(-1, 3),
            ],
            axis=0,
        )
        background = np.median(border_pixels, axis=0)
        distance = np.linalg.norm(rgb - background, axis=2)
        threshold = _otsu_threshold(distance)
        # Un umbral demasiado bajo convierte el ruido del fondo en objeto.
        threshold = max(threshold, 12.0)
        mask = distance > threshold
        return _finish(rgb.astype(np.uint8), mask)


class OnnxSegmenter:
    """BEN2 sobre `onnxruntime`; el modelo se pasa ya cargado."""

    name = "onnx"

    def __init__(self, session: object, input_size: int) -> None:
        self._session = session
        self._input_size = int(input_size)

    def segment(self, image: Image.Image) -> Segmented:
        rgb_image = image.convert("RGB")
        width, height = rgb_image.size
        resized = rgb_image.resize(
            (self._input_size, self._input_size), Image.Resampling.BILINEAR
        )
        array = np.asarray(resized, dtype=np.float32) / 255.0
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        normalized = (array - mean) / std
        tensor = np.transpose(normalized, (2, 0, 1))[None, ...]

        session = self._session
        input_name = session.get_inputs()[0].name  # type: ignore[attr-defined]
        outputs = session.run(None, {input_name: tensor})  # type: ignore[attr-defined]
        raw = np.asarray(outputs[0], dtype=np.float32)
        while raw.ndim > 2:
            raw = raw[0]
        if raw.size == 0:
            mask = np.ones((height, width), dtype=bool)
        else:
            if float(raw.min()) < 0.0 or float(raw.max()) > 1.0:
                raw = 1.0 / (1.0 + np.exp(-raw))
            mask_small = (raw > 0.5).astype(np.uint8) * 255
            mask_image = Image.fromarray(mask_small, mode="L").resize(
                (width, height), Image.Resampling.NEAREST
            )
            mask = np.asarray(mask_image) > 127

        return _finish(np.asarray(rgb_image, dtype=np.uint8), mask)
