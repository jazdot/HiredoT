"""Admin-only endpoints to mint, list, and revoke expiring invite codes and temporary guest keys."""
from datetime import UTC, datetime, timedelta
import secrets
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import sha256_hex
from app.core.database import get_db
from app.core.security import require_roles
from app.models.auth import AccessCode, RefreshToken, User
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
    _admin: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> list[AccessCodeOut]:
    rows = (
        await db.execute(select(AccessCode).order_by(AccessCode.created_at.desc()))
    ).scalars().all()
    now = datetime.now(UTC)
    return [_serialize_access_code(row, now) for row in rows]


@router.post("/access-codes", response_model=AccessCodeCreatedResponse, status_code=status.HTTP_201_CREATED)
async def create_access_code(
    payload: AccessCodeCreateRequest,
    admin: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> AccessCodeCreatedResponse:
    prefix_tag = "hdt_inv_" if payload.mode == "invite_register" else "hdt_gst_"
    plaintext_code = f"{prefix_tag}{secrets.token_urlsafe(18)}"
    now = datetime.now(UTC)
    record = AccessCode(
        label=payload.label.strip(),
        code_prefix=plaintext_code[:14],
        code_hash=sha256_hex(plaintext_code),
        mode=payload.mode,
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
    _admin: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> AccessCodeOut:
    ac = await db.get(AccessCode, code_id)
    if not ac:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Access code not found")
    now = datetime.now(UTC)
    if ac.revoked_at is None:
        ac.revoked_at = now
    if ac.mode == "temp_guest_login":
        guest_email = f"guest+{ac.id.hex[:12]}@guest.hiredot.app"
        guest_user = (await db.execute(select(User).where(User.email == guest_email))).scalar_one_or_none()
        if guest_user:
            await db.execute(
                update(RefreshToken)
                .where(RefreshToken.user_id == guest_user.id, RefreshToken.revoked_at.is_(None))
                .values(revoked_at=now)
            )
    await db.commit()
    await db.refresh(ac)
    return _serialize_access_code(ac, now)
