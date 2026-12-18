"""Dual-Auth endpoints (Web HttpOnly Cookies + Mobile Bearer JWT + Scoped API Keys)."""
import logging
import re
from datetime import UTC, date, datetime, timedelta
import secrets
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.orm.attributes import flag_modified
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.crypto import (
    generate_api_key,
    hash_password,
    sha256_hex,
    verify_password,
)
from app.core.database import get_db
from app.core.rate_limit import check_auth_backoff, clear_auth_failures, enforce_rate_limit, extract_client_ip, record_auth_failure
from app.core.security import (
    REFRESH_COOKIE_NAME,
    AuthContext,
    clear_auth_cookies,
    create_access_token,
    create_signup_token,
    decode_signup_token,
    get_auth_context,
    get_current_user,
    issue_refresh_token,
    set_auth_cookies,
)
from app.models.auth import AccessCode, ApiKey, RefreshToken, User
from app.models.profile import CandidateProfile
from app.schemas.auth import (
    ALLOWED_SCOPES,
    ApiKeyCreatedResponse,
    ApiKeyCreateRequest,
    ApiKeyOut,
    CodeLoginRequest,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
    UserOut,
    UserUpdateRequest,
    VerifyInviteRequest,
    VerifyInviteResponse,
)

logger = logging.getLogger("uvicorn.error")
router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _build_inbound_alias() -> str:
    domain = get_settings().inbound_email_domain
    token = secrets.token_hex(6)
    return f"track+{token}@{domain}"


def _registration_mode() -> str:
    return "open" if get_settings().allow_public_registration else "invite_only"


def _is_valid_env_invite_code(raw_code: str | None) -> bool:
    code = (raw_code or "").strip()
    valid_codes = get_settings().parsed_invite_codes()
    if not code or not valid_codes:
        return False
    return any(secrets.compare_digest(code, valid) for valid in valid_codes)


async def _lookup_and_consume_access_code(
    db: AsyncSession, raw_code: str | None, expected_mode: str
) -> tuple[AccessCode | None, str | None]:
    """Verify SHA-256 hash, mode, revocation, TTL, and atomically increment use_count."""
    code = (raw_code or "").strip()
    if not code:
        return None, "missing"
    code_hash = sha256_hex(code)
    ac = (
        await db.execute(select(AccessCode).where(AccessCode.code_hash == code_hash))
    ).scalar_one_or_none()
    if not ac or ac.mode != expected_mode:
        return None, "not_found"
    now = datetime.now(UTC)
    if ac.revoked_at is not None:
        return None, "This invite code has been revoked."
    if ac.expires_at <= now:
        return None, f"This invite code expired on {ac.expires_at.strftime('%b %d, %Y')}."
    if ac.use_count >= ac.max_uses:
        return None, "This invite code has reached its usage limit."
    upd = await db.execute(
        update(AccessCode)
        .where(
            AccessCode.id == ac.id,
            AccessCode.revoked_at.is_(None),
            AccessCode.expires_at > now,
            AccessCode.use_count < AccessCode.max_uses,
        )
        .values(use_count=AccessCode.use_count + 1)
        .returning(AccessCode.id)
    )
    if not upd.scalar_one_or_none():
        return None, "Access code usage limit reached"
    await db.refresh(ac)
    return ac, None


_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validate_date_of_birth(dob: date | None) -> None:
    if dob is None:
        return
    today = datetime.now(UTC).date()
    age = today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))
    if dob >= today or age < 16 or age > 100:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter a valid date of birth (age 16 to 100).",
        )


@router.post("/verify-invite", response_model=VerifyInviteResponse)
async def verify_invite(
    payload: VerifyInviteRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> VerifyInviteResponse:
    client_ip = extract_client_ip(request)
    scope_key = f"verify_invite:{client_ip}"
    await check_auth_backoff(scope_key)
    await enforce_rate_limit(f"auth_verify_invite:{client_ip}", max_requests=25, window_seconds=60)

    email_norm = (payload.email or "").strip().lower()
    if not _EMAIL_RE.match(email_norm):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter a valid email address.",
        )

    existing = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists. Sign in instead.",
        )

    raw_code = (payload.invite_code or "").strip()
    if not raw_code:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter your invite code to continue.",
        )

    if _is_valid_env_invite_code(raw_code):
        await clear_auth_failures(scope_key)
        return VerifyInviteResponse(
            signup_token=create_signup_token(email_norm, f"env:{sha256_hex(raw_code)}"),
            email=email_norm,
            expires_in=900,
        )

    ac = (
        await db.execute(select(AccessCode).where(AccessCode.code_hash == sha256_hex(raw_code)))
    ).scalar_one_or_none()
    if not ac or ac.mode != "invite_register":
        await record_auth_failure(scope_key)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invite code not recognized. Check for typos and try again.",
        )

    now = datetime.now(UTC)
    if ac.revoked_at is not None:
        await record_auth_failure(scope_key)
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This invite code has been revoked.")
    if ac.expires_at <= now:
        await record_auth_failure(scope_key)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"This invite code expired on {ac.expires_at.strftime('%b %d, %Y')}.",
        )
    if ac.use_count >= ac.max_uses:
        await record_auth_failure(scope_key)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This invite code has reached its usage limit.",
        )

    await clear_auth_failures(scope_key)
    return VerifyInviteResponse(
        signup_token=create_signup_token(email_norm, f"db:{ac.id}"),
        email=email_norm,
        expires_in=900,
    )


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    client_ip = extract_client_ip(request)
    scope_key = f"register:{client_ip}"
    await check_auth_backoff(scope_key)
    await enforce_rate_limit(f"auth_register:{client_ip}", max_requests=20, window_seconds=60)

    settings = get_settings()
    _validate_date_of_birth(payload.date_of_birth)

    allow_lab = False
    prefs: dict = {"theme": "light"}

    if payload.signup_token:
        claims = decode_signup_token(payload.signup_token)
        email_norm = str(claims["sub"]).strip().lower()
        ref = str(claims["invite_code_ref"])

        existing = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists. Sign in instead.",
            )

        if ref.startswith("env:"):
            target_hash = ref[4:]
            if not any(secrets.compare_digest(sha256_hex(v), target_hash) for v in settings.parsed_invite_codes()):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Invite code is no longer active. Request a new code.",
                )
        elif ref.startswith("db:"):
            ac_id = UUID(ref[3:])
            ac = await db.get(AccessCode, ac_id)
            if not ac or ac.mode != "invite_register":
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Invite code not recognized. Check for typos and try again.",
                )
            now = datetime.now(UTC)
            if ac.revoked_at is not None:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This invite code has been revoked.")
            if ac.expires_at <= now:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"This invite code expired on {ac.expires_at.strftime('%b %d, %Y')}.",
                )
            upd = await db.execute(
                update(AccessCode)
                .where(
                    AccessCode.id == ac.id,
                    AccessCode.mode == "invite_register",
                    AccessCode.revoked_at.is_(None),
                    AccessCode.expires_at > now,
                    AccessCode.use_count < AccessCode.max_uses,
                )
                .values(use_count=AccessCode.use_count + 1)
                .returning(AccessCode.id)
            )
            if not upd.scalar_one_or_none():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="This invite code has reached its usage limit.",
                )
            allow_lab = bool(ac.allow_lab_llm)
            if not allow_lab:
                prefs["llm_policy"] = "byok_only"
        else:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Malformed sign-up session token.")
    else:
        if not payload.email:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Enter a valid email address.")
        email_norm = str(payload.email).strip().lower()
        raw_invite = (payload.invite_code or "").strip()

        if not raw_invite:
            if not settings.allow_public_registration:
                await record_auth_failure(scope_key)
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Registration is invite-only",
                )
        else:
            existing_user = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()
            env_ok = _is_valid_env_invite_code(raw_invite)
            if env_ok:
                if existing_user:
                    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists. Sign in instead.")
            else:
                if existing_user:
                    probe = (
                        await db.execute(select(AccessCode).where(AccessCode.code_hash == sha256_hex(raw_invite)))
                    ).scalar_one_or_none()
                    if not probe or probe.mode != "invite_register":
                        if not settings.allow_public_registration:
                            await record_auth_failure(scope_key)
                            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Registration is invite-only")
                    else:
                        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists. Sign in instead.")

                consumed_ac, err_reason = await _lookup_and_consume_access_code(db, raw_invite, "invite_register")
                if consumed_ac is not None:
                    allow_lab = bool(consumed_ac.allow_lab_llm)
                    if not allow_lab:
                        prefs["llm_policy"] = "byok_only"
                elif err_reason not in ("missing", "not_found"):
                    await record_auth_failure(scope_key)
                    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=err_reason)
                elif not settings.allow_public_registration:
                    await record_auth_failure(scope_key)
                    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Registration is invite-only")

        existing = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists. Sign in instead.",
            )

    assigned_role = "admin" if email_norm in settings.parsed_admin_emails() else payload.role
    if assigned_role == "admin":
        allow_lab = True

    user = User(
        email=email_norm,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        role=assigned_role,
        date_of_birth=payload.date_of_birth,
        timezone=payload.timezone,
        preferences_json=prefs,
        inbound_track_alias=_build_inbound_alias(),
        allow_lab_llm=allow_lab,
    )
    db.add(user)
    await db.flush()

    if user.role in ("candidate", "admin"):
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
    await clear_auth_failures(scope_key)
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
    scope_key = f"login:{client_ip}"
    await check_auth_backoff(scope_key)
    await enforce_rate_limit(f"auth_login:{client_ip}", max_requests=30, window_seconds=60)
    email_norm = payload.email.strip().lower()
    user = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()
    if not user or user.role == "guest" or not verify_password(payload.password, user.password_hash):
        await record_auth_failure(scope_key)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    await clear_auth_failures(scope_key)

    settings = get_settings()
    if email_norm in settings.parsed_admin_emails() and (user.role != "admin" or not user.allow_lab_llm):
        user.role = "admin"
        user.allow_lab_llm = True

    access_token, expires_in = create_access_token(user)
    refresh_token = await issue_refresh_token(
        db, user, device_info=payload.device_info or request.headers.get("User-Agent")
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

    now = datetime.now(UTC)
    guest_cap: datetime | None = None
    if user.role == "guest":
        code_id = (user.preferences_json or {}).get("access_code_id")
        if code_id:
            ac = await db.get(AccessCode, UUID(code_id))
            if not ac or ac.revoked_at is not None or ac.expires_at <= now:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Temporary access key expired or revoked",
                )
        guest_cap = record.expires_at

    # Rotate refresh token
    record.revoked_at = now
    new_refresh = await issue_refresh_token(
        db,
        user,
        device_info=(payload.device_info if payload else None) or request.headers.get("User-Agent"),
        expires_at_override=guest_cap,
    )
    rem_s = max(1, int((guest_cap - now).total_seconds())) if guest_cap else None
    access_token, expires_in = create_access_token(user, expires_seconds=rem_s)
    await db.commit()
    set_auth_cookies(response, access_token, new_refresh, access_max_age=expires_in, refresh_max_age=rem_s)
    return TokenResponse(
        access_token=access_token,
        refresh_token=new_refresh,
        expires_in=expires_in,
        user=UserOut.model_validate(user),
        session_expires_at=guest_cap,
    )


@router.post("/code-login")
async def code_login() -> dict:
    raise HTTPException(status_code=status.HTTP_410_GONE, detail="Temporary access keys have been retired. Use an invite code to sign up or sign in with email and password.")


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
    peer_ip = request.client.host if request.client else "unknown"
    client_ip = extract_client_ip(request)
    logger.info("auth.session client_ip=%s peer_ip=%s cf_hdr=%s", client_ip, peer_ip, request.headers.get("CF-Connecting-IP", "-"))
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
    if payload.date_of_birth is not None:
        _validate_date_of_birth(payload.date_of_birth)
        user.date_of_birth = payload.date_of_birth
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
