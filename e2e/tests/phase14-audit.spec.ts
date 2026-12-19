import { test, expect } from "@playwright/test";
import { cleanupE2eDb, getInviteCode, promoteCanaryAdmin } from "../e2e-helpers.mjs";

const INVITE_CODE = getInviteCode();

const JARGON_BANNED = [
  "Access Key",
  "8-Block Eval",
  "Inspect Eval",
  "Stage-1 Indexed",
  "Tailor CV",
  "Gambit Draft",
  "STAR Bank",
  "View Radar",
];

test.describe("Phase 14 — Auth Overhaul, Logo Proportions, Plain-Language UX & Live Perf Telemetry", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("2-tab equal-height auth, exact verify-invite errors, eye toggles, logo sizing, progressive disclosure & perf", async ({
    page,
  }) => {
    expect(INVITE_CODE, "REGISTRATION_INVITE_CODES missing in .env").toBeTruthy();

    const errs: string[] = [];
    let allowExpectedHttpStatus = false;
    page.on("console", (m) => {
      if (m.type() === "error") {
        const txt = m.text();
        if (allowExpectedHttpStatus && /status of (422|404|409)/.test(txt)) return;
        errs.push(`console:${txt}`);
      }
    });
    page.on("pageerror", (e) => errs.push(`pageerror:${e.message}`));

    const ts = Date.now().toString().slice(-6);
    const email = `e2e-p14-${ts}@example.com`;
    const pass = "HiredoT2026!";

    // 1. Desktop 1440px: Measure login nav perf + zero Access Key + hidden desktop theme toggle + equal card height
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login", { waitUntil: "load" });
    await expect(page.getByTestId("hiredot-logo-stacked")).toBeVisible();
    await expect(page.getByTestId("desk-lamp-cord")).toBeVisible();
    await expect(page.getByTestId("mobile-theme-toggle")).toBeHidden();
    await expect(page.locator("body")).not.toContainText("Access Key");

    const loginPerf = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      const fcpEntry = performance.getEntriesByName("first-contentful-paint")[0] as PerformanceEntry | undefined;
      const clsEntries = performance.getEntriesByType("layout-shift") as Array<{ value?: number; hadRecentInput?: boolean }>;
      const cls = clsEntries.filter((e) => !e.hadRecentInput).reduce((acc, e) => acc + (e.value || 0), 0);
      return {
        domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        loadEventMs: nav ? Math.round(nav.loadEventEnd) : null,
        fcpMs: fcpEntry ? Math.round(fcpEntry.startTime) : null,
        cls: Number(cls.toFixed(4)),
      };
    });

    const card = page.getByTestId("auth-card");
    const signInHeight = (await card.boundingBox())!.height;
    await page.getByRole("tab", { name: "Sign Up", exact: true }).click();
    const signUpHeight = (await card.boundingBox())!.height;
    expect(
      Math.abs(signInHeight - signUpHeight),
      `Auth card jumped vertically (${signInHeight} vs ${signUpHeight})`
    ).toBeLessThanOrEqual(4);

    // 2. Exact verify-invite error messages
    allowExpectedHttpStatus = true;
    await page.locator("#signup-email").fill("not-an-email");
    await page.locator("#signup-invite").fill("ANYCODE");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Enter a valid email address.");

    await page.locator("#signup-email").fill(email);
    await page.locator("#signup-invite").fill("");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Enter your invite code to continue.");

    await page.locator("#signup-invite").fill("WRONG-CODE-XYZ");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Invite code not recognized. Check for typos and try again.");

    allowExpectedHttpStatus = false;
    // Valid invite -> Step 1 of 2 password screen w/ live checks & show/hide toggles
    await page.locator("#signup-invite").fill(INVITE_CODE);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByText("At least 8 characters")).toBeVisible();
    await expect(page.getByText("Passwords match")).toBeVisible();
    const continuePwBtn = page.getByRole("button", { name: "Continue", exact: true });
    await expect(continuePwBtn).toBeDisabled();

    await page.locator("#signup-new-pw").fill(pass);
    await page.locator("#signup-confirm-pw").fill("Mismatch123!");
    await expect(continuePwBtn).toBeDisabled();

    await page.getByRole("button", { name: "Show password", exact: true }).click();
    await expect(page.locator("#signup-new-pw")).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password", exact: true }).click();
    await expect(page.locator("#signup-new-pw")).toHaveAttribute("type", "password");

    await page.locator("#signup-confirm-pw").fill(pass);
    await expect(continuePwBtn).toBeEnabled();
    await continuePwBtn.click();

    // Step 2 of 2: Full Name + DOB + Role toggle
    await page.locator("#signup-fullname").fill("Phase14 Auditor");
    await page.locator("#signup-dob").fill("1995-04-12");
    await page.getByTestId("signup-role-candidate").click();
    await page.getByRole("button", { name: "Create Account", exact: true }).click();

    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("skip-onboarding-btn").click();
    await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();

    // 3. Locked 64px header & standard logo sizing on Desktop 1440px
    const header = page.getByTestId("app-header");
    const desktopHeaderBox = await header.boundingBox();
    expect(desktopHeaderBox && Math.round(desktopHeaderBox.y) === 0 && Math.round(desktopHeaderBox.height) === 64).toBe(true);
    const desktopLogoBox = await header.getByTestId("hiredot-logo-horizontal").boundingBox();
    expect(desktopLogoBox && desktopLogoBox.height >= 34, `Desktop header logo too small: ${desktopLogoBox?.height}px`).toBe(true);

    const dockLabels = await page
      .getByTestId("desktop-dock")
      .locator("a")
      .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    expect(dockLabels).toEqual(["Home", "Jobs", "Applications", "Resume", "Network", "Insights", "Settings"]);

    // 4. Plain-language & progressive disclosure across routes + app perf
    for (const route of ["/cockpit", "/feed", "/studio", "/settings"]) {
      await page.goto(route, { waitUntil: "load" });
      const text = await page.locator("body").innerText();
      for (const j of JARGON_BANNED) {
        expect(text, `Found banned jargon "${j}" on ${route}`).not.toContain(j);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `Overflow at 1440px ${route}`).toBe(false);
    }

    // Resume: Advanced · Edit JSON toggle
    await page.goto("/studio");
    await page.getByRole("button", { name: "Your Profile" }).click();
    await expect(page.getByRole("button", { name: /Advanced · Edit JSON/i })).toBeVisible();
    await page.getByRole("button", { name: /Advanced · Edit JSON/i }).click();
    await expect(page.getByRole("button", { name: /Back to Visual Builder/i })).toBeVisible();

    // Settings: collapsible BYOK & Developer drawers
    await page.goto("/settings");
    const advAcc = page.getByTestId("advanced-settings-accordion");
    await expect(advAcc).toBeVisible();
    expect(await advAcc.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false);
    await advAcc.locator("summary").first().click();
    await expect(page.getByTestId("byok-drawer")).toBeVisible();
    await expect(page.getByTestId("developer-integrations-drawer")).toBeVisible();
    expect(await page.getByTestId("byok-drawer").evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false);
    expect(
      await page.getByTestId("developer-integrations-drawer").evaluate((el) => (el as HTMLDetailsElement).open)
    ).toBe(false);

    const feedPerf = await page.evaluate(async () => {
      const t0 = performance.now();
      await fetch("/api/v1/jobs?limit=20", { credentials: "include" });
      return { jobsFetchMs: Math.round(performance.now() - t0) };
    });

    // 5. Tablet 980px & Mobile 390px logo sizing + overflow
    await page.setViewportSize({ width: 980, height: 1000 });
    await page.goto("/feed");
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/feed");
    const mobileHeaderBox = await header.boundingBox();
    expect(mobileHeaderBox && Math.round(mobileHeaderBox.height) === 64).toBe(true);
    const mobileLogoBox = await header.getByTestId("hiredot-logo-horizontal").boundingBox();
    expect(mobileLogoBox && mobileLogoBox.height >= 30, `Mobile header logo too small: ${mobileLogoBox?.height}px`).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    // 6. Verify retired endpoints & duplicate email message
    promoteCanaryAdmin(email);
    const badMode = await page.request.post("/api/v1/admin/access-codes", {
      data: { label: "E2E Legacy Guest", mode: "temp_guest_login", expires_hours: 24, max_uses: 1 },
    });
    expect(badMode.status()).toBe(400);

    const goneResp = await page.request.post("/api/v1/auth/code-login", { data: { code: "any" } });
    expect(goneResp.status()).toBe(410);

    await page.getByTestId("account-menu-button").click();
    await page.getByTestId("account-signout-button").click();
    await expect(page).toHaveURL(/\/login/);

    allowExpectedHttpStatus = true;
    await page.getByRole("tab", { name: "Sign Up", exact: true }).click();
    await page.locator("#signup-email").fill(email);
    await page.locator("#signup-invite").fill(INVITE_CODE);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("An account with this email already exists. Sign in instead.");
    allowExpectedHttpStatus = false;

    console.log(
      "PHASE14_PERF_JSON=" +
        JSON.stringify({
          loginPerf,
          feedPerf,
          desktopLogoHeight: Math.round(desktopLogoBox!.height),
          mobileLogoHeight: Math.round(mobileLogoBox!.height),
          desktopHeaderHeight: Math.round(desktopHeaderBox!.height),
          signInHeight: Math.round(signInHeight),
          signUpHeight: Math.round(signUpHeight),
        })
    );

    expect(errs, `Errors: ${JSON.stringify(errs)}`).toEqual([]);
  });
});
