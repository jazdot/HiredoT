"""Phase 13 tests: admin auto-promotion, strict candidate/employer/admin RBAC, and employer applicants SLA."""
from httpx import AsyncClient
from sqlalchemy import text

from app.core.config import get_settings
from app.core.database import get_engine


async def _register_user(client: AsyncClient, email: str, role: str = "candidate") -> tuple[str, dict]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword123!",
            "full_name": email.split("@")[0].replace("-", " ").title(),
            "role": role,
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    return body["access_token"], body["user"]


async def test_admin_emails_auto_promotion_on_register_and_login(client: AsyncClient, monkeypatch) -> None:
    monkeypatch.setenv("ADMIN_EMAILS", "auto-admin@example.com")
    get_settings.cache_clear()

    tok_reg, user_reg = await _register_user(client, "auto-admin@example.com", role="candidate")
    assert user_reg["role"] == "admin"
    me_reg = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_reg}"})
    assert me_reg.status_code == 200
    assert me_reg.json()["role"] == "admin"
    assert me_reg.json()["allow_lab_llm"] is True

    _, user_late = await _register_user(client, "late-admin@example.com", role="candidate")
    assert user_late["role"] == "candidate"

    monkeypatch.setenv("ADMIN_EMAILS", "auto-admin@example.com,late-admin@example.com")
    get_settings.cache_clear()

    login_res = await client.post(
        "/api/v1/auth/login",
        json={"email": "late-admin@example.com", "password": "StrongPassword123!"},
    )
    assert login_res.status_code == 200, login_res.text
    assert login_res.json()["user"]["role"] == "admin"
    assert login_res.json()["user"]["allow_lab_llm"] is True
    get_settings.cache_clear()


async def test_strict_candidate_vs_employer_vs_admin_rbac(client: AsyncClient) -> None:
    cand_tok, _ = await _register_user(client, "rbac-cand@example.com", role="candidate")
    emp_tok, _ = await _register_user(client, "rbac-emp@example.com", role="employer")
    adm_tok, _ = await _register_user(client, "rbac-adm@example.com", role="candidate")

    engine = get_engine()
    async with engine.begin() as conn:
        await conn.execute(text("UPDATE users SET role = 'admin', allow_lab_llm = true WHERE email = 'rbac-adm@example.com'"))

    ch = {"Authorization": f"Bearer {cand_tok}"}
    eh = {"Authorization": f"Bearer {emp_tok}"}
    ah = {"Authorization": f"Bearer {adm_tok}"}

    for method, path, payload in [
        ("GET", "/api/v1/employer/profile", None),
        ("GET", "/api/v1/employer/jobs", None),
        ("GET", "/api/v1/employer/applicants", None),
        ("PATCH", "/api/v1/onboarding/employer", {"company_name": "Nope", "domain": "nope.io"}),
    ]:
        r = await client.request(method, path, headers=ch, json=payload)
        assert r.status_code == 403, f"Candidate allowed on {method} {path}: {r.status_code}"

    for method, path, payload in [
        ("GET", "/api/v1/applications", None),
        ("GET", "/api/v1/resumes", None),
        ("GET", "/api/v1/evaluations", None),
        ("GET", "/api/v1/profile", None),
        ("GET", "/api/v1/profile/star-stories", None),
        ("GET", "/api/v1/crm/contacts", None),
        ("GET", "/api/v1/email-sync/logs", None),
        ("GET", "/api/v1/analytics/overview", None),
        ("PATCH", "/api/v1/onboarding/candidate", {"skills": ["Python"]}),
    ]:
        r = await client.request(method, path, headers=eh, json=payload)
        assert r.status_code == 403, f"Employer allowed on {method} {path}: {r.status_code}"

    for hdr, label in [(ch, "candidate"), (eh, "employer")]:
        assert (await client.get("/api/v1/ops/runner-logs", headers=hdr)).status_code == 403, label
        assert (await client.post("/api/v1/ops/scan-now", headers=hdr)).status_code == 403, label
        assert (await client.get("/api/v1/admin/access-codes", headers=hdr)).status_code == 403, label

    assert (await client.get("/api/v1/ops/runner-logs", headers=ah)).status_code == 200
    assert (await client.get("/api/v1/admin/access-codes", headers=ah)).status_code == 200
    assert (await client.get("/api/v1/employer/applicants", headers=ah)).status_code == 200
    assert (await client.get("/api/v1/applications", headers=ah)).status_code == 200
    assert (await client.get("/api/v1/analytics/overview", headers=ah)).status_code == 200


async def test_employer_applicants_and_stage_transition_updates_sla(client: AsyncClient) -> None:
    emp_tok, _ = await _register_user(client, "hr@chronocorp.io", role="employer")
    other_emp_tok, _ = await _register_user(client, "hr@othercorp.io", role="employer")
    cand1_tok, _ = await _register_user(client, "alice-dev@example.com", role="candidate")
    cand2_tok, _ = await _register_user(client, "bob-dev@example.com", role="candidate")

    eh = {"Authorization": f"Bearer {emp_tok}"}
    other_eh = {"Authorization": f"Bearer {other_emp_tok}"}
    c1h = {"Authorization": f"Bearer {cand1_tok}"}
    c2h = {"Authorization": f"Bearer {cand2_tok}"}

    await client.post(
        "/api/v1/employer/setup",
        headers=eh,
        json={"company_name": "Chrono Corp", "domain": "chronocorp.io", "sla_committed_days": 7},
    )
    await client.post(
        "/api/v1/employer/setup",
        headers=other_eh,
        json={"company_name": "Other Corp", "domain": "othercorp.io", "sla_committed_days": 14},
    )

    posted = await client.post(
        "/api/v1/employer/jobs",
        headers=eh,
        json={
            "title": "Senior Systems Engineer",
            "direct_apply_url": "https://chronocorp.io/jobs/sys-1",
            "work_mode": "remote",
            "description_raw": "Build distributed systems with deterministic verification and low latency.",
        },
    )
    assert posted.status_code == 201
    job_id = posted.json()["id"]

    app1 = await client.post("/api/v1/applications", headers=c1h, json={"canonical_job_id": job_id, "stage": "applied"})
    assert app1.status_code == 201
    app1_id = app1.json()["id"]

    app2 = await client.post("/api/v1/applications", headers=c2h, json={"canonical_job_id": job_id, "stage": "saved"})
    assert app2.status_code == 201

    listed = await client.get("/api/v1/employer/applicants", headers=eh)
    assert listed.status_code == 200
    body = listed.json()
    assert body["total_applicants"] == 1
    assert body["sla_committed_days"] == 7
    assert body["responded_count"] == 0
    assert body["items"][0]["application_id"] == app1_id
    assert body["items"][0]["stage"] == "applied"
    assert body["items"][0]["first_response_at"] is None

    cross_tenant = await client.patch(
        f"/api/v1/employer/applicants/{app1_id}",
        headers=other_eh,
        json={"stage": "interview"},
    )
    assert cross_tenant.status_code == 404

    moved = await client.patch(
        f"/api/v1/employer/applicants/{app1_id}",
        headers=eh,
        json={"stage": "interview"},
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["stage"] == "interview"
    assert moved.json()["first_response_at"] is not None

    listed2 = await client.get("/api/v1/employer/applicants", headers=eh)
    assert listed2.status_code == 200
    assert listed2.json()["responded_count"] == 1
