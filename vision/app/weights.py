"""Pesos ONNX: descarga y verificacion por checksum.

Regla de `03-operacion.md` §7: los pesos se descargan en build o arranque con
verificacion de checksum.

`SEG_FILE` / `EMBED_FILE` pueden ser:
- una ruta local existente, o
- una ruta dentro del repositorio de Hugging Face (por ejemplo
  `BEN2_Base.onnx` o `onnx/model.onnx`).

El checksum sale de `SEG_SHA256` / `EMBED_SHA256` cuando esta definido; si no,
se toma el SHA-256 LFS que el propio repositorio publica en su metadata. Un
archivo sin checksum verificable no se carga: no puede gobernar identidad.

Un ONNX puede depender de un sidecar de datos externos (`model.onnx_data`).
El loader lo descarga y verifica en la misma carpeta; sin el, `onnxruntime`
falla al abrir el modelo.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import tempfile
import urllib.request
from dataclasses import dataclass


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
        with urllib.request.urlopen(url, timeout=300) as response, open(temporary, "wb") as handle:
            shutil.copyfileobj(response, handle)
        os.replace(temporary, destination)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def _sibling_sha256(sibling: object) -> str | None:
    lfs = getattr(sibling, "lfs", None)
    if isinstance(lfs, dict):
        value = lfs.get("sha256")
        return str(value) if value else None
    if lfs is not None:
        value = getattr(lfs, "sha256", None)
        return str(value) if value else None
    value = getattr(sibling, "sha256", None)
    return str(value) if value else None


@dataclass(frozen=True)
class HubArtifact:
    filename: str
    sha256: str | None
    #: Sidecars de datos externos, con su checksum cuando el repo lo publica.
    aux: tuple[tuple[str, str | None], ...] = ()


def choose_onnx_artifact(
    files: list[tuple[str, str | None]], preferred: str | None
) -> HubArtifact:
    """Elige el .onnx y sus sidecars a partir de `(rfilename, sha256)`.

    Funcion pura para que la seleccion se pruebe sin red ni huggingface_hub.
    """
    by_name = {name: sha for name, sha in files}
    candidates = [(name, sha) for name, sha in files if name.lower().endswith(".onnx")]
    if not candidates:
        raise WeightsError("el repositorio no publica ningun .onnx")

    chosen: tuple[str, str | None] | None = None
    if preferred:
        for name, sha in candidates:
            if name == preferred or name.endswith("/" + preferred):
                chosen = (name, sha)
                break
        if chosen is None:
            base = os.path.basename(preferred)
            for name, sha in candidates:
                if os.path.basename(name) == base:
                    chosen = (name, sha)
                    break
    if chosen is None:
        for fallback in ("onnx/model.onnx", "model.onnx"):
            for name, sha in candidates:
                if name == fallback:
                    chosen = (name, sha)
                    break
            if chosen is not None:
                break
    chosen = chosen or candidates[0]

    aux: list[tuple[str, str | None]] = []
    for suffix in ("_data", ".data"):
        sidecar = chosen[0] + suffix
        if sidecar in by_name:
            aux.append((sidecar, by_name[sidecar]))
    return HubArtifact(chosen[0], chosen[1], tuple(aux))


def hub_file(repo: str, preferred: str | None) -> HubArtifact:
    """Lee la metadata del repo y devuelve el artefacto elegido."""
    try:
        from huggingface_hub import HfApi  # type: ignore[import-not-found]
    except Exception as error:  # pragma: no cover - depende del entorno
        raise WeightsError("huggingface_hub no instalado (requirements.txt)") from error

    info = HfApi().model_info(repo_id=repo, files_metadata=True)
    files = [
        (str(sibling.rfilename), _sibling_sha256(sibling))
        for sibling in (info.siblings or [])
    ]
    try:
        return choose_onnx_artifact(files, preferred)
    except WeightsError as error:
        raise WeightsError(f"{repo}: {error}") from error


def _download_hub(repo: str, artifact: HubArtifact) -> str:
    try:
        from huggingface_hub import hf_hub_download  # type: ignore[import-not-found]
    except Exception as error:  # pragma: no cover - depende del entorno
        raise WeightsError("huggingface_hub no instalado (requirements.txt)") from error

    path = str(hf_hub_download(repo_id=repo, filename=artifact.filename))
    for sidecar, expected in artifact.aux:
        sidecar_path = str(hf_hub_download(repo_id=repo, filename=sidecar))
        if expected:
            _verify(sidecar_path, expected)
    return path


def ensure_weight(
    local_or_hub_file: str | None,
    *,
    url: str | None,
    repo: str | None,
    filename: str | None,
    expected_sha256: str | None,
) -> str:
    """Devuelve una ruta local con checksum verificado o lanza `WeightsError`."""
    # 1. Archivo local ya presente.
    if local_or_hub_file and os.path.exists(local_or_hub_file):
        expected = expected_sha256
        if not expected and repo:
            artifact = hub_file(repo, os.path.basename(local_or_hub_file))
            expected = artifact.sha256
        if not expected:
            raise WeightsError(
                "checksum no disponible para el archivo local; define SEG_SHA256/EMBED_SHA256"
            )
        _verify(local_or_hub_file, expected)
        return local_or_hub_file

    # 2. Descarga directa por URL.
    if url:
        if not expected_sha256:
            raise WeightsError(
                "SEG_SHA256/EMBED_SHA256 es obligatorio al descargar por URL"
            )
        name = os.path.basename(filename or local_or_hub_file or "model.onnx")
        destination = os.path.join(tempfile.gettempdir(), "stocky-vision", name)
        if not os.path.exists(destination):
            _download(url, destination)
        _verify(destination, expected_sha256)
        return destination

    # 3. Repositorio de Hugging Face: el nombre vive en SEG_FILE/EMBED_FILE.
    if repo:
        artifact = hub_file(repo, filename or local_or_hub_file)
        expected = expected_sha256 or artifact.sha256
        if not expected:
            raise WeightsError(
                f"el repo {repo} no publica sha256 para {artifact.filename}; "
                "define SEG_SHA256/EMBED_SHA256"
            )
        path = _download_hub(repo, artifact)
        _verify(path, expected)
        return path

    raise WeightsError(
        "faltan pesos: define SEG_FILE/EMBED_FILE o SEG_URL/EMBED_URL o SEG_REPO/EMBED_REPO"
    )
