"""Gate 5 tests: Application lifecycle, Email Sync + Undo, k-anonymity (n<5 vs n>=5), Employer, ZIP roundtrip, MCP."""
from datetime import UTC, datetime, timedelta
import io
import json
import zipfile

from httpx import AsyncClient


async def _register(client: AsyncClient, email: str, role: str = "candidate") -> tuple[str, dict]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword123!",
            "full_name": email.split("@")[0].title(),
            "role": role,
        },
    )
    assert resp.status_code == 201
    client.cookies.clear()
    return resp.json()["access_token"], resp.json()["user"]


async def test_application_lifecycle_email_sync_undo_and_analytics(client: AsyncClient) -> None:
    tok, user = await _register(client, "cand1@example.com")
    h = {"Authorization": f"Bearer {tok}"}

    cap = await client.post(
        "/api/v1/jobs/capture",
        headers=h,
        json={
            "title": "Platform Engineer",
            "company_name": "NovaCloud",
            "source_url": "https://jobs.ashbyhq.com/novacloud/platform-1",
            "source_type": "ats_direct",
            "work_mode": "remote",
            "description_raw": "Python, FastAPI, Kubernetes platform role.",
        },
    )
    job_id = cap.json()["job"]["id"]
    comp_id = cap.json()["job"]["company_id"]

    # Watchlist company + Contacts + Tasks
    wl = await client.post(f"/api/v1/crm/companies/{comp_id}/watchlist", headers=h)
    assert wl.status_code == 200
    assert wl.json()["watchlisted"] is True

    task = await client.post(
        "/api/v1/crm/tasks",
        headers=h,
        json={"title": "Tailor NovaCloud resume", "priority": "high"},
    )
    assert task.status_code == 201
    await client.patch(
        f"/api/v1/crm/tasks/{task.json()['id']}",
        headers=h,
        json={"completed": True},
    )

    # Create application in applied stage
    app_resp = await client.post(
        "/api/v1/applications",
        headers=h,
        json={"canonical_job_id": job_id, "stage": "applied"},
    )
    assert app_resp.status_code == 201
    app_id = app_resp.json()["id"]

    # High-confidence inbound email auto-advances to interview
    email_hi = await client.post(
        "/api/v1/email-sync/inbound",
        headers=h,
        json={
            "sender_email": "talent@novacloud.io",
            "sender_name": "Maya Talent",
            "subject": "Interview Invitation — Platform Engineer at NovaCloud",
            "body_text": "We would like to invite you to an interview next Tuesday.",
        },
    )
    assert email_hi.status_code == 201
    assert email_hi.json()["detected_stage"] == "interview"
    assert email_hi.json()["applied_automatically"] is True
    log_id = email_hi.json()["id"]

    apps_now = (await client.get("/api/v1/applications", headers=h)).json()
    assert apps_now[0]["stage"] == "interview"

    # 1-click Undo restores previous stage (applied)
    undo = await client.post(f"/api/v1/email-sync/logs/{log_id}/undo", headers=h)
    assert undo.status_code == 200
    apps_after_undo = (await client.get("/api/v1/applications", headers=h)).json()
    assert apps_after_undo[0]["stage"] == "applied"

    # Low-confidence email queues confirmation notification without auto-moving
    email_lo = await client.post(
        "/api/v1/email-sync/inbound",
        headers=h,
        json={
            "sender_email": "jobs@novacloud.io",
            "subject": "NovaCloud assessment next steps",
            "body_text": "Thanks for applying to NovaCloud Platform Engineer. Please review this note.",
        },
    )
    assert email_lo.status_code == 201
    assert email_lo.json()["applied_automatically"] is False
    notifs = (await client.get("/api/v1/crm/notifications", headers=h)).json()
    assert any(n["kind"] == "email_sync_confirm" for n in notifs)

    # Confirm queued email stage
    conf = await client.post(f"/api/v1/email-sync/logs/{email_lo.json()['id']}/confirm", headers=h)
    assert conf.status_code == 200
    assert (await client.get("/api/v1/applications", headers=h)).json()[0]["stage"] == "assessment"

    # Analytics overview
    ana = await client.get("/api/v1/analytics/overview", headers=h)
    assert ana.status_code == 200
    assert ana.json()["total_applications"] == 1
    assert ana.json()["stage_counts"]["assessment"] == 1
    assert ana.json()["daily_streak_days"] >= 1


async def test_k_anonymity_responsiveness_threshold(client: AsyncClient) -> None:
    # Create 5 distinct candidates applying to the SAME company job
    tokens = []
    for i in range(5):
        t, _ = await _register(client, f"kuser{i}@example.com")
        tokens.append(t)

    cap = await client.post(
        "/api/v1/jobs/capture",
        headers={"Authorization": f"Bearer {tokens[0]}"},
        json={
            "title": "Staff SRE",
            "company_name": "KAnon Corp",
            "source_url": "https://boards.greenhouse.io/kanon/jobs/555",
            "source_type": "ats_direct",
            "description_raw": "SRE role",
        },
    )
    job_id = cap.json()["job"]["id"]
    comp_id = cap.json()["job"]["company_id"]

    t_applied = datetime.now(UTC) - timedelta(days=5)
    t_resp = t_applied + timedelta(hours=72)

    # First 4 users report response times -> n=4 < 5 MUST hide public median_response_hours
    for i in range(4):
        h = {"Authorization": f"Bearer {tokens[i]}"}
        ap = await client.post(
            "/api/v1/applications",
            headers=h,
            json={"canonical_job_id": job_id, "stage": "applied", "applied_at": t_applied.isoformat()},
        )
        await client.patch(
            f"/api/v1/applications/{ap.json()['id']}",
            headers=h,
            json={"stage": "interview", "first_response_at": t_resp.isoformat()},
        )

    dossier_n4 = (
        await client.get(
            f"/api/v1/crm/companies/{comp_id}",
            headers={"Authorization": f"Bearer {tokens[0]}"},
        )
    ).json()
    assert dossier_n4["company"]["response_sample_count"] == 4
    assert dossier_n4["company"]["median_response_hours"] is None

    # 5th user reports response -> n=5 >= 5 MUST expose public median_response_hours
    h5 = {"Authorization": f"Bearer {tokens[4]}"}
    ap5 = await client.post(
        "/api/v1/applications",
        headers=h5,
        json={"canonical_job_id": job_id, "stage": "applied", "applied_at": t_applied.isoformat()},
    )
    await client.patch(
        f"/api/v1/applications/{ap5.json()['id']}",
        headers=h5,
        json={"stage": "interview", "first_response_at": t_resp.isoformat()},
    )

    dossier_n5 = (
        await client.get(
            f"/api/v1/crm/companies/{comp_id}",
            headers={"Authorization": f"Bearer {tokens[0]}"},
        )
    ).json()
    assert dossier_n5["company"]["response_sample_count"] == 5
    assert dossier_n5["company"]["median_response_hours"] == 72.0


async def test_employer_portal_zip_roundtrip_and_mcp(client: AsyncClient) -> None:
    # Candidate cannot hit employer setup (403)
    cand_tok, _ = await _register(client, "cand2@example.com", role="candidate")
    denied_emp = await client.post(
        "/api/v1/employer/setup",
        headers={"Authorization": f"Bearer {cand_tok}"},
        json={"company_name": "Evil", "domain": "evil.com", "sla_committed_days": 7},
    )
    assert denied_emp.status_code == 403

    # Employer sets up verified company with On-Time SLA (<=14d) & posts direct job
    emp_tok, _ = await _register(client, "hr@ontime.dev", role="employer")
    eh = {"Authorization": f"Bearer {emp_tok}"}
    setup = await client.post(
        "/api/v1/employer/setup",
        headers=eh,
        json={"company_name": "OnTime Labs", "domain": "ontime.dev", "sla_committed_days": 10},
    )
    assert setup.status_code == 200
    assert setup.json()["on_time_sla_badge"] is True

    posted = await client.post(
        "/api/v1/employer/jobs",
        headers=eh,
        json={
            "title": "Founding Full-Stack Engineer",
            "direct_apply_url": "https://ontime.dev/careers/fullstack-1",
            "work_mode": "remote",
            "description_raw": "Join OnTime Labs to build modern career intelligence tools.",
        },
    )
    assert posted.status_code == 201
    job_id = posted.json()["id"]
    assert "Verified On-Time" in posted.json()["trust_pills"]

    # Candidate adds STAR story, contact, application -> exports ZIP -> imports into fresh user!
    ch = {"Authorization": f"Bearer {cand_tok}"}
    await client.post(
        "/api/v1/profile/star-stories",
        headers=ch,
        json={
            "title": "Zero-downtime DB migration",
            "competency_tags": ["Databases"],
            "situation": "Legacy Postgres needed pgvector upgrade.",
            "task": "Migrate without downtime.",
            "action": "Used logical replication and dual writes.",
            "result": "Completed with 0s downtime.",
            "provenance": "user_stated",
        },
    )
    await client.post(
        "/api/v1/crm/contacts",
        headers=ch,
        json={"name": "Sam Hiring", "email": "sam@ontime.dev"},
    )
    await client.post(
        "/api/v1/applications",
        headers=ch,
        json={"canonical_job_id": job_id, "stage": "saved"},
    )

    zip_resp = await client.get("/api/v1/export/zip", headers=ch)
    assert zip_resp.status_code == 200
    zf = zipfile.ZipFile(io.BytesIO(zip_resp.content))
    assert "manifest.json" in zf.namelist()
    assert len(json.loads(zf.read("star_stories.json"))) == 1

    # Import into fresh candidate
    cand3_tok, _ = await _register(client, "cand3@example.com", role="candidate")
    imp = await client.post(
        "/api/v1/export/import",
        headers={"Authorization": f"Bearer {cand3_tok}"},
        files={"file": ("backup.zip", zip_resp.content, "application/zip")},
    )
    assert imp.status_code == 200
    assert imp.json()["counts"]["stories"] == 1
    assert imp.json()["counts"]["applications"] == 1

    # MCP Server (/mcp) with scoped API key
    key_no_mcp = await client.post(
        "/api/v1/auth/api-keys",
        headers={"Authorization": f"Bearer {cand3_tok}"},
        json={"name": "no-mcp", "scopes": ["jobs:read"]},
    )
    denied_mcp = await client.post(
        "/mcp",
        headers={"X-API-Key": key_no_mcp.json()["raw_key"]},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert denied_mcp.status_code == 403

    key_mcp = await client.post(
        "/api/v1/auth/api-keys",
        headers={"Authorization": f"Bearer {cand3_tok}"},
        json={"name": "with-mcp", "scopes": ["mcp:invoke"]},
    )
    mh = {"X-API-Key": key_mcp.json()["raw_key"]}
    tools_list = await client.post(
        "/mcp",
        headers=mh,
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert tools_list.status_code == 200
    names = [t["name"] for t in tools_list.json()["result"]["tools"]]
    assert set(["search_jobs", "evaluate_job", "get_pipeline", "add_application", "get_star_stories", "get_company_dossier"]).issubset(names)

    search_call = await client.post(
        "/mcp",
        headers=mh,
        json={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": "search_jobs", "arguments": {"query": "Founding"}},
        },
    )
    assert search_call.status_code == 200
    payload_text = search_call.json()["result"]["content"][0]["text"]
    assert "Founding Full-Stack Engineer" in payload_text
