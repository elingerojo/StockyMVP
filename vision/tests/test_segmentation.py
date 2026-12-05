"""Segmentacion: recorte del objeto y fondo gris #808080."""

from __future__ import annotations

from collections.abc import Callable

import numpy as np
from PIL import Image

from app.color import mean_lab
from app.segmentation import HeuristicSegmenter


def test_heuristica_encuentra_el_rectangulo(objeto_rojo: Image.Image) -> None:
    segmented = HeuristicSegmenter().segment(objeto_rojo)
    x0, y0, x1, y1 = segmented.bbox
    # Rectangulo: x 70..130, y 50..150 con 4% de margen.
    assert 60 <= x0 <= 72
    assert 120 <= x1 <= 142
    assert 40 <= y0 <= 52
    assert 140 <= y1 <= 162


def test_el_fondo_del_recorte_es_gris_808080(objeto_rojo: Image.Image) -> None:
    segmented = HeuristicSegmenter().segment(objeto_rojo)
    composed = np.asarray(segmented.cropped)
    corner = composed[0, 0]
    assert np.allclose(corner, [128, 128, 128], atol=4)


def test_el_primer_plano_conserva_el_color_del_objeto(objeto_rojo: Image.Image) -> None:
    segmented = HeuristicSegmenter().segment(objeto_rojo)
    _l, a, _b = mean_lab(segmented.foreground_rgb)
    assert a > 40


def test_imagen_sin_objeto_separabre_usa_el_marco_completo(
    imagen_texturada: Callable[[int, int], Image.Image],
) -> None:
    segmented = HeuristicSegmenter().segment(imagen_texturada(64, 64))
    assert segmented.mask.any()
    assert segmented.cropped.size[0] > 0
