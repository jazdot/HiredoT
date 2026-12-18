"""Gate 2 tests: Dual Auth (Cookie, Bearer JWT, Refresh Rotation, API Key Scopes), Fernet, Isolation."""
import pytest
from fastapi import Depends
from httpx import AsyncClient

from app.core.crypto import decrypt_secret, encrypt_secret
from app.core.security import require_scopes
from app.main import app
from app.models.auth import User


@app.get("/api/v1/_test/require-jobs-write")
async def _test_jobs_write(user: User = Depends(require_scopes("jobs:write"))) -> dict:
    return {"user_id": str(user.id)}


async def test_health_probes(client: AsyncClient) -> None:
    live = await client.get("/health/live")
    assert live.status_code == 200
    assert live.json()["status"] == "ok"

    ready = await client.get("/health/ready")
    assert ready.status_code == 200
    assert ready.json()["postgres"] == "ok"
    assert ready.json()["redis"] == "ok"


async def test_fernet_encryption_roundtrip() -> None:
    secret = "sk-test-byok-key-123456"
    token = encrypt_secret(secret)
    assert token != secret
    assert decrypt_secret(token) == secret


async def test_cookie_and_bearer_dual_auth_and_refresh_rotation(client: AsyncClient) -> None:
    # 1. Register via API (sets HttpOnly cookies AND returns bearer + refresh tokens)
    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "alice@example.com",
            "password": "StrongPassword123!",
            "full_name": "Alice Candidate",
            "role": "candidate",
        },
    )
    assert reg.status_code == 201
    body = reg.json()
    assert body["token_type"] == "bearer"
    assert body["user"]["inbound_track_alias"].startswith("track+")
    assert "hiredot_access" in reg.cookies
    assert "hiredot_refresh" in reg.cookies

    # 2. Cookie-authenticated /me
    me_cookie = await client.get("/api/v1/auth/me")
    assert me_cookie.status_code == 200
    assert me_cookie.json()["email"] == "alice@example.com"

    # 3. Mobile Bearer JWT /me (clean client without cookies)
    client.cookies.clear()
    me_bearer = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {body['access_token']}"},
    )
    assert me_bearer.status_code == 200
    assert me_bearer.json()["email"] == "alice@example.com"

    # 4. Refresh rotation (mobile style via JSON body)
    old_refresh = body["refresh_token"]
    ref = await client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    assert ref.status_code == 200
    new_refresh = ref.json()["refresh_token"]
    assert new_refresh != old_refresh

    # 5. Reusing rotated/revoked refresh token MUST fail with 401
    client.cookies.clear()
    reused = await client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    assert reused.status_code == 401


async def test_api_key_scopes_and_cross_tenant_isolation(client: AsyncClient) -> None:
    reg_a = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "usera@example.com",
            "password": "StrongPassword123!",
            "full_name": "User A",
        },
    )
    token_a = reg_a.json()["access_token"]
    client.cookies.clear()

    # Create read-only scoped key for User A
    key_ro = await client.post(
        "/api/v1/auth/api-keys",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"name": "extension-ro", "scopes": ["jobs:read"]},
    )
    assert key_ro.status_code == 201
    ro_raw = key_ro.json()["raw_key"]
    ro_id = key_ro.json()["id"]
    assert ro_raw.startswith("hdt_")

    # Read-only key cannot access jobs:write endpoint (403)
    denied = await client.get(
        "/api/v1/_test/require-jobs-write",
        headers={"X-API-Key": ro_raw},
    )
    assert denied.status_code == 403

    # Create write-scoped key
    key_rw = await client.post(
        "/api/v1/auth/api-keys",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"name": "extension-rw", "scopes": ["jobs:read", "jobs:write"]},
    )
    assert key_rw.status_code == 201
    rw_raw = key_rw.json()["raw_key"]

    allowed = await client.get(
        "/api/v1/_test/require-jobs-write",
        headers={"X-API-Key": rw_raw},
    )
    assert allowed.status_code == 200

    # Register User B and attempt to delete User A API key -> 404 (cross-tenant isolation)
    reg_b = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "userb@example.com",
            "password": "StrongPassword123!",
            "full_name": "User B",
        },
    )
    token_b = reg_b.json()["access_token"]
    client.cookies.clear()

    cross_del = await client.delete(
        f"/api/v1/auth/api-keys/{ro_id}",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert cross_del.status_code == 404
