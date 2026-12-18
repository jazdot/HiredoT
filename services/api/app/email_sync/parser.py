"""Deterministic + optional LLM inbound email classifier with Untrusted Data isolation."""
from datetime import UTC, datetime
import email as py_email
from email.header import decode_header
import imaplib
import re
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_router import call_structured_llm, log_ai_usage
from app.ai.prompts.eval_rubric import wrap_untrusted_jd
from app.core.crypto import decrypt_secret
from app.models.auth import UserEmailConfig
from app.models.jobs import CanonicalJob, Company
from app.models.pipeline import (
    Application,
    ApplicationEvent,
    Contact,
    InboundEmailLog,
    Notification,
)
from app.routers.applications import recompute_company_responsiveness

STAGE_RULES: list[tuple[str, float, list[re.Pattern]]] = [
    (
        "offer",
        0.93,
        [
            re.compile(r"\boffer\s+letter\b", re.I),
            re.compile(r"\bpleased\s+to\s+extend\s+(an\s+)?offer\b", re.I),
            re.compile(r"\bcompensation\s+package\b", re.I),
        ],
    ),
    (
        "interview",
        0.92,
        [
            re.compile(r"\binterview\s+(invitation|invite|scheduled|confirmation)\b", re.I),
            re.compile(r"\binvite\s+you\s+to\s+(an\s+)?interview\b", re.I),
            re.compile(r"\bschedule\s+(a\s+)?(call|chat|interview|screen)\b", re.I),
            re.compile(r"BEGIN:VCALENDAR", re.I),
        ],
    ),
    (
        "assessment",
        0.90,
        [
            re.compile(r"\bonline\s+assessment\b", re.I),
            re.compile(r"\b(hackerrank|codility|codesignal|take-home)\b", re.I),
            re.compile(r"\bcoding\s+(challenge|assessment)\b", re.I),
        ],
    ),
    (
        "rejected",
        0.91,
        [
            re.compile(r"\bnot\s+(be\s+)?moving\s+forward\b", re.I),
            re.compile(r"\bunfortunately\b.{0,80}\b(other\s+candidates|not\s+selected|cannot\s+offer)\b", re.I),
            re.compile(r"\bpursue\s+other\s+candidates\b", re.I),
            re.compile(r"\bregret\s+to\s+inform\b", re.I),
        ],
    ),
    (
        "applied",
        0.88,
        [
            re.compile(r"\bthank\s+you\s+for\s+applying\b", re.I),
            re.compile(r"\bapplication\s+(has\s+been\s+)?received\b", re.I),
            re.compile(r"\bwe\s+received\s+your\s+application\b", re.I),
        ],
    ),
]


class EmailClassificationResult(BaseModel):
    detected_stage: str | None = None
    confidence: float = Field(ge=0.0, le=1.0, default=0.0)
    company_hint: str | None = None
    role_hint: str | None = None
    matched_signals: list[str] = Field(default_factory=list)


def classify_email_deterministic(subject: str, body_text: str) -> EmailClassificationResult:
    combined = f"{subject}\n{body_text}"
    for stage, conf, patterns in STAGE_RULES:
        hits = []
        for pat in patterns:
            m = pat.search(combined)
            if m:
                hits.append(m.group(0))
        if hits:
            return EmailClassificationResult(
                detected_stage=stage,
                confidence=conf,
                matched_signals=hits,
            )

    # Weak fallback heuristics -> confidence < 0.85 so confirmation banner triggers instead of auto-move
    lower = combined.lower()
    if "interview" in lower:
        return EmailClassificationResult(detected_stage="interview", confidence=0.72, matched_signals=["interview keyword"])
    if "assessment" in lower:
        return EmailClassificationResult(detected_stage="assessment", confidence=0.70, matched_signals=["assessment keyword"])
    if "application" in lower and ("update" in lower or "status" in lower):
        return EmailClassificationResult(detected_stage="rejected", confidence=0.60, matched_signals=["application status update"])
    return EmailClassificationResult(detected_stage=None, confidence=0.0, matched_signals=[])


def _extract_domain(email_addr: str) -> str:
    parts = (email_addr or "").strip().lower().split("@")
    return parts[1] if len(parts) == 2 else ""


async def _match_application(
    db: AsyncSession,
    user_id: UUID,
    sender_email: str,
    subject: str,
    body_text: str,
) -> Application | None:
    apps = (
        await db.execute(
            select(Application)
            .where(Application.user_id == user_id)
            .order_by(Application.updated_at.desc())
        )
    ).scalars().all()
    if not apps:
        return None

    comp_ids = list({a.company_id for a in apps})
    job_ids = list({a.canonical_job_id for a in apps})
    comps = {
        c.id: c
        for c in (await db.execute(select(Company).where(Company.id.in_(comp_ids)))).scalars().all()
    }
    jobs = {
        j.id: j
        for j in (await db.execute(select(CanonicalJob).where(CanonicalJob.id.in_(job_ids)))).scalars().all()
    }

    sender_dom = _extract_domain(sender_email)
    haystack = f"{subject} {body_text}".lower()

    best_app: Application | None = None
    best_score = 0
    for app in apps:
        comp = comps.get(app.company_id)
        job = jobs.get(app.canonical_job_id)
        score = 0
        if comp and comp.domain and sender_dom and comp.domain.lower() in sender_dom:
            score += 5
        if comp and comp.name.lower() in haystack:
            score += 3
        if job and job.title.lower() in haystack:
            score += 4
        if score > best_score:
            best_score = score
            best_app = app
    return best_app if best_score >= 3 else None


async def process_inbound_email(
    db: AsyncSession,
    *,
    user_id: UUID,
    sender_email: str,
    subject: str,
    body_text: str,
    sender_name: str | None = None,
    prefer_llm: bool = False,
    completion_fn: Any = None,
) -> InboundEmailLog:
    classification = classify_email_deterministic(subject, body_text)
    if prefer_llm or classification.detected_stage is None:
        llm_res, _m, _meta = await call_structured_llm(
            db,
            user_id=user_id,
            feature="email_parse",
            system_prompt="Classify job application email into detected_stage (applied|assessment|interview|offer|rejected|null) and confidence (0..1). Return strict JSON.",
            user_prompt=f"From: {sender_email}\nSubject: {subject}\n\n{wrap_untrusted_jd(body_text[:4000])}",
            schema_cls=EmailClassificationResult,
            use_deep=False,
            completion_fn=completion_fn,
        )
        if llm_res is not None:
            classification = llm_res
        else:
            await log_ai_usage(
                db,
                user_id=user_id,
                feature="email_parse",
                provider="deterministic",
                model="email-regex",
                prompt_tokens=0,
                completion_tokens=0,
                latency_ms=1,
            )

    matched_app = await _match_application(db, user_id, sender_email, subject, body_text)
    now = datetime.now(UTC)
    prev_stage = matched_app.stage if matched_app else None
    applied_auto = False

    if (
        matched_app
        and classification.detected_stage
        and classification.confidence >= 0.85
        and matched_app.stage != classification.detected_stage
    ):
        matched_app.stage = classification.detected_stage
        if classification.detected_stage in ("assessment", "interview", "offer", "rejected"):
            if matched_app.applied_at and not matched_app.first_response_at:
                matched_app.first_response_at = now
                await recompute_company_responsiveness(db, matched_app.company_id)
        elif classification.detected_stage == "applied" and not matched_app.applied_at:
            matched_app.applied_at = now

        db.add(
            ApplicationEvent(
                application_id=matched_app.id,
                from_stage=prev_stage,
                to_stage=classification.detected_stage,
                trigger="email_sync",
                metadata_json={"sender": sender_email, "subject": subject, "confidence": classification.confidence},
            )
        )
        applied_auto = True

    # Log recruiter contact if sender email is new for this user
    if sender_email and "@" in sender_email:
        existing_contact = (
            await db.execute(
                select(Contact).where(
                    Contact.user_id == user_id,
                    Contact.email == sender_email.strip().lower(),
                )
            )
        ).scalar_one_or_none()
        if not existing_contact and matched_app:
            db.add(
                Contact(
                    user_id=user_id,
                    company_id=matched_app.company_id,
                    name=sender_name or sender_email.split("@")[0],
                    email=sender_email.strip().lower(),
                    relationship="recruiter",
                    last_contacted_at=now,
                )
            )

    log = InboundEmailLog(
        user_id=user_id,
        application_id=matched_app.id if matched_app else None,
        sender_email=sender_email.strip()[:320],
        subject=subject.strip()[:500],
        detected_stage=classification.detected_stage,
        previous_stage=prev_stage,
        confidence=classification.confidence,
        applied_automatically=applied_auto,
        extracted_json=classification.model_dump(),
    )
    db.add(log)
    await db.flush()

    if matched_app and classification.detected_stage and not applied_auto and matched_app.stage != classification.detected_stage:
        db.add(
            Notification(
                user_id=user_id,
                kind="email_sync_confirm",
                title=f"Confirm stage change to {classification.detected_stage}",
                body=f"Email from {sender_email}: {subject}",
                payload_json={
                    "email_log_id": str(log.id),
                    "application_id": str(matched_app.id),
                    "detected_stage": classification.detected_stage,
                    "confidence": classification.confidence,
                },
            )
        )

    await db.commit()
    await db.refresh(log)
    return log


def _decode_mime(raw: str | None) -> str:
    if not raw:
        return ""
    parts = decode_header(raw)
    out = []
    for text, enc in parts:
        if isinstance(text, bytes):
            out.append(text.decode(enc or "utf-8", errors="replace"))
        else:
            out.append(str(text))
    return "".join(out)


def fetch_recent_imap_messages(cfg: UserEmailConfig, limit: int = 10) -> list[dict]:
    """Read-only IMAP fetch (never modifies or sends employer emails)."""
    if not cfg.imap_host or not cfg.imap_username or not cfg.encrypted_imap_password:
        return []
    password = decrypt_secret(cfg.encrypted_imap_password)
    conn = imaplib.IMAP4_SSL(cfg.imap_host, cfg.imap_port or 993)
    try:
        conn.login(cfg.imap_username, password)
        conn.select(cfg.mailbox_folder or "INBOX", readonly=True)
        _typ, data = conn.search(None, "ALL")
        ids = (data[0] or b"").split()[-limit:]
        messages = []
        for msg_id in ids:
            _t, msg_data = conn.fetch(msg_id, "(RFC822)")
            raw_bytes = msg_data[0][1] if msg_data and isinstance(msg_data[0], tuple) else None
            if not raw_bytes:
                continue
            parsed = py_email.message_from_bytes(raw_bytes)
            body = ""
            if parsed.is_multipart():
                for part in parsed.walk():
                    if part.get_content_type() == "text/plain":
                        payload = part.get_payload(decode=True)
                        if payload:
                            body += payload.decode("utf-8", errors="replace")
            else:
                payload = parsed.get_payload(decode=True)
                if payload:
                    body = payload.decode("utf-8", errors="replace")
            messages.append(
                {
                    "sender_email": _decode_mime(parsed.get("From")),
                    "subject": _decode_mime(parsed.get("Subject")),
                    "body_text": body[:8000],
                }
            )
        return messages
    finally:
        try:
            conn.logout()
        except Exception:
            pass
