"""Imagenes sinteticas para las pruebas del servicio de vision."""

from __future__ import annotations

import io
from collections.abc import Callable

import numpy as np
import pytest
from PIL import Image


def _png(image: Image.Image) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


@pytest.fixture()
def imagen_texturada() -> Callable[[int, int], Image.Image]:
    """Objeto con textura sobre fondo claro, con calidad aceptable."""

    def build(width: int = 160, height: int = 160) -> Image.Image:
        rng = np.random.default_rng(7)
        canvas = np.full((height, width, 3), 235, dtype=np.uint8)
        y0, y1 = height // 4, (3 * height) // 4
        x0, x1 = width // 4, (3 * width) // 4
        noise = rng.integers(40, 210, size=(y1 - y0, x1 - x0, 3), dtype=np.uint8)
        canvas[y0:y1, x0:x1] = noise
        return Image.fromarray(canvas)

    return build


@pytest.fixture()
def objeto_rojo() -> Image.Image:
    """Rectangulo rojo sobre blanco: separacion limpia para la heuristica."""
    canvas = np.full((200, 200, 3), 245, dtype=np.uint8)
    canvas[50:150, 70:130] = (200, 30, 40)
    return Image.fromarray(canvas)


@pytest.fixture()
def imagen_plana() -> Image.Image:
    return Image.fromarray(np.full((120, 120, 3), 150, dtype=np.uint8))


@pytest.fixture()
def png_texturada(imagen_texturada: Callable[[int, int], Image.Image]) -> bytes:
    return _png(imagen_texturada())


@pytest.fixture()
def png_plana(imagen_plana: Image.Image) -> bytes:
    return _png(imagen_plana)


def to_png(image: Image.Image) -> bytes:
    return _png(image)
