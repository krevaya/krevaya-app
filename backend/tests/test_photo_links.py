import io
import socket
from types import SimpleNamespace

import httpx
import pytest
from PIL import Image

from app import outbound
from app.config import get_settings
from tests.test_copies import source  # noqa: F401


def _png() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (40, 30), "red").save(out, "PNG")
    return out.getvalue()


@pytest.fixture
def web(monkeypatch):
    """A fake internet: `dns` maps names to addresses, `replies` maps names to responses."""
    monkeypatch.setattr(get_settings(), "remote_images", True)

    web = SimpleNamespace(
        dns={"photos.example.com": ["93.184.216.34"], "down.example.com": ["93.184.216.35"],
             "vpn.example.com": ["100.64.0.1"], "lan.example.com": ["10.0.0.7"]},
        replies={"photos.example.com": httpx.Response(200, content=_png(), headers={"content-type": "image/png"})},
        lookups=[], requests=[],
    )

    def getaddrinfo(host, port, *args, **kwargs):
        web.lookups.append(host)
        if host not in web.dns:
            raise socket.gaierror
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port)) for ip in web.dns[host]]

    def handler(request):
        web.requests.append(request)
        reply = web.replies.get(request.headers["host"])
        if reply is None:
            raise httpx.ConnectError("unreachable")
        return reply

    monkeypatch.setattr(socket, "getaddrinfo", getaddrinfo)
    monkeypatch.setattr(outbound, "_transport", lambda: httpx.MockTransport(handler))
    return web


async def _add(user, url):
    return await user.post("/api/assets/from-url", json={"url": url})


async def test_add_from_link(user, web):
    r = await _add(user, "https://photos.example.com/2026/cat.png?w=40")
    assert r.status_code == 200, r.text
    assert (r.json()["filename"], r.json()["width"], r.json()["height"]) == ("cat.png", 40, 30)
    # looked up once, and the connection goes to the address that was checked
    assert web.lookups == ["photos.example.com"]
    [request] = web.requests
    assert str(request.url) == "https://93.184.216.34/2026/cat.png?w=40"
    assert request.extensions["sni_hostname"] == "photos.example.com"


@pytest.mark.parametrize("url", [
    "http://photos.example.com/a.png", "https://lan.example.com/a.png", "https://vpn.example.com/a.png",
    "https://nowhere.example.com/a.png", "https://down.example.com/a.png", "https://[::1/", "a.png",
])
async def test_refused_links(user, web, monkeypatch, url):
    # hosts listed for webhooks stay out of reach here
    monkeypatch.setattr(get_settings(), "webhook_private_hosts", "lan.example.com, vpn.example.com, photos.example.com")
    r = await _add(user, url)
    assert r.status_code == 400, r.text
    assert "WEBHOOK" not in r.text
    assert all(q.url.host == "93.184.216.35" for q in web.requests)


async def test_redirects_and_big_files(user, web, monkeypatch):
    web.replies["photos.example.com"] = httpx.Response(302, headers={"location": "https://lan.example.com/"})
    r = await _add(user, "https://photos.example.com/a.png")
    assert r.status_code == 400 and "302" in r.json()["detail"] and len(web.requests) == 1
    monkeypatch.setattr(get_settings(), "upload_limit_mb", 1)
    web.replies["photos.example.com"] = httpx.Response(200, content=b"0" * 1_100_000)
    assert (await _add(user, "https://photos.example.com/a.png")).status_code == 413


async def test_one_bad_link_leaves_the_other_copies_alone(user, source, web):  # noqa: F811
    rows = [{"photo": f"https://{h}.example.com/a.png"} for h in ("photos", "down", "vpn")] + [{"name": "Ada"}]
    r = await user.post(f"/api/designs/{source['id']}/copies", json={"rows": rows})
    assert r.status_code == 200, r.text
    assert len(r.json()["made"]) == 2
    assert [(f["row"], f["reason"].split(": ")[-1]) for f in r.json()["failed"]] == [
        (1, "Couldn't connect to down.example.com"), (2, "vpn.example.com is a private address."),
    ]
