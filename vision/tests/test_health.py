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
    assert respuesta.json()["status"] == "ready"


def test_embed_no_esta_implementado_en_f0(cliente: TestClient) -> None:
    respuesta = cliente.post("/internal/embed")
    assert respuesta.status_code == 501
    assert respuesta.json()["detail"]["error"] == "EMBED_NO_IMPLEMENTADO"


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
    respuesta = cliente_publico.post("/internal/embed")
    assert respuesta.status_code == 403
    assert respuesta.json()["detail"]["error"] == "ACCESO_PUBLICO_NO_PERMITIDO"
