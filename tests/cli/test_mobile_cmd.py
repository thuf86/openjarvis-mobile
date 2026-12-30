"""Tests for ``jarvis mobile``."""

from __future__ import annotations

import base64
import json
from types import SimpleNamespace

import pytest
from click.testing import CliRunner

from openjarvis.cli import mobile_cmd


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setattr(mobile_cmd, "get_config_dir", lambda: tmp_path)
    monkeypatch.delenv("OPENJARVIS_API_KEY", raising=False)
    monkeypatch.delenv("OPENJARVIS_CORS_ORIGINS", raising=False)
    monkeypatch.setattr(mobile_cmd, "lan_addresses", lambda: ["192.168.0.10"])
    return tmp_path


def _serve_command():
    # ``openjarvis.cli.serve`` names both the module and the command.
    import importlib

    return importlib.import_module("openjarvis.cli.serve").serve


def _decode(code: str) -> dict:
    assert code.startswith(mobile_cmd.PAIRING_PREFIX)
    raw = code[len(mobile_cmd.PAIRING_PREFIX) :]
    return json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))


def _code(output: str) -> str:
    return next(
        line for line in output.splitlines() if line.startswith("openjarvis-pair:")
    )


def test_code_round_trips_non_ascii_names():
    code = mobile_cmd.pairing_code(["http://10.0.0.2:8000"], "k", "Área de João")
    assert "=" not in code
    assert _decode(code) == {
        "v": 1,
        "urls": ["http://10.0.0.2:8000"],
        "key": "k",
        "name": "Área de João",
    }


def test_key_survives_restarts_until_renewed(home):
    first = mobile_cmd.pairing_key()
    assert first.startswith("oj_sk_")
    assert mobile_cmd.pairing_key() == first
    assert mobile_cmd.pairing_key(renew=True) != first


def test_damaged_key_file_is_replaced(home):
    (home / "mobile.json").write_text("[]")
    assert mobile_cmd.pairing_key().startswith("oj_sk_")


def test_show_only_prints_a_code_and_never_serves(home, monkeypatch):
    def unexpected(*args, **kwargs):
        raise AssertionError("must not serve")

    monkeypatch.setattr(_serve_command(), "callback", unexpected)
    result = CliRunner().invoke(mobile_cmd.mobile, ["--show-only", "--port", "8123"])
    assert result.exit_code == 0, result.output
    assert _decode(_code(result.output))["urls"] == ["http://192.168.0.10:8123"]


def test_serves_with_the_paired_key_and_app_origin(home, monkeypatch):
    seen = {}

    def fake_serve(**kwargs):
        import os

        seen.update(kwargs)
        seen["key"] = os.environ["OPENJARVIS_API_KEY"]
        seen["origins"] = os.environ["OPENJARVIS_CORS_ORIGINS"].split(",")

    monkeypatch.setenv("OPENJARVIS_API_KEY", "")
    monkeypatch.setenv("OPENJARVIS_CORS_ORIGINS", "https://my.site")
    monkeypatch.setattr(_serve_command(), "callback", fake_serve)
    monkeypatch.setattr(mobile_cmd, "_port_is_free", lambda port: True)
    result = CliRunner().invoke(mobile_cmd.mobile, ["--port", "8123"])
    assert result.exit_code == 0, result.output
    assert (seen["host"], seen["port"]) == ("0.0.0.0", 8123)
    assert seen["key"] == _decode(_code(result.output))["key"]
    assert seen["origins"] == [
        "https://my.site",
        "https://localhost",
        "capacitor://localhost",
    ]


def test_existing_server_key_is_reused(home, monkeypatch):
    monkeypatch.setenv("OPENJARVIS_API_KEY", "mine")
    result = CliRunner().invoke(mobile_cmd.mobile, ["--show-only"])
    assert _decode(_code(result.output))["key"] == "mine"
    assert not (home / "mobile.json").exists()
    assert CliRunner().invoke(mobile_cmd.mobile, ["--new-key"]).exit_code != 0


def test_busy_port_is_explained(home, monkeypatch):
    monkeypatch.setattr(mobile_cmd, "_port_is_free", lambda port: False)
    result = CliRunner().invoke(mobile_cmd.mobile, ["--port", "8123"])
    assert result.exit_code == 1
    assert "8123" in result.output


def test_virtual_and_down_interfaces_are_skipped(monkeypatch):
    import socket

    def address(ip):
        return [SimpleNamespace(family=socket.AF_INET, address=ip)]

    monkeypatch.setattr(
        mobile_cmd.psutil,
        "net_if_addrs",
        lambda: {
            "lo": address("127.0.0.1"),
            "docker0": address("172.17.0.1"),
            "eth1": address("10.9.9.9"),
            "tailscale0": address("100.64.0.3"),
            "wlan0": address("192.168.0.10"),
            "zero": address("169.254.1.1"),
        },
    )
    monkeypatch.setattr(
        mobile_cmd.psutil,
        "net_if_stats",
        lambda: {"eth1": SimpleNamespace(isup=False)},
    )
    assert set(mobile_cmd.lan_addresses()) == {"100.64.0.3", "192.168.0.10"}
