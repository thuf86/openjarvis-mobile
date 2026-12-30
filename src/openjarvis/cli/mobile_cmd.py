"""``jarvis mobile`` — serve on the local network and pair the phone app."""

from __future__ import annotations

import base64
import ipaddress
import json
import os
import socket
import sys

import click
import psutil
from rich.console import Console

from openjarvis.core.config import get_config_dir, load_config

# WebView origins of the packaged phone app (Capacitor: Android, iOS).
APP_ORIGINS = ("https://localhost", "capacitor://localhost")
PAIRING_PREFIX = "openjarvis-pair:"

# Interfaces a phone can never reach: virtual machines and containers.
_VIRTUAL_INTERFACES = ("docker", "br-", "veth", "virbr", "vmnet", "vbox", "vethernet")


def lan_addresses() -> list[str]:
    """IPv4 addresses a phone may reach, most likely first."""
    primary = ""
    try:
        # No packet is sent: connecting UDP only selects the outgoing route.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("192.0.2.1", 9))
            primary = probe.getsockname()[0]
    except OSError:
        pass

    stats = psutil.net_if_stats()
    found: list[str] = []
    for name, addresses in psutil.net_if_addrs().items():
        if name.lower().startswith(_VIRTUAL_INTERFACES):
            continue
        if name in stats and not stats[name].isup:
            continue
        for address in addresses:
            if address.family != socket.AF_INET:
                continue
            ip = ipaddress.ip_address(address.address)
            if not (ip.is_loopback or ip.is_link_local or ip.is_unspecified):
                found.append(address.address)
    return sorted(dict.fromkeys(found), key=lambda ip: ip != primary)


def configured_api_key() -> str:
    """Key already set for this server, using the same lookup as ``serve``."""
    key = os.environ.get("OPENJARVIS_API_KEY", "")
    if key:
        return key
    try:
        import tomllib

        with open(get_config_dir() / "config.toml", "rb") as handle:
            raw = tomllib.load(handle)
        return str(raw.get("server", {}).get("auth", {}).get("api_key", ""))
    except (FileNotFoundError, ImportError, ValueError):
        return ""


def pairing_key(*, renew: bool = False) -> str:
    """Return the phone's key, creating it once so it survives restarts."""
    from openjarvis.security.file_utils import secure_write_json
    from openjarvis.server.auth_middleware import generate_api_key

    path = get_config_dir() / "mobile.json"
    if not renew:
        try:
            key = json.loads(path.read_text(encoding="utf-8")).get("api_key")
            if isinstance(key, str) and key:
                return key
        except (OSError, ValueError, AttributeError):
            pass
    key = generate_api_key()
    secure_write_json(path, {"api_key": key})
    return key


def pairing_code(urls: list[str], key: str, name: str) -> str:
    """Encode what the app needs; ``connection.ts`` holds the decoder."""
    payload = json.dumps(
        {"v": 1, "urls": urls, "key": key, "name": name},
        separators=(",", ":"),
        ensure_ascii=False,
    )
    encoded = base64.urlsafe_b64encode(payload.encode("utf-8")).decode("ascii")
    return PAIRING_PREFIX + encoded.rstrip("=")


def allowed_origins() -> str:
    """Current origins plus the app's, in ``OPENJARVIS_CORS_ORIGINS`` format."""
    raw = os.environ.get("OPENJARVIS_CORS_ORIGINS", "").strip()
    current = raw.split(",") if raw else list(load_config().server.cors_origins)
    origins = [str(origin).strip() for origin in current if str(origin).strip()]
    return ",".join(dict.fromkeys([*origins, *APP_ORIGINS]))


def _port_is_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        if sys.platform != "win32":
            # Match uvicorn, which can rebind a port left in TIME_WAIT.
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("0.0.0.0", port))
        except OSError:
            return False
    return True


def _print_qr(code: str) -> bool:
    try:
        import segno
    except ImportError:
        return False
    segno.make(code, error="l", micro=False).terminal(out=sys.stdout, compact=True)
    return True


@click.command()
@click.option("--port", default=None, type=int, help="Port number (default: config).")
@click.option("--url", "extra_url", default=None, help="Extra address to offer.")
@click.option("--new-key", is_flag=True, help="Replace the key; unpairs old phones.")
@click.option("--show-only", is_flag=True, help="Print the code without serving.")
@click.pass_context
def mobile(
    ctx: click.Context,
    port: int | None,
    extra_url: str | None,
    new_key: bool,
    show_only: bool,
) -> None:
    """Serve on the local network and show the QR code that pairs the phone app."""
    console = Console()
    port = port or load_config().server.port

    key = configured_api_key()
    if key and new_key:
        raise click.ClickException(
            "A chave vem de OPENJARVIS_API_KEY ou do config.toml; troque-a lá."
        )
    key = key or pairing_key(renew=new_key)

    urls = [f"http://{ip}:{port}" for ip in lan_addresses()]
    if extra_url:
        urls.insert(0, extra_url.rstrip("/"))
    if not urls:
        raise click.ClickException(
            "Nenhuma rede encontrada. Conecte o computador ao Wi-Fi ou ao cabo."
        )
    if not show_only and not _port_is_free(port):
        raise click.ClickException(
            f"A porta {port} já está em uso. Feche o OpenJarvis que estiver aberto "
            "ou use outra porta, por exemplo: jarvis mobile --port 8010"
        )

    code = pairing_code(urls, key, socket.gethostname())
    console.print("\n[bold]Conectar o celular[/bold]\n")
    if _print_qr(code):
        console.print("\nNo app, toque em [bold]Ler QR code[/bold] e aponte para cá.")
        console.print("Se a câmera não ler, copie e cole este código no app:\n")
    else:
        console.print("No app, toque em [bold]Colar código[/bold] e use:\n")
    click.echo(code)
    console.print(f"\nEndereços oferecidos: {', '.join(urls)}")
    console.print(
        "[yellow]O código contém a chave de acesso. Não compartilhe.[/yellow]\n"
        "O celular precisa estar na mesma rede. Se o Windows perguntar sobre o "
        "firewall, permita em redes privadas.\n"
    )
    if show_only:
        return

    from openjarvis.cli.serve import serve

    os.environ["OPENJARVIS_API_KEY"] = key
    os.environ["OPENJARVIS_CORS_ORIGINS"] = allowed_origins()
    ctx.invoke(serve, host="0.0.0.0", port=port)


__all__ = ["mobile"]
