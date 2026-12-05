"""Observabilidad del servicio de vision (F9).

- Logs JSON de una linea con las claves sensibles redactadas.
- Sentry sin SDK, con un solo proyecto, tags `service` y `environment` y
  `request_id` como etiqueta. Nunca se envia una imagen ni un vector.

Sin `SENTRY_DSN` no se inicializa nada: `capture_exception` devuelve `None` y no
abre ninguna conexion, igual que el reporter del API.
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
import urllib.request
import uuid
from datetime import datetime, timezone
from typing import Any

_CLAVE_SENSIBLE = re.compile(
    r"(token|password|passwd|authorization|auth|database_url|dsn|secret|cookie|api[_-]?key)",
    re.IGNORECASE,
)
_BEARER = re.compile(r"bearer\s+[A-Za-z0-9._~+/=-]+", re.IGNORECASE)
_POSTGRES = re.compile(r"postgres(?:ql)?://[^\s\"']+", re.IGNORECASE)
_PAR_CONFIABLE = re.compile(
    r"(password|pwd|token|secret|authorization|api[_-]?key)\s*[=:]\s*([^\s;&\"',}]+)",
    re.IGNORECASE,
)


def redact_text(text: str) -> str:
    """Quita URLs de conexion y credenciales embebidas de una cadena."""
    limpio = _POSTGRES.sub("postgresql://[REDACTADO]", str(text))
    # Bearer antes del par clave/valor por la misma razon que en el backend.
    limpio = _BEARER.sub("Bearer [REDACTADO]", limpio)
    return _PAR_CONFIABLE.sub(r"\1=[REDACTADO]", limpio)


def redact_value(value: Any, depth: int = 0) -> Any:
    """Version JSON-serializable sin imagenes, vectores ni secretos."""
    if depth > 5:
        return "[PROFUNDIDAD_MAXIMA]"
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, (bytes, bytearray, memoryview)):
        return f"[BINARIO {len(bytes(value))} bytes]"
    if isinstance(value, str):
        return redact_text(value)[:400]
    if isinstance(value, (list, tuple)):
        if len(value) >= 32 and all(isinstance(item, (int, float)) for item in value):
            return f"[VECTOR {len(value)} dimensiones]"
        return [redact_value(item, depth + 1) for item in list(value)[:20]]
    if isinstance(value, dict):
        return {
            str(key): "[REDACTADO]" if _CLAVE_SENSIBLE.search(str(key)) else redact_value(item, depth + 1)
            for key, item in value.items()
        }
    return redact_text(str(value))


class JsonFormatter(logging.Formatter):
    """Una linea JSON por registro; `exc_info` se resume sin credenciales."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname.lower(),
            "logger": record.name,
            "event": redact_text(record.getMessage()),
        }
        extra = getattr(record, "campos", None)
        if isinstance(extra, dict):
            for key, value in extra.items():
                payload[key] = "[REDACTADO]" if _CLAVE_SENSIBLE.search(str(key)) else redact_value(value)
        if record.exc_info:
            exc_type, exc_value = record.exc_info[0], record.exc_info[1]
            payload["error"] = {
                "type": exc_type.__name__ if exc_type else "Error",
                "message": redact_text(str(exc_value)),
            }
        return json.dumps(payload, ensure_ascii=False)


def configure_logging() -> None:
    """Instala una sola vez el formatter JSON en el root logger."""
    root = logging.getLogger()
    if any(isinstance(handler.formatter, JsonFormatter) for handler in root.handlers):
        return
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root.handlers = [handler]
    root.setLevel(os.getenv("LOG_LEVEL", "INFO").upper())


def parse_dsn(dsn: str | None) -> dict[str, str] | None:
    """DSN publico de Sentry -> endpoint de envelopes."""
    if not dsn or not dsn.strip():
        return None
    match = re.match(
        r"^(?P<scheme>https?)://(?P<key>[^@]+)@(?P<host>[^/]+)/(?P<path>.+)$",
        dsn.strip(),
    )
    if not match:
        return None
    segments = [part for part in match.group("path").split("/") if part]
    if not segments:
        return None
    project_id = segments[-1]
    prefix = "/".join(segments[:-1])
    base = f"{match.group('scheme')}://{match.group('host')}"
    url = f"{base}/{prefix + '/' if prefix else ''}api/{project_id}/envelope/"
    return {"url": url, "public_key": match.group("key"), "project_id": project_id}


_CLAVES_PROHIBIDAS = frozenset(
    {"request", "response", "req", "res", "body", "headers", "foto", "photo", "imagen", "image"}
)


def _extra_seguro(extra: dict[str, Any] | None) -> dict[str, Any]:
    limpio = redact_value(extra or {})
    if not isinstance(limpio, dict):
        return {}
    return {key: value for key, value in limpio.items() if str(key).lower() not in _CLAVES_PROHIBIDAS}


def build_event(
    error: BaseException,
    *,
    request_id: str | None = None,
    route: str | None = None,
    extra: dict[str, Any] | None = None,
    environment: str | None = None,
    service: str | None = None,
) -> dict[str, Any]:
    """Evento puro y verificable: sin `request`, sin imagen y sin vector."""
    ambiente = environment or os.getenv("SENTRY_ENVIRONMENT") or os.getenv("RAILWAY_ENVIRONMENT") or "local"
    servicio = service or os.getenv("SENTRY_SERVICE") or "vision"
    event_id = str(uuid.uuid4())
    tags = {"service": servicio, "environment": ambiente}
    if request_id:
        tags["request_id"] = request_id
    return {
        "event_id": event_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "platform": "python",
        "level": "error",
        "environment": ambiente,
        "tags": tags,
        **({"transaction": route} if route else {}),
        "exception": {
            "values": [
                {
                    "type": type(error).__name__,
                    "value": redact_text(str(error))[:400],
                }
            ]
        },
        "extra": _extra_seguro(extra),
        "sdk": {"name": "stocky.sentry.python", "version": "1.0.0"},
    }


def _send(parsed: dict[str, str], event: dict[str, Any]) -> None:
    body = "\n".join(
        [
            json.dumps({"event_id": event["event_id"], "sent_at": datetime.now(timezone.utc).isoformat()}),
            json.dumps({"type": "event"}),
            json.dumps(event, ensure_ascii=False),
        ]
    )
    request = urllib.request.Request(
        parsed["url"],
        data=body.encode("utf-8"),
        headers={
            "content-type": "application/x-sentry-envelope",
            "x-sentry-auth": (
                "Sentry sentry_version=7, "
                f"sentry_key={parsed['public_key']}, sentry_client=stocky-vision/1.0.0"
            ),
        },
        method="POST",
    )
    urllib.request.urlopen(request, timeout=5).close()


def capture_exception(
    error: BaseException,
    *,
    request_id: str | None = None,
    route: str | None = None,
    extra: dict[str, Any] | None = None,
) -> str | None:
    """Envia el evento en segundo plano; sin DSN no hace nada."""
    parsed = parse_dsn(os.getenv("SENTRY_DSN"))
    if parsed is None:
        return None
    event = build_event(error, request_id=request_id, route=route, extra=extra)
    threading.Thread(target=_send, args=(parsed, event), name="sentry-vision", daemon=True).start()
    return str(event["event_id"])
