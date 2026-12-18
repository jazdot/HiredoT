"""Pydantic v2 schemas for authentication, user accounts, and scoped API keys."""
from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field

ALLOWED_SCOPES = {
    "jobs:read",
    "jobs:write",
    "evaluations:write",
    "applications:read",
    "applications:write",
    "profile:read",
    "profile:write",
    "resumes:read",
    "resumes:write",
    "mcp:invoke",
    "*",
}


class VerifyInviteRequest(BaseModel):
    email: str = Field(default="", max_length=320)
    invite_code: str = Field(default="", max_length=128)


class VerifyInviteResponse(BaseModel):
    signup_token: str
    email: str
    expires_in: int = 900


class RegisterRequest(BaseModel):
    email: EmailStr | None = None
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=1, max_length=200)
    role: Literal["candidate", "employer"] = "candidate"
    timezone: str = Field(default="UTC", max_length=64)
    invite_code: str | None = Field(default=None, max_length=128)
    signup_token: str | None = Field(default=None, max_length=1024)
    date_of_birth: date | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    device_info: str | None = Field(default=None, max_length=255)


class RefreshRequest(BaseModel):
    refresh_token: str | None = None
    device_info: str | None = Field(default=None, max_length=255)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: str
    full_name: str
    role: str
    timezone: str
    preferences_json: dict
    inbound_track_alias: str
    allow_lab_llm: bool = False
    date_of_birth: date | None = None
    created_at: datetime


class UserUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=200)
    timezone: str | None = Field(default=None, max_length=64)
    preferences_json: dict | None = None
    date_of_birth: date | None = None


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut
    session_expires_at: datetime | None = None


class ApiKeyCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    scopes: list[str] = Field(min_length=1)
    expires_days: int | None = Field(default=90, ge=1, le=3650)


class ApiKeyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    key_prefix: str
    scopes: list[str]
    last_used_at: datetime | None
    expires_at: datetime | None
    created_at: datetime


class ApiKeyCreatedResponse(ApiKeyOut):
    raw_key: str


class CodeLoginRequest(BaseModel):
    code: str = Field(min_length=4, max_length=128)
    device_info: str | None = Field(default=None, max_length=255)


class AccessCodeCreateRequest(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    mode: str = "invite_register"
    allow_lab_llm: bool = False
    max_uses: int = Field(default=1, ge=1, le=500)
    ttl_hours: int = Field(default=24, ge=1, le=720)


class AccessCodeOut(BaseModel):
    id: UUID
    label: str
    code_prefix: str
    mode: str
    allow_lab_llm: bool
    max_uses: int
    use_count: int
    expires_at: datetime
    revoked_at: datetime | None = None
    status: Literal["active", "revoked", "expired", "exhausted"]
    created_at: datetime


class AccessCodeCreatedResponse(AccessCodeOut):
    plaintext_code: str
