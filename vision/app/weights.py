"""Pesos ONNX: descarga y verificacion por checksum.

Regla de `03-operacion.md` §7: los pesos se descargan en build o arranque con
verificacion de checksum. Sin checksum no se acepta el archivo: un modelo sin
verificar no puede gobernar la identidad de nadie.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import tempfile
import urllib.request


class WeightsError(RuntimeError):
    """No hay pesos utilizables; el servicio no debe declararse listo."""


def sha256_file(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _verify(path: str, expected: str) -> None:
    actual = sha256_file(path)
    if actual.lower() != expected.strip().lower():
        raise WeightsError(f"checksum no coincide para {os.path.basename(path)}")


def _download(url: str, destination: str) -> None:
    os.makedirs(os.path.dirname(destination) or ".", exist_ok=True)
    with tempfile.NamedTemporaryFile(delete=False, dir=os.path.dirname(destination) or ".") as tmp:
        temporary = tmp.name
    try:
        with urllib.request.urlopen(url, timeout=120) as response, open(temporary, "wb") as handle:
            shutil.copyfileobj(response, handle)
        os.replace(temporary, destination)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def _from_hub(repo: str, filename: str) -> str:
    try:
        from huggingface_hub import hf_hub_download  # type: ignore[import-not-found]
    except Exception as error:  # pragma: no cover - depende del entorno
        raise WeightsError("huggingface_hub no instalado (requirements-models)") from error
    return str(hf_hub_download(repo_id=repo, filename=filename))


def ensure_weight(
    path: str | None,
    *,
    url: str | None,
    repo: str | None,
    filename: str,
    expected_sha256: str | None,
) -> str:
    """Devuelve una ruta local con checksum verificado o lanza `WeightsError`."""
    if not expected_sha256:
        raise WeightsError("SEG_SHA256/EMBED_SHA256 es obligatorio para el backend onnx")

    resolved = path
    if resolved and os.path.exists(resolved):
        _verify(resolved, expected_sha256)
        return resolved

    destination = path or os.path.join(
        tempfile.gettempdir(), "stocky-vision", os.path.basename(filename)
    )

    if url:
        _download(url, destination)
    elif repo:
        downloaded = _from_hub(repo, filename)
        if os.path.abspath(downloaded) != os.path.abspath(destination):
            os.makedirs(os.path.dirname(destination) or ".", exist_ok=True)
            shutil.copyfile(downloaded, destination)
    else:
        raise WeightsError(
            "faltan pesos: define SEG_FILE/EMBED_FILE o SEG_URL/EMBED_URL o SEG_REPO/EMBED_REPO"
        )

    _verify(destination, expected_sha256)
    return destination
