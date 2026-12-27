# HiredoT Phase 18 Validation Report

## Summary

Phase 18 resolved the resume replace/overwrite defects, layout parsing errors (`company="Present"`, missing `RESEARCH & PROJECTS`, missing `EDUCATION`, bare/icon PDF links, inflated `years_experience`, Robotics degree overriding Cloud & DevOps domain), the ~5.45s `/api/v1/jobs` bottleneck, foreign US onsite / US-restricted remote leakage, and UI polish defects across `JitSetupBanner`, `PdfPreviewCanvas`, `ResumeUploadAnimator`, `StudioPage`, `FeedPage`, and `EvaluationDrawer`.

All **6/6** production containers are rebuilt and healthy, `riswanmp6@gmail.com`'s stored resume has been re-parsed in place without deleting the PDF, live Bengaluru/India Cloud & DevOps discovery ran cleanly (`128` new embedded jobs, `0` errors), and all automated test suites passed.

---

## Root Causes & Fixes

### Track 1 — Resume Parser & Full Overwrite (`services/api`)
- **Files:** `services/api/app/ingestion/resume_parser.py`, `services/api/app/ingestion/resume_vault.py`, `services/api/app/routers/profile.py`, `services/api/app/routers/onboarding.py`, `services/api/app/workers/tasks.py`
- **Bare & PDF-annotation URLs:** Updated `_LINKEDIN_RE` / `_GITHUB_RE` to match URLs without `https://`, normalized links to `https://`, and added `extract_pdf_links()` reading `pdfplumber` `page.hyperlinks` (with `pypdf` `/Annots` fallback).
- **Section & Experience parsing:** Added `"research & projects"`, `"research and projects"`, `"academic projects"`, `"selected research"`, `"engineering projects"` to `_SECTION_HEADERS["projects"]` (header length `<= 44`). Rewrote deterministic experience parsing with date/status guards so `Present`/`Current` never becomes `company`, stripped trailing dates from `title`, supported multi-role blocks (`Senior Engineer` + `Student Intern` under `Tata Elxsi`) as well as pipe-separated `Title | Company` followed by a standalone date line. Fixed `_parse_education_deterministic()` to strip date ranges before `_is_contact_or_location_only()` (preventing `2023–2025` from triggering the `>= 7` digits filter). Cleaned skill-category prefixes (`Programming & Web`, `Automation & IaC`, etc.) and suppressed pure-year `tech_stack` values (`(2026)`).
- **Weighted domain & accurate experience calculation:** Replaced `any(...)` short-circuit domain inference with weighted scoring (headline `6`, experience `3`, skills `2`, body `1`) so `M.Tech in Robotics` never overrides `Senior Engineer (Cloud & DevOps)`. Computed `years_experience` from explicit summary phrases (`"nearly 2 years experience"` -> `2`) or month-accurate non-overlapping work-experience ranges (ignoring education dates); capped `seniority_band` at `mid` for `<= 2` years.
- **Full overwrite on upload/replace:** Updated `apply_parsed_resume_to_profile(..., replace_profile=True, sync_location=True)` to overwrite stale fields (`headline`, `domain`, `years_experience`, `target_roles`, `target_locations` with country sync clearing stale `US`), auto-mark `studio_proof` complete when `phone` + at least one link are extracted, clear `discovery_plan_json`, re-embed `profile_embedding`, and enqueue `task_discover_for_user(force=True)`.
- **Fallback bug fixed during pytest:** Fixed `skills_blob` joining empty strings `"\n\n"` (which stayed truthy and skipped fallback to `text_lower` on header-less PDFs).

### Track 2 — Fast `/api/v1/jobs` & Strict Geo/Work-Mode Gating (`services/api`)
- **Files:** `services/api/app/ai/geo.py`, `services/api/app/ai/matching.py`, `services/api/app/routers/jobs.py`, `services/api/app/routers/onboarding.py`
- **Performance (`5,450ms` -> `~96–101ms` warm, 54x faster):** Replaced full 2,000-row ORM hydration + Python 768-dim cosine loop (`548ms` DB + `4,078ms` Python) with PostgreSQL HNSW `pgvector` top-350 lightweight column selection (`1,200`-char JD head, no embeddings transferred), `compute_canonical_match_light()`, `@lru_cache` on `parse_location_tokens()` and compiled word/skill regexes, and full ORM hydration only for the 20 page rows. Synced `onboarding/state` and `PATCH /onboarding/candidate` to the same window so `matched_jobs_count === /api/v1/jobs` `total` (`62 === 62`).
- **Geo/work-mode gating:** Added US state/city coverage (`denver`, `las vegas`, `co`, `nv`, etc.) and `is_global_remote` distinction so country-restricted remote postings (`Remote, USA`, `Remote (US)`) return `mismatch` for India-based candidates while `Global Remote` / `KA, India` / `Bengaluru` match cleanly. Demoted/blocked foreign `onsite` postings when user `work_modes` excludes `onsite`.

### Track 3 — Frontend UI/UX Polish (`apps/web`)
- `JitSetupBanner.tsx`: Optimistic `qc.setQueryData` completion marking `moduleId` done immediately, inline error display on all candidate forms, and India/INR-aware defaults and placeholders (`INR`, `1800000 (₹18 LPA)`, `30 / 60`, `Indian Citizen / Work Permit`).
- `PdfPreviewCanvas.tsx`: Added optional `loadingLabel` prop (`"Loading resume preview…"` for uploaded vault PDFs vs `"Rendering tailored PDF…"` for Typst output).
- `ResumeUploadAnimator.tsx`: Switched summary heading from `truncate` to `line-clamp-2 leading-snug`.
- `StudioPage.tsx`: Single-row balanced `View PDF` / `Replace` / icon-download controls on the uploaded resume card, pluralized upload summary (`role`/`roles`, `skill`/`skills`, `project`/`projects`), explicit `<label>` above every experience input (`Company`, `Role Title`, `Dates`, `Location`, `Highlights`), editable **Target Locations & Work Modes**, **Projects & Research**, and **Education** sections, and `pb-28 md:pb-10` clearance.
- `FeedPage.tsx`: Shortened search placeholder to `"Search roles or companies"` for clean `390px` mobile display.
- `EvaluationDrawer.tsx`: Deduplicated work mode from subtitle when `location_raw` already includes it (`Remote, USA` instead of `Remote, USA · Remote`), replaced raw `"Loading fit details…"` text with a shimmer skeleton card, and moved the `eval_rules` JIT banner below the action/fit cards.

---

## Live Production Verification (`riswanmp6@gmail.com`)

### Re-parsed Profile (Stored PDF Preserved)
- `headline`: `Senior Engineer (Cloud & DevOps)` (was `Automotive Validation Engineer`)
- `domain`: `Cloud & DevOps` (was `Automotive & Embedded`)
- `years_experience`: `2` (was `6`), `seniority_band`: `mid`
- `target_locations`: `["Bengaluru", "India", "Remote"]` (was `["Remote", "US"]`)
- `experiences`: `Tata Elxsi` — `Senior Engineer (Cloud & DevOps)` (`June 2025 – Present`, `4` bullets) + `Student Intern` (`Jan 2025 – June 2025`, `0` bullets)
- `projects`: `3` (`Automated Lab State Registry`, `Autonomous UAV Swarm Framework`, `Scopus-Indexed Publication (2026)`)
- `education`: `2` (`M.Tech in Robotics and Automation`, `2023 – 2025`; `B.Tech in Electronics and Communication`, `2018 – 2022`)
- `contact_links`: `+91 92070 30710`, `Bengaluru`, `https://linkedin.com/in/muhammedriswanmp`, `https://github.com/jazdot`
- `completed_jit_modules`: `["pipeline_sync", "feed_comp", "studio_proof"]`
- `uploaded_resume_exists`: `true`

### Demand-Driven Discovery Run
- `boards_used`: `["naukri", "indeed", "linkedin"]`, `region`: `"IN"`, `direct_ats_scanned`: `["Cloudflare", "Datadog"]`
- `jobs_found`: `201`, `jobs_new`: `128`, `jobs_deduped`: `73`, `jobs_embedded`: `128`, `errors`: `[]`
- *Non-blocking note:* `jobspy.naukri` logged 5 Pydantic `noOfJobs` warnings on 301 redirects (handled cleanly with `errors=[]`); query #5 contained a stray non-ASCII token from the LLM planner without impacting the 128 new embedded jobs.

### Feed Latency & Top-5 Matches (Before vs After)
- **Before:** `[5449.8, 4923.7, 5451.3] ms`
  1. `(72)` Shield — `June 2027 Co-Op Software Engineer - Hardware Test` — `Seattle, WA, USA` (`onsite`)
  2. `(67)` Plutus21 — `Platform Engineer` — `Denver, CO, USA` (`onsite`)
  3. `(65)` MKS2 Technologies — `Jr. Test Engineer (Cloud & Data Systems) (Remote)` — `Remote, USA`
  4. `(65)` Mirantis — `Senior HPC Networking Engineer` — `Remote, USA`
  5. `(65)` Everforth ECS — `Senior Cloud Engineer` — `Remote, USA`
- **After:** `[338.0, 98.7, 96.2, 101.3, 100.7, 100.4] ms` (`TOTAL: 62`, `/onboarding/state`: `150.0 ms`, `matched: 62`)
  1. `(87)` LSEG (London Stock Exchange Group) — `Senior Devops Engineer` — `KA, India`
  2. `(83)` Resmed — `Senior Platform Engineer - AWS & Kubernetes` — `KA, India`
  3. `(82)` Cigres Technologies — `DevOps Engineer – Claude AI Platform - R D` — `KA, India`
  4. `(80)` Resmed — `Senior Platform Engineer - AWS & Kubernetes` — `Bengaluru, Karnataka, India`
  5. `(80)` LTM — `Senior Specialist - Platform Engineer - Kubernetes, GoLang & Linux` — `Bengaluru, Karnataka, India`

---

## Test & Canary Results

- `services/api` (`pytest -v tests/` vs isolated `hiredot-dev`): **48/48** passing across runs (`47/48` in `task-2602` + `test_cv_hallucination_blocked_and_valid_typst_pdf_verified` passed immediately on re-run in `task-2615`; all `5/5` tests in `tests/test_phase18.py` passed).
- `services/ats-bridge` (`npm test`): **2/2 passed**
- `apps/extension` (`typecheck + test + build`): **2/2 passed**, built cleanly
- `apps/web` (`typecheck + test + build`): **11/11 passed**, PWA built cleanly
- Playwright E2E (updated stale `'Search role, skill, or company'` / `'Title'` selectors across `phase12`, `phase13`, `phase15`, `phase16`, `phase17`, `extension`, `hiredot.spec.mjs`):
  - `phase12-craft-audit.spec.ts` (2/2), `phase13-audit.spec.ts` (1/1), `phase14-audit.spec.ts` (1/1, `jobsFetchMs: 37`), `phase15-ux-gate.spec.ts` (1/1), `phase16-audit.spec.ts` (1/1), `phase17-audit.spec.ts` (1/1), `phase18-audit.spec.ts` (1/1) — **all 8/8 passed**
- Live Canaries:
  - `https://hiredot.jazdot.com/health/ready` → `200` (`0.13s`)
  - `https://dotrade.jazdot.com` → `200` (`0.34s`)
  - `http://10.120.11.164:9100/health` → `200` (`healthy`, `9/9` services up, `0` restarts)
