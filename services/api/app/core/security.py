"""Dual Auth dependency layer: HttpOnly Cookies + Bearer JWT + Scoped X-API-Key."""
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Callable
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.crypto import generate_refresh_token, sha256_hex
from app.core.database import get_db
from app.models.auth import ApiKey, RefreshToken, User

ACCESS_COOKIE_NAME = "hiredot_access"
REFRESH_COOKIE_NAME = "hiredot_refresh"


@dataclass
class AuthContext:
    user: User
    auth_method: str  # "bearer" | "cookie" | "api_key"
    scopes: set[str]


def create_access_token(user: User, expires_seconds: int | None = None) -> tuple[str, int]:
    settings = get_settings()
    default_ttl = settings.jwt_access_expire_minutes * 60
    ttl_seconds = min(default_ttl, expires_seconds) if expires_seconds is not None else default_ttl
    ttl_seconds = max(1, int(ttl_seconds))
    now = datetime.now(UTC)
    payload = {
        "sub": str(user.id),
        "email": user.email,
        "role": user.role,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl_seconds)).timestamp()),
    }
    token = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return token, ttl_seconds


def decode_access_token(token: str) -> dict:
    settings = get_settings()
    try:
        payload = jwt.decode(
            token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm]
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
        ) from exc
    if payload.get("type") != "access" or not payload.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed access token",
        )
    return payload


def create_signup_token(email: str, invite_code_ref: str, expires_seconds: int = 900) -> str:
    settings = get_settings()
    now = datetime.now(UTC)
    payload = {
        "sub": email.strip().lower(),
        "invite_code_ref": invite_code_ref,
        "purpose": "signup",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=expires_seconds)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def decode_signup_token(token: str) -> dict:
    settings = get_settings()
    try:
        payload = jwt.decode(
            token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm]
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your sign-up session expired. Please verify your invite code again.",
        ) from exc
    if payload.get("purpose") != "signup" or not payload.get("sub") or not payload.get("invite_code_ref"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed sign-up session token.",
        )
    return payload


async def issue_refresh_token(
    db: AsyncSession,
    user: User,
    device_info: str | None = None,
    expires_at_override: datetime | None = None,
) -> str:
    settings = get_settings()
    raw_token, token_hash = generate_refresh_token()
    default_exp = datetime.now(UTC) + timedelta(days=settings.jwt_refresh_expire_days)
    expires_at = min(default_exp, expires_at_override) if expires_at_override else default_exp
    record = RefreshToken(
        user_id=user.id,
        token_hash=token_hash,
        device_info=device_info[:255] if device_info else None,
        expires_at=expires_at,
    )
    db.add(record)
    await db.flush()
    return raw_token


def set_auth_cookies(
    response: Response,
    access_token: str,
    refresh_token: str,
    access_max_age: int | None = None,
    refresh_max_age: int | None = None,
) -> None:
    settings = get_settings()
    a_age = max(1, int(access_max_age)) if access_max_age is not None else settings.jwt_access_expire_minutes * 60
    r_age = max(1, int(refresh_max_age)) if refresh_max_age is not None else settings.jwt_refresh_expire_days * 86400
    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=access_token,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        max_age=a_age,
        path="/",
    )
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        max_age=r_age,
        path="/api/v1/auth",
    )


def clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(key=ACCESS_COOKIE_NAME, path="/")
    response.delete_cookie(key=REFRESH_COOKIE_NAME, path="/api/v1/auth")


async def get_auth_context(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> AuthContext:
    # 1. Scoped X-API-Key (Extension & MCP)
    api_key_raw = request.headers.get("X-API-Key")
    if api_key_raw:
        key_hash = sha256_hex(api_key_raw.strip())
        stmt = select(ApiKey).where(ApiKey.key_hash == key_hash)
        api_key = (await db.execute(stmt)).scalar_one_or_none()
        if not api_key:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid API key",
            )
        if api_key.expires_at and api_key.expires_at < datetime.now(UTC):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="API key expired",
            )
        user = await db.get(User, api_key.user_id)
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="API key owner not found",
            )
        api_key.last_used_at = datetime.now(UTC)
        await db.commit()
        return AuthContext(user=user, auth_method="api_key", scopes=set(api_key.scopes or []))

    # 2. Bearer JWT (Mobile / API clients)
    auth_header = request.headers.get("Authorization", "")
    token: str | None = None
    method = "cookie"
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        method = "bearer"
    elif ACCESS_COOKIE_NAME in request.cookies:
        token = request.cookies[ACCESS_COOKIE_NAME]
        method = "cookie"

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )

    payload = decode_access_token(token)
    try:
        user_id = UUID(payload["sub"])
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid subject identifier",
        ) from exc

    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found",
        )
    return AuthContext(user=user, auth_method=method, scopes={"*"})


async def get_current_user(ctx: AuthContext = Depends(get_auth_context)) -> User:
    return ctx.user


def require_scopes(*required_scopes: str, allowed_roles: tuple[str, ...] | None = None) -> Callable:
    async def _dep(ctx: AuthContext = Depends(get_auth_context)) -> User:
        if allowed_roles is not None and ctx.user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient role permissions",
            )
        if ctx.auth_method != "api_key" or "*" in ctx.scopes:
            return ctx.user
        missing = [s for s in required_scopes if s not in ctx.scopes]
        if missing:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"API key missing required scope(s): {', '.join(missing)}",
            )
        return ctx.user

    return _dep


def require_roles(*allowed_roles: str) -> Callable:
    async def _dep(user: User = Depends(get_current_user)) -> User:
        if user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient role permissions",
            )
        return user

    return _dep


require_admin = require_roles("admin")
require_candidate_or_admin = require_roles("candidate", "guest", "admin")
require_employer_or_admin = require_roles("employer", "admin")


def require_candidate_scopes(*required_scopes: str) -> Callable:
    return require_scopes(*required_scopes, allowed_roles=("candidate", "guest", "admin"))


def require_employer_scopes(*required_scopes: str) -> Callable:
    return require_scopes(*required_scopes, allowed_roles=("employer", "admin"))
