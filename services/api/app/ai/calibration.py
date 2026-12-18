"""Deterministic Score Calibration Engine & Structured 450-Char Job Card Builder."""
import re
from typing import Iterable

from app.ai.prompts.eval_rubric import clean_and_truncate_jd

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
    cleaned = clean_and_truncate_jd(description_raw or "", max_chars=2000)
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
    legit_flag = bool(legitimacy_risk_flag or repost_count_90d >= 3 or len(inj_list) > 0)

    base = (0.40 * t_fit) + (0.25 * d_fit) + (0.20 * l_fit) + (0.15 * e_depth)
    penalty = (0.35 * capped_miss) + (0.40 if exp_flag else 0.0) + (0.30 if legit_flag else 0.0)
    raw = max(1.0, min(5.0, base - penalty))
    if inj_list:
        # Untrusted injection payloads cannot inflate an evaluation into stretch/strong_apply
        raw = min(raw, 2.9)

    overall_score = round(raw, 1)
    if overall_score >= 4.0:
        recommendation = "strong_apply"
    elif overall_score >= 3.0:
        recommendation = "stretch"
    else:
        recommendation = "skip"

    meta = {
        "sub_scores": {
            "technical_fit": t_fit,
            "domain_fit": d_fit,
            "level_fit": l_fit,
            "evidence_depth": e_depth,
        },
        "penalties": {
            "missing_must_have_count": miss_cnt,
            "experience_gap_flag": exp_flag,
            "legitimacy_risk_flag": legit_flag,
            "total_penalty": round(penalty, 2),
        },
        "weighted_base": round(base, 2),
    }
    return overall_score, recommendation, meta
