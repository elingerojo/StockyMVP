"""Firma de color CIELAB.

El color medido es identidad (I3): se calcula sobre los pixeles de primer plano
del recorte, nunca sobre el fondo gris que rellena la segmentacion.
"""

from __future__ import annotations

import numpy as np

# D65, como referencia de sRGB.
_WHITE = np.array([95.047, 100.0, 108.883], dtype=np.float64)


def _srgb_channel_to_linear(channel: np.ndarray) -> np.ndarray:
    channel = channel / 255.0
    return np.where(
        channel <= 0.04045,
        channel / 12.92,
        ((channel + 0.055) / 1.055) ** 2.4,
    )


def srgb_to_xyz(rgb: np.ndarray) -> np.ndarray:
    """Convierte sRGB 0..255 (forma (...,3)) a XYZ D65, escala 0..100."""
    values = np.asarray(rgb, dtype=np.float64)[..., :3] / 255.0
    # Aplanar para aplicar la correccion gamma una sola vez.
    flat = values.reshape(-1, 3)
    linear = np.stack(
        [
            _srgb_channel_to_linear(flat[:, 0] * 255.0),
            _srgb_channel_to_linear(flat[:, 1] * 255.0),
            _srgb_channel_to_linear(flat[:, 2] * 255.0),
        ],
        axis=1,
    )
    matrix = np.array(
        [
            [0.4124564, 0.3575761, 0.1804375],
            [0.2126729, 0.7151522, 0.0721750],
            [0.0193339, 0.1191920, 0.9503041],
        ],
        dtype=np.float64,
    )
    xyz = (linear @ matrix.T) * 100.0
    return xyz.reshape(values.shape)


def _f(t: np.ndarray) -> np.ndarray:
    delta = 6.0 / 29.0
    return np.where(
        t > delta**3,
        np.cbrt(t),
        t / (3 * delta**2) + 4.0 / 29.0,
    )


def srgb_to_lab(rgb: np.ndarray) -> tuple[float, float, float]:
    """Convierte un pixel sRGB (0..255) a CIELAB D65."""
    xyz = srgb_to_xyz(np.asarray(rgb, dtype=np.float64).reshape(1, 3))[0]
    fx, fy, fz = _f(xyz / _WHITE)
    L = 116.0 * fy - 16.0
    a = 500.0 * (fx - fy)
    b = 200.0 * (fy - fz)
    return float(L), float(a), float(b)


def mean_lab(rgb_pixels: np.ndarray) -> tuple[float, float, float]:
    """Promedio en sRGB del conjunto y luego conversion a Lab.

    Promediar en Lab antes de convertir mezcla espacios y sesga el color; aqui
    se promedia la luz que llego al sensor y se convierte una sola vez.
    """
    pixels = np.asarray(rgb_pixels, dtype=np.float64).reshape(-1, 3)
    if pixels.size == 0:
        return 0.0, 0.0, 0.0
    mean = pixels.mean(axis=0)
    return srgb_to_lab(mean)
