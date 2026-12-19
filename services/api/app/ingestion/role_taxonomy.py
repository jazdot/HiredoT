"""Phase 16 Deterministic Domain Role Taxonomy & High-Yield Query Expansion."""
from __future__ import annotations

import hashlib
import re
from typing import Any

# Domain taxonomy: bucket -> (anchor_terms, negative_domain_terms, expanded_queries)
DOMAIN_TAXONOMY: dict[str, dict[str, Any]] = {
    "automotive": {
        "cluster": "automotive-embedded",
        "anchors": (
            "automotive", "infotainment", "ivi", "aaos", "android automotive",
            "carplay", "android auto", "canoe", "canalyzer", "capl", "autosar",
            "adas", "hil", "sil", "ecu", "can bus", "automotive ethernet",
            "iso 26262", "aspice", "qnx", "embedded", "vehicle", "cockpit",
            "telematics", "bcm", "dspace", "j1939", "some/ip", "lin ", "flexray",
        ),
        "title_anchors": (
            "automotive", "infotainment", "ivi", "aaos", "android automotive",
            "adas", "hil", "sil", "ecu", "autosar", "embedded", "vehicle",
            "cockpit", "telematics", "validation", "canoe", "capl", "carplay",
            "system test", "feature validation", "powertrain", "ev ", "bms",
            "firmware", "hardware-in-the-loop", "diagnostics", "uds",
        ),
        "conflicts": (
            "flutter", "react native", "ui developer", "frontend developer",
            "web developer", "product designer", "ui/ux", "ux designer",
            "graphic designer", "ios developer", "account executive", "b2b sales",
            "digital marketing", "seo ", "content writer", "hr executive",
            "recruiter", "facilities", "maintenance supervisor", "sales manager",
            "devops engineer", "site reliability", "interior / exterior design",
            "civil engineer", "sap ", "oracle consultant", "salesforce",
        ),
        "queries": [
            "Automotive Infotainment Engineer",
            "Android Automotive AAOS",
            "Automotive Validation HIL CANoe",
            "Embedded Automotive Testing",
            "ADAS Validation Engineer",
        ],
    },
    "cloud_devops": {
        "cluster": "cloud-devops-5g",
        "anchors": (
            "kubernetes", "docker", "devops", "sre", "site reliability",
            "terraform", "aws", "azure", "gcp", "ci/cd", "helm", "istio",
            "prometheus", "grafana", "cloud platform", "infrastructure", "linux",
            "5g", "3gpp", "openran", "ansible", "jenkins", "argocd", "gitops",
        ),
        "title_anchors": (
            "devops", "sre", "site reliability", "cloud", "kubernetes", "platform",
            "infrastructure", "5g", "openran", "telecom", "systems engineer",
            "release engineer", "devsecops", "network engineer",
        ),
        "conflicts": (
            "product designer", "ui/ux", "ux designer", "graphic designer",
            "account executive", "sales", "hr ", "recruiter", "automotive interior",
            "flutter", "android automotive", "hil test", "canoe", "content writer",
        ),
        "queries": [
            "Senior DevOps Engineer",
            "Kubernetes Platform Engineer",
            "Cloud SRE Engineer",
            "Infrastructure Terraform AWS",
            "5G Cloud Platform Engineer",
        ],
    },
    "design": {
        "cluster": "product-uiux-design",
        "anchors": (
            "figma", "design system", "product designer", "ui/ux", "ux design",
            "ui design", "interaction design", "user research", "usability testing",
            "wireframe", "prototype", "prototyping", "sketch", "framer", "webflow",
            "visual design", "service design", "adobe xd",
        ),
        "title_anchors": (
            "designer", "design", "ux", "ui/ux", "user experience",
            "user interface", "researcher", "design systems", "interaction",
        ),
        "conflicts": (
            "devops", "kubernetes", "terraform", "backend engineer", "automotive",
            "hil ", "canoe", "autosar", "account executive", "recruiter", "sap ",
            "data engineer", "embedded", "firmware", "maintenance",
        ),
        "queries": [
            "Senior Product Designer",
            "UI UX Designer Figma",
            "Design Systems Designer",
            "UX Researcher Product",
            "Interaction Designer",
        ],
    },
    "ai_data": {
        "cluster": "ai-ml-data",
        "anchors": (
            "machine learning", "llm", "genai", "rag", "pytorch", "tensorflow",
            "nlp", "computer vision", "data engineer", "spark", "airflow",
            "snowflake", "bigquery", "dbt", "pgvector", "onnx", "vllm", "mlops",
        ),
        "title_anchors": (
            "ai", "ml", "machine learning", "data engineer", "data scientist",
            "genai", "llm", "nlp", "computer vision", "mlops", "analytics engineer",
        ),
        "conflicts": (
            "product designer", "ui/ux", "account executive", "recruiter",
            "flutter", "interior design", "facilities", "maintenance supervisor",
        ),
        "queries": [
            "Senior AI ML Engineer",
            "GenAI LLM Engineer",
            "Data Engineer Python Spark",
            "MLOps Platform Engineer",
        ],
    },
    "hardware_vlsi": {
        "cluster": "hardware-vlsi-robotics",
        "anchors": (
            "verilog", "systemverilog", "vhdl", "asic", "fpga", "rtl", "uvm",
            "vlsi", "semiconductor", "pcb", "ros2", "robotics", "gazebo", "slam",
            "lidar", "synthesis", "timing", "physical design",
        ),
        "title_anchors": (
            "vlsi", "asic", "fpga", "rtl", "verification", "semiconductor",
            "hardware", "robotics", "ros", "pcb", "silicon", "dft",
        ),
        "conflicts": (
            "product designer", "ui/ux", "flutter", "react native",
            "account executive", "recruiter", "digital marketing", "devops",
        ),
        "queries": [
            "VLSI Verification Engineer",
            "ASIC RTL Design Engineer",
            "FPGA Embedded Hardware Engineer",
            "Robotics ROS2 Engineer",
        ],
    },
    "qa_sdet": {
        "cluster": "qa-sdet-automation",
        "anchors": (
            "sdet", "selenium", "playwright", "cypress", "appium", "pytest",
            "test automation", "qa automation", "quality assurance", "postman",
        ),
        "title_anchors": (
            "qa", "sdet", "test", "testing", "quality", "automation",
        ),
        "conflicts": (
            "product designer", "ui/ux", "account executive", "recruiter", "sales",
        ),
        "queries": [
            "SDET Test Automation Engineer",
            "Senior QA Automation Engineer",
            "Playwright Selenium QA Engineer",
        ],
    },
    "finance_ops": {
        "cluster": "finance-business-ops",
        "anchors": (
            "financial modeling", "fp&a", "accounting", "valuation", "excel",
            "sap", "erp", "audit", "business analyst", "operations", "strategy",
            "salesforce", "meddpicc", "revenue",
        ),
        "title_anchors": (
            "finance", "financial", "analyst", "accountant", "fp&a",
            "operations", "strategy", "audit", "controller", "business ops",
        ),
        "conflicts": (
            "flutter", "kubernetes", "autosar", "canoe", "verilog", "firmware",
        ),
        "queries": [
            "Senior Financial Analyst",
            "Business Operations Analyst",
            "FP&A Finance Manager",
        ],
    },
    "software": {
        "cluster": "software-backend-fullstack",
        "anchors": (
            "python", "java", "go", "golang", "typescript", "javascript", "react",
            "node.js", "fastapi", "django", "spring boot", "postgresql", "redis",
            "microservices", "distributed systems", "backend", "fullstack", "api",
        ),
        "title_anchors": (
            "software", "backend", "full stack", "fullstack", "frontend",
            "engineer", "developer", "architect", "api", "distributed",
        ),
        "conflicts": (
            "product designer", "ui/ux", "account executive", "recruiter",
            "hr ", "maintenance supervisor", "facilities", "digital marketing",
            "automotive interior", "civil engineer", "nurse",
        ),
        "queries": [
            "Senior Backend Engineer",
            "Full Stack Software Engineer",
            "Python FastAPI Engineer",
            "Distributed Systems Engineer",
        ],
    },
}


def detect_domain_bucket(
    domain: str | None = None,
    target_roles: list[str] | None = None,
    skills: list[Any] | None = None,
    headline: str | None = None,
) -> str:
    blob = " ".join(
        [
            str(domain or ""),
            str(headline or ""),
            " ".join(str(r) for r in (target_roles or [])),
            " ".join(str(s.get("name", "") if isinstance(s, dict) else s) for s in (skills or [])),
        ]
    ).lower()

    scores: dict[str, int] = {}
    for bucket, meta in DOMAIN_TAXONOMY.items():
        if bucket == "software":
            continue
        cnt = sum(1 for a in meta["anchors"] if a in blob)
        if cnt > 0:
            scores[bucket] = cnt
    if scores:
        # Give automotive strong priority when automotive/infotainment terms are present
        if "automotive" in scores and any(k in blob for k in ("automotive", "infotainment", "canoe", "capl", "aaos", "autosar")):
            return "automotive"
        if "design" in scores and any(k in blob for k in ("figma", "ui/ux", "product designer", "ux design", "design system")):
            return "design"
        return max(scores, key=lambda k: scores[k])
    return "software"


def expand_role_queries(
    *,
    domain: str | None = None,
    target_roles: list[str] | None = None,
    skills: list[Any] | None = None,
    headline: str | None = None,
    max_queries: int = 5,
) -> tuple[str, list[str]]:
    """Return (cluster_slug, list_of_focused_queries) deterministically in <1ms."""
    bucket = detect_domain_bucket(domain, target_roles, skills, headline)
    meta = DOMAIN_TAXONOMY.get(bucket, DOMAIN_TAXONOMY["software"])

    queries: list[str] = []
    seen: set[str] = set()

    def _add(q: str) -> None:
        qc = re.sub(r"\s+", " ", (q or "")).strip()
        if len(qc) >= 3 and qc.lower() not in seen and len(queries) < max_queries:
            seen.add(qc.lower())
            queries.append(qc)

    # Combine user's top target role + curated taxonomy synonyms for maximum recall
    for q in meta["queries"]:
        _add(q)
    for r in (target_roles or [])[:2]:
        _add(str(r))
    if headline:
        _add(headline)

    return meta["cluster"], queries[:max_queries]


def cluster_cache_key(cluster_slug: str, region_code: str) -> str:
    raw = f"{cluster_slug.lower()}|{region_code.lower()}"
    return f"hiredot:discover:cluster:{hashlib.sha1(raw.encode('utf-8')).hexdigest()[:16]}"


def has_domain_conflict(bucket: str, job_title: str, job_desc: str = "") -> bool:
    meta = DOMAIN_TAXONOMY.get(bucket)
    if not meta:
        return False
    tl = (job_title or "").lower()
    # Explicit conflict inside job TITLE is a hard cross-domain mismatch
    return any(c in tl for c in meta.get("conflicts", ()))


def has_domain_anchor(bucket: str, job_title: str, job_desc: str = "") -> bool:
    meta = DOMAIN_TAXONOMY.get(bucket)
    if not meta:
        return True
    tl = (job_title or "").lower()
    dl = (job_desc or "")[:800].lower()
    if any(t in tl for t in meta.get("title_anchors", ())):
        return True
    desc_hits = sum(1 for a in meta.get("anchors", ()) if a in dl)
    return desc_hits >= 2
