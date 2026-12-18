"""Dual-Auth endpoints (Web HttpOnly Cookies + Mobile Bearer JWT + Scoped API Keys)."""
from datetime import UTC, datetime, timedelta
import secrets
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.crypto import (
    generate_api_key,
    hash_password,
    sha256_hex,
    verify_password,
)
from app.core.database import get_db
from app.core.rate_limit import enforce_rate_limit, extract_client_ip
from app.core.security import (
    REFRESH_COOKIE_NAME,
    AuthContext,
    clear_auth_cookies,
    create_access_token,
    get_auth_context,
    get_current_user,
    issue_refresh_token,
    set_auth_cookies,
)
from app.models.auth import ApiKey, RefreshToken, User
from app.models.profile import CandidateProfile
from app.schemas.auth import (
    ALLOWED_SCOPES,
    ApiKeyCreatedResponse,
    ApiKeyCreateRequest,
    ApiKeyOut,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
    UserOut,
    UserUpdateRequest,
)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _build_inbound_alias() -> str:
    domain = get_settings().inbound_email_domain
    token = secrets.token_hex(6)
    return f"track+{token}@{domain}"


def _registration_mode() -> str:
    return "open" if get_settings().allow_public_registration else "invite_only"


def _is_valid_invite_code(raw_code: str | None) -> bool:
    code = (raw_code or "").strip()
    valid_codes = get_settings().parsed_invite_codes()
    if not code or not valid_codes:
        return False
    return any(secrets.compare_digest(code, valid) for valid in valid_codes)


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    client_ip = extract_client_ip(request)
    await enforce_rate_limit(f"auth_register:{client_ip}", max_requests=20, window_seconds=60)
    settings = get_settings()
    if not settings.allow_public_registration and not _is_valid_invite_code(payload.invite_code):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Registration is invite-only",
        )
    email_norm = payload.email.strip().lower()
    existing = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email is already registered",
        )

    user = User(
        email=email_norm,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        role=payload.role,
        timezone=payload.timezone,
        preferences_json={"theme": "light"},
        inbound_track_alias=_build_inbound_alias(),
    )
    db.add(user)
    await db.flush()

    if user.role == "candidate":
        db.add(
            CandidateProfile(
                user_id=user.id,
                contact_json={"full_name": user.full_name, "email": user.email},
            )
        )

    access_token, expires_in = create_access_token(user)
    refresh_token = await issue_refresh_token(
        db, user, device_info=request.headers.get("User-Agent")
    )
    await db.commit()
    await db.refresh(user)
    set_auth_cookies(response, access_token, refresh_token)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=expires_in,
        user=UserOut.model_validate(user),
    )


@router.post("/login", response_model=TokenResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    client_ip = extract_client_ip(request)
    await enforce_rate_limit(f"auth_login:{client_ip}", max_requests=30, window_seconds=60)
    email_norm = payload.email.strip().lower()
    user = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    access_token, expires_in = create_access_token(user)
    refresh_token = await issue_refresh_token(
        db, user, device_info=payload.device_info or request.headers.get("User-Agent")
    )
    await db.commit()
    set_auth_cookies(response, access_token, refresh_token)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=expires_in,
        user=UserOut.model_validate(user),
    )


@router.post("/refresh", response_model=TokenResponse)
async def refresh_session(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = None,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    raw_refresh = (
        (payload.refresh_token if payload and payload.refresh_token else None)
        or request.cookies.get(REFRESH_COOKIE_NAME)
    )
    if not raw_refresh:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token required",
        )

    token_hash = sha256_hex(raw_refresh.strip())
    record = (
        await db.execute(select(RefreshToken).where(RefreshToken.token_hash == token_hash))
    ).scalar_one_or_none()

    if not record or record.revoked_at is not None or record.expires_at < datetime.now(UTC):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token invalid, revoked, or expired",
        )

    user = await db.get(User, record.user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found",
        )

    # Rotate refresh token
    record.revoked_at = datetime.now(UTC)
    new_refresh = await issue_refresh_token(
        db,
        user,
        device_info=(payload.device_info if payload else None) or request.headers.get("User-Agent"),
    )
    access_token, expires_in = create_access_token(user)
    await db.commit()
    set_auth_cookies(response, access_token, new_refresh)
    return TokenResponse(
        access_token=access_token,
        refresh_token=new_refresh,
        expires_in=expires_in,
        user=UserOut.model_validate(user),
    )


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = None,
    db: AsyncSession = Depends(get_db),
) -> dict:
    raw_refresh = (
        (payload.refresh_token if payload and payload.refresh_token else None)
        or request.cookies.get(REFRESH_COOKIE_NAME)
    )
    if raw_refresh:
        token_hash = sha256_hex(raw_refresh.strip())
        record = (
            await db.execute(select(RefreshToken).where(RefreshToken.token_hash == token_hash))
        ).scalar_one_or_none()
        if record and record.revoked_at is None:
            record.revoked_at = datetime.now(UTC)
            await db.commit()
    clear_auth_cookies(response)
    return {"status": "logged_out"}



@router.get("/session")
async def get_session(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict:
    from app.core.security import ACCESS_COOKIE_NAME, decode_access_token
    reg_mode = _registration_mode()
    token = None
    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
    elif ACCESS_COOKIE_NAME in request.cookies:
        token = request.cookies[ACCESS_COOKIE_NAME]
    if not token:
        return {"authenticated": False, "user": None, "registration_mode": reg_mode}
    try:
        payload = decode_access_token(token)
        user = await db.get(User, UUID(payload["sub"]))
        if not user:
            return {"authenticated": False, "user": None, "registration_mode": reg_mode}
        return {
            "authenticated": True,
            "user": UserOut.model_validate(user).model_dump(mode="json"),
            "registration_mode": reg_mode,
        }
    except Exception:
        return {"authenticated": False, "user": None, "registration_mode": reg_mode}

@router.get("/me", response_model=UserOut)
async def get_me(user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(user)


@router.patch("/me", response_model=UserOut)
async def update_me(
    payload: UserUpdateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserOut:
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.timezone is not None:
        user.timezone = payload.timezone
    if payload.preferences_json is not None:
        merged = dict(user.preferences_json or {})
        merged.update(payload.preferences_json)
        user.preferences_json = merged
    await db.commit()
    await db.refresh(user)
    return UserOut.model_validate(user)


@router.get("/api-keys", response_model=list[ApiKeyOut])
async def list_api_keys(
    ctx: AuthContext = Depends(get_auth_context),
    db: AsyncSession = Depends(get_db),
) -> list[ApiKeyOut]:
    if ctx.auth_method == "api_key":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Session authentication required to manage API keys",
        )
    stmt = (
        select(ApiKey)
        .where(ApiKey.user_id == ctx.user.id)
        .order_by(ApiKey.created_at.desc())
    )
    keys = (await db.execute(stmt)).scalars().all()
    return [ApiKeyOut.model_validate(k) for k in keys]


@router.post("/api-keys", response_model=ApiKeyCreatedResponse, status_code=status.HTTP_201_CREATED)
async def create_api_key(
    payload: ApiKeyCreateRequest,
    ctx: AuthContext = Depends(get_auth_context),
    db: AsyncSession = Depends(get_db),
) -> ApiKeyCreatedResponse:
    if ctx.auth_method == "api_key":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Session authentication required to create API keys",
        )
    invalid = [s for s in payload.scopes if s not in ALLOWED_SCOPES]
    if invalid:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid scope(s): {', '.join(invalid)}",
        )
    existing = (
        await db.execute(
            select(ApiKey).where(ApiKey.user_id == ctx.user.id, ApiKey.name == payload.name.strip())
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="API key with that name already exists",
        )

    raw_key, key_prefix, key_hash = generate_api_key()
    expires_at = (
        datetime.now(UTC) + timedelta(days=payload.expires_days)
        if payload.expires_days
        else None
    )
    record = ApiKey(
        user_id=ctx.user.id,
        name=payload.name.strip(),
        key_prefix=key_prefix,
        key_hash=key_hash,
        scopes=sorted(set(payload.scopes)),
        expires_at=expires_at,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return ApiKeyCreatedResponse(
        **ApiKeyOut.model_validate(record).model_dump(),
        raw_key=raw_key,
    )


@router.delete("/api-keys/{key_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_api_key(
    key_id: UUID,
    ctx: AuthContext = Depends(get_auth_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    if ctx.auth_method == "api_key":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Session authentication required to revoke API keys",
        )
    stmt = select(ApiKey).where(ApiKey.id == key_id, ApiKey.user_id == ctx.user.id)
    record = (await db.execute(stmt)).scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="API key not found")
    await db.delete(record)
    await db.commit()
