"""Seleccion de artefactos y verificacion de checksums, sin red."""

from __future__ import annotations

import hashlib
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.weights import (
    WeightsError,
    _sibling_sha256,
    _verify,
    choose_onnx_artifact,
    sha256_file,
)

FILES = [
    ("BEN2_Base.onnx", "aaa"),
    ("BEN2_Base.pth", "bbb"),
    ("onnx/model.onnx", "ccc"),
    ("onnx/model.onnx_data", "ddd"),
]


def test_prefiere_el_nombre_exacto() -> None:
    artifact = choose_onnx_artifact(FILES, "BEN2_Base.onnx")
    assert artifact.filename == "BEN2_Base.onnx"
    assert artifact.sha256 == "aaa"
    assert artifact.aux == ()


def test_encuentra_el_nombre_dentro_de_una_subcarpeta() -> None:
    artifact = choose_onnx_artifact(FILES, "model.onnx")
    assert artifact.filename == "onnx/model.onnx"


def test_descarga_el_sidecar_de_datos_externos() -> None:
    artifact = choose_onnx_artifact(FILES, "onnx/model.onnx")
    assert artifact.aux == (("onnx/model.onnx_data", "ddd"),)


def test_sin_preferencia_usa_la_ruta_convencional() -> None:
    artifact = choose_onnx_artifact(FILES, None)
    assert artifact.filename == "onnx/model.onnx"


def test_rechaza_un_repo_sin_onnx() -> None:
    with pytest.raises(WeightsError):
        choose_onnx_artifact([("model.pth", "x")], None)


def test_sha256_y_verificacion(tmp_path: Path) -> None:
    path = tmp_path / "model.onnx"
    path.write_bytes(b"stocky")
    digest = hashlib.sha256(b"stocky").hexdigest()
    assert sha256_file(str(path)) == digest
    _verify(str(path), digest)
    with pytest.raises(WeightsError):
        _verify(str(path), "0" * 64)


def test_sibling_sha256_admite_dict_y_objeto() -> None:
    assert _sibling_sha256(SimpleNamespace(lfs={"sha256": "abc"})) == "abc"
    assert _sibling_sha256(SimpleNamespace(lfs=SimpleNamespace(sha256="def"))) == "def"
    assert _sibling_sha256(SimpleNamespace(sha256="ghi")) == "ghi"
    assert _sibling_sha256(SimpleNamespace()) is None
