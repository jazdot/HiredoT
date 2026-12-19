"""Phase 16 Expanded Verified Multi-Domain Public ATS Registry."""
from __future__ import annotations

from typing import Any

# Public, verified ATS board metadata grouped by domain bucket
DOMAIN_ATS_REGISTRY: dict[str, list[dict[str, str]]] = {
    "automotive": [
        {"name": "Bosch Global Software", "slug": "bosch", "domain": "bosch.com", "ats_provider": "smartrecruiters"},
        {"name": "Harman International", "slug": "harman", "domain": "harman.com", "ats_provider": "workday"},
        {"name": "Aptiv", "slug": "aptiv", "domain": "aptiv.com", "ats_provider": "workday"},
        {"name": "NVIDIA", "slug": "nvidia", "domain": "nvidia.com", "ats_provider": "workday"},
        {"name": "Qualcomm", "slug": "qualcomm", "domain": "qualcomm.com", "ats_provider": "workday"},
        {"name": "Rivian", "slug": "rivian", "domain": "rivian.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/rivian"},
        {"name": "Zoox", "slug": "zoox", "domain": "zoox.com", "ats_provider": "lever", "careers_url": "https://jobs.lever.co/zoox"},
        {"name": "Aurora Innovation", "slug": "aurora", "domain": "aurora.tech", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/aurora"},
        {"name": "Lucid Motors", "slug": "lucid-motors", "domain": "lucidmotors.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/lucidmotors"},
        {"name": "Applied Intuition", "slug": "applied-intuition", "domain": "appliedintuition.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/appliedintuition"},
        {"name": "Waymo", "slug": "waymo", "domain": "waymo.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/waymo"},
        {"name": "Waabi", "slug": "waabi", "domain": "waabi.ai", "ats_provider": "lever", "careers_url": "https://jobs.lever.co/waabi"},
        {"name": "Forvia", "slug": "forvia", "domain": "forvia.com", "ats_provider": "smartrecruiters"},
        {"name": "Valeo", "slug": "valeo", "domain": "valeo.com", "ats_provider": "workday"},
        {"name": "KPIT Technologies", "slug": "kpit", "domain": "kpit.com", "ats_provider": "workday"},
        {"name": "Continental Automotive", "slug": "continental", "domain": "continental.com", "ats_provider": "smartrecruiters"},
    ],
    "cloud_devops": [
        {"name": "Cloudflare", "slug": "cloudflare", "domain": "cloudflare.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/cloudflare"},
        {"name": "Datadog", "slug": "datadog", "domain": "datadoghq.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/datadog"},
        {"name": "Grafana Labs", "slug": "grafana-labs", "domain": "grafana.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/grafanalabs"},
        {"name": "Tailscale", "slug": "tailscale", "domain": "tailscale.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/tailscale"},
        {"name": "GitLab", "slug": "gitlab", "domain": "gitlab.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/gitlab"},
        {"name": "Canonical", "slug": "canonical", "domain": "canonical.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/canonical"},
        {"name": "Fastly", "slug": "fastly", "domain": "fastly.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/fastly"},
    ],
    "ai_data": [
        {"name": "Anthropic", "slug": "anthropic", "domain": "anthropic.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/anthropic"},
        {"name": "Scale AI", "slug": "scale-ai", "domain": "scale.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/scaleai"},
        {"name": "Databricks", "slug": "databricks", "domain": "databricks.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/databricks"},
        {"name": "Weights & Biases", "slug": "wandb", "domain": "wandb.ai", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/wandb"},
        {"name": "Perplexity", "slug": "perplexity", "domain": "perplexity.ai", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/perplexity"},
        {"name": "Anyscale", "slug": "anyscale", "domain": "anyscale.com", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/anyscale"},
    ],
    "software": [
        {"name": "Stripe", "slug": "stripe", "domain": "stripe.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/stripe"},
        {"name": "Linear", "slug": "linear", "domain": "linear.app", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/linear"},
        {"name": "Vercel", "slug": "vercel", "domain": "vercel.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/vercel"},
        {"name": "Supabase", "slug": "supabase", "domain": "supabase.com", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/supabase"},
        {"name": "Notion", "slug": "notion", "domain": "notion.so", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/notion"},
        {"name": "Plaid", "slug": "plaid", "domain": "plaid.com", "ats_provider": "lever", "careers_url": "https://jobs.lever.co/plaid"},
    ],
    "design": [
        {"name": "Figma", "slug": "figma", "domain": "figma.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/figma"},
        {"name": "Linear", "slug": "linear", "domain": "linear.app", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/linear"},
        {"name": "Canva", "slug": "canva", "domain": "canva.com", "ats_provider": "smartrecruiters"},
        {"name": "Framer", "slug": "framer", "domain": "framer.com", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/framer"},
        {"name": "Webflow", "slug": "webflow", "domain": "webflow.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/webflow"},
        {"name": "Notion", "slug": "notion", "domain": "notion.so", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/notion"},
    ],
    "hardware_vlsi": [
        {"name": "Samsara", "slug": "samsara", "domain": "samsara.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/samsara"},
        {"name": "Anduril", "slug": "anduril", "domain": "anduril.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/anduril"},
        {"name": "Skydio", "slug": "skydio", "domain": "skydio.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/skydio"},
        {"name": "Applied Intuition", "slug": "applied-intuition", "domain": "appliedintuition.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/appliedintuition"},
        {"name": "NVIDIA", "slug": "nvidia", "domain": "nvidia.com", "ats_provider": "workday"},
    ],
    "finance_ops": [
        {"name": "Rippling", "slug": "rippling", "domain": "rippling.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/rippling"},
        {"name": "Brex", "slug": "brex", "domain": "brex.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/brex"},
        {"name": "Ramp", "slug": "ramp", "domain": "ramp.com", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/ramp"},
        {"name": "Mercury", "slug": "mercury", "domain": "mercury.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/mercury"},
        {"name": "Stripe", "slug": "stripe", "domain": "stripe.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/stripe"},
    ],
    "qa_sdet": [
        {"name": "GitLab", "slug": "gitlab", "domain": "gitlab.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/gitlab"},
        {"name": "Datadog", "slug": "datadog", "domain": "datadoghq.com", "ats_provider": "greenhouse", "careers_url": "https://boards.greenhouse.io/datadog"},
        {"name": "Linear", "slug": "linear", "domain": "linear.app", "ats_provider": "ashby", "careers_url": "https://jobs.ashbyhq.com/linear"},
    ],
}


def resolve_domain_bucket(
    domain: str | None = None,
    target_roles: list[str] | None = None,
    skills: list[Any] | None = None,
) -> str:
    from app.ingestion.role_taxonomy import detect_domain_bucket

    return detect_domain_bucket(domain, target_roles, skills)


def get_curated_companies_for_domain(
    domain: str | None = None,
    target_roles: list[str] | None = None,
    skills: list[Any] | None = None,
) -> list[dict[str, str]]:
    bucket = resolve_domain_bucket(domain, target_roles, skills)
    return list(DOMAIN_ATS_REGISTRY.get(bucket, DOMAIN_ATS_REGISTRY["software"]))


def get_direct_ats_scan_targets(bucket: str, limit: int = 3) -> list[dict[str, str]]:
    """Return verified zero-cost Greenhouse/Lever/Ashby direct ATS boards for a domain bucket."""
    entries = DOMAIN_ATS_REGISTRY.get(bucket, DOMAIN_ATS_REGISTRY["software"])
    scannable = [
        e for e in entries
        if e.get("careers_url") and e.get("ats_provider") in ("greenhouse", "lever", "ashby")
    ]
    return scannable[:limit]
