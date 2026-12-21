"""Send finished files to an address the person chose: an automation tool, a scheduler, a script.

The browser renders the files, posts them here, and the server passes them on. There's no
queue and nothing is retried or stored: whoever pressed Send sees how it went.
Off unless WEBHOOKS=true.
"""

import io
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from PIL import Image
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .. import outbound
from ..access import load_design
from ..config import get_settings
from ..db import get_db
from ..deps import current_user
from ..models import User, Webhook
from ..ratelimit import enforce
from ..security import new_token

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])
settings = get_settings()

MAX_WEBHOOKS = 20
MAX_FILES = 50
# what the Download dialog can make
FILE_TYPES = {"image/png", "image/jpeg", "image/svg+xml", "image/gif", "application/pdf", "video/mp4", "video/webm"}


class WebhookIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    url: str = Field(min_length=1, max_length=2000)


def webhook_out(w: Webhook) -> dict:
    return {
        "id": w.id,
        "name": w.name,
        "url": w.url,
        "created_at": w.created_at.isoformat(),
        "last_used_at": w.last_used_at.isoformat() if w.last_used_at else None,
    }


def _switched_on() -> None:
    if not settings.webhooks:
        raise HTTPException(403, "Webhooks are off here. An admin can turn them on with WEBHOOKS.")


async def _mine(db: AsyncSession, webhook_id: str, user: User) -> Webhook:
    w = await db.get(Webhook, webhook_id)
    if w is None or w.user_id != user.id:
        raise HTTPException(404, "Webhook not found")
    return w


async def _deliver(db: AsyncSession, w: Webhook, data: dict[str, str], files: list[tuple]) -> dict:
    # hand the connection back to the pool; a big video can take a minute to pass on
    await db.commit()
    try:
        status = await outbound.post_form(
            w.url,
            headers={"authorization": f"Bearer {w.secret}"},
            data={**data, "file_count": str(len(files)), "sent_at": datetime.now(UTC).isoformat()},
            # a name each, since tools disagree on what to do with a repeated field
            files={f"file_{i}": f for i, f in enumerate(files, 1)},
        )
    except outbound.OutboundError as e:
        raise HTTPException(502, str(e)) from e
    if 300 <= status < 400:
        raise HTTPException(502, f"{w.name} answered with a redirect ({status}). Use the address it points to.")
    if not 200 <= status < 300:
        raise HTTPException(502, f"{w.name} answered with an error ({status})")
    # an UPDATE rather than an attribute, in case it was deleted while we were sending
    await db.execute(update(Webhook).where(Webhook.id == w.id).values(last_used_at=datetime.now(UTC)))
    await db.commit()
    return {"ok": True}


@router.get("")
async def list_webhooks(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    if not settings.webhooks:
        return {"enabled": False, "webhooks": []}
    rows = (await db.execute(
        select(Webhook).where(Webhook.user_id == user.id).order_by(Webhook.created_at.desc())
    )).scalars().all()
    return {"enabled": True, "webhooks": [webhook_out(w) for w in rows]}


@router.post("", dependencies=[Depends(_switched_on)])
async def create_webhook(body: WebhookIn, request: Request, user: User = Depends(current_user),
                         db: AsyncSession = Depends(get_db)):
    # a leaked token shouldn't be able to point the server somewhere new
    if getattr(request.state, "api_token", False):
        raise HTTPException(403, "Add webhooks from your account settings")
    await enforce(f"webhook:{user.id}", settings.rate_limit_webhooks)
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Give the webhook a name")
    count = (await db.execute(select(func.count(Webhook.id)).where(Webhook.user_id == user.id))).scalar_one()
    if count >= MAX_WEBHOOKS:
        raise HTTPException(400, "You have too many webhooks. Delete one you don't use first.")
    try:
        url, _ = await outbound.check(body.url, webhook=True)
    except outbound.OutboundError as e:
        raise HTTPException(400, str(e)) from e
    w = Webhook(user_id=user.id, name=name, url=str(url), secret="kw_" + new_token(32))
    db.add(w)
    await db.commit()
    # the only time the secret is ever shown
    return {**webhook_out(w), "secret": w.secret}


@router.delete("/{webhook_id}")
async def delete_webhook(webhook_id: str, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    await db.delete(await _mine(db, webhook_id, user))
    await db.commit()
    return {"ok": True}


@router.post("/{webhook_id}/test", dependencies=[Depends(_switched_on)])
async def test_webhook(webhook_id: str, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """The same fields as a real send with a plain square, so the other end can be set up."""
    w = await _mine(db, webhook_id, user)
    await enforce(f"webhook:{user.id}", settings.rate_limit_webhooks)
    square = io.BytesIO()
    Image.new("RGB", (1080, 1080), "#612bd3").save(square, "PNG")
    data = {"event": "test", "title": f"Test from {settings.site_name}", "caption": "The webhook works.",
            "design_id": "", "design_url": settings.site_url.rstrip("/")}
    return await _deliver(db, w, data, [("test.png", square.getvalue(), "image/png")])


@router.post("/{webhook_id}/send", dependencies=[Depends(_switched_on)])
async def send(webhook_id: str, request: Request, design_id: str = Form(max_length=32),
               caption: str = Form("", max_length=10_000), files: list[UploadFile] = File(),
               user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    w = await _mine(db, webhook_id, user)
    design, _ = await load_design(db, design_id, user, request, "view")
    await enforce(f"webhook:{user.id}", settings.rate_limit_webhooks)
    if len(files) > MAX_FILES:
        raise HTTPException(400, f"Send up to {MAX_FILES} files at a time")
    if sum(f.size or 0 for f in files) > settings.upload_limit_mb * 1024 * 1024:
        raise HTTPException(413, f"Files sent together can be up to {settings.upload_limit_mb} MB")
    parts = []
    for f in files:
        mime = (f.content_type or "").split(";")[0].strip()
        if mime not in FILE_TYPES:
            raise HTTPException(400, "Send PNG, JPG, SVG, GIF, PDF, MP4 or WebM files")
        parts.append(((f.filename or "design")[:255], f.file, mime))
    data = {"event": "design.sent", "title": design.title, "caption": caption, "design_id": design.id,
            "design_url": f"{settings.site_url.rstrip('/')}/design/{design.id}"}
    return await _deliver(db, w, data, parts)
