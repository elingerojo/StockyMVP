"""Embedding 768d normalizado L2 y determinismo de los backends sin pesos."""

from __future__ import annotations

from collections.abc import Callable

import numpy as np
from PIL import Image

from app.embedding import DevEmbedder, HeuristicEmbedder


def _norm(vector: np.ndarray) -> float:
    return float(np.linalg.norm(vector))


def test_dev_es_768_y_normalizado(imagen_texturada: Callable[[int, int], Image.Image]) -> None:
    vector = DevEmbedder(768).embed(imagen_texturada())
    assert vector.shape == (768,)
    assert abs(_norm(vector) - 1.0) <= 1e-3


def test_heuristic_es_768_y_normalizado(
    imagen_texturada: Callable[[int, int], Image.Image],
) -> None:
    vector = HeuristicEmbedder(768).embed(imagen_texturada())
    assert vector.shape == (768,)
    assert abs(_norm(vector) - 1.0) <= 1e-3


def test_mismo_backend_misma_imagen_mismo_vector(
    imagen_texturada: Callable[[int, int], Image.Image],
) -> None:
    image = imagen_texturada()
    first = DevEmbedder(768).embed(image)
    second = DevEmbedder(768).embed(image)
    assert np.allclose(first, second)


def test_dev_y_heuristic_no_son_el_mismo_vector(
    imagen_texturada: Callable[[int, int], Image.Image],
) -> None:
    image = imagen_texturada()
    assert not np.allclose(DevEmbedder(768).embed(image), HeuristicEmbedder(768).embed(image))


def test_el_dim_es_configurable() -> None:
    image = Image.new("RGB", (32, 32), (10, 20, 30))
    assert DevEmbedder(128).embed(image).shape == (128,)
