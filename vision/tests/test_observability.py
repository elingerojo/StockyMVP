"""Pruebas de F9: redacción, evento de Sentry y DSN."""

from __future__ import annotations

from app.observability import (
    build_event,
    capture_exception,
    parse_dsn,
    redact_text,
    redact_value,
)


def test_redact_text_oculta_credenciales() -> None:
    texto = redact_text(
        "postgresql://u:p@host/db Authorization: Bearer abc.def token=xyz password=secreto"
    )
    assert "u:p@host" not in texto
    assert "abc.def" not in texto
    assert "xyz" not in texto
    assert "secreto" not in texto


def test_redact_value_resume_vectores_y_binarios() -> None:
    valor = redact_value(
        {
            "embedding": [0.5] * 768,
            "foto": b"\x01\x02\x03",
            "token": "no-sale",
            "anidado": {"password": "x", "nota": "ok"},
        }
    )
    assert valor["embedding"] == "[VECTOR 768 dimensiones]"
    assert valor["foto"] == "[BINARIO 3 bytes]"
    assert valor["token"] == "[REDACTADO]"
    assert valor["anidado"]["password"] == "[REDACTADO]"
    assert valor["anidado"]["nota"] == "ok"


def test_evento_lleva_tags_y_no_secretos() -> None:
    evento = build_event(
        ValueError("fallo token=secreto"),
        request_id="req-1",
        route="POST /internal/embed",
        extra={"embedding": [0.1] * 768, "token": "no-sale"},
        environment="dev",
        service="vision",
    )
    assert evento["tags"]["request_id"] == "req-1"
    assert evento["tags"]["service"] == "vision"
    assert evento["tags"]["environment"] == "dev"
    assert evento["extra"]["embedding"] == "[VECTOR 768 dimensiones]"
    assert evento["extra"]["token"] == "[REDACTADO]"
    assert "secreto" not in evento["exception"]["values"][0]["value"]
    assert "request" not in evento


def test_parse_dsn() -> None:
    parsed = parse_dsn("https://public-key@o123.ingest.sentry.io/456")
    assert parsed is not None
    assert parsed["url"] == "https://o123.ingest.sentry.io/api/456/envelope/"
    assert parsed["public_key"] == "public-key"
    assert parse_dsn("no-es-un-dsn") is None


def test_sin_dsn_no_inicializa(monkeypatch) -> None:
    monkeypatch.delenv("SENTRY_DSN", raising=False)
    assert capture_exception(ValueError("x")) is None
