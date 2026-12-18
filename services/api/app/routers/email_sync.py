"""Email Pipeline Sync endpoints: Inbound webhook, manual sync, 1-click confirm/undo, IMAP config."""
import asyncio
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.crypto import constant_time_equals, encrypt_secret
from app.core.database import get_db
from app.core.security import get_current_user, require_candidate_or_admin
from app.email_sync.parser import fetch_recent_imap_messages, process_inbound_email
from app.models.auth import User, UserEmailConfig
from app.models.pipeline import Application, ApplicationEvent, InboundEmailLog
from app.routers.applications import recompute_company_responsiveness
from app.schemas.crm import (
    ImapConfigUpsertRequest,
    InboundEmailIngestRequest,
    InboundEmailLogOut,
)

router = APIRouter(prefix="/api/v1/email-sync", tags=["email-sync"])


@router.get("/logs", response_model=list[InboundEmailLogOut])
async def list_email_logs(
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> list[InboundEmailLogOut]:
    rows = (
        await db.execute(
            select(InboundEmailLog)
            .where(InboundEmailLog.user_id == user.id)
            .order_by(InboundEmailLog.created_at.desc())
            .limit(50)
        )
    ).scalars().all()
    return [InboundEmailLogOut.model_validate(r) for r in rows]


@router.post("/inbound", response_model=InboundEmailLogOut, status_code=status.HTTP_201_CREATED)
async def ingest_inbound_email_for_user(
    payload: InboundEmailIngestRequest,
    prefer_llm: bool = Query(default=False),
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> InboundEmailLogOut:
    log = await process_inbound_email(
        db,
        user_id=user.id,
        sender_email=payload.sender_email,
        sender_name=payload.sender_name,
        subject=payload.subject,
        body_text=payload.body_text,
        prefer_llm=prefer_llm,
    )
    return InboundEmailLogOut.model_validate(log)


@router.post("/webhook", response_model=InboundEmailLogOut, status_code=status.HTTP_201_CREATED)
async def inbound_webhook(
    payload: InboundEmailIngestRequest,
    x_inbound_secret: str = Header(default=""),
    db: AsyncSession = Depends(get_db),
) -> InboundEmailLogOut:
    expected = get_settings().inbound_webhook_secret
    if not x_inbound_secret or not constant_time_equals(x_inbound_secret, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid inbound webhook secret")
    if not payload.recipient_alias:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="recipient_alias required")
    user = (
        await db.execute(
            select(User).where(User.inbound_track_alias == payload.recipient_alias.strip().lower())
        )
    ).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown tracking alias")
    log = await process_inbound_email(
        db,
        user_id=user.id,
        sender_email=payload.sender_email,
        sender_name=payload.sender_name,
        subject=payload.subject,
        body_text=payload.body_text,
    )
    return InboundEmailLogOut.model_validate(log)


@router.post("/logs/{log_id}/confirm", response_model=InboundEmailLogOut)
async def confirm_email_stage(
    log_id: UUID,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> InboundEmailLogOut:
    log = (
        await db.execute(
            select(InboundEmailLog).where(
                InboundEmailLog.id == log_id, InboundEmailLog.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not log or not log.application_id or not log.detected_stage:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Confirmable email log not found")
    app_rec = await db.get(Application, log.application_id)
    if not app_rec or app_rec.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")

    prev = app_rec.stage
    app_rec.stage = log.detected_stage
    if log.detected_stage in ("assessment", "interview", "offer", "rejected") and app_rec.applied_at and not app_rec.first_response_at:
        app_rec.first_response_at = datetime.now(UTC)
        await recompute_company_responsiveness(db, app_rec.company_id)

    log.previous_stage = prev
    log.applied_automatically = True
    db.add(
        ApplicationEvent(
            application_id=app_rec.id,
            from_stage=prev,
            to_stage=log.detected_stage,
            trigger="email_sync",
            metadata_json={"confirmed_email_log_id": str(log.id)},
        )
    )
    await db.commit()
    await db.refresh(log)
    return InboundEmailLogOut.model_validate(log)


@router.post("/logs/{log_id}/undo", response_model=InboundEmailLogOut)
async def undo_email_stage(
    log_id: UUID,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> InboundEmailLogOut:
    log = (
        await db.execute(
            select(InboundEmailLog).where(
                InboundEmailLog.id == log_id, InboundEmailLog.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not log or not log.application_id or not log.previous_stage:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Undoable email sync event not found")
    app_rec = await db.get(Application, log.application_id)
    if not app_rec or app_rec.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")

    current_stage = app_rec.stage
    app_rec.stage = log.previous_stage
    log.undone_at = datetime.now(UTC)
    db.add(
        ApplicationEvent(
            application_id=app_rec.id,
            from_stage=current_stage,
            to_stage=log.previous_stage,
            trigger="manual",
            metadata_json={"undo_email_log_id": str(log.id)},
        )
    )
    await db.commit()
    await db.refresh(log)
    return InboundEmailLogOut.model_validate(log)


@router.get("/imap-config")
async def get_imap_config(
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    cfg = (
        await db.execute(select(UserEmailConfig).where(UserEmailConfig.user_id == user.id))
    ).scalar_one_or_none()
    if not cfg:
        return {"enabled": False, "imap_host": None, "imap_port": 993, "imap_username": None, "mailbox_folder": "INBOX", "has_password": False}
    return {
        "enabled": cfg.enabled,
        "imap_host": cfg.imap_host,
        "imap_port": cfg.imap_port,
        "imap_username": cfg.imap_username,
        "mailbox_folder": cfg.mailbox_folder,
        "has_password": bool(cfg.encrypted_imap_password),
        "last_synced_at": cfg.last_synced_at,
    }


@router.put("/imap-config")
async def upsert_imap_config(
    payload: ImapConfigUpsertRequest,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    cfg = (
        await db.execute(select(UserEmailConfig).where(UserEmailConfig.user_id == user.id))
    ).scalar_one_or_none()
    if not cfg:
        cfg = UserEmailConfig(user_id=user.id)
        db.add(cfg)
    cfg.imap_host = payload.imap_host.strip()
    cfg.imap_port = payload.imap_port
    cfg.imap_username = payload.imap_username.strip()
    if payload.imap_password:
        cfg.encrypted_imap_password = encrypt_secret(payload.imap_password)
    cfg.mailbox_folder = payload.mailbox_folder.strip() or "INBOX"
    cfg.enabled = payload.enabled
    await db.commit()
    return {"status": "saved", "enabled": cfg.enabled}


@router.post("/imap-sync")
async def trigger_imap_sync(
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    cfg = (
        await db.execute(select(UserEmailConfig).where(UserEmailConfig.user_id == user.id))
    ).scalar_one_or_none()
    if not cfg or not cfg.enabled:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="IMAP sync is not enabled")
    messages = await asyncio.to_thread(fetch_recent_imap_messages, cfg, 10)
    processed = 0
    for msg in messages:
        await process_inbound_email(
            db,
            user_id=user.id,
            sender_email=msg["sender_email"],
            subject=msg["subject"],
            body_text=msg["body_text"],
        )
        processed += 1
    cfg.last_synced_at = datetime.now(UTC)
    await db.commit()
    return {"processed": processed}
