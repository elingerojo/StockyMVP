"""Embedding visual de 768d normalizado L2.

Tres implementaciones del mismo contrato, elegidas por
`VISION_EMBEDDING_BACKEND`:

- `dev`: rejilla fija de pixeles RGB; determinista y sin pesos.
- `heuristic`: rejilla en escala de grises con suavizado; determinista.
- `onnx`: DINOv3 ViT-B/16 (768d) sobre `onnxruntime`, cargado una vez.

El backend normaliza L2 el vector antes de escribirlo; aqui se devuelve ya
normalizado para que el contrato JSON sea el mismo con y sin pesos.
"""

from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageFilter

L2 = 1e-12


def _fit_dim(values: np.ndarray, dim: int) -> np.ndarray:
    flat = np.asarray(values, dtype=np.float32).reshape(-1)
    if flat.size == dim:
        return flat
    if flat.size > dim:
        return flat[:dim]
    padded = np.zeros(dim, dtype=np.float32)
    padded[: flat.size] = flat
    return padded


def l2_normalize(values: np.ndarray) -> np.ndarray:
    vector = np.asarray(values, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(vector))
    if not math.isfinite(norm) or norm < L2:
        vector = np.ones(vector.size, dtype=np.float32)
        norm = float(np.linalg.norm(vector))
    return (vector / norm).astype(np.float32)


class DevEmbedder:
    """Rejilla RGB de `side x side`; `16 x 16 x 3 = 768`."""

    name = "dev"

    def __init__(self, dim: int = 768) -> None:
        self._dim = int(dim)
        self._side = max(2, int(round(math.sqrt(self._dim / 3.0))))

    def embed(self, image: Image.Image) -> np.ndarray:
        resized = image.convert("RGB").resize(
            (self._side, self._side), Image.Resampling.BILINEAR
        )
        grid = np.asarray(resized, dtype=np.float32).reshape(-1)
        vector = _fit_dim(grid, self._dim)
        # Se centra para que la similitud coseno compare forma y texture y no
        # el nivel de iluminacion global.
        vector = vector - vector.mean()
        return l2_normalize(vector)


class HeuristicEmbedder:
    """Rejilla en escala de grises suavizada; `24 x 32 = 768`."""

    name = "heuristic"

    def __init__(self, dim: int = 768) -> None:
        self._dim = int(dim)
        width = 32
        height = max(2, int(math.ceil(self._dim / width)))
        self._width = width
        self._height = height

    def embed(self, image: Image.Image) -> np.ndarray:
        gray = image.convert("L").filter(ImageFilter.GaussianBlur(radius=1.0))
        resized = gray.resize((self._width, self._height), Image.Resampling.BILINEAR)
        grid = np.asarray(resized, dtype=np.float32).reshape(-1)
        vector = _fit_dim(grid, self._dim)
        vector = vector - vector.mean()
        return l2_normalize(vector)


class OnnxEmbedder:
    """DINOv3 ViT-B/16 sobre `onnxruntime`; el modelo se pasa ya cargado."""

    name = "onnx"

    def __init__(self, session: object, dim: int = 768, pooling: str = "cls") -> None:
        self._session = session
        self._dim = int(dim)
        self._pooling = pooling
        shape = session.get_inputs()[0].shape  # type: ignore[attr-defined]
        side = shape[-1] if len(shape) >= 4 and isinstance(shape[-1], int) else 224
        self._side = int(side) if side and side > 0 else 224

    def embed(self, image: Image.Image) -> np.ndarray:
        resized = image.convert("RGB").resize(
            (self._side, self._side), Image.Resampling.BICUBIC
        )
        array = np.asarray(resized, dtype=np.float32) / 255.0
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        normalized = (array - mean) / std
        tensor = np.transpose(normalized, (2, 0, 1))[None, ...]

        session = self._session
        input_name = session.get_inputs()[0].name  # type: ignore[attr-defined]
        outputs = session.run(None, {input_name: tensor})  # type: ignore[attr-defined]

        vector = self._extract(outputs)
        return l2_normalize(vector)

    def _extract(self, outputs: list[object]) -> np.ndarray:
        for output in outputs:
            array = np.asarray(output, dtype=np.float32)
            if array.ndim >= 2 and int(array.shape[-1]) == self._dim:
                flattened = array.reshape(-1, self._dim)
                return flattened[0]
        # Respaldo: el primer tensor aplanado hasta `dim`.
        first = np.asarray(outputs[0], dtype=np.float32).reshape(-1)
        return _fit_dim(first, self._dim)
