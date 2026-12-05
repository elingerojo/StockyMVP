"""Contrato minimo del servicio de vision: salud, disponibilidad y borde interno."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture()
def cliente(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    # Sin dominio publico: el caso correcto en el proveedor.
    monkeypatch.delenv("RAILWAY_PUBLIC_DOMAIN", raising=False)
    monkeypatch.setenv("VISION_SEGMENTATION_BACKEND", "heuristic")
    monkeypatch.setenv("VISION_EMBEDDING_BACKEND", "dev")
    # El `with` ejecuta el lifespan, que es donde se resuelven los backends.
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def cliente_publico(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("RAILWAY_PUBLIC_DOMAIN", "vision-publica.up.railway.app")
    with TestClient(app) as c:
        yield c


def test_health_responde_200(cliente: TestClient) -> None:
    respuesta = cliente.get("/health")
    assert respuesta.status_code == 200
    assert respuesta.json() == {"status": "ok"}


def test_ready_responde_200_con_backends_sin_pesos(cliente: TestClient) -> None:
    respuesta = cliente.get("/ready")
    assert respuesta.status_code == 200
    body = respuesta.json()
    assert body["status"] == "ready"
    assert body["segmentacion"] == "heuristic"
    assert body["embedding"] == "dev"
    # El par que `api` compara contra `modelos_vision`.
    assert body["model_pair"]["nombre"] == "dino_v3_vitb16_ben2"
    assert body["model_pair"]["embed_dim"] == 768


def test_embed_sin_cuerpo_no_confunde_vector_vacio(cliente: TestClient) -> None:
    # F3: la ruta existe, pero exigir el archivo evita que un vector vacio se
    # lea como identificacion valida.
    respuesta = cliente.post("/internal/embed")
    assert respuesta.status_code == 422


def test_onnx_sin_pesos_no_se_declara_listo(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("RAILWAY_PUBLIC_DOMAIN", raising=False)
    monkeypatch.setenv("VISION_SEGMENTATION_BACKEND", "onnx")
    monkeypatch.setenv("VISION_EMBEDDING_BACKEND", "onnx")
    monkeypatch.delenv("SEG_SHA256", raising=False)
    monkeypatch.delenv("EMBED_SHA256", raising=False)
    with TestClient(app) as c:
        ready = c.get("/ready")
        assert ready.status_code == 503
        assert ready.json()["status"] == "not_ready"
        embed = c.post(
            "/internal/embed",
            files={"photo": ("x.png", b"\x89PNG\r\n\x1a\n", "image/png")},
        )
        assert embed.status_code == 503
        assert embed.json()["error"] == "VISION_NOT_READY"


def test_no_publica_superficie_de_producto(cliente: TestClient) -> None:
    # La app nunca habla con el navegador: no existen rutas de producto aqui.
    for ruta in ("/capturas", "/productos", "/lotes"):
        assert cliente.get(ruta).status_code == 404


def test_con_dominio_publico_la_inferencia_se_cierra(
    cliente_publico: TestClient,
) -> None:
    # 00-referencia §3: el servicio no debe tener hostname publico. Si lo tiene,
    # no se expone inferencia y el servicio no se declara listo.
    assert cliente_publico.get("/health").status_code == 200
    assert cliente_publico.get("/ready").status_code == 503
    respuesta = cliente_publico.post(
        "/internal/embed", files={"photo": ("x.png", b"\x89PNG\r\n\x1a\n", "image/png")}
    )
    assert respuesta.status_code == 403
    assert respuesta.json()["error"] == "ACCESO_PUBLICO_NO_PERMITIDO"
