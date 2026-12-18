"""Deterministic Score Calibration Engine, JD Sanitizer & 450-Char Job Card Builder."""
from decimal import Decimal, ROUND_HALF_UP
import re
from typing import Iterable

from app.ai.prompts.eval_rubric import INJECTION_PATTERNS, clean_and_truncate_jd

# Common high-signal skills scanned deterministically for compact job embedding cards
_CANONICAL_SKILLS = [
    "Python", "FastAPI", "Django", "Flask", "TypeScript", "JavaScript", "React", "Next.js", "Node.js",
    "Go", "Golang", "Rust", "Java", "Kotlin", "C++", "C#", "Scala", "SQL", "PostgreSQL", "MySQL",
    "Redis", "Kafka", "RabbitMQ", "Celery", "pgvector", "Elasticsearch", "ClickHouse", "Snowflake",
    "Databricks", "Spark", "Airflow", "dbt", "Kubernetes", "Docker", "Terraform", "AWS", "GCP", "Azure",
    "Linux", "GraphQL", "gRPC", "Microservices", "PyTorch", "TensorFlow", "ONNX", "LLM", "RAG", "vLLM",
    "5G", "3GPP", "Solidity", "Salesforce", "B2B Sales",
]

_SKILL_PATTERNS = [
    (skill, re.compile(rf"(?<!\w){re.escape(skill)}(?!\w)", re.IGNORECASE))
    for skill in _CANONICAL_SKILLS
]

_BOILERPLATE_LINE_RE = re.compile(
    r"^(?:about\s+(?:us|the\s+company)|who\s+we\s+are|benefits|perks|compensation\s*&\s*benefits|"
    r"equal\s+opportunity|why\s+join\s+us|our\s+mission|company\s+overview)\b",
    re.IGNORECASE,
)

_XML_DELIM_RE = re.compile(r"<\s*/?\s*untrusted_external_data\s*>", re.IGNORECASE)
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")


def sanitize_jd_for_inference(raw_jd: str) -> tuple[str, bool]:
    """Detect & strip prompt-injection directive lines/clauses before building LLM input.

    Never mutates stored database text; returns (sanitized_text, deterministic_injection_flag).
    """
    text = (raw_jd or "").replace("\r\n", "\n")
    detected = False
    clean_lines: list[str] = []

    for raw_line in text.split("\n"):
        line = raw_line
        if _XML_DELIM_RE.search(line):
            detected = True
            line = _XML_DELIM_RE.sub(" ", line)
        line = line.strip()
        if not line:
            continue

        kept_segments: list[str] = []
        for seg in _SENTENCE_SPLIT_RE.split(line):
            seg_clean = seg.strip()
            if not seg_clean:
                continue
            if any(pat.search(seg_clean) for pat in INJECTION_PATTERNS):
                detected = True
                continue
            kept_segments.append(seg_clean)

        if kept_segments:
            clean_lines.append(" ".join(kept_segments))

    sanitized = re.sub(r"\n{3,}", "\n\n", "\n".join(clean_lines)).strip()
    return sanitized, detected


def extract_jd_skills(text: str, limit: int = 8) -> list[str]:
    found: list[str] = []
    for skill, pat in _SKILL_PATTERNS:
        if pat.search(text or ""):
            found.append(skill)
            if len(found) >= limit:
                break
    return found


def build_job_embedding_text(
    title: str,
    work_mode: str | None = None,
    location: str | None = None,
    description_raw: str | None = None,
    max_chars: int = 450,
) -> str:
    """Build deterministic <=450-char structured semantic card for fast ONNX INT8 Stage-1 embeddings."""
    sanitized_desc, _ = sanitize_jd_for_inference(description_raw or "")
    cleaned = clean_and_truncate_jd(sanitized_desc, max_chars=2000)
    skills = extract_jd_skills(f"{title} {cleaned}", limit=8)

    summary_lines: list[str] = []
    for raw_line in cleaned.splitlines():
        line = re.sub(r"^[-•*\s]+", "", raw_line).strip()
        if len(line) < 18:
            continue
        if _BOILERPLATE_LINE_RE.match(line):
            continue
        summary_lines.append(line)
        if len(" ".join(summary_lines)) >= 240:
            break

    core_summary = " ".join(summary_lines) if summary_lines else re.sub(r"\s+", " ", cleaned)[:220]
    skills_str = ", ".join(skills) if skills else "General"
    prefix = f"{(title or '').strip()} | {work_mode or 'onsite'} | {(location or 'Flexible').strip()} | Skills: {skills_str} | "
    remaining = max(40, max_chars - len(prefix))
    card = prefix + re.sub(r"\s+", " ", core_summary).strip()[:remaining]
    return card[:max_chars].strip()


def calibrate_evaluation_score(
    *,
    technical_fit: int,
    domain_fit: int,
    level_fit: int,
    evidence_depth: int,
    missing_must_have_count: int = 0,
    experience_gap_flag: bool = False,
    legitimacy_risk_flag: bool = False,
    stage1_exp_gap: bool = False,
    repost_count_90d: int = 0,
    injection_hits: Iterable[str] | None = None,
    prompt_injection_detected: bool = False,
) -> tuple[float, str, dict]:
    """Compute calibrated overall score & recommendation deterministically from sub_scores and penalties."""
    t_fit = max(1, min(5, int(technical_fit)))
    d_fit = max(1, min(5, int(domain_fit)))
    l_fit = max(1, min(5, int(level_fit)))
    e_depth = max(1, min(5, int(evidence_depth)))

    miss_cnt = max(0, min(5, int(missing_must_have_count)))
    capped_miss = min(miss_cnt, 3)
    exp_flag = bool(experience_gap_flag or stage1_exp_gap)
    inj_list = list(injection_hits or [])
    prompt_inj = bool(prompt_injection_detected or len(inj_list) > 0)
    legit_flag = bool(legitimacy_risk_flag or repost_count_90d >= 3 or prompt_inj)

    if prompt_inj:
        t_fit = min(t_fit, 2)
        d_fit = min(d_fit, 2)
        l_fit = min(l_fit, 2)
        e_depth = min(e_depth, 2)

    base_dec = (
        Decimal("0.40") * Decimal(t_fit)
        + Decimal("0.25") * Decimal(d_fit)
        + Decimal("0.20") * Decimal(l_fit)
        + Decimal("0.15") * Decimal(e_depth)
    )
    miss_rate = Decimal("0.15") if t_fit <= 3 else Decimal("0.25")
    penalty_dec = (
        (miss_rate * Decimal(capped_miss))
        + (Decimal("0.40") if exp_flag else Decimal("0.00"))
        + (Decimal("0.30") if legit_flag else Decimal("0.00"))
    )

    raw_dec = max(Decimal("1.0"), min(Decimal("5.0"), base_dec - penalty_dec))
    if prompt_inj:
        raw_dec = min(raw_dec, Decimal("2.0"))

    overall_score = float(raw_dec.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))
    if prompt_inj or overall_score < 3.0:
        recommendation = "skip"
    elif overall_score >= 4.0:
        recommendation = "strong_apply"
    else:
        recommendation = "stretch"

    meta = {
        "sub_scores": {
            "technical_fit": t_fit,
            "domain_fit": d_fit,
            "level_fit": l_fit,
            "evidence_depth": e_depth,
        },
        "sub_scores_withheld": prompt_inj,
        "penalties": {
            "missing_must_have_count": miss_cnt,
            "experience_gap_flag": exp_flag,
            "legitimacy_risk_flag": legit_flag,
            "total_penalty": float(penalty_dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
        },
        "weighted_base": float(base_dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
    }
    return overall_score, recommendation, meta
