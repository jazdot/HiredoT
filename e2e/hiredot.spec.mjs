import { test, expect } from "@playwright/test";
import { cleanupE2eDb, getInviteCode, makeTestPdfBuffer, promoteCanaryAdmin, signUpViaUi } from "./e2e-helpers.mjs";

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

test.describe("HiredoT Full-Stack End-to-End Verification", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("Desktop (1440x900): Pull-Cord Lamp, 2-Step Sign Up, Onboarding -> Home, Jobs & Fit Check, Resume PDF, Admin Invite Codes & Employer Flow", async ({
    page,
  }) => {
    expect(INVITE_CODE, "REGISTRATION_INVITE_CODES missing in .env").toBeTruthy();
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = attachErrorCollectors(page);
    const ts = Date.now().toString().slice(-6);
    const candEmail = `e2e-cand-${ts}@example.com`;
    const candPass = "HiredoT2026!";

    // 1. AuthPage + Inline Theme-Aware Logo + Desk Lamp Pull Cord + 2-Step Sign Up
    await page.goto("/login");
    await expect(page.getByTestId("hiredot-logo-stacked")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Access Key");
    await assertNoBrokenImages(page);

    const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(lightBg).toBe("rgb(244, 241, 234)");

    await page.getByTestId("desk-lamp-cord").click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(async () => {
      const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(darkBg).toBe("rgb(14, 15, 18)");
    }).toPass();
    await page.getByTestId("desk-lamp-cord").click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await expect(async () => {
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bg).toBe("rgb(244, 241, 234)");
    }).toPass();

    await signUpViaUi(page, {
      email: candEmail,
      password: candPass,
      fullName: "Alex Mercer",
      dob: "1994-06-15",
      role: "candidate",
      inviteCode: INVITE_CODE,
    });

    // 2. Distraction-Free 3-Step Candidate Onboarding Flow (starts directly on Step 1 of 3)
    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await expect(page.getByText("Step 1 of 3")).toBeVisible();
    await page.getByTestId("resume-upload-input").setInputFiles({
      name: "alex-mercer-cv.pdf",
      mimeType: "application/pdf",
      buffer: makeTestPdfBuffer(),
    });
    await expect(page.getByText(/Parsed \d+ skills/i)).toBeVisible({ timeout: 180000 });
    await page.getByRole("button", { name: /Next: Roles & Cities/i }).click();
    await page.getByRole("button", { name: /Next: Companies & Launch/i }).click();

    await page.getByPlaceholder("Add custom dream company...").fill(`E2E DreamTeam ${ts}`);
    await page.getByRole("button", { name: /Add Team/i }).click();
    await page.getByTestId("complete-candidate-onboarding").click();

    await expect(page.getByTestId("onboarding-launchpad")).toBeVisible({ timeout: 45000 });
    await expect(page.getByTestId("onboarding-launchpad")).toContainText(/live roles indexed/i);
    await page.getByRole("button", { name: "Enter HiredoT" }).click();

    // 3. Bento Home + Floating Left Dock
    await expect(page.getByText("Top Matches")).toBeVisible();
    await expect(page.getByText("Top Matches")).toBeVisible();
    await expect(page.getByTestId("desktop-dock")).toBeVisible();
    await assertNoBrokenImages(page);

    // 4. Jobs Track Switcher + Compact JIT Sheet + Add Job + Live Fit Breakdown
    await page.getByTestId("desktop-dock").getByRole("link", { name: "Jobs" }).click();
    await expect(page.getByPlaceholder("Search role, skill, or company")).toBeVisible();
    await expect(page.getByTestId("jit-banner-feed_comp")).toBeVisible();
    await page.getByTestId("jit-setup-btn-feed_comp").click();
    await expect(page.getByTestId("jit-sheet-feed_comp")).toBeVisible();
    await page.getByPlaceholder("150000").fill("155000");
    await page.getByPlaceholder("30").fill("30");
    await page.getByRole("button", { name: /Save & Apply/i }).click();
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

    await page.getByPlaceholder("Search role, skill, or company").fill(capturedTitle);
    await expect(page.getByRole("heading", { name: "Distributed Systems Lead [E2E]" }).first()).toBeVisible();

    // Fit Breakdown Drawer + JIT eval_rules pill + live Fit Check + Answers
    await page.getByTestId("job-card").first().click();
    await expect(page.getByTestId("jit-banner-eval_rules")).toBeVisible();
    await page.getByTestId("check-fit-btn").click();
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible({ timeout: 240000 });
    await page.getByRole("button", { name: "Trust Check", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Trust Check" })).toBeVisible();
    await page.getByRole("button", { name: "Answers", exact: true }).click();
    await page.getByTestId("generate-draft-answers-btn").click();
    await expect(page.getByRole("button", { name: "Regenerate Answers" })).toBeVisible({ timeout: 240000 });
    await expect(page.getByTestId("listing-details-toggle")).toBeVisible();
    await page.getByLabel("Close evaluation drawer").click();

    // 5. Applications + Resume Typst PDF
    await expect(page.getByTestId("job-card-bookmark").first()).toBeVisible();
    await page.getByTestId("desktop-dock").getByRole("link", { name: "Applications" }).click();
    await expect(page.getByTestId("jit-banner-pipeline_sync")).toBeVisible();
    await page.getByRole("button", { name: "Table" }).click();
    await expect(page.locator("table")).toBeVisible();

    await page.getByTestId("desktop-dock").getByRole("link", { name: "Profile" }).click();
    await expect(page.getByTestId("jit-banner-studio_proof")).toBeVisible();
    await page.getByRole("button", { name: "Your Profile" }).click();
    await page.getByRole("button", { name: "Add Role" }).click();
    await page.getByPlaceholder("Company").first().fill("Meridian Systems");
    await page.getByPlaceholder("Title").first().fill("Senior Python Engineer");
    await page
      .getByPlaceholder("One verified bullet per line...")
      .first()
      .fill("Scaled FastAPI PostgreSQL microservices across production clusters.");
    await page.getByRole("button", { name: "Save Profile" }).click();
    await expect(page.getByText("Profile saved.")).toBeVisible();

    await page.getByRole("button", { name: "Tailor Resume" }).click();
    await page.getByTestId("tailor-resume-btn").click();
    await expect(page.getByText(/Verified & Ready/i)).toBeVisible({ timeout: 240000 });
    await page.getByRole("button", { name: "PDF", exact: true }).click();
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30000 });

    // 6. Settings -> Job Preferences Persistence
    await page.goto("/settings?tab=profile");
    await expect(page.getByRole("heading", { name: /Profile & Job Preferences/i })).toBeVisible();
    const minSalInput = page.locator('input[type="number"]').nth(1);
    await expect(minSalInput).toHaveValue("155000");

    // 7. Admin Console -> Command Palette -> Mint & Revoke Invite Code + Verify Temp Key Retired (410)
    promoteCanaryAdmin(candEmail);
    await page.reload();
    await expect(page.getByTestId("command-palette-trigger")).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(page.getByPlaceholder(/Jump to workspace/i)).toBeVisible();
    await page.getByPlaceholder(/Jump to workspace/i).fill("Admin");
    await page.getByRole("button", { name: /Admin Console/i }).click();
    await expect(page.getByTestId("admin-console-page")).toBeVisible();

    await page.getByPlaceholder("Beta Invite / Cohort 1").fill(`E2E Invite ${ts}`);
    await page.getByRole("button", { name: "Mint Code", exact: true }).click();
    const mintedStrong = await page.locator("strong").filter({ hasText: "hdt_inv_" }).textContent();
    expect(mintedStrong).toContain("hdt_inv_");
    await page.getByRole("button", { name: "Revoke", exact: true }).first().click();

    await page.getByRole("button", { name: /Runner & Logs/i }).click();
    await expect(page.getByText("Watchlist Scanner")).toBeVisible();

    await page.getByTestId("menu-drawer-button").click();
    await page.getByRole("button", { name: "Sign Out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.locator("body")).not.toContainText("Access Key");

    // Retired temp guest code-login endpoint returns 410 Gone
    const retiredResp = await page.request.post("/api/v1/auth/code-login", { data: { code: "legacy" } });
    expect(retiredResp.status()).toBe(410);

    // 8. Employer Sign Up (direct role choice in Step 2) & Direct Verified Role
    const empEmail = `e2e-emp-${ts}@example.com`;
    await signUpViaUi(page, {
      email: empEmail,
      password: candPass,
      fullName: "Taylor Hiring",
      dob: "1991-03-22",
      role: "employer",
      inviteCode: INVITE_CODE,
    });

    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByPlaceholder("Acme Cloud Labs").fill(`E2E NovaGrid ${ts}`);
    await page.getByPlaceholder("acmecloud.io").fill(`e2enovagrid${ts}.io`);
    await page.getByRole("button", { name: /Next: ATS Source/i }).click();
    await page.getByRole("button", { name: /Next: Response Commitment/i }).click();
    await page.getByTestId("complete-employer-onboarding").click();
    await page.getByRole("button", { name: "Manage Roles" }).click();
    await expect(page).toHaveURL(/\/employer\/roles/);
    await expect(page.getByText("Fast Responder").first()).toBeVisible();
    await page.getByRole("button", { name: /Post Role/i }).first().click();

    await page.getByPlaceholder("Role Title").fill("E2E Cloud Architect");
    await page.getByPlaceholder("https://company.com/jobs/1").fill(`https://e2enovagrid${ts}.io/jobs/1`);
    await page
      .getByPlaceholder(/Job description/i)
      .fill("Design resilient distributed services in Python and PostgreSQL.");
    await page.getByRole("button", { name: "Publish Verified Role" }).click();
    await expect(page.getByText("E2E Cloud Architect")).toBeVisible();

    expect(errors, `Console/Page errors: ${JSON.stringify(errors)}`).toEqual([]);
  });

  test("Mobile (390x844): 2-Step Sign Up, Skip Onboarding, 5-Tab Bottom Nav, Dark Onyx & Zero Horizontal Overflow", async ({
    page,
  }) => {
    expect(INVITE_CODE).toBeTruthy();
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = attachErrorCollectors(page);
    const ts = Date.now().toString().slice(-6);
    const mobEmail = `e2e-mob-${ts}@example.com`;

    await page.goto("/login");
    await expect(page.getByTestId("hiredot-logo-stacked")).toBeVisible();
    await signUpViaUi(page, {
      email: mobEmail,
      password: "HiredoT2026!",
      fullName: "Mobile User",
      dob: "1996-11-05",
      role: "candidate",
      inviteCode: INVITE_CODE,
    });

    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("skip-onboarding-btn").click();
    await expect(page.getByText("Top Matches")).toBeVisible();
    await expect(page.getByTestId("mobile-bottom-nav")).toBeVisible();

    const tabs = [
      { label: "Home", check: () => expect(page.getByText("Top Matches")).toBeVisible() },
      { label: "Jobs", check: () => expect(page.getByPlaceholder("Search role, skill, or company")).toBeVisible() },
      { label: "Applications", check: () => expect(page.getByTestId("jit-banner-pipeline_sync")).toBeVisible() },
      { label: "Profile", check: () => expect(page.getByTestId("resume-upload-dropzone")).toBeVisible() },
    ];

    for (const tab of tabs) {
      await page.getByTestId("mobile-bottom-nav").getByRole("link", { name: tab.label }).click();
      await tab.check();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `Mobile overflow detected at ${tab.label}`).toBe(false);
    }

    await page.getByLabel("Toggle theme").click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(async () => {
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(14, 15, 18)");
    }).toPass();
    await page.getByTestId("mobile-bottom-nav").getByRole("link", { name: "Insights" }).click();
    await expect(page.getByText("AI Calls Logged")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await assertNoBrokenImages(page);
    expect(errors).toEqual([]);
  });
});
