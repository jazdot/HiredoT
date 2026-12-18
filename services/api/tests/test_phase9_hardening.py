"""Phase 9 hardening tests: /auth/session, /jobs/ingest/ats, Direct ATS pill formatting, seed guard."""
import os
import subprocess
import time

import httpx
import pytest
from httpx import AsyncClient


@pytest.fixture(scope="module")
def ats_bridge_proc():
    env = os.environ.copy()
    env["ATS_BRIDGE_PORT"] = "8091"
    env["ATS_BRIDGE_HOST"] = "127.0.0.1"
    proc = subprocess.Popen(
        ["node", "server.mjs"],
        cwd=os.path.abspath(os.path.join(os.path.dirname(__file__), "../../ats-bridge")),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    deadline = time.time() + 10
    while time.time() < deadline:
        try:
            r = httpx.get("http://127.0.0.1:8091/health", timeout=1.0)
            if r.status_code == 200:
                break
        except Exception:
            time.sleep(0.2)
    else:
        proc.kill()
        raise RuntimeError("ats-bridge failed to start on 8091")
    yield proc
    proc.terminate()
    proc.wait(timeout=5)


async def test_session_endpoint_and_direct_ats_pill_and_ssrf(
    ats_bridge_proc, client: AsyncClient
) -> None:
    # Unauthenticated /session returns 200 authenticated=false (no 401 console error)
    unauth = await client.get("/api/v1/auth/session")
    assert unauth.status_code == 200
    assert unauth.json() == {"authenticated": False, "user": None}

    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "p9@example.com",
            "password": "StrongPassword123!",
            "full_name": "Phase Nine",
        },
    )
    assert reg.status_code == 201
    tok = reg.json()["access_token"]
    client.cookies.clear()
    h = {"Authorization": f"Bearer {tok}"}

    auth_sess = await client.get("/api/v1/auth/session", headers=h)
    assert auth_sess.status_code == 200
    assert auth_sess.json()["authenticated"] is True

    # Generic ats_direct without provider name -> clean "Direct ATS" pill (never "Direct ATS (Ats)")
    cap = await client.post(
        "/api/v1/jobs/capture",
        headers=h,
        json={
            "title": "Core Systems Engineer",
            "company_name": "CleanPill Co",
            "source_url": "https://cleanpill.example.com/jobs/1",
            "source_type": "ats_direct",
            "description_raw": "Python systems role",
        },
    )
    assert cap.status_code == 201
    pills = cap.json()["job"]["trust_pills"]
    assert "Direct ATS" in pills
    assert "Direct ATS (Ats)" not in pills

    # /ingest/ats rejects SSRF careers_url cleanly via ats-bridge
    ssrf_scan = await client.post(
        "/api/v1/jobs/ingest/ats",
        headers=h,
        json={"companies": [{"name": "EvilMeta", "careers_url": "http://169.254.169.254/latest/meta-data/"}]},
    )
    assert ssrf_scan.status_code == 200
    assert any("SSRF guard blocked" in e for e in ssrf_scan.json()["errors"])


async def test_kv_prefix_eeo_truncation_json_retry_and_openai_compatible_byok(
    client: AsyncClient,
) -> None:
    from types import SimpleNamespace
    from uuid import UUID
    from pydantic import BaseModel
    from app.ai.llm_router import call_structured_llm
    from app.ai.prompts.eval_rubric import canonical_master_profile_json, clean_and_truncate_jd
    from app.core.database import get_session_factory

    # 1. Canonical MasterProfile JSON prefix determinism
    fake_prof = SimpleNamespace(
        headline="Staff Engineer",
        summary="Built distributed APIs.",
        years_experience=7,
        skills_json=["Redis", {"name": "Python"}, "FastAPI"],
        experiences_json=[{"company": "Acme", "location": "Remote", "title": "Staff Engineer", "dates": "2022-2025", "bullets": ["Cut latency 40%"]}],
        education_json=[],
        projects_json=[],
        proof_points_json=["B", "A"],
    )
    j1 = canonical_master_profile_json(fake_prof)
    j2 = canonical_master_profile_json(fake_prof)
    assert j1 == j2
    assert '"skills":["FastAPI","Python","Redis"]' in j1

    # 2. EEO boilerplate stripping & 3500-char truncation
    long_jd = ("Need Python FastAPI Systems Engineer. " * 140) + "\nEqual Opportunity Employer\nLegal EEO footer here."
    cleaned = clean_and_truncate_jd(long_jd, max_chars=3500)
    assert len(cleaned) <= 3503
    assert "Legal EEO footer" not in cleaned

    # 3. BYOK openai_compatible config + single self-healing JSON retry
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": "byok@example.com", "password": "StrongPassword123!", "full_name": "BYOK User"},
    )
    assert reg.status_code == 201
    tok = reg.json()["access_token"]
    uid = UUID(reg.json()["user"]["id"])
    cfg_res = await client.put(
        "/api/v1/ai-settings/configs",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "provider": "openai_compatible",
            "model_fast": "hiredot-fast",
            "model_deep": "hiredot-deep",
            "embedding_model": "gte-modernbert-base",
            "base_url": "http://10.120.11.164:8000/v1",
            "api_key": "sk-test-local",
            "monthly_budget_usd": 25,
            "is_active": True,
        },
    )
    assert cfg_res.status_code == 200
    assert cfg_res.json()["provider"] == "openai_compatible"

    class TinySchema(BaseModel):
        stage: str
        score: float

    calls = {"n": 0}
    async def flaky_then_valid(**kwargs):
        calls["n"] += 1
        content = "```json\n{bad json" if calls["n"] == 1 else '```json\n{"stage": "interview", "score": 4.5}\n```'
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=content))],
            usage=SimpleNamespace(prompt_tokens=100, completion_tokens=20),
        )

    async with get_session_factory()() as db:
        out, used_model, meta = await call_structured_llm(
            db,
            user_id=uid,
            feature="email_parse",
            system_prompt="Return JSON.",
            user_prompt="Hello",
            schema_cls=TinySchema,
            completion_fn=flaky_then_valid,
        )
        assert out is not None and out.stage == "interview" and out.score == 4.5
        assert used_model == "hiredot-fast"
        assert calls["n"] == 2 and meta["attempts"] == 2
