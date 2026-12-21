"""POSTs to addresses that people type in, such as webhooks.

Anyone with an account can add one, so the server mustn't become a way to reach things
only it can see. Public addresses have to use https. Private ones (a container next door,
a box on the LAN) work only when an admin lists the host in WEBHOOK_PRIVATE_HOSTS.

The name is looked up once, checked, and the connection goes to that same address, so a
DNS answer that changes in between can't redirect it. Redirects aren't followed.
"""

import asyncio
import ipaddress
import logging
import socket

import httpx

from .config import get_settings

log = logging.getLogger(__name__)

CONNECT_TIMEOUT = 10
REPLY_TIMEOUT = 30
# the whole exchange, upload included; nginx gives up on /api after 120 seconds
DEADLINE = 90


class OutboundError(Exception):
    """The message is meant for the person who asked for the request."""


def _transport() -> httpx.AsyncBaseTransport:
    # An explicit transport also keeps httpx from picking up HTTP_PROXY, which would make
    # the lookup below pointless. SSL_CERT_FILE still works for a private CA.
    return httpx.AsyncHTTPTransport()


def is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    ip = getattr(ip, "ipv4_mapped", None) or ip
    return ip.is_global and not ip.is_multicast


async def _lookup(host: str, port: int) -> list[str]:
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as e:
        raise OutboundError(f"Couldn't find {host}. Check the address for typos.") from e
    return list(dict.fromkeys(info[4][0] for info in infos))


async def check(address: str) -> tuple[httpx.URL, list[str]]:
    """The parsed URL and the addresses it's fine to connect to. Raises OutboundError otherwise."""
    try:
        url = httpx.URL(address.strip())
    except httpx.InvalidURL as e:
        raise OutboundError("That address doesn't look right") from e
    if url.scheme not in ("http", "https") or not url.host:
        raise OutboundError("Use a full address that starts with https://")
    if url.userinfo:
        raise OutboundError("Leave the username and password out of the address")
    host = url.raw_host.decode("ascii").lower()
    port = url.port or (443 if url.scheme == "https" else 80)
    trusted = get_settings().private_hosts
    if host in trusted or f"{host}:{port}" in trusted:
        return url, await _lookup(host, port)
    if url.scheme != "https":
        raise OutboundError("Use an https address")
    ips = await _lookup(host, port)
    if not all(is_public(ip) for ip in ips):
        raise OutboundError(f"{host} is a private address. An admin can allow it with WEBHOOK_PRIVATE_HOSTS.")
    return url, ips


async def post_form(address: str, *, headers: dict[str, str], data: dict[str, str], files: dict) -> int:
    """POST a multipart form and return the status code. The reply's body is never read."""
    url, ips = await check(address)
    headers = {**headers, "host": url.netloc.decode("ascii"), "user-agent": "krevaya-app"}
    # the certificate has to match the name, not the address we connect to
    extensions = {"sni_hostname": url.raw_host.decode("ascii")}
    timeout = httpx.Timeout(REPLY_TIMEOUT, connect=CONNECT_TIMEOUT)
    try:
        async with asyncio.timeout(DEADLINE), httpx.AsyncClient(transport=_transport(), timeout=timeout) as client:
            for i, ip in enumerate(ips):
                try:
                    async with client.stream("POST", url.copy_with(host=ip), headers=headers, data=data, files=files,
                                             extensions=extensions) as r:
                        return r.status_code
                except (httpx.ConnectError, httpx.ConnectTimeout):
                    # nothing was sent yet, so the next address (IPv4 after IPv6, say) is safe to try
                    if i == len(ips) - 1:
                        raise
    except (TimeoutError, httpx.ReadTimeout, httpx.WriteTimeout) as e:
        raise OutboundError(f"{url.host} took too long to answer. It may still have received the files.") from e
    except httpx.HTTPError as e:
        log.info("request to %s failed: %r", url.host, e)
        if "CERTIFICATE_VERIFY_FAILED" in str(e):
            raise OutboundError(f"{url.host} has a certificate this server doesn't trust") from e
        if not isinstance(e, (httpx.ConnectError, httpx.ConnectTimeout)):
            raise OutboundError(f"{url.host} hung up early. It may still have received the files.") from e
        raise OutboundError(f"Couldn't connect to {url.host}") from e
    raise OutboundError(f"Couldn't connect to {url.host}")
