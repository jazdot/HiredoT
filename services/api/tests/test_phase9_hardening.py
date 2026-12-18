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
