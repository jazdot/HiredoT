"""Phase 16 unit tests: geo aliases, taxonomy, canonical match gate, SSE progressive parser, locked CV tailor."""
from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.ai.geo import is_staffing_agency, locations_compatible, parse_location_tokens
from app.ai.matching import BEST_MATCH_MIN_PCT, compute_canonical_match
from app.ai.sse_eval import _try_extract_json_key, build_instant_snapshot, format_sse
from app.ingestion.role_taxonomy import (
    cluster_cache_key,
    detect_domain_bucket,
    expand_role_queries,
    has_domain_anchor,
    has_domain_conflict,
)
from app.pdf.typst_compiler import (
    SparseProfileError,
    _assemble_locked_tailored,
    _normalize_offending_claims,
    _strip_meta_placeholders,
    build_deterministic_diff_summary,
    deterministic_tailor_content,
    tailor_and_verify_resume,
)
from app.ai.prompts.eval_rubric import TailoredExpUpdate, TailoredLockedLLMOutput


def test_geo_india_bengaluru_aliases():
    for raw in ("KA, India", "India-Bengaluru", "Bangalore, Karnataka", "Bengaluru, KA, India"):
        status, score, label = locations_compatible(["Bengaluru"], raw, "India", "onsite")
        assert status in ("exact_city", "same_region"), f"Expected exact_city/same_region for {raw}, got {status} ({label})"
        assert score >= 0.85

    status_us, _, _ = locations_compatible(["Bengaluru"], "San Jose, CA", "United States", "onsite")
    assert status_us == "mismatch"

    status_rem, _, _ = locations_compatible(["Bengaluru"], "Remote", "Global", "remote", wants_remote=True)
    assert status_rem == "remote"

    assert is_staffing_agency("2COMS Consulting")
    assert is_staffing_agency("Ampcus Inc")
    assert not is_staffing_agency("NVIDIA")


def test_taxonomy_expansion_and_automotive_conflict_gate():
    bucket = detect_domain_bucket("custom", ["Automotive Validation Engineer"], ["CAN", "CANoe", "HIL"], "Automotive Validation Engineer")
    assert bucket == "automotive"

    cluster_slug, queries = expand_role_queries(domain=bucket, target_roles=["Automotive Validation Engineer"], skills=["CAN", "CANoe"], headline="Automotive Validation Engineer")
    assert 3 <= len(queries) <= 5
    ck = cluster_cache_key(cluster_slug, "IN")
    assert ck.startswith("hiredot:discover:cluster:")

    assert has_domain_conflict("automotive", "Senior Flutter Developer", "Build iOS and Android apps with Dart and Firebase")
    assert has_domain_conflict("automotive", "Product Designer", "Figma, design systems, prototyping, user research")
    assert not has_domain_conflict("automotive", "Automotive Infotainment HIL Test Engineer", "CAN, CANoe, CAPL, Android Automotive OS")
    assert has_domain_anchor("automotive", "Embedded Software Engineer - ADAS", "C++, AUTOSAR, CANoe")


def test_canonical_match_blocks_cross_domain_and_us_onsite():
    now = datetime.now(UTC)
    profile = SimpleNamespace(
        domain="custom",
        headline="Automotive Validation Engineer",
        target_roles=["Automotive Validation Engineer", "HIL Test Engineer"],
        target_locations=["Bengaluru"],
        work_modes=["onsite", "hybrid"],
        years_experience=4,
        skills_json=["CAN", "CANoe", "CAPL", "HIL", "UDS", "Automotive Ethernet"],
        profile_embedding=None,
    )

    good_job = SimpleNamespace(
        id=uuid4(),
        title="Automotive Infotainment HIL Validation Engineer",
        description_raw="Looking for CAN, CANoe, CAPL, HIL testing, and UDS diagnostics experience in infotainment.",
        location_raw="KA, India",
        location_country="India",
        work_mode="onsite",
        min_exp_years=3,
        first_seen_at=now,
        embedding=None,
        company=SimpleNamespace(name="NVIDIA"),
    )
    bad_flutter = SimpleNamespace(
        id=uuid4(),
        title="Senior Flutter Developer",
        description_raw="Build mobile apps using Flutter, Dart, Firebase, Bloc, and REST APIs.",
        location_raw="Bengaluru, India",
        location_country="India",
        work_mode="hybrid",
        min_exp_years=4,
        first_seen_at=now,
        embedding=None,
        company=SimpleNamespace(name="AppCo"),
    )
    bad_us = SimpleNamespace(
        id=uuid4(),
        title="Automotive Validation Engineer",
        description_raw="CAN, CANoe, HIL validation.",
        location_raw="Austin, TX",
        location_country="United States",
        work_mode="onsite",
        min_exp_years=4,
        first_seen_at=now,
        embedding=None,
        company=SimpleNamespace(name="US Motors"),
    )

    cm_good = compute_canonical_match(good_job, profile, now, company_name="NVIDIA")
    assert cm_good.geo_status == "exact_city"
    assert cm_good.match_pct >= BEST_MATCH_MIN_PCT
    assert cm_good.passes_best_match_gate is True

    cm_flutter = compute_canonical_match(bad_flutter, profile, now, company_name="AppCo")
    assert cm_flutter.match_pct < 45
    assert cm_flutter.passes_best_match_gate is False

    cm_us = compute_canonical_match(bad_us, profile, now, company_name="US Motors")
    assert cm_us.geo_status == "mismatch"
    assert cm_us.passes_best_match_gate is False

    snap = build_instant_snapshot(profile, good_job, SimpleNamespace(name="NVIDIA"), [])
    assert snap["match_pct"] == cm_good.match_pct
    assert snap["geo_status"] == "exact_city"


def test_sse_progressive_json_key_extraction():
    partial = '{"role_summary":"Validates CAN infotainment stacks.","req_match_gaps":[{"req":"CANoe"'
    ok_sum, val_sum = _try_extract_json_key(partial, "role_summary")
    assert ok_sum is True and "CAN infotainment" in val_sum
    ok_gaps, _ = _try_extract_json_key(partial, "req_match_gaps")
    assert ok_gaps is False  # Incomplete array must NOT emit early!

    closed = partial + ',"status":"match","evidence":"4 yrs"}],"comp_benchmark":"Market range"'
    ok_gaps2, val_gaps2 = _try_extract_json_key(closed, "req_match_gaps")
    assert ok_gaps2 is True and len(val_gaps2) == 1
    sse_line = format_sse("instant", {"match_pct": 82})
    assert sse_line.startswith("event: instant\ndata: ") and sse_line.endswith("\n\n")


def test_locked_cv_tailor_prevents_company_title_rename_and_strips_placeholders():
    profile = SimpleNamespace(
        headline="Automotive Validation Engineer",
        summary="Experienced engineer validating infotainment ECUs. (Not specified in MasterProfile)",
        skills_json=["Python", "CANoe", "CAPL", "HIL", "UDS"],
        experiences_json=[
            {
                "company": "Bosch Global Software",
                "title": "Validation Engineer",
                "dates": "2021 - Present",
                "location": "Bengaluru",
                "bullets": [
                    "Executed Python automation scripts for ECU checks.",
                    "Validated CANoe and CAPL test benches for infotainment releases.",
                ],
            }
        ],
        projects_json=[],
    )
    job = SimpleNamespace(
        title="HIL Validation Engineer",
        description_raw="Requires CANoe, CAPL, HIL bench automation, and UDS diagnostics.",
    )
    locked = TailoredLockedLLMOutput(
        tailored_summary="Validated CANoe, CAPL, and HIL infotainment stacks. (Not specified in MasterProfile)",
        prioritized_skills=["CANoe", "CAPL", "InventedSkillXYZ", "HIL"],
        experience_updates=[
            TailoredExpUpdate(
                exp_idx=0,
                bullets=[
                    "Validated CANoe and CAPL test benches for infotainment releases.",
                    "Executed Python automation scripts for ECU checks.",
                ],
            )
        ],
        change_log=["Promoted CANoe, CAPL, and HIL skills to the top for this role."],
    )
    content, diff = _assemble_locked_tailored(locked, profile, job)
    assert content.experience[0].company == "Bosch Global Software"
    assert content.experience[0].role == "Validation Engineer"
    assert content.experience[0].dates == "2021 - Present"
    assert "InventedSkillXYZ" not in content.skills
    assert "not specified in masterprofile" not in content.summary.lower()
    assert diff["skills_promoted"][:3] == ["CANoe", "CAPL", "HIL"]
    assert len(diff["change_log"]) >= 1

    det = deterministic_tailor_content(profile, job)
    det_diff = build_deterministic_diff_summary(profile, job, det)
    assert det_diff["skills_promoted"]
    assert det_diff["change_log"]

    claims = _normalize_offending_claims(
        [{"kind": "unsupported_fact", "value": []}, {"kind": "empty", "value": "[]"}, {"kind": "invented_metric", "value": "99% latency"}],
        ["ungrounded_company:FakeCorp"],
    )
    assert len(claims) == 2
    assert all(isinstance(c, dict) and c["value"] and c["value"] != "[]" for c in claims)
    assert _strip_meta_placeholders("Hello (Not specified in MasterProfile) World") == "Hello World"


@pytest.mark.asyncio
async def test_tailor_sparse_profile_raises_sparse_error():
    from unittest.mock import AsyncMock, MagicMock

    sparse_profile = SimpleNamespace(
        headline="Engineer",
        summary="",
        skills_json=["Python"],
        experiences_json=[],
        projects_json=[],
    )
    res_mock = MagicMock()
    res_mock.scalar_one_or_none.return_value = sparse_profile
    db = AsyncMock()
    db.execute.return_value = res_mock

    with pytest.raises(SparseProfileError):
        await tailor_and_verify_resume(db, user_id=uuid4(), job=None)
