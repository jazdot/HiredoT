"""Phase 15 Curated Multi-Domain Public ATS Registry & Dynamic Onboarding Recommendations."""
from __future__ import annotations

from typing import Any

# Real, well-known employers grouped by industry domain (for onboarding Watchlists & ATS seeds)
DOMAIN_ATS_REGISTRY: dict[str, list[dict[str, str]]] = {
    "automotive": [
        {"name": "Bosch Global Software", "slug": "bosch", "domain": "bosch.com", "ats_provider": "smartrecruiters"},
        {"name": "Rivian", "slug": "rivian", "domain": "rivian.com", "ats_provider": "greenhouse"},
        {"name": "Zoox", "slug": "zoox", "domain": "zoox.com", "ats_provider": "lever"},
        {"name": "Aurora Innovation", "slug": "aurora", "domain": "aurora.tech", "ats_provider": "greenhouse"},
        {"name": "Lucid Motors", "slug": "lucid-motors", "domain": "lucidmotors.com", "ats_provider": "greenhouse"},
        {"name": "Applied Intuition", "slug": "applied-intuition", "domain": "appliedintuition.com", "ats_provider": "greenhouse"},
        {"name": "Aptiv", "slug": "aptiv", "domain": "aptiv.com", "ats_provider": "workday"},
        {"name": "Continental Automotive", "slug": "continental", "domain": "continental.com", "ats_provider": "smartrecruiters"},
        {"name": "Mercedes-Benz R&D", "slug": "mercedes-benz-rd", "domain": "mercedes-benz.com", "ats_provider": "workday"},
        {"name": "Volvo Group", "slug": "volvo-group", "domain": "volvogroup.com", "ats_provider": "workday"},
    ],
    "cloud_telecom": [
        {"name": "Cloudflare", "slug": "cloudflare", "domain": "cloudflare.com", "ats_provider": "greenhouse"},
        {"name": "Datadog", "slug": "datadog", "domain": "datadoghq.com", "ats_provider": "greenhouse"},
        {"name": "Grafana Labs", "slug": "grafana-labs", "domain": "grafana.com", "ats_provider": "greenhouse"},
        {"name": "Tailscale", "slug": "tailscale", "domain": "tailscale.com", "ats_provider": "greenhouse"},
        {"name": "GitLab", "slug": "gitlab", "domain": "gitlab.com", "ats_provider": "greenhouse"},
        {"name": "Canonical", "slug": "canonical", "domain": "canonical.com", "ats_provider": "greenhouse"},
        {"name": "Fastly", "slug": "fastly", "domain": "fastly.com", "ats_provider": "greenhouse"},
        {"name": "HashiCorp", "slug": "hashicorp", "domain": "hashicorp.com", "ats_provider": "greenhouse"},
    ],
    "ai_data": [
        {"name": "Anthropic", "slug": "anthropic", "domain": "anthropic.com", "ats_provider": "greenhouse"},
        {"name": "Scale AI", "slug": "scale-ai", "domain": "scale.com", "ats_provider": "greenhouse"},
        {"name": "Databricks", "slug": "databricks", "domain": "databricks.com", "ats_provider": "greenhouse"},
        {"name": "Hugging Face", "slug": "hugging-face", "domain": "huggingface.co", "ats_provider": "lever"},
        {"name": "Weights & Biases", "slug": "wandb", "domain": "wandb.ai", "ats_provider": "greenhouse"},
        {"name": "Perplexity", "slug": "perplexity", "domain": "perplexity.ai", "ats_provider": "ashby"},
        {"name": "Anyscale", "slug": "anyscale", "domain": "anyscale.com", "ats_provider": "ashby"},
    ],
    "software": [
        {"name": "Stripe", "slug": "stripe", "domain": "stripe.com", "ats_provider": "greenhouse"},
        {"name": "Linear", "slug": "linear", "domain": "linear.app", "ats_provider": "ashby"},
        {"name": "Vercel", "slug": "vercel", "domain": "vercel.com", "ats_provider": "greenhouse"},
        {"name": "Supabase", "slug": "supabase", "domain": "supabase.com", "ats_provider": "ashby"},
        {"name": "Notion", "slug": "notion", "domain": "notion.so", "ats_provider": "ashby"},
        {"name": "Plaid", "slug": "plaid", "domain": "plaid.com", "ats_provider": "lever"},
    ],
    "design": [
        {"name": "Figma", "slug": "figma", "domain": "figma.com", "ats_provider": "greenhouse"},
        {"name": "Linear", "slug": "linear", "domain": "linear.app", "ats_provider": "ashby"},
        {"name": "Canva", "slug": "canva", "domain": "canva.com", "ats_provider": "smartrecruiters"},
        {"name": "Framer", "slug": "framer", "domain": "framer.com", "ats_provider": "ashby"},
        {"name": "Webflow", "slug": "webflow", "domain": "webflow.com", "ats_provider": "greenhouse"},
        {"name": "Notion", "slug": "notion", "domain": "notion.so", "ats_provider": "ashby"},
        {"name": "Stripe", "slug": "stripe", "domain": "stripe.com", "ats_provider": "greenhouse"},
    ],
    "hardware_robotics": [
        {"name": "Samsara", "slug": "samsara", "domain": "samsara.com", "ats_provider": "greenhouse"},
        {"name": "Anduril", "slug": "anduril", "domain": "anduril.com", "ats_provider": "greenhouse"},
        {"name": "Skydio", "slug": "skydio", "domain": "skydio.com", "ats_provider": "greenhouse"},
        {"name": "Figure AI", "slug": "figure-ai", "domain": "figure.ai", "ats_provider": "ashby"},
        {"name": "Applied Intuition", "slug": "applied-intuition", "domain": "appliedintuition.com", "ats_provider": "greenhouse"},
        {"name": "Rivian", "slug": "rivian", "domain": "rivian.com", "ats_provider": "greenhouse"},
    ],
    "finance_ops": [
        {"name": "Rippling", "slug": "rippling", "domain": "rippling.com", "ats_provider": "greenhouse"},
        {"name": "Brex", "slug": "brex", "domain": "brex.com", "ats_provider": "greenhouse"},
        {"name": "Ramp", "slug": "ramp", "domain": "ramp.com", "ats_provider": "ashby"},
        {"name": "Mercury", "slug": "mercury", "domain": "mercury.com", "ats_provider": "greenhouse"},
        {"name": "Gusto", "slug": "gusto", "domain": "gusto.com", "ats_provider": "greenhouse"},
        {"name": "Stripe", "slug": "stripe", "domain": "stripe.com", "ats_provider": "greenhouse"},
    ],
}


def resolve_domain_bucket(
    domain: str | None = None,
    target_roles: list[str] | None = None,
    skills: list[Any] | None = None,
) -> str:
    blob = " ".join(
        [
            str(domain or ""),
            " ".join(str(r) for r in (target_roles or [])),
            " ".join(str(s.get("name", "") if isinstance(s, dict) else s) for s in (skills or [])),
        ]
    ).lower()

    if any(k in blob for k in ("automotive", "infotainment", "canoe", "capl", "autosar", "aaos", "carplay", "android auto", "hil", "ecu", "embedded")):
        return "automotive"
    if any(k in blob for k in ("design", "figma", "ui/ux", "ux ", "product designer", "wireframe", "prototyp")):
        return "design"
    if any(k in blob for k in ("robotics", "ros2", "hardware", "verilog", "asic", "fpga", "semiconductor", "pcb", "lidar")):
        return "hardware_robotics"
    if any(k in blob for k in ("5g", "telecom", "openran", "3gpp", "cloud", "devops", "kubernetes", "sre", "terraform")):
        return "cloud_telecom"
    if any(k in blob for k in ("ai", "ml", "llm", "genai", "pytorch", "data engineer", "rag", "snowflake")):
        return "ai_data"
    if any(k in blob for k in ("finance", "analyst", "accounting", "sales", "gtm", "operations", "salesforce")):
        return "finance_ops"
    return "software"


def get_curated_companies_for_domain(
    domain: str | None = None,
    target_roles: list[str] | None = None,
    skills: list[Any] | None = None,
) -> list[dict[str, str]]:
    bucket = resolve_domain_bucket(domain, target_roles, skills)
    return list(DOMAIN_ATS_REGISTRY.get(bucket, DOMAIN_ATS_REGISTRY["software"]))
