"""Streamable-HTTP MCP Server (/mcp) authenticated via scoped X-API-Key."""
import json
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.ai.pipeline import evaluate_job_for_user
from app.core.database import get_db
from app.core.security import AuthContext, get_auth_context
from app.models.jobs import CanonicalJob, Company
from app.models.pipeline import Application, ApplicationEvent
from app.models.profile import CandidateProfile, StarStory
from app.routers.jobs import K_ANONYMITY_MIN_SAMPLES, serialize_job

router = APIRouter(tags=["mcp"])

MCP_TOOLS = [
    {
        "name": "search_jobs",
        "description": "Search live canonical jobs in HiredoT by keyword, work_mode, or country.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "work_mode": {"type": "string"},
                "limit": {"type": "integer", "default": 10},
            },
        },
    },
    {
        "name": "evaluate_job",
        "description": "Run the 8-block evaluation pipeline for a canonical_job_id against user MasterProfile.",
        "inputSchema": {
            "type": "object",
            "properties": {"job_id": {"type": "string"}},
            "required": ["job_id"],
        },
    },
    {
        "name": "get_pipeline",
        "description": "List user job applications across pipeline stages.",
        "inputSchema": {
            "type": "object",
            "properties": {"stage": {"type": "string"}},
        },
    },
    {
        "name": "add_application",
        "description": "Save a canonical job to the user application CRM pipeline (human-in-the-loop).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string"},
                "stage": {"type": "string", "default": "saved"},
                "notes": {"type": "string", "default": ""},
            },
            "required": ["job_id"],
        },
    },
    {
        "name": "get_star_stories",
        "description": "Retrieve user verified STAR interview stories.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "get_company_dossier",
        "description": "Get company intelligence, k-anonymous response speed, and live roles.",
        "inputSchema": {
            "type": "object",
            "properties": {"company_name_or_id": {"type": "string"}},
            "required": ["company_name_or_id"],
        },
    },
    {
        "name": "get_profile_summary",
        "description": "Get candidate domain, seniority band, salary floor, notice period, visa status, and deal breakers.",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


def _require_mcp_auth(ctx: AuthContext) -> None:
    if ctx.auth_method == "api_key" and "*" not in ctx.scopes and "mcp:invoke" not in ctx.scopes:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="API key missing mcp:invoke scope",
        )


async def _dispatch_tool(
    name: str, args: dict[str, Any], ctx: AuthContext, db: AsyncSession
) -> Any:
    user = ctx.user
    if name == "search_jobs":
        q = str(args.get("query") or "").strip()
        wm = args.get("work_mode")
        lim = min(25, max(1, int(args.get("limit", 10))))
        stmt = (
            select(CanonicalJob)
            .join(Company, CanonicalJob.company_id == Company.id)
            .where(CanonicalJob.status == "live")
            .options(selectinload(CanonicalJob.company), selectinload(CanonicalJob.sources))
        )
        if q:
            stmt = stmt.where(
                or_(CanonicalJob.title.ilike(f"%{q}%"), Company.name.ilike(f"%{q}%"))
            )
        if wm:
            stmt = stmt.where(CanonicalJob.work_mode == wm)
        rows = (await db.execute(stmt.order_by(CanonicalJob.first_seen_at.desc()).limit(lim))).scalars().all()
        return [serialize_job(j).model_dump(mode="json") for j in rows]

    if name == "evaluate_job":
        job = await db.get(CanonicalJob, UUID(args["job_id"]))
        if not job:
            raise ValueError("Job not found")
        ev = await evaluate_job_for_user(db, user_id=user.id, job=job, force_override=True)
        return {
            "job_id": str(job.id),
            "overall_score": float(ev.overall_score),
            "recommendation": ev.recommendation,
            "blocks": ev.blocks_json,
        }

    if name == "get_pipeline":
        stmt = select(Application).where(Application.user_id == user.id)
        if args.get("stage"):
            stmt = stmt.where(Application.stage == args["stage"])
        apps = (await db.execute(stmt.order_by(Application.updated_at.desc()))).scalars().all()
        return [
            {
                "id": str(a.id),
                "canonical_job_id": str(a.canonical_job_id),
                "stage": a.stage,
                "applied_at": a.applied_at.isoformat() if a.applied_at else None,
                "notes_md": a.notes_md,
            }
            for a in apps
        ]

    if name == "add_application":
        job_id = UUID(args["job_id"])
        job = await db.get(CanonicalJob, job_id)
        if not job:
            raise ValueError("Job not found")
        existing = (
            await db.execute(
                select(Application).where(
                    Application.user_id == user.id,
                    Application.canonical_job_id == job.id,
                )
            )
        ).scalar_one_or_none()
        if existing:
            return {"id": str(existing.id), "stage": existing.stage, "already_exists": True}
        app_rec = Application(
            user_id=user.id,
            canonical_job_id=job.id,
            company_id=job.company_id,
            stage=args.get("stage", "saved"),
            source_channel="mcp",
            notes_md=args.get("notes", ""),
        )
        db.add(app_rec)
        await db.flush()
        db.add(
            ApplicationEvent(
                application_id=app_rec.id,
                from_stage=None,
                to_stage=app_rec.stage,
                trigger="manual",
                metadata_json={"via": "mcp"},
            )
        )
        await db.commit()
        return {"id": str(app_rec.id), "stage": app_rec.stage, "already_exists": False}

    if name == "get_star_stories":
        rows = (
            await db.execute(select(StarStory).where(StarStory.user_id == user.id))
        ).scalars().all()
        return [
            {
                "id": str(s.id),
                "title": s.title,
                "competency_tags": s.competency_tags,
                "provenance": s.provenance,
                "result": s.result,
            }
            for s in rows
        ]

    if name == "get_company_dossier":
        key = str(args["company_name_or_id"]).strip()
        comp = None
        try:
            comp = await db.get(Company, UUID(key))
        except ValueError:
            comp = (
                await db.execute(select(Company).where(Company.name.ilike(f"%{key}%")))
            ).scalars().first()
        if not comp:
            raise ValueError("Company not found")
        return {
            "id": str(comp.id),
            "name": comp.name,
            "domain": comp.domain,
            "on_time_sla_badge": comp.on_time_sla_badge,
            "median_response_hours": (
                comp.median_response_hours
                if comp.response_sample_count >= K_ANONYMITY_MIN_SAMPLES
                else None
            ),
            "response_sample_count": comp.response_sample_count,
        }

    if name == "get_profile_summary":
        prof = (
            await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
        ).scalar_one_or_none()
        if not prof:
            return {"configured": False}
        return {
            "headline": prof.headline,
            "domain": prof.domain,
            "seniority_band": prof.seniority_band,
            "search_tempo": prof.search_tempo,
            "min_salary": prof.min_salary,
            "salary_currency": prof.salary_currency,
            "notice_period_days": prof.notice_period_days,
            "visa_status": prof.visa_status,
            "deal_breakers": prof.deal_breakers_json or {},
            "completed_jit_modules": prof.completed_jit_modules or [],
        }

    raise ValueError(f"Unknown MCP tool: {name}")


@router.get("/mcp")
async def mcp_info(ctx: AuthContext = Depends(get_auth_context)) -> dict:
    _require_mcp_auth(ctx)
    return {
        "name": "hiredot-mcp",
        "version": "1.0.0",
        "transport": "streamable-http",
        "tools": [t["name"] for t in MCP_TOOLS],
    }


@router.post("/mcp")
async def mcp_rpc(
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
    db: AsyncSession = Depends(get_db),
) -> dict:
    _require_mcp_auth(ctx)
    body = await request.json()
    rpc_id = body.get("id")
    method = body.get("method")
    params = body.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": {
                "protocolVersion": "2025-03-26",
                "serverInfo": {"name": "hiredot-mcp", "version": "1.0.0"},
                "capabilities": {"tools": {}},
            },
        }
    if method == "notifications/initialized":
        return {"jsonrpc": "2.0", "id": rpc_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": rpc_id, "result": {"tools": MCP_TOOLS}}
    if method == "tools/call":
        tool_name = params.get("name", "")
        tool_args = params.get("arguments") or {}
        try:
            res = await _dispatch_tool(tool_name, tool_args, ctx, db)
            return {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(res, default=str)}]
                },
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "error": {"code": -32000, "message": str(exc)},
            }
    return {
        "jsonrpc": "2.0",
        "id": rpc_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }
