import { test, expect } from "@playwright/test";
import { cleanupE2eDb, getInviteCode, makeTestPdfBuffer, promoteCanaryAdmin } from "./e2e-helpers.mjs";

const INVITE_CODE = getInviteCode();

function attachErrorCollectors(page) {
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  return errors;
}

async function assertNoBrokenImages(page) {
  const broken = await page.evaluate(() => {
    return Array.from(document.querySelectorAll("img"))
      .filter((img) => !img.complete || img.naturalWidth === 0)
      .map((img) => img.getAttribute("src"));
  });
  expect(broken, `Broken images found: ${JSON.stringify(broken)}`).toEqual([]);
}

test.describe("HiredoT Phase 11 Full-Stack End-to-End Verification", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("Desktop (1440x900): Pull-Cord Lamp, Candidate Onboarding -> Cockpit, Feed Tracks & JIT, 8-Block Eval, Studio Typst PDF, Ops, Access Sheet & Employer Onboarding", async ({
    page,
  }) => {
    expect(INVITE_CODE, "REGISTRATION_INVITE_CODES missing in .env").toBeTruthy();
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = attachErrorCollectors(page);
    const ts = Date.now().toString().slice(-6);
    const candEmail = `e2e-cand-${ts}@example.com`;
    const candPass = "HiredoT2026!";

    // 1. AuthPage + Interactive Desk Lamp Pull Cord + Join Invite registration
    await page.goto("/login");
    await expect(page.getByAltText("HiredoT — Hired On Time")).toBeVisible();
    await assertNoBrokenImages(page);

    const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(lightBg).toBe("rgb(244, 241, 234)");

    // Pull Lamp Cord to switch to Onyx Dark (#0E0F12) and pull back to Warm Alabaster
    await page.getByTestId("lamp-pull-cord").click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(async () => {
      const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(darkBg).toBe("rgb(14, 15, 18)");
    }).toPass();
    await page.getByTestId("lamp-pull-cord").click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await expect(async () => {
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bg).toBe("rgb(244, 241, 234)");
    }).toPass();

    await page.getByRole("button", { name: "Join Invite" }).click();
    await page.getByPlaceholder("Alex Mercer").fill("Alex Mercer");
    await page.getByPlaceholder("hdt_inv_... or invite code").fill(INVITE_CODE);
    await page.getByPlaceholder("alex@example.com").fill(candEmail);
    await page.getByPlaceholder("••••••••").fill(candPass);
    await page.getByRole("button", { name: "Create Account" }).click();

    // 2. Interactive 60s Candidate Onboarding Flow (PDF upload + Compass + Watchlist -> Launchpad)
    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByRole("button", { name: /Continue as Candidate/i }).click();

    await page.getByTestId("resume-upload-input").setInputFiles({
      name: "alex-mercer-cv.pdf",
      mimeType: "application/pdf",
      buffer: makeTestPdfBuffer(),
    });
    await expect(page.getByText(/Parsed \d+ skills/i)).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: /Next: Target Compass/i }).click();
    await page.getByRole("button", { name: /Next: Dream Watchlist/i }).click();

    await page.getByPlaceholder("Add custom dream company...").fill(`E2E DreamTeam ${ts}`);
    await page.getByRole("button", { name: /Add Team/i }).click();
    await page.getByTestId("complete-candidate-onboarding").click();

    await expect(page.getByTestId("onboarding-launchpad")).toBeVisible({ timeout: 45000 });
    await expect(page.getByTestId("onboarding-launchpad")).toContainText(/live roles indexed/i);
    await page.getByRole("button", { name: "Open Cockpit" }).click();

    // 3. Executive Cockpit + Zero Brand Duplication
    await expect(page.getByRole("heading", { name: "Executive Cockpit" })).toBeVisible();
    await expect(page.getByText("On-Time Momentum & Readiness")).toBeVisible();
    await assertNoBrokenImages(page);

    const visibleLogos = await page.evaluate(() => {
      return Array.from(document.querySelectorAll("img")).filter((img) => {
        const st = getComputedStyle(img);
        const r = img.getBoundingClientRect();
        return st.display !== "none" && r.width > 0 && r.height > 0;
      }).length;
    });
    expect(visibleLogos).toBe(1);

    // 4. Feed Context Track Strip + JIT Calibration + Add Job + Live 8-Block Eval
    await page.getByRole("link", { name: "Feed" }).click();
    await expect(page.getByRole("heading", { name: "Live Job Discovery" })).toBeVisible();
    await expect(page.getByTestId("jit-banner-feed_comp")).toBeVisible();

    await page.getByPlaceholder("150000").fill("155000");
    await page.getByPlaceholder("30").fill("30");
    await page.getByRole("button", { name: /Save & Rank/i }).click();
    await expect(page.getByTestId("jit-banner-feed_comp")).toBeHidden();

    // Capture synthetic E2E role via topbar + Add Job button
    const capturedTitle = `Distributed Systems Lead [E2E] ${ts}`;
    await page.getByRole("button", { name: /Add Job/i }).click();
    await page.getByPlaceholder("Senior Backend Engineer").fill(capturedTitle);
    await page.getByPlaceholder("Acme Systems").fill(`E2E VectorLabs ${ts}`);
    await page
      .getByPlaceholder("https://jobs.ashbyhq.com/company/role")
      .fill(`https://jobs.ashbyhq.com/e2evector/dist-${ts}`);
    await page
      .getByPlaceholder("Paste raw JD text here...")
      .fill("Build Python FastAPI PostgreSQL Redis distributed systems with pgvector search.");
    await page.getByRole("button", { name: "Capture & Deduplicate" }).click();

    await page.getByPlaceholder("Search title, stack, or company...").fill(capturedTitle);
    await expect(page.getByText(capturedTitle).first()).toBeVisible();

    // Evaluate Drawer + JIT eval_rules + live 8-Block Eval + Block H draft answers
    await page.getByRole("button", { name: "Evaluate" }).first().click();
    await expect(page.getByTestId("jit-banner-eval_rules")).toBeVisible();
    await page.getByRole("button", { name: /Run 8-Block Eval/i }).click();
    await expect(page.getByText("A. Role & Domain Summary")).toBeVisible({ timeout: 240000 });
    await expect(page.getByText("G. Legitimacy & Risk Audit")).toBeVisible();
    await page.getByTestId("generate-draft-answers-btn").click();
    await expect(page.getByRole("button", { name: "Regenerate Draft Answers" })).toBeVisible({ timeout: 240000 });
    await page.getByLabel("Close evaluation drawer").click();

    // 5. Pipeline + Studio Typst PDF
    await expect(page.getByRole("button", { name: "saved" }).first()).toBeVisible();
    await page.getByRole("link", { name: "Pipeline" }).click();
    await expect(page.getByTestId("jit-banner-pipeline_sync")).toBeVisible();
    await page.getByRole("button", { name: "Table" }).click();
    await expect(page.locator("table")).toBeVisible();

    await page.getByRole("link", { name: "Studio" }).click();
    await expect(page.getByTestId("jit-banner-studio_proof")).toBeVisible();
    await page.getByRole("button", { name: "MasterProfile" }).click();
    await page.getByRole("button", { name: "Add Role" }).click();
    await page.getByPlaceholder("Company").first().fill("Meridian Systems");
    await page.getByPlaceholder("Title").first().fill("Senior Python Engineer");
    await page
      .getByPlaceholder("One verified bullet per line...")
      .first()
      .fill("Scaled FastAPI PostgreSQL microservices across production clusters.");
    await page.getByRole("button", { name: "Save MasterProfile" }).click();
    await expect(page.getByText("MasterProfile saved")).toBeVisible();

    await page.getByRole("button", { name: "CV Tailor & Diff" }).click();
    await page.getByRole("button", { name: "Tailor, Verify & Compile PDF" }).click();
    await expect(page.getByText(/Fact Verification Gate PASSED/i)).toBeVisible({ timeout: 240000 });
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30000 });

    // 6. Command Palette -> Runner & Logs
    await page.keyboard.press("Control+k");
    await expect(page.getByPlaceholder(/Jump to workspace, action, or live job/i)).toBeVisible();
    await page.getByPlaceholder(/Jump to workspace, action, or live job/i).fill("Runner");
    await page.getByRole("button", { name: /Runner & Ingestion Logs/i }).click();
    await expect(page.getByTestId("ops-runner-logs")).toBeVisible();

    // 7. Ops -> Profile & Setup Hub Persistence
    await page.getByRole("button", { name: "Profile & Setup" }).click();
    await expect(page.getByRole("heading", { name: /Unified Profile & Calibration Hub/i })).toBeVisible();
    const minSalInput = page.locator('input[type="number"]').nth(1);
    await expect(minSalInput).toHaveValue("155000");

    // 8. Ops -> Admin Access Directory Slide-Up Sheet + Guest Key Login
    promoteCanaryAdmin(candEmail);
    await page.goto("/ops?tab=access");
    await expect(page.getByTestId("ops-access-directory")).toBeVisible();
    await page.getByTestId("open-access-sheet-btn").click();
    await expect(page.getByTestId("access-code-sheet")).toBeVisible();
    await page.getByPlaceholder("Recruiter Demo / Phase 11 Pass").fill(`E2E Guest Pass ${ts}`);
    await page.getByRole("button", { name: "6h", exact: true }).click();
    await page.getByRole("button", { name: "Create Access Code" }).click();
    const mintedText = await page.locator("code").filter({ hasText: "hdt_gst_" }).textContent();
    expect(mintedText).toContain("hdt_gst_");

    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByTestId("toggle-temp-key").click();
    await page.getByPlaceholder("hdt_gst_...").fill((mintedText || "").trim());
    await page.getByRole("button", { name: "Sign In with Access Key" }).click();
    await expect(page.getByRole("heading", { name: "Executive Cockpit" })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();

    // 9. Employer Onboarding & Direct Verified Role
    const empEmail = `e2e-emp-${ts}@example.com`;
    await page.getByRole("button", { name: "Join Invite" }).click();
    await page.getByPlaceholder("Alex Mercer").fill("Taylor Hiring");
    await page.getByPlaceholder("hdt_inv_... or invite code").fill(INVITE_CODE);
    await page.getByPlaceholder("alex@example.com").fill(empEmail);
    await page.getByPlaceholder("••••••••").fill(candPass);
    await page.getByRole("button", { name: "Create Account" }).click();

    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("select-role-employer").click();
    await page.getByRole("button", { name: /Continue as Employer/i }).click();
    await page.getByPlaceholder("Acme Cloud Labs").fill(`E2E NovaGrid ${ts}`);
    await page.getByPlaceholder("acmecloud.io").fill(`e2enovagrid${ts}.io`);
    await page.getByRole("button", { name: /Next: ATS Source/i }).click();
    await page.getByRole("button", { name: /Next: On-Time SLA Pledge/i }).click();
    await page.getByTestId("complete-employer-onboarding").click();
    await page.getByRole("button", { name: "Manage Roles" }).click();
    await expect(page.getByText("Verified On-Time").first()).toBeVisible();

    await page.getByPlaceholder("Role Title").fill("E2E Cloud Architect");
    await page.getByPlaceholder("https://company.com/jobs/1").fill(`https://e2enovagrid${ts}.io/jobs/1`);
    await page
      .getByPlaceholder(/Job description/i)
      .fill("Design resilient distributed services in Python and PostgreSQL.");
    await page.getByRole("button", { name: "Publish Verified Role" }).click();
    await expect(page.getByText("E2E Cloud Architect")).toBeVisible();

    expect(errors, `Console/Page errors: ${JSON.stringify(errors)}`).toEqual([]);
  });

  test("Mobile (390x844): Staggered Auth, Skip Onboarding, 5-Tab Bottom Nav, Dark Onyx & Zero Horizontal Overflow", async ({
    page,
  }) => {
    expect(INVITE_CODE).toBeTruthy();
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = attachErrorCollectors(page);
    const ts = Date.now().toString().slice(-6);
    const mobEmail = `e2e-mob-${ts}@example.com`;

    await page.goto("/login");
    await expect(page.getByAltText("HiredoT — Hired On Time")).toBeVisible();
    await page.getByRole("button", { name: "Join Invite" }).click();
    await page.getByPlaceholder("Alex Mercer").fill("Mobile User");
    await page.getByPlaceholder("hdt_inv_... or invite code").fill(INVITE_CODE);
    await page.getByPlaceholder("alex@example.com").fill(mobEmail);
    await page.getByPlaceholder("••••••••").fill("HiredoT2026!");
    await page.getByRole("button", { name: "Create Account" }).click();

    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("skip-onboarding-btn").click();
    await expect(page.getByRole("heading", { name: "Executive Cockpit" })).toBeVisible();
    await expect(page.getByLabel("Mobile navigation")).toBeVisible();

    const tabs = [
      { label: "Cockpit", heading: "Executive Cockpit" },
      { label: "Feed", heading: "Live Job Discovery" },
      { label: "Pipeline", heading: "Application Pipeline" },
      { label: "Studio", heading: /Resume & Proof Studio/i },
      { label: "Ops", heading: "Ops Command Center" },
    ];

    for (const tab of tabs) {
      await page.getByLabel("Mobile navigation").getByRole("link", { name: tab.label }).click();
      await expect(page.getByRole("heading", { name: tab.heading })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `Mobile overflow detected at ${tab.label}`).toBe(false);
    }

    // Dark Mode Onyx (#0E0F12) + Runner Logs on Mobile
    await page.getByLabel("Toggle theme").click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(async () => {
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(14, 15, 18)");
    }).toPass();
    await page.getByRole("button", { name: "Runner & Logs" }).click();
    await expect(page.getByTestId("ops-runner-logs")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await assertNoBrokenImages(page);
    expect(errors).toEqual([]);
  });
});
