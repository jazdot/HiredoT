"""ARQ async background worker definitions and cron schedules."""
from datetime import UTC, datetime
import json
import time
from uuid import UUID

from arq import create_pool
from arq.connections import ArqRedis, RedisSettings
from arq.cron import cron
from sqlalchemy import select

from app.ai.llm_router import generate_embeddings_batch
from app.ai.pipeline import _profile_to_text, evaluate_job_for_user, generate_draft_answers_for_evaluation, generate_gambit_pitch
from app.core.config import get_settings
from app.core.database import get_session_factory
from app.core.rate_limit import get_redis
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.ingestion.deduplicator import IncomingJobPayload, upsert_canonical_job
from app.ingestion.jobspy_adapter import ScrapeRequest, run_jobspy_ingestion
from app.ingestion.liveness import dispatch_first_mover_alerts, sweep_stale_live_jobs
from app.models.jobs import CanonicalJob, Company, IngestionRun
from app.models.profile import CandidateProfile
from app.pdf.typst_compiler import tailor_and_verify_resume
from app.schemas.ai import JobEvaluationOut, TailoredResumeOut

_AI_TASK_PREFIX = "hiredot:ai_task:"
_AI_TASK_TTL_S = 3600
async def enqueue_ai_task(fn_name: str, *args: object) -> None:
    pool = await create_pool(RedisSettings.from_dsn(get_settings().redis_url))
    try:
        await pool.enqueue_job(fn_name, *args)
    finally:
        await pool.aclose()


async def set_ai_task_state(task_id: str, updates: dict) -> dict:
    redis = get_redis()
    key = f"{_AI_TASK_PREFIX}{task_id}"
    raw = await redis.get(key)
    cur = json.loads(raw) if raw else {"task_id": task_id, "started_at": time.time()}
    cur.update(updates)
    await redis.set(key, json.dumps(cur), ex=_AI_TASK_TTL_S)
    return cur


async def get_ai_task_state(task_id: str) -> dict | None:
    redis = get_redis()
    raw = await redis.get(f"{_AI_TASK_PREFIX}{task_id}")
    if not raw:
        return None
    return json.loads(raw)


async def task_evaluate_job(
    ctx: dict,
    task_id: str,
    user_id: str,
    job_id: str,
    force_override: bool = False,
    override_reason: str | None = None,
    force_draft: bool = False,
    use_deep: bool = False,
) -> dict:
    lane_label = "hiredot-deep" if use_deep else "hiredot-fast"
    await set_ai_task_state(
        task_id,
        {
            "status": "running",
            "stage": f"Stage-1 vector triage & Stage-2 8-Block evaluation ({lane_label})...",
        },
    )
    factory = get_session_factory()
    async with factory() as db:
        try:
            job = await db.get(CanonicalJob, UUID(job_id))
            if not job:
                await set_ai_task_state(
                    task_id,
                    {"status": "failed", "stage": "Failed", "error": "Job not found", "finished_at": time.time()},
                )
                return {"status": "failed", "error": "Job not found"}
            ev = await evaluate_job_for_user(
                db,
                user_id=UUID(user_id),
                job=job,
                force_override=force_override,
                override_reason=override_reason,
                force_draft=force_draft,
                use_deep=use_deep,
            )
            serialized = JobEvaluationOut.model_validate(ev).model_dump(mode="json")
            await set_ai_task_state(
                task_id,
                {
                    "status": "completed",
                    "stage": "Completed",
                    "evaluation": serialized,
                    "finished_at": time.time(),
                },
            )
            return {"status": "completed", "evaluation_id": str(ev.id)}
        except Exception as exc:
            await set_ai_task_state(
                task_id,
                {"status": "failed", "stage": "Failed", "error": str(exc), "finished_at": time.time()},
            )
            return {"status": "failed", "error": str(exc)}


async def task_generate_draft_answers(
    ctx: dict,
    task_id: str,
    user_id: str,
    evaluation_id: str,
    use_deep: bool = False,
) -> dict:
    lane_label = "hiredot-deep" if use_deep else "hiredot-fast"
    await set_ai_task_state(
        task_id,
        {
            "status": "running",
            "stage": f"Generating Block H draft answers ({lane_label})...",
        },
    )
    factory = get_session_factory()
    async with factory() as db:
        try:
            ev = await generate_draft_answers_for_evaluation(
                db,
                user_id=UUID(user_id),
                eval_id=UUID(evaluation_id),
                use_deep=use_deep,
            )
            serialized = JobEvaluationOut.model_validate(ev).model_dump(mode="json")
            await set_ai_task_state(
                task_id,
                {
                    "status": "completed",
                    "stage": "Completed",
                    "evaluation": serialized,
                    "finished_at": time.time(),
                },
            )
            return {"status": "completed", "evaluation_id": str(ev.id)}
        except Exception as exc:
            await set_ai_task_state(
                task_id,
                {"status": "failed", "stage": "Failed", "error": str(exc), "finished_at": time.time()},
            )
            return {"status": "failed", "error": str(exc)}


async def task_tailor_resume(
    ctx: dict,
    task_id: str,
    user_id: str,
    job_id: str | None = None,
    application_id: str | None = None,
    custom_content: dict | None = None,
    use_deep: bool = False,
) -> dict:
    lane_label = "custom_edit" if custom_content is not None else ("hiredot-deep" if use_deep else "hiredot-fast")
    await set_ai_task_state(
        task_id,
        {
            "status": "running",
            "stage": f"Tailoring CV ({lane_label}), verifying facts & compiling Typst PDF...",
        },
    )
    factory = get_session_factory()
    async with factory() as db:
        try:
            job = await db.get(CanonicalJob, UUID(job_id)) if job_id else None
            if job_id and not job:
                await set_ai_task_state(
                    task_id,
                    {"status": "failed", "stage": "Failed", "error": "Job not found", "finished_at": time.time()},
                )
                return {"status": "failed", "error": "Job not found"}
            resume = await tailor_and_verify_resume(
                db,
                user_id=UUID(user_id),
                job=job,
                application_id=UUID(application_id) if application_id else None,
                custom_content=custom_content,
                use_deep=use_deep,
            )
            serialized = TailoredResumeOut.model_validate(resume).model_dump(mode="json")
            await set_ai_task_state(
                task_id,
                {
                    "status": "completed",
                    "stage": "Completed",
                    "resume": serialized,
                    "finished_at": time.time(),
                },
            )
            return {"status": "completed", "resume_id": str(resume.id)}
        except Exception as exc:
            await set_ai_task_state(
                task_id,
                {"status": "failed", "stage": "Failed", "error": str(exc), "finished_at": time.time()},
            )
            return {"status": "failed", "error": str(exc)}


async def task_poll_ats_watchlists(ctx: dict) -> dict:
    factory = get_session_factory()
    bridge = AtsBridgeClient()
    async with factory() as db:
        companies = (
            await db.execute(
                select(Company).where(
                    Company.watchlist_count > 0,
                    Company.ats_provider.is_not(None),
                    Company.ats_provider != "",
                    Company.ats_board_token.is_not(None),
                    Company.ats_board_token != "",
                )
            )
        ).scalars().all()
        if not companies:
            return {
                "status": "idle",
                "message": "No watchlisted ATS boards configured",
                "found": 0,
                "new": 0,
                "deduped": 0,
                "errors": [],
            }
        run = IngestionRun(
            source_type="ats_watchlist_poll",
            query_params_json={"companies": [c.slug for c in companies]},
            started_at=datetime.now(UTC),
            status="running",
        )
        db.add(run)
        await db.flush()
        total_found = 0
        total_new = 0
        total_deduped = 0
        errors: list[str] = []

        for comp in companies:
            if not comp.domain and not comp.ats_board_token:
                continue
            careers_url = f"https://{comp.domain}/careers" if comp.domain else ""
            try:
                scan_res = await bridge.scan_company(
                    name=comp.name,
                    careers_url=careers_url,
                    provider=comp.ats_provider,
                    board_token=comp.ats_board_token,
                )
                if scan_res.get("error"):
                    errors.append(f"{comp.slug} ({comp.ats_provider}/{comp.ats_board_token}): {scan_res['error']}")
                    continue
                for j in scan_res.get("jobs", []):
                    total_found += 1
                    res = await upsert_canonical_job(
                        db,
                        IncomingJobPayload(
                            title=j.get("title") or "Untitled Role",
                            company_name=j.get("company") or comp.name,
                            source_url=j.get("url") or j.get("raw_url") or "",
                            source_type="ats_direct",
                            description_raw=j.get("description") or j.get("title") or "",
                            location_raw=j.get("location"),
                            work_mode=j.get("workplace_type") or "onsite",
                            external_id=j.get("external_id"),
                            ats_provider=scan_res.get("provider") or comp.ats_provider,
                        ),
                        bridge=bridge,
                    )
                    if res.created:
                        total_new += 1
                    elif res.deduped:
                        total_deduped += 1
            except Exception as exc:
                errors.append(f"{comp.slug}: {exc}")

        run.finished_at = datetime.now(UTC)
        run.jobs_found = total_found
        run.jobs_new = total_new
        run.jobs_deduped = total_deduped
        run.errors_json = errors
        run.status = "completed_with_errors" if errors else "completed"
        await db.commit()
        await dispatch_first_mover_alerts(db)
        return {"found": total_found, "new": total_new, "deduped": total_deduped, "errors": errors}


async def task_scrape_jobspy_boards(
    ctx: dict,
    search_term: str = "software engineer",
    location: str = "",
    site_names: list[str] | None = None,
) -> dict:
    factory = get_session_factory()
    async with factory() as db:
        outcome = await run_jobspy_ingestion(
            db,
            ScrapeRequest(
                site_names=site_names or ["indeed", "linkedin"],
                search_term=search_term,
                location=location,
                results_wanted=20,
                hours_old=24,
            ),
        )
        await dispatch_first_mover_alerts(db)
        return {
            "run_id": outcome.run_id,
            "found": outcome.jobs_found,
            "new": outcome.jobs_new,
            "deduped": outcome.jobs_deduped,
            "errors": outcome.errors,
            "warnings": outcome.warnings,
        }


async def task_sweep_liveness(ctx: dict) -> dict:
    factory = get_session_factory()
    async with factory() as db:
        return await sweep_stale_live_jobs(db)


async def task_gambit_pitch(
    ctx: dict,
    task_id: str,
    user_id: str,
    company_id: str,
    signals_text: str,
    use_deep: bool = False,
) -> dict:
    lane_label = "hiredot-deep" if use_deep else "hiredot-fast"
    await set_ai_task_state(
        task_id,
        {"status": "running", "stage": f"Generating Gambit pitch ({lane_label})..."},
    )
    factory = get_session_factory()
    async with factory() as db:
        try:
            company = await db.get(Company, UUID(company_id))
            if not company:
                await set_ai_task_state(
                    task_id,
                    {"status": "failed", "stage": "Failed", "error": "Company not found", "finished_at": time.time()},
                )
                return {"status": "failed", "error": "Company not found"}
            pitch = await generate_gambit_pitch(
                db,
                user_id=UUID(user_id),
                company=company,
                signals_text=signals_text,
                use_deep=use_deep,
            )
            await set_ai_task_state(
                task_id,
                {"status": "completed", "stage": "Completed", "pitch": pitch, "finished_at": time.time()},
            )
            return {"status": "completed"}
        except Exception as exc:
            await set_ai_task_state(
                task_id,
                {"status": "failed", "stage": "Failed", "error": str(exc), "finished_at": time.time()},
            )
            return {"status": "failed", "error": str(exc)}


async def run_reembed_for_user(db, user_id: UUID, limit: int = 100) -> dict:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    ).scalar_one_or_none()
    prof_reembedded = False
    emb_model = "none"
    if profile is not None:
        vecs, emb_model = await generate_embeddings_batch(db, user_id, [_profile_to_text(profile)], allow_system_embed=True)
        if vecs:
            profile.profile_embedding = vecs[0]
            prof_reembedded = True

    jobs = (
        await db.execute(
            select(CanonicalJob)
            .where(CanonicalJob.status == "live")
            .order_by(CanonicalJob.first_seen_at.desc())
            .limit(limit)
        )
    ).scalars().all()
    if jobs:
        from app.ai.calibration import build_job_embedding_text
        job_texts = [build_job_embedding_text(j.title, j.work_mode, j.location_raw, j.description_raw) for j in jobs]
        jvecs, emb_model = await generate_embeddings_batch(db, user_id, job_texts, allow_system_embed=True)
        for j, vec in zip(jobs, jvecs):
            j.embedding = vec

    await db.commit()
    return {
        "profile_reembedded": prof_reembedded,
        "jobs_reembedded": len(jobs),
        "embedding_model": emb_model,
    }


async def task_reembed_jobs(
    ctx: dict,
    task_id: str,
    user_id: str,
    limit: int = 100,
) -> dict:
    await set_ai_task_state(
        task_id,
        {"status": "running", "stage": f"Re-embedding profile & up to {limit} jobs..."},
    )
    factory = get_session_factory()
    async with factory() as db:
        try:
            res = await run_reembed_for_user(db, UUID(user_id), limit=limit)
            await set_ai_task_state(
                task_id,
                {"status": "completed", "stage": "Completed", "result": res, "finished_at": time.time()},
            )
            return {"status": "completed"}
        except Exception as exc:
            await set_ai_task_state(
                task_id,
                {"status": "failed", "stage": "Failed", "error": str(exc), "finished_at": time.time()},
            )
            return {"status": "failed", "error": str(exc)}




async def task_parse_resume_llm(
    ctx: dict,
    task_id: str,
    user_id: str,
    raw_text: str,
    auto_apply: bool = False,
    pdf_links: list[str] | None = None,
) -> dict:
    from app.ingestion.resume_parser import parse_resume_with_llm
    from app.models.auth import User

    await set_ai_task_state(task_id, {"status": "running", "stage": "Reading your resume with AI..."})
    factory = get_session_factory()
    async with factory() as db:
        try:
            user = await db.get(User, UUID(user_id))
            if not user:
                await set_ai_task_state(
                    task_id,
                    {"status": "failed", "stage": "Failed", "error": "User not found", "finished_at": time.time()},
                )
                return {"status": "failed", "error": "User not found"}
            parsed = await parse_resume_with_llm(db, user=user, raw_text=raw_text, pdf_links=pdf_links)
            if auto_apply:
                from sqlalchemy import select as _sel
                from app.ai.llm_router import generate_embeddings_batch
                from app.ai.pipeline import _profile_to_text
                from app.ingestion.resume_vault import apply_parsed_resume_to_profile
                from app.models.profile import CandidateProfile
                prof = (await db.execute(_sel(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
                if not prof:
                    prof = CandidateProfile(user_id=user.id, contact_json={"full_name": user.full_name, "email": user.email})
                    db.add(prof)
                    await db.flush()
                apply_parsed_resume_to_profile(prof, parsed, user, replace_profile=True, sync_location=True)
                vecs, _ = await generate_embeddings_batch(db, user.id, [_profile_to_text(prof)], allow_system_embed=True)
                if vecs:
                    prof.profile_embedding = vecs[0]
            await db.commit()
            await set_ai_task_state(
                task_id,
                {
                    "status": "completed",
                    "stage": "Completed",
                    "result": parsed,
                    "parser_used": parsed.get("parser_used"),
                    "finished_at": time.time(),
                },
            )
            return {"status": "completed", "parser_used": parsed.get("parser_used")}
        except Exception as exc:
            await set_ai_task_state(
                task_id,
                {"status": "failed", "stage": "Failed", "error": str(exc), "finished_at": time.time()},
            )
            return {"status": "failed", "error": str(exc)}


async def task_discover_for_user(
    ctx: dict,
    task_id: str,
    user_id: str,
    force: bool = False,
) -> dict:
    from app.ingestion.discovery import discover_for_user_profile, set_user_discovery_status

    await set_ai_task_state(task_id, {"status": "running", "stage": "Searching live job boards for your profile..."})
    await set_user_discovery_status(
        user_id,
        {"task_id": task_id, "status": "running", "stage": "Searching live job boards for your profile..."},
    )
    factory = get_session_factory()
    async with factory() as db:
        try:
            summary = await discover_for_user_profile(db, UUID(user_id), force=force)
            data = summary.to_dict()
            await set_ai_task_state(
                task_id,
                {"status": "completed", "stage": "Completed", "result": data, "finished_at": time.time()},
            )
            await set_user_discovery_status(
                user_id,
                {
                    "task_id": task_id,
                    "status": "completed",
                    "stage": f"Found {summary.jobs_new} new roles",
                    "jobs_new": summary.jobs_new,
                    "jobs_found": summary.jobs_found,
                    "finished_at": time.time(),
                },
            )
            return {"status": "completed", **data}
        except Exception as exc:
            await set_ai_task_state(
                task_id,
                {"status": "failed", "stage": "Failed", "error": str(exc), "finished_at": time.time()},
            )
            await set_user_discovery_status(
                user_id,
                {"task_id": task_id, "status": "failed", "stage": "Discovery paused", "error": str(exc), "finished_at": time.time()},
            )
            return {"status": "failed", "error": str(exc)}


async def task_discover_query(
    ctx: dict,
    task_id: str,
    user_id: str,
    query: str,
    location: str = "",
    work_mode: str | None = None,
    force: bool = False,
) -> dict:
    from app.ingestion.discovery import run_demand_discovery, set_user_discovery_status

    is_remote = True if (work_mode or "").lower() == "remote" else None
    label = f"Searching live boards for {query}" + (f" in {location}" if location else "") + "..."
    await set_ai_task_state(task_id, {"status": "running", "stage": label})
    await set_user_discovery_status(
        user_id, {"task_id": task_id, "status": "running", "stage": label, "query": query, "location": location}
    )
    factory = get_session_factory()
    async with factory() as db:
        try:
            summary = await run_demand_discovery(
                db,
                user_id=UUID(user_id),
                queries=[query],
                location=location,
                is_remote=is_remote,
                results_wanted=15,
                hours_old=168,
                force=force,
            )
            data = summary.to_dict()
            await set_ai_task_state(
                task_id,
                {"status": "completed", "stage": "Completed", "result": data, "finished_at": time.time()},
            )
            await set_user_discovery_status(
                user_id,
                {
                    "task_id": task_id,
                    "status": "completed",
                    "stage": f"Added {summary.jobs_new} new roles",
                    "jobs_new": summary.jobs_new,
                    "jobs_found": summary.jobs_found,
                    "query": query,
                    "location": location,
                    "finished_at": time.time(),
                },
            )
            return {"status": "completed", **data}
        except Exception as exc:
            await set_ai_task_state(
                task_id,
                {"status": "failed", "stage": "Failed", "error": str(exc), "finished_at": time.time()},
            )
            await set_user_discovery_status(
                user_id,
                {"task_id": task_id, "status": "failed", "stage": "Search unavailable", "error": str(exc), "finished_at": time.time()},
            )
            return {"status": "failed", "error": str(exc)}


async def task_refresh_active_discoveries(ctx: dict) -> dict:
    """Periodic 6-hour refresh of active user saved alerts and top (role, location) clusters."""
    from app.ingestion.discovery import discover_for_user_profile, run_demand_discovery
    from app.models.pipeline import SavedSearch

    factory = get_session_factory()
    refreshed = 0
    new_jobs = 0
    async with factory() as db:
        profiles = (
            await db.execute(select(CandidateProfile).where(CandidateProfile.target_roles.is_not(None)).limit(25))
        ).scalars().all()
        for prof in profiles:
            if not (prof.target_roles or prof.headline):
                continue
            try:
                res = await discover_for_user_profile(db, prof.user_id, force=False)
                refreshed += 1
                new_jobs += res.jobs_new
            except Exception:
                continue

        alerts = (
            await db.execute(select(SavedSearch).where(SavedSearch.alert_enabled.is_(True)).limit(30))
        ).scalars().all()
        for al in alerts:
            fjson = al.filters_json or {}
            q = str(fjson.get("q") or al.name or "").strip()
            loc = str(fjson.get("location") or "").strip()
            if len(q) >= 3:
                try:
                    res = await run_demand_discovery(
                        db,
                        user_id=al.user_id,
                        queries=[q],
                        location=loc,
                        results_wanted=12,
                        hours_old=168,
                        force=False,
                    )
                    new_jobs += res.jobs_new
                except Exception:
                    continue
        await dispatch_first_mover_alerts(db)
    return {"profiles_refreshed": refreshed, "new_jobs": new_jobs}


class WorkerSettings:
    functions = [
        task_evaluate_job,
        task_generate_draft_answers,
        task_tailor_resume,
        task_gambit_pitch,
        task_reembed_jobs,
        task_parse_resume_llm,
        task_discover_for_user,
        task_discover_query,
        task_refresh_active_discoveries,
        task_poll_ats_watchlists,
        task_scrape_jobspy_boards,
        task_sweep_liveness,
    ]
    cron_jobs = [
        cron(task_poll_ats_watchlists, minute={0, 30}),
        cron(task_sweep_liveness, minute=15, hour={2, 8, 14, 20}),
        cron(task_refresh_active_discoveries, minute=30, hour={0, 6, 12, 18}),
    ]
    job_timeout = 450
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
