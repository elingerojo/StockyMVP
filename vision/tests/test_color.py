"""Firma CIELAB: conversion y promedio en sRGB."""

from __future__ import annotations

import numpy as np

from app.color import mean_lab, srgb_to_lab


def test_blanco_y_negro_en_lab() -> None:
    white_l, white_a, white_b = srgb_to_lab(np.array([255, 255, 255]))
    black_l, black_a, black_b = srgb_to_lab(np.array([0, 0, 0]))

    assert 99.0 <= white_l <= 100.5
    assert abs(white_a) < 0.5 and abs(white_b) < 0.5
    assert black_l < 0.5
    assert abs(black_a) < 0.5 and abs(black_b) < 0.5


def test_gris_medio_tiene_luminosidad_de_referencia() -> None:
    l, a, b = srgb_to_lab(np.array([128, 128, 128]))
    assert 52.0 <= l <= 55.0
    assert abs(a) < 0.5 and abs(b) < 0.5


def test_promedio_es_neutro_entre_negro_y_blanco() -> None:
    pixels = np.array([[0, 0, 0], [255, 255, 255]], dtype=np.uint8)
    l, a, b = mean_lab(pixels)
    # El promedio en sRGB de 0 y 255 es 127.5: gris medio, no el punto medio
    # perceptual entre L=0 y L=100.
    assert 52.0 <= l <= 56.0
    assert abs(a) < 0.5 and abs(b) < 0.5


def test_rojo_se_ubica_en_el_cuadrante_positivo_de_a() -> None:
    l, a, _b = srgb_to_lab(np.array([200, 30, 40]))
    assert l > 30
    assert a > 40
