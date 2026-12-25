# HiredoT Phase 17 — Validation Report

**Date:** 2026-12-26  
**Scope:** Nightly Postgres Backup Cron, Persistent Resume Vault & Upload Animator, Post-Apply Confirmation Loop & Feedback, True Pagination & Infinite Scroll, LLM Resume-Contextualized Discovery & US-Onsite Geo Guard, Exact Logo Width Alignment, Scroll-Aware Header, Push-Over Side Drawer, Mobile U-Notch Pit Dock, and Draggable Single-Line Job Detail Sheet.  
**Freeze Compliance:** Zero modifications made to `10.120.11.164` (`llm-server`), `10.120.11.111` (`dotrade-local`), or `dotrade.jazdot.com`.

## 1. Track 1 — Nightly Postgres Backup Cron (`10.120.12.12`)

- Script: `/home/ros/HiredoT/scripts/backup_postgres.sh` (atomic `.tmp` + `gzip -t` + `chmod 600` + 7-day retention pruning).
- Crontab: `0 3 * * * /home/ros/HiredoT/scripts/backup_postgres.sh >> /home/ros/hiredot-backups/cron.log 2>&1`
- Verified manual dump + **5 consecutive automatic nightly 03:00 AM cron runs** in `/home/ros/hiredot-backups/` (`32M` total):
  - `hiredot-20261220T113510Z.sql.gz` (`4.6M`)
  - `hiredot-20261220T213001Z.sql.gz` (`4.9M`)
  - `hiredot-20261221T213001Z.sql.gz` (`5.3M`)
  - `hiredot-20261222T213001Z.sql.gz` (`5.5M`)
  - `hiredot-20261223T213001Z.sql.gz` (`5.8M`)
  - `hiredot-20261224T213001Z.sql.gz` (`6.0M`)

## 2. Automated Test & Build Results

| Suite | Result |
| :--- | :--- |
| `services/api` Alembic (`d9e6a13b2c50 -> e1f7b24c3d60`) | Passed (Resume Vault columns + `apply_intents` table) |
| `services/api` `pytest -v` (isolated `hiredot-dev`) | **25/25 passed** in `21.99s` (`test_phase17`, `test_phase16`, `test_phase15_engine`, `test_phase11_onboarding_and_profile`, `test_auth`, `test_crm_email_employer_mcp`) |
| `services/ats-bridge` `npm test` | **2/2 passed** |
| `apps/extension` `typecheck` / `test` / `build` | **Passed** (`2/2` Vitest tests) |
| `apps/web` `typecheck` / `test` / `build` | **Passed** (`11/11` Vitest tests incl. Zero-Sparkle Gate; PWA built cleanly) |
| Playwright E2E (`e2e/playwright.config.mjs`) | **11/11 passed** (`8/11` initial incl. `phase17-audit.spec.ts` in `9.5s`, then `3/3` after updating stale `phase14`/`phase15`/`phase16` assertions in `23.0s`) |

## 3. Live Production & Public Verification

- **Containers:** All 6 Docker services healthy (`infra-api-1`, `infra-ats-bridge-1`, `infra-caddy-1`, `infra-postgres-1`, `infra-redis-1`, `infra-worker-1`) at Alembic head `e1f7b24c3d60`.
- **Pagination & Geo Relevance (`127.0.0.1:8088`):**
  - `abhiramikv01@gmail.com`: `matched_jobs_count=76 === feed_total=76`, `page1=20`, `page2=20`, `DUPS=0`, `us_onsite_leaks=[]`.
  - `riswanmp6@gmail.com`: `matched_jobs_count=202 === feed_total=202`, `page1=20`, `page2=20`, `DUPS=0` (profile has saved `target_locations={Remote,US}` and `work_modes={remote}`).
- **Public Playwright Smoke (`https://hiredot.jazdot.com/login`, `390×844`):**
  - Logo alignment: `wordWidth=67.08px`, `subWidth=68.11px`, **`deltaPx=1.03px`** (`<= 6px`).
  - `Sign In` + `Sign Up` present; **`PUBLIC_CONSOLE_ERRORS: []`**.
- **Playwright Telemetry:**
  - `phase14`: `fcpMs=300`, `cls=0`, `jobsFetchMs=68`, `desktopHeaderHeight=64`, `signInHeight=462`, `signUpHeight=462`.
  - `phase15`: 4 mobile cards `119–139px` (`<=148px`), `filtersHeight=48`, `applyHeight=48`.
- **Zero-Sparkle Check:** `0` icon/emoji occurrences across `apps/web/src/` and `apps/extension/src/` (Vitest gate passing).
- **Preserved DB Users:** `riswanmp6@gmail.com` (`admin`, `allow_lab_llm=t`), `abhiramikv01@gmail.com` (`candidate`, `allow_lab_llm=t`). `0` leftover E2E/test accounts.
- **Public & Upstream Canaries:**
  - `https://hiredot.jazdot.com/health/ready`: HTTP `200` (`0.42s`).
  - `https://hiredot.jazdot.com/manifest.webmanifest`: HTTP `200`.
  - `https://dotrade.jazdot.com`: HTTP `200` (`0.14s`).
  - `http://10.120.11.164:9100/health`: HTTP `200` (`9/9` healthy).
