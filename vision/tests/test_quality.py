"""Control de calidad: Laplaciano y brillo, con rechazo temprano."""

from __future__ import annotations

import numpy as np

from app.quality import brightness, evaluate_quality, laplacian_variance


def test_imagen_plana_no_tiene_detalle() -> None:
    flat = np.full((120, 120, 3), 150, dtype=np.uint8)
    assert laplacian_variance(flat) == 0.0
    result = evaluate_quality(flat, min_laplacian=30, min_brightness=0.1, max_brightness=0.9)
    assert result["aceptable"] is False


def test_imagen_texturada_supera_el_umbral() -> None:
    rng = np.random.default_rng(1)
    noisy = rng.integers(0, 255, size=(120, 120, 3), dtype=np.uint8)
    assert laplacian_variance(noisy) > 30
    result = evaluate_quality(noisy, min_laplacian=30, min_brightness=0.1, max_brightness=0.9)
    assert result["aceptable"] is True


def test_brillo_normalizado() -> None:
    assert brightness(np.full((10, 10, 3), 0, dtype=np.uint8)) == 0.0
    assert 0.48 <= brightness(np.full((10, 10, 3), 128, dtype=np.uint8)) <= 0.52


def test_subexpuesta_se_rechaza_por_brillo() -> None:
    dark = np.full((60, 60, 3), 8, dtype=np.uint8)
    dark[20:40, 20:40] = 12  # un poco de textura, pero sigue oscura
    result = evaluate_quality(dark, min_laplacian=0, min_brightness=0.12, max_brightness=0.95)
    assert result["aceptable"] is False
