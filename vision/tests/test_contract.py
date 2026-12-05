"""F3 aceptacion 1: `heuristic` y `dev` producen el mismo contrato que `onnx`.

El contrato se fija con las claves, las dimensiones y la normalizacion L2; el
contenido del vector es del backend. Asi el dia que `dev` cambie a `onnx` no
cambia ninguna forma de la respuesta.
"""

from __future__ import annotations

from collections.abc import Iterator

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import app

CONTRATO_KEYS = {"embedding", "color_lab", "calidad", "recorte_key"}


def _cliente(monkeypatch: pytest.MonkeyPatch, seg: str, embed: str) -> Iterator[TestClient]:
    monkeypatch.delenv("RAILWAY_PUBLIC_DOMAIN", raising=False)
    monkeypatch.setenv("VISION_SEGMENTATION_BACKEND", seg)
    monkeypatch.setenv("VISION_EMBEDDING_BACKEND", embed)
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def cliente_heuristic(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    yield from _cliente(monkeypatch, "heuristic", "heuristic")


@pytest.fixture()
def cliente_dev(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    yield from _cliente(monkeypatch, "heuristic", "dev")


def _embed(cliente: TestClient, png: bytes) -> dict[str, object]:
    respuesta = cliente.post(
        "/internal/embed", files={"photo": ("photo.png", png, "image/png")}
    )
    assert respuesta.status_code == 200, respuesta.text
    return respuesta.json()


def _assert_contrato(body: dict[str, object]) -> None:
    assert CONTRATO_KEYS.issubset(body.keys())
    embedding = body["embedding"]
    assert isinstance(embedding, list) and len(embedding) == 768
    assert abs(float(np.linalg.norm(np.asarray(embedding, dtype=float))) - 1.0) <= 1e-3
    color = body["color_lab"]
    assert isinstance(color, list) and len(color) == 3
    calidad = body["calidad"]
    assert isinstance(calidad, dict)
    assert {"laplaciano", "brillo", "aceptable"} == set(calidad.keys())


def test_heuristic_cumple_el_contrato(cliente_heuristic: TestClient, png_texturada: bytes) -> None:
    _assert_contrato(_embed(cliente_heuristic, png_texturada))


def test_dev_cumple_el_contrato(cliente_dev: TestClient, png_texturada: bytes) -> None:
    _assert_contrato(_embed(cliente_dev, png_texturada))


def test_misma_forma_de_respuesta_entre_backends(
    cliente_heuristic: TestClient, cliente_dev: TestClient, png_texturada: bytes
) -> None:
    left = _embed(cliente_heuristic, png_texturada)
    right = _embed(cliente_dev, png_texturada)
    assert CONTRATO_KEYS.issubset(left.keys())
    assert left.keys() == right.keys()


def test_foto_sin_calidad_se_rechaza_temprano(
    cliente_heuristic: TestClient, png_plana: bytes
) -> None:
    respuesta = cliente_heuristic.post(
        "/internal/embed", files={"photo": ("flat.png", png_plana, "image/png")}
    )
    assert respuesta.status_code == 422
    body = respuesta.json()
    assert body["error"] == "IMAGE_INVALID"
    assert body["calidad"]["aceptable"] is False


def test_imagen_ilegible_responde_image_invalid(cliente_heuristic: TestClient) -> None:
    respuesta = cliente_heuristic.post(
        "/internal/embed", files={"photo": ("x.bin", b"no-soy-una-foto", "application/octet-stream")}
    )
    assert respuesta.status_code == 422
    assert respuesta.json()["error"] == "IMAGE_INVALID"


def test_el_vector_no_viaja_en_el_cuerpo_de_error(
    cliente_heuristic: TestClient, png_plana: bytes
) -> None:
    respuesta = cliente_heuristic.post(
        "/internal/embed", files={"photo": ("flat.png", png_plana, "image/png")}
    )
    assert "embedding" not in respuesta.json()
