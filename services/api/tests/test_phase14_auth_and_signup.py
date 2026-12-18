"""Phase 14 tests: retired temp access keys, verify-invite exact errors, signup_token, and date_of_birth validation."""
from datetime import UTC, date, datetime
from uuid import UUID

from httpx import AsyncClient
from sqlalchemy import text

from app.core.config import get_settings
from app.core.database import get_engine, get_session_factory
from app.models.auth import AccessCode


async def _make_admin(client: AsyncClient, email: str = "p14-admin@example.com") -> dict:
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword123!", "full_name": "P14 Admin", "role": "candidate"},
    )
    assert r.status_code == 201, r.text
    tok = r.json()["access_token"]
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.execute(text("UPDATE users SET role = 'admin', allow_lab_llm = true WHERE email = :em"), {"em": email})
    return {"Authorization": f"Bearer {tok}"}


async def test_temp_access_key_retired_410_and_400(client: AsyncClient) -> None:
    admin_hdr = await _make_admin(client)

    bad_create = await client.post(
        "/api/v1/admin/access-codes",
        headers=admin_hdr,
        json={"label": "Legacy Guest", "mode": "temp_guest_login", "ttl_hours": 24, "max_uses": 1},
    )
    assert bad_create.status_code == 400

    gone = await client.post("/api/v1/auth/code-login", json={"code": "hdt_gst_anything"})
    assert gone.status_code == 410


async def test_verify_invite_exact_error_matrix_and_multistep_signup_dob(client: AsyncClient, monkeypatch) -> None:
    admin_hdr = await _make_admin(client)

    c_act = await client.post(
        "/api/v1/admin/access-codes",
        headers=admin_hdr,
        json={"label": "Active Invite", "mode": "invite_register", "allow_lab_llm": True, "max_uses": 1, "ttl_hours": 24},
    )
    assert c_act.status_code == 201
    act_plain = c_act.json()["plaintext_code"]
    act_id = UUID(c_act.json()["id"])

    c_rev = await client.post(
        "/api/v1/admin/access-codes",
        headers=admin_hdr,
        json={"label": "Revoked Invite", "mode": "invite_register", "max_uses": 5, "ttl_hours": 24},
    )
    rev_plain = c_rev.json()["plaintext_code"]
    rev_id = c_rev.json()["id"]
    await client.post(f"/api/v1/admin/access-codes/{rev_id}/revoke", headers=admin_hdr)

    c_exp = await client.post(
        "/api/v1/admin/access-codes",
        headers=admin_hdr,
        json={"label": "Expired Invite", "mode": "invite_register", "max_uses": 5, "ttl_hours": 1},
    )
    exp_plain = c_exp.json()["plaintext_code"]
    exp_id = UUID(c_exp.json()["id"])
    exp_dt = datetime(2025, 1, 15, 12, 0, tzinfo=UTC)
    async with get_session_factory()() as db:
        row = await db.get(AccessCode, exp_id)
        assert row is not None
        row.expires_at = exp_dt
        await db.commit()

    monkeypatch.setenv("ALLOW_PUBLIC_REGISTRATION", "false")
    monkeypatch.setenv("REGISTRATION_INVITE_CODES", "ENV-INVITE-123")
    get_settings.cache_clear()
    client.cookies.clear()

    r_bad_email = await client.post("/api/v1/auth/verify-invite", json={"email": "not-an-email", "invite_code": act_plain})
    assert r_bad_email.status_code == 422
    assert r_bad_email.json()["detail"] == "Enter a valid email address."

    r_dup = await client.post("/api/v1/auth/verify-invite", json={"email": "p14-admin@example.com", "invite_code": act_plain})
    assert r_dup.status_code == 409
    assert "Sign in instead" in r_dup.json()["detail"]

    r_empty = await client.post("/api/v1/auth/verify-invite", json={"email": "new1@example.com", "invite_code": "   "})
    assert r_empty.status_code == 422
    assert r_empty.json()["detail"] == "Enter your invite code to continue."

    r_typo = await client.post("/api/v1/auth/verify-invite", json={"email": "new1@example.com", "invite_code": "hdt_inv_typo"})
    assert r_typo.status_code == 404
    assert "not recognized" in r_typo.json()["detail"]

    r_rev = await client.post("/api/v1/auth/verify-invite", json={"email": "new1@example.com", "invite_code": rev_plain})
    assert r_rev.status_code == 403
    assert "revoked" in r_rev.json()["detail"].lower()

    r_exp = await client.post("/api/v1/auth/verify-invite", json={"email": "new1@example.com", "invite_code": exp_plain})
    assert r_exp.status_code == 403
    assert "Jan 15, 2025" in r_exp.json()["detail"]

    r_ok = await client.post("/api/v1/auth/verify-invite", json={"email": "new1@example.com", "invite_code": act_plain})
    assert r_ok.status_code == 200, r_ok.text
    signup_token = r_ok.json()["signup_token"]
    assert r_ok.json()["email"] == "new1@example.com"
    async with get_session_factory()() as db:
        row = await db.get(AccessCode, act_id)
        assert row is not None and row.use_count == 0

    today = datetime.now(UTC).date()
    for bad_dob in [
        today.isoformat(),
        date(today.year - 12, today.month, min(today.day, 28)).isoformat(),
        date(today.year - 105, 1, 1).isoformat(),
    ]:
        r_dob = await client.post(
            "/api/v1/auth/register",
            json={
                "signup_token": signup_token,
                "password": "StrongPassword123!",
                "full_name": "Young User",
                "date_of_birth": bad_dob,
                "role": "candidate",
            },
        )
        assert r_dob.status_code == 422, f"Expected 422 for {bad_dob}, got {r_dob.status_code}"

    valid_dob = "1995-04-12"
    r_reg = await client.post(
        "/api/v1/auth/register",
        json={
            "signup_token": signup_token,
            "password": "StrongPassword123!",
            "full_name": "Taylor Rivera",
            "date_of_birth": valid_dob,
            "role": "employer",
        },
    )
    assert r_reg.status_code == 201, r_reg.text
    u = r_reg.json()["user"]
    assert u["email"] == "new1@example.com"
    assert u["role"] == "employer"
    assert u["date_of_birth"] == valid_dob
    assert u["allow_lab_llm"] is True

    async with get_session_factory()() as db:
        row = await db.get(AccessCode, act_id)
        assert row is not None and row.use_count == 1

    r_exh = await client.post("/api/v1/auth/verify-invite", json={"email": "new2@example.com", "invite_code": act_plain})
    assert r_exh.status_code == 403
    assert "usage limit" in r_exh.json()["detail"].lower()

    r_env = await client.post("/api/v1/auth/verify-invite", json={"email": "new3@example.com", "invite_code": "ENV-INVITE-123"})
    assert r_env.status_code == 200
    r_env_reg = await client.post(
        "/api/v1/auth/register",
        json={
            "signup_token": r_env.json()["signup_token"],
            "password": "StrongPassword123!",
            "full_name": "Sam Candidate",
            "date_of_birth": "1992-08-20",
            "role": "candidate",
        },
    )
    assert r_env_reg.status_code == 201
    assert r_env_reg.json()["user"]["date_of_birth"] == "1992-08-20"

    r_tamper = await client.post(
        "/api/v1/auth/register",
        json={
            "signup_token": "not.a.valid.jwt",
            "password": "StrongPassword123!",
            "full_name": "Bad Token",
            "role": "candidate",
        },
    )
    assert r_tamper.status_code == 401

    get_settings.cache_clear()
