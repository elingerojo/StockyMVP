"""Calidad local: Laplaciano y brillo, con rechazo temprano.

Una foto borrosa o subexpuesta no se embebe: se rechaza antes de gastar
inferencia (F3, aceptacion 3). El umbral es configurable y su veredicto viaja
en la respuesta (`calidad.aceptable`) aunque el rechazo se haga aqui.
"""

from __future__ import annotations

import numpy as np


def _to_gray(rgb: np.ndarray) -> np.ndarray:
    values = np.asarray(rgb, dtype=np.float64)[..., :3]
    return (
        values[..., 0] * 0.2126
        + values[..., 1] * 0.7152
        + values[..., 2] * 0.0722
    )


def laplacian_variance(rgb: np.ndarray) -> float:
    """Varianza del Laplaciano 4-vecinos sobre la luminancia.

    Se implementa con desplazamientos de numpy para no arrastrar OpenCV: el
    unico peso que importa es que sea estable entre backends.
    """
    gray = _to_gray(rgb)
    if gray.shape[0] < 3 or gray.shape[1] < 3:
        return 0.0
    center = gray[1:-1, 1:-1]
    lap = (
        -4.0 * center
        + gray[:-2, 1:-1]
        + gray[2:, 1:-1]
        + gray[1:-1, :-2]
        + gray[1:-1, 2:]
    )
    return float(lap.var())


def brightness(rgb: np.ndarray) -> float:
    """Brillo medio normalizado a 0..1."""
    gray = _to_gray(rgb)
    if gray.size == 0:
        return 0.0
    return float(np.clip(gray.mean() / 255.0, 0.0, 1.0))


def evaluate_quality(
    rgb: np.ndarray,
    *,
    min_laplacian: float,
    min_brightness: float,
    max_brightness: float,
) -> dict[str, object]:
    lap = laplacian_variance(rgb)
    bright = brightness(rgb)
    acceptable = (
        lap >= min_laplacian
        and min_brightness <= bright <= max_brightness
    )
    return {
        "laplaciano": round(lap, 4),
        "brillo": round(bright, 4),
        "aceptable": bool(acceptable),
    }
