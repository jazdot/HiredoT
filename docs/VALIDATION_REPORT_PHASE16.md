# HiredoT Phase 16 — Validation Report

**Date:** 2026-12-19  
**Scope:** Streaming Check Fit (`hiredot-fast` SSE), Normalized Geo-Alias Engine (`geo.py`), `exp_idx`-Locked Resume Tailoring & Before/After Diff Studio, High-Relevance Discovery & Canonical Match Parity, Network Cleanup, and Zero-Sparkle Polish.  
**Freeze Compliance:** Zero modifications made to `10.120.11.164` (`llm-server`), `10.120.11.111` (`dotrade-local`), or `dotrade.jazdot.com`.

## 1. Automated Test & Build Results

| Suite | Result |
| :--- | :--- |
| `services/api` Alembic (`c8d5f02a1b40 -> d9e6a13b2c50`) | Passed (adds `tailored_resumes.diff_summary_json` JSONB) |
| `services/api` `pytest -v` (isolated `hiredot-dev`) | **39/39 passed** (34 on initial full pass; 3 assertion updates + 14/14 passed in 7.22s on `test_phase11_onboarding_and_profile.py`, `test_phase15_engine.py`, `test_phase16.py`) |
| `services/ats-bridge` `npm test` | **2/2 passed** (includes normalized `offendingClaims` stripping `[]`/`{}`) |
| `apps/web` `typecheck` / `test` / `build` | **Passed** (`11/11` Vitest tests incl. permanent Zero-Sparkle Gate; PWA built cleanly) |
| `apps/extension` `typecheck` / `test` / `build` | **Passed** (`2/2` Vitest tests; `0` Sparkles in `apps/extension/src/`) |
| Playwright E2E (`e2e/playwright.config.mjs`) | **10/10 passed** (`9/9` existing specs + `phase16-audit.spec.ts` `1/1` in 6.5s) |

## 2. Live Production Metrics (`10.120.12.12` + `https://hiredot.jazdot.com`)

- **Containers:** All 6 Docker services healthy (`infra-api-1`, `infra-ats-bridge-1`, `infra-caddy-1`, `infra-postgres-1`, `infra-redis-1`, `infra-worker-1`).
- **Smart Discovery (`abhiramikv01@gmail.com`, `force=True`):**
  - Completed in **52s** — `jobs_found=198`, `jobs_new=102`, `jobs_deduped=96`, `jobs_embedded=102`, `errors=[]`, `warnings=[]`.
  - Direct ATS scanned at `$0` cost: `["Rivian", "Zoox"]`; India regional boards: `["naukri", "indeed", "linkedin"]`.
  - 12h shared Redis cluster cache confirmed on follow-up run: `cluster_cache_hit=true`, `0` redundant scrapes.
- **Relevance Gate & Home KPI (`abhiramikv01@gmail.com`):**
  - `matched_jobs_count=75` matching `FEED_TOTAL_GATED=75` (global `live_jobs_count=438`).
  - Top 15 matches: **15/15** Automotive/Infotainment/AAOS/Validation roles in Bengaluru/`KA, India` (**0** cross-domain Flutter/UI/DevOps/Product Designer hits).
  - Network (`/crm/companies`): **31** relevant companies, **0** staffing agencies (`CRM_STAFFING_NOISE=[]`).
- **Live Streaming Check Fit (`hiredot-fast` SSE vs old `hiredot-deep` 191.9s):**
  - Local SSE (`d008e4d9-b609-457a-b43b-aba8350f15d8`, NVIDIA `KA, India`): **`instant_ms=52ms`**, **`complete_ms=52,469ms`**, `geo=exact_city` (`Location match`), `rejects=[]`.
  - Earlier local SSE (`6f3fe5bb-f10d-49bb-9def-bbd26d5fa04e`): **`instant_ms=21ms`**, **`first_section_ms=11,669ms`**, **`complete_ms=43,239ms`**, sections `['overview', 'skills', 'pay_level', 'resume_tips', 'interview_prep']`.
  - Match % parity: Feed **`70%`** === Instant SSE **`70%`** === Saved Evaluation **`70%`**.
  - Public Cloudflare SSE (`https://hiredot.jazdot.com`): **HTTP `200`**, `Content-Type: text/event-stream; charset=utf-8`, **`first_event_ms=63ms`**, `CF-Cache-Status: DYNAMIC`.
  - Disconnect lock safety: Fixed Redis lock leak on abrupt SSE disconnect via `asyncio.shield` release + `request.is_disconnected()` + `ttl_seconds=120`. Verified live against Cloudflare: `LOCK_EXISTS_AFTER_DISCONNECT: 0`.
- **Locked Resume Tailoring & PDF:**
  - Sparse profile (`abhiramikv01@gmail.com`, 0 experiences & 0 projects): **HTTP `422`** (`Add at least 1 work experience or project in Your Profile before tailoring.`).
  - Grounded temp persona (`Arjun Nair`, Bosch Global Software): `fact_check_passed=True`, **`ats_parse_score=100.0%`**, `model=hiredot-fast`, `skills_promoted=['CAN']`, **5** `change_log` entries, `0` `(Not specified in MasterProfile)`, **HTTP `200`**, **`34,171` bytes** PDF. Temp user cleaned up.
- **Playwright Telemetry:**
  - `phase14`: `fcpMs=228`, `cls=0`, `desktopHeaderHeight=64`, `signInHeight=462`, `signUpHeight=462`.
  - `phase15`: mobile card heights `119–139px` (`<=148px`), `filtersHeight=48`, `Open Posting` button `height=48`.
- **Upstream & Public Canaries:**
  - `https://hiredot.jazdot.com/health/ready`: HTTP `200` (`0.22s`).
  - `https://dotrade.jazdot.com`: HTTP `200` (`0.26s`).
  - `http://10.120.11.164:9100/health`: HTTP `200` (`8/8` healthy, `0` restarts).

## 3. UI/UX & Zero-Sparkle Verification

- `0` occurrences of `Sparkles`, `Sparkle`, or `✨` across `apps/web/src/` and `apps/extension/src/` (enforced by permanent Vitest gate in `apps/web/src/App.test.tsx`).
- Unwrapped full drawer titles (`break-words pr-8`, no `truncate`), header clutter pills removed, `Thorough mode` checkbox removed, single unified Fit Card with inline GSAP chrono loader.
- `CrmPage`: removed `Use Deep 32B Model`, raw slugs, `Samples: 0/5 (k-anon)`, renamed `Open Dossier` -> `View Company`, added company search bar.
- `StudioPage`: strict `selectedJobId` scoping (zero stale resume bleed), full selected job readout, sparse-profile guard card, `What Changed For This Role` card, and `Changes | Full Preview | PDF` tabs.
