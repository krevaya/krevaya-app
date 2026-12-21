import io

import httpx
import pytest
from PIL import Image
from python_multipart.multipart import parse_options_header
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import Response
from starlette.routing import Route

from app import outbound, ratelimit
from app.config import get_settings

PNG = ("poster.png", b"\x89PNG one", "image/png")


class Receiver:
    """Stands in for the tool on the other end and remembers what it was sent."""

    def __init__(self):
        self.status = 200
        self.headers: dict[str, str] = {}
        self.form: dict[str, str] = {}
        self.files: dict[str, tuple[str, str, bytes]] = {}
        self.connected_to = ""
        self.calls = 0

    async def handle(self, request: Request) -> Response:
        self.calls += 1
        self.headers = dict(request.headers)
        self.connected_to = request.scope["server"][0]
        assert parse_options_header(request.headers["content-type"])[0] == b"multipart/form-data"
        form = await request.form()
        self.form = {k: v for k, v in form.items() if isinstance(v, str)}
        uploads = {k: v for k, v in form.items() if not isinstance(v, str)}
        self.files = {k: (v.filename, v.content_type, await v.read()) for k, v in uploads.items()}
        return Response("internal details", self.status, headers={"location": "https://elsewhere.example/"})


@pytest.fixture
def dns(monkeypatch):
    names = {"hooks.example.com": ["93.184.216.34"], "n8n": ["172.18.0.5"], "sneaky.example.com": ["10.0.0.7"],
             "mixed.example.com": ["93.184.216.34", "127.0.0.1"]}

    async def lookup(host, port):
        if host not in names:
            raise outbound.OutboundError(f"Couldn't find {host}. Check the address for typos.")
        return names[host]

    monkeypatch.setattr(outbound, "_lookup", lookup)
    return names


@pytest.fixture
def receiver(monkeypatch, dns):
    ratelimit._counts.clear()
    monkeypatch.setattr(get_settings(), "webhooks", True)
    r = Receiver()
    app = Starlette(routes=[Route("/{path:path}", r.handle, methods=["POST"])])
    monkeypatch.setattr(outbound, "_transport", lambda: httpx.ASGITransport(app=app))
    return r


@pytest.fixture
async def hook(user, receiver):
    r = await user.post("/api/webhooks", json={"name": "Scheduler", "url": "https://hooks.example.com/in?k=1"})
    assert r.status_code == 200, r.text
    return r.json()


async def _send(client, hook, design, files=(PNG,), **data):
    return await client.post(f"/api/webhooks/{hook['id']}/send", data={"design_id": design["id"], **data},
                             files=[("files", f) for f in files])


async def test_off_by_default(user):
    assert (await user.get("/api/webhooks")).json() == {"enabled": False, "webhooks": []}
    r = await user.post("/api/webhooks", json={"name": "x", "url": "https://hooks.example.com/"})
    assert r.status_code == 403 and "WEBHOOKS" in r.json()["detail"]


async def test_send(user, design, hook, receiver):
    second = ("poster-2.png", b"\x89PNG two", "image/png")
    r = await _send(user, hook, design, (PNG, second), caption="Fresh today ☕\nCome by")
    assert r.status_code == 200, r.text

    assert receiver.headers["authorization"] == f"Bearer {hook['secret']}"
    # the connection goes to the address that was checked, under the original name
    assert receiver.connected_to == "93.184.216.34"
    assert receiver.headers["host"] == "hooks.example.com"
    sent_at = receiver.form.pop("sent_at")
    assert sent_at.endswith("+00:00")
    assert receiver.form == {
        "event": "design.sent", "title": "Poster", "caption": "Fresh today ☕\nCome by", "design_id": design["id"],
        "design_url": f"http://testserver/design/{design['id']}", "file_count": "2",
    }
    assert receiver.files == {"file_1": ("poster.png", "image/png", b"\x89PNG one"),
                              "file_2": ("poster-2.png", "image/png", b"\x89PNG two")}
    assert (await user.get("/api/webhooks")).json()["webhooks"][0]["last_used_at"]


async def test_address_stays_out_of_the_log(user, design, hook, caplog):
    assert (await _send(user, hook, design)).status_code == 200
    assert "k=1" not in caplog.text


async def test_test_event(user, hook, receiver):
    assert (await user.post(f"/api/webhooks/{hook['id']}/test")).status_code == 200
    assert receiver.form["event"] == "test" and receiver.form["file_count"] == "1"
    assert Image.open(io.BytesIO(receiver.files["file_1"][2])).size == (1080, 1080)


async def test_secret_is_shown_once(user, hook):
    assert hook["secret"].startswith("kw_")
    listed = (await user.get("/api/webhooks")).json()
    assert listed["enabled"] and [w["name"] for w in listed["webhooks"]] == ["Scheduler"]
    assert hook["secret"] not in str(listed)


@pytest.mark.parametrize("status", [301, 404, 500])
async def test_refusals_are_reported(user, design, hook, receiver, status):
    receiver.status = status
    r = await _send(user, hook, design)
    assert r.status_code == 502 and str(status) in r.json()["detail"]
    # one try, redirects aren't followed, and the reply's body stays private
    assert receiver.calls == 1 and "internal details" not in r.text
    assert (await user.get("/api/webhooks")).json()["webhooks"][0]["last_used_at"] is None


async def test_only_your_own(make_user, user, design, hook, receiver):
    other = await make_user("Bo")
    assert (await other.get("/api/webhooks")).json()["webhooks"] == []
    assert (await _send(other, hook, design)).status_code == 404
    assert (await other.post(f"/api/webhooks/{hook['id']}/test")).status_code == 404
    assert (await other.delete(f"/api/webhooks/{hook['id']}")).status_code == 404
    # and a webhook of your own doesn't get you someone else's design
    mine = (await other.post("/api/webhooks", json={"name": "Mine", "url": "https://hooks.example.com/"})).json()
    assert (await _send(other, mine, design)).status_code == 404
    assert receiver.calls == 0

    assert (await user.delete(f"/api/webhooks/{hook['id']}")).status_code == 200
    assert (await _send(user, hook, design)).status_code == 404


async def test_api_tokens_can_send_but_not_add(user, anon, design, hook, receiver):
    token = (await user.post("/api/tokens", json={"name": "script"})).json()["token"]
    anon.headers["authorization"] = f"Bearer {token}"
    r = await anon.post("/api/webhooks", json={"name": "x", "url": "https://hooks.example.com/"})
    assert r.status_code == 403
    assert (await _send(anon, hook, design)).status_code == 200 and receiver.calls == 1


async def test_file_limits(user, design, hook, receiver, monkeypatch):
    r = await _send(user, hook, design, [("page.html", b"<script>", "text/html")])
    assert r.status_code == 400
    assert (await _send(user, hook, design, [PNG] * 51)).status_code == 400
    monkeypatch.setattr(get_settings(), "upload_limit_mb", 1)
    big = ("big.mp4", b"0" * 600_000, "video/mp4")
    assert (await _send(user, hook, design, [big])).status_code == 200
    assert (await _send(user, hook, design, [big, big])).status_code == 413
    assert receiver.calls == 1


@pytest.mark.parametrize("url", [
    "http://hooks.example.com/",         # public addresses need https
    "https://sneaky.example.com/",       # a public name for a private address
    "https://mixed.example.com/",        # one good address doesn't excuse the other
    "http://n8n:5678/webhook/x",         # private, not listed
    "https://user:pw@hooks.example.com/",
    "https://[::1/",
    "ftp://hooks.example.com/", "hooks.example.com", "https://", "https://nowhere.example.com/",
])
async def test_refused_addresses(user, receiver, url):
    r = await user.post("/api/webhooks", json={"name": "x", "url": url})
    assert r.status_code == 400, r.text


async def test_private_hosts_an_admin_listed(user, design, receiver, monkeypatch):
    monkeypatch.setattr(get_settings(), "webhook_private_hosts", "other, N8N:5678")
    r = await user.post("/api/webhooks", json={"name": "n8n", "url": "http://n8n:5678/webhook/x"})
    assert r.status_code == 200, r.text
    assert (await _send(user, r.json(), design)).status_code == 200
    assert receiver.connected_to == "172.18.0.5" and receiver.headers["host"] == "n8n:5678"
    # a listed port doesn't open the host's other ports
    assert (await user.post("/api/webhooks", json={"name": "x", "url": "http://n8n:6379/"})).status_code == 400

    # taking the host off the list stops webhooks that already exist
    monkeypatch.setattr(get_settings(), "webhook_private_hosts", "")
    assert (await _send(user, r.json(), design)).status_code == 502
    assert receiver.calls == 1


async def test_address_is_checked_again_when_sending(user, design, hook, receiver, dns):
    dns["hooks.example.com"] = ["169.254.169.254"]
    r = await _send(user, hook, design)
    assert r.status_code == 502 and "private address" in r.json()["detail"]
    assert receiver.calls == 0


@pytest.mark.parametrize("ip,public", [
    ("93.184.216.34", True), ("2606:4700::1111", True), ("10.1.2.3", False), ("127.0.0.1", False),
    ("169.254.169.254", False), ("100.64.0.1", False), ("0.0.0.0", False), ("224.0.0.1", False),
    ("::1", False), ("fd00::1", False), ("fe80::1", False), ("::ffff:10.0.0.1", False),
])
def test_is_public(ip, public):
    assert outbound.is_public(ip) is public


@pytest.mark.parametrize("error,message", [
    (httpx.ConnectError("refused"), "Couldn't connect"),
    (httpx.ConnectTimeout("slow"), "Couldn't connect"),
    # past this point the other end may have the files, so the message says so
    (httpx.ReadTimeout("slow"), "may still have received"),
    (httpx.RemoteProtocolError("gone"), "may still have received"),
])
async def test_says_whether_the_files_may_have_arrived(monkeypatch, dns, error, message):
    def handler(request):
        raise error

    monkeypatch.setattr(outbound, "_transport", lambda: httpx.MockTransport(handler))
    with pytest.raises(outbound.OutboundError, match=message):
        await outbound.post_form("https://hooks.example.com/", headers={}, data={}, files={"file_1": b"x"})


async def test_tries_the_next_address(monkeypatch, dns):
    dns["hooks.example.com"] = ["2606:4700::1111", "93.184.216.34"]
    tried = []

    def handler(request):
        tried.append(request.url.host)
        if ":" in request.url.host:
            raise httpx.ConnectError("no route")
        return httpx.Response(204)

    monkeypatch.setattr(outbound, "_transport", lambda: httpx.MockTransport(handler))
    files = {"file_1": ("a.png", io.BytesIO(b"abc"), "image/png")}
    assert await outbound.post_form("https://hooks.example.com/", headers={}, data={"a": "b"}, files=files) == 204
    assert tried == ["2606:4700::1111", "93.184.216.34"]
