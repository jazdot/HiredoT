#!/usr/bin/env python3
"""Idempotent seed script populating realistic HiredoT demo data."""
import asyncio
from datetime import UTC, datetime, timedelta
from pathlib import Path
import os
import sys

API_DIR = Path(__file__).resolve().parents[1] / "services" / "api"
sys.path.insert(0, str(API_DIR))

from sqlalchemy import select
from app.ai.pipeline import evaluate_job_for_user
from app.core.crypto import hash_password
from app.core.database import get_session_factory, reset_engine
from app.ingestion.deduplicator import IncomingJobPayload, upsert_canonical_job
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company, CompanyWatchlist
from app.models.observability import EmployerProfile
from app.models.pipeline import Application, ApplicationEvent, Contact, Interview, SavedSearch, Task
from app.models.profile import CandidateProfile, StarStory
from app.pdf.typst_compiler import tailor_and_verify_resume


async def seed() -> None:
    factory = get_session_factory()
    async with factory() as db:
        now = datetime.now(UTC)

        # 1. Candidate Demo User
        cand = (
            await db.execute(select(User).where(User.email == "demo@hiredot.app"))
        ).scalar_one_or_none()
        if not cand:
            cand = User(
                email="demo@hiredot.app",
                password_hash=hash_password("HiredoT2026!"),
                full_name="Alex Mercer",
                role="candidate",
                timezone="UTC",
                preferences_json={"theme": "light"},
                inbound_track_alias="track+demoalex@inbound.hiredot.app",
            )
            db.add(cand)
            await db.flush()

        profile = (
            await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == cand.id))
        ).scalar_one_or_none()
        if not profile:
            profile = CandidateProfile(
                user_id=cand.id,
                headline="Senior Distributed Systems & Full-Stack Engineer",
                summary="7 years designing high-throughput Python, FastAPI, PostgreSQL, and TypeScript platforms.",
                target_roles=["Staff Backend Engineer", "Senior Platform Engineer", "Full-Stack Tech Lead"],
                target_locations=["USA", "UK", "UAE", "Remote"],
                work_modes=["remote", "hybrid"],
                min_salary=140000,
                salary_currency="USD",
                years_experience=7,
                visa_status="Authorized",
                contact_json={
                    "full_name": "Alex Mercer",
                    "email": "demo@hiredot.app",
                    "phone": "+1-415-555-0192",
                    "location": "San Francisco, CA",
                    "links": ["https://github.com/alexmercer", "https://linkedin.com/in/alexmercer"],
                },
                skills_json=["Python", "FastAPI", "PostgreSQL", "pgvector", "Redis", "TypeScript", "React", "Docker"],
                experiences_json=[
                    {
                        "company": "Meridian Cloud",
                        "location": "San Francisco, CA",
                        "title": "Senior Platform Engineer",
                        "dates": "2022 - Present",
                        "bullets": [
                            "Reduced p95 ingestion API latency by 42% using Redis caching and PostgreSQL partial indexes.",
                            "Architected multi-tenant event pipeline processing 18M daily webhook events with 99.95% uptime.",
                        ],
                    },
                    {
                        "company": "ScaleForge",
                        "location": "Remote",
                        "title": "Backend Engineer",
                        "dates": "2019 - 2022",
                        "bullets": [
                            "Built Python and FastAPI microservices replacing legacy monolith endpoints, cutting deploy time by 50%.",
                            "Migrated 4 TB analytics cluster to PostgreSQL 16 with zero downtime.",
                        ],
                    },
                ],
                education_json=[
                    {"degree": "B.S.", "field": "Computer Science", "institution": "University of Washington", "dates": "2018"}
                ],
                projects_json=[
                    {
                        "name": "PgVector Job Ranker",
                        "description": "Open-source semantic matcher using PostgreSQL HNSW indexes.",
                        "bullets": ["Sub-15ms cosine top-k retrieval over 250k job embeddings."],
                    }
                ],
                proof_points_json=["Reduced p95 ingestion API latency by 42%", "99.95% pipeline uptime"],
            )
            db.add(profile)
            await db.flush()

        # 2. Employer Demo User
        emp = (
            await db.execute(select(User).where(User.email == "talent@ontime.dev"))
        ).scalar_one_or_none()
        if not emp:
            emp = User(
                email="talent@ontime.dev",
                password_hash=hash_password("HiredoT2026!"),
                full_name="Jordan Blake",
                role="employer",
                timezone="UTC",
                preferences_json={"theme": "light"},
                inbound_track_alias="track+ontimedev@inbound.hiredot.app",
            )
            db.add(emp)
            await db.flush()

        # 3. Canonical Jobs across diverse trust & First-Mover signals
        demo_jobs = [
            (
                IncomingJobPayload(
                    title="Staff Backend Engineer (Python & pgvector)",
                    company_name="OnTime Labs",
                    company_domain="ontime.dev",
                    source_url="https://ontime.dev/careers/staff-backend",
                    source_type="employer",
                    location_raw="San Francisco, CA / Remote",
                    location_country="USA",
                    work_mode="remote",
                    min_exp_years=5,
                    salary_min=185000,
                    salary_max=225000,
                    salary_currency="USD",
                    is_employer_direct=True,
                    description_raw="Build low-latency Python, FastAPI, PostgreSQL, pgvector, and Redis pipelines.",
                ),
                now - timedelta(minutes=25),
            ),
            (
                IncomingJobPayload(
                    title="Senior Distributed Systems Engineer",
                    company_name="Ashby Robotics",
                    company_domain="ashbyrobotics.ai",
                    ats_provider="ashby",
                    ats_board_token="ashbyrobotics",
                    source_url="https://jobs.ashbyhq.com/ashbyrobotics/dist-sys-01",
                    source_type="ats_direct",
                    location_raw="London, UK (Hybrid)",
                    location_country="UK",
                    work_mode="hybrid",
                    min_exp_years=5,
                    salary_min=120000,
                    salary_max=150000,
                    salary_currency="GBP",
                    description_raw="Own distributed ingestion using Python, PostgreSQL, Redis, and Docker.",
                ),
                now - timedelta(minutes=45),
            ),
            (
                IncomingJobPayload(
                    title="Principal Full-Stack Engineer (React + FastAPI)",
                    company_name="NovaCloud",
                    company_domain="novacloud.io",
                    ats_provider="greenhouse",
                    source_url="https://boards.greenhouse.io/novacloud/jobs/4412",
                    source_type="ats_direct",
                    location_raw="Dubai, UAE",
                    location_country="UAE",
                    work_mode="hybrid",
                    min_exp_years=6,
                    salary_min=150000,
                    salary_max=190000,
                    salary_currency="USD",
                    description_raw="Lead TypeScript, React 19, Python, and FastAPI product architecture.",
                ),
                now - timedelta(hours=5),
            ),
            (
                IncomingJobPayload(
                    title="Platform Reliability Engineer",
                    company_name="Vortex AI",
                    company_domain="vortex.ai",
                    source_url="https://www.linkedin.com/jobs/view/77112233",
                    source_type="linkedin",
                    location_raw="Bengaluru, India",
                    location_country="India",
                    work_mode="onsite",
                    min_exp_years=4,
                    salary_min=4500000,
                    salary_max=6500000,
                    salary_currency="INR",
                    description_raw="Operate PostgreSQL, Redis, Docker, and Python telemetry services.",
                ),
                now - timedelta(days=12),
            ),
        ]

        created_jobs: list[CanonicalJob] = []
        for payload, seen_at in demo_jobs:
            res = await upsert_canonical_job(db, payload, now=seen_at)
            created_jobs.append(res.canonical_job)

        # Set responsiveness & SLA metadata on demo companies
        ontime_comp = (await db.execute(select(Company).where(Company.slug == "ontime-labs"))).scalar_one()
        ontime_comp.is_verified_employer = True
        ontime_comp.on_time_sla_badge = True
        ontime_comp.median_response_hours = 48.0
        ontime_comp.response_sample_count = 14

        nova_comp = (await db.execute(select(Company).where(Company.slug == "novacloud"))).scalar_one()
        nova_comp.median_response_hours = 96.0
        nova_comp.response_sample_count = 8

        vortex_job = created_jobs[3]
        vortex_job.repost_count_90d = 2

        ep = (await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == emp.id))).scalar_one_or_none()
        if not ep:
            db.add(
                EmployerProfile(
                    user_id=emp.id,
                    company_id=ontime_comp.id,
                    verified_domain="ontime.dev",
                    sla_committed_days=10,
                )
            )

        # Watchlist OnTime Labs
        wl = (
            await db.execute(
                select(CompanyWatchlist).where(
                    CompanyWatchlist.user_id == cand.id,
                    CompanyWatchlist.company_id == ontime_comp.id,
                )
            )
        ).scalar_one_or_none()
        if not wl:
            db.add(CompanyWatchlist(user_id=cand.id, company_id=ontime_comp.id))
            ontime_comp.watchlist_count = 1

        await db.commit()

        # Seed 1 STAR story, 1 Evaluation, 1 Application, 1 Contact, 1 Task, 1 SavedSearch
        existing_stories = (await db.execute(select(StarStory).where(StarStory.user_id == cand.id))).scalars().all()
        if not existing_stories:
            db.add(
                StarStory(
                    user_id=cand.id,
                    title="Cutting p95 API latency by 42%",
                    competency_tags=["Performance", "PostgreSQL"],
                    situation="Ingestion pipeline tail latency spiked during burst events.",
                    task="Cut p95 latency under 100ms without adding database nodes.",
                    action="Added Redis read-through caching and partial PostgreSQL indexes.",
                    result="Reduced p95 ingestion API latency by 42% while preserving 99.95% uptime.",
                    provenance="profile_verified",
                    verified_at=now,
                )
            )

        existing_apps = (await db.execute(select(Application).where(Application.user_id == cand.id))).scalars().all()
        if not existing_apps:
            app1 = Application(
                user_id=cand.id,
                canonical_job_id=created_jobs[0].id,
                company_id=created_jobs[0].company_id,
                stage="interview",
                applied_at=now - timedelta(days=4),
                first_response_at=now - timedelta(days=2),
                source_channel="employer",
                notes_md="Strong stack alignment on pgvector + FastAPI.",
            )
            app2 = Application(
                user_id=cand.id,
                canonical_job_id=created_jobs[1].id,
                company_id=created_jobs[1].company_id,
                stage="applied",
                applied_at=now - timedelta(days=6),
                source_channel="ats_direct",
                notes_md="Direct Ashby application submitted.",
            )
            db.add_all([app1, app2])
            await db.flush()
            db.add_all(
                [
                    ApplicationEvent(application_id=app1.id, from_stage=None, to_stage="applied", trigger="manual"),
                    ApplicationEvent(application_id=app1.id, from_stage="applied", to_stage="interview", trigger="email_sync"),
                    ApplicationEvent(application_id=app2.id, from_stage=None, to_stage="applied", trigger="manual"),
                    Contact(
                        user_id=cand.id,
                        company_id=ontime_comp.id,
                        name="Jordan Blake",
                        role_title="Head of Talent",
                        email="talent@ontime.dev",
                        relationship="recruiter",
                    ),
                    Interview(
                        user_id=cand.id,
                        application_id=app1.id,
                        round_name="Architecture Deep Dive",
                        scheduled_at=now + timedelta(days=2),
                        duration_mins=60,
                        prep_notes_md="Review pgvector HNSW indexing story.",
                    ),
                    Task(
                        user_id=cand.id,
                        application_id=app2.id,
                        title="Send follow-up note to Ashby Robotics",
                        priority="high",
                        due_at=now + timedelta(days=1),
                    ),
                    SavedSearch(
                        user_id=cand.id,
                        name="Remote Python + FastAPI",
                        filters_json={"q": "Python", "work_mode": "remote"},
                        alert_enabled=True,
                        alert_channels=["in_app"],
                    ),
                ]
            )
        await db.commit()

        # Evaluate top job & compile 1 valid resume if ats-bridge is reachable
        try:
            await evaluate_job_for_user(db, user_id=cand.id, job=created_jobs[0], force_override=True)
            await tailor_and_verify_resume(db, user_id=cand.id, job=created_jobs[0])
        except Exception as exc:
            print(f"Note: optional bridge step skipped/warned: {exc}")

    await reset_engine()
    print("Seed demo completed cleanly.")


if __name__ == "__main__":
    if os.environ.get("ALLOW_DEMO_SEED", "false").lower() != "true":
        print("Refusing to seed demo data: set ALLOW_DEMO_SEED=true to proceed.")
        raise SystemExit(1)
    asyncio.run(seed())
