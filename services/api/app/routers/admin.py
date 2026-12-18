"""Admin-only endpoints to mint, list, and revoke expiring invite codes."""
from datetime import UTC, datetime, timedelta
import secrets
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import sha256_hex
from app.core.database import get_db
from app.core.security import require_admin
from app.models.auth import AccessCode, User
from app.schemas.auth import AccessCodeCreatedResponse, AccessCodeCreateRequest, AccessCodeOut

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


def _code_status(ac: AccessCode, now: datetime) -> str:
    if ac.revoked_at is not None:
        return "revoked"
    if ac.expires_at <= now:
        return "expired"
    if ac.use_count >= ac.max_uses:
        return "exhausted"
    return "active"


def _serialize_access_code(ac: AccessCode, now: datetime | None = None) -> AccessCodeOut:
    cur = now or datetime.now(UTC)
    return AccessCodeOut(
        id=ac.id,
        label=ac.label,
        code_prefix=ac.code_prefix,
        mode=ac.mode,
        allow_lab_llm=ac.allow_lab_llm,
        max_uses=ac.max_uses,
        use_count=ac.use_count,
        expires_at=ac.expires_at,
        revoked_at=ac.revoked_at,
        status=_code_status(ac, cur),  # type: ignore[arg-type]
        created_at=ac.created_at,
    )


@router.get("/access-codes", response_model=list[AccessCodeOut])
async def list_access_codes(
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> list[AccessCodeOut]:
    rows = (
        await db.execute(
            select(AccessCode)
            .where(AccessCode.mode == "invite_register")
            .order_by(AccessCode.created_at.desc())
        )
    ).scalars().all()
    now = datetime.now(UTC)
    return [_serialize_access_code(row, now) for row in rows]


@router.post("/access-codes", response_model=AccessCodeCreatedResponse, status_code=status.HTTP_201_CREATED)
async def create_access_code(
    payload: AccessCodeCreateRequest,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> AccessCodeCreatedResponse:
    if payload.mode != "invite_register":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only invite codes are supported. Temporary access keys have been retired.",
        )
    plaintext_code = f"hdt_inv_{secrets.token_urlsafe(18)}"
    now = datetime.now(UTC)
    record = AccessCode(
        label=payload.label.strip(),
        code_prefix=plaintext_code[:14],
        code_hash=sha256_hex(plaintext_code),
        mode="invite_register",
        allow_lab_llm=payload.allow_lab_llm,
        max_uses=payload.max_uses,
        use_count=0,
        expires_at=now + timedelta(hours=payload.ttl_hours),
        created_by_user_id=admin.id,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return AccessCodeCreatedResponse(
        **_serialize_access_code(record, now).model_dump(),
        plaintext_code=plaintext_code,
    )


@router.post("/access-codes/{code_id}/revoke", response_model=AccessCodeOut)
async def revoke_access_code(
    code_id: UUID,
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> AccessCodeOut:
    ac = await db.get(AccessCode, code_id)
    if not ac:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite code not found")
    now = datetime.now(UTC)
    if ac.revoked_at is None:
        ac.revoked_at = now
    await db.commit()
    await db.refresh(ac)
    return _serialize_access_code(ac, now)
