import { test, expect } from "@playwright/test";
import { cleanupE2eDb, execProdSql, getInviteCode, promoteCanaryAdmin } from "../e2e-helpers.mjs";

const INVITE_CODE = getInviteCode();

const BANNED_FLUFF = [
  "Editorial-precision career intelligence",
  "Protected Session",
  "Invite-Only",
  "Market Pulse",
  "Scanner Active",
];

function attachCollectors(page) {
  const errs = [];
  page.on("console", (m) => {
    if (m.type() === "error") errs.push(`console:${m.text()}`);
  });
  page.on("pageerror", (e) => errs.push(`pageerror:${e.message}`));
  page.on("response", (r) => {
    if (
      r.status() >= 400 &&
      !r.url().includes("/api/v1/employer/") &&
      !r.url().includes("/api/v1/applications") &&
      !r.url().includes("/api/v1/resumes") &&
      !r.url().includes("/api/v1/ops/") &&
      !r.url().includes("/api/v1/admin/")
    ) {
      errs.push(`http:${r.status()} ${r.url()}`);
    }
  });
  return errs;
}

async function assertNoBannedFluff(page, label) {
  const bodyText = await page.locator("body").innerText();
  for (const phrase of BANNED_FLUFF) {
    expect(bodyText, `Found banned fluff "${phrase}" at ${label}`).not.toContain(phrase);
  }
}

test.describe("Phase 13 — Visual Restraint, Locked Header, GSAP Hands & Strict Role Segregation", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("Admin DB invariant + GSAP clock hands + locked header + zero fluff + Candidate/Employer segregation", async ({
    page,
  }) => {
    expect(INVITE_CODE).toBeTruthy();

    const adminCheck = execProdSql(
      "SELECT email, role, allow_lab_llm FROM users WHERE email = 'riswanmp6@gmail.com';"
    );
    expect(adminCheck).toContain("riswanmp6@gmail.com");
    expect(adminCheck).toContain("admin");

    const errs = attachCollectors(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto("/login");
    await expect(page.getByTestId("hiredot-logo-stacked")).toBeVisible();
    await assertNoBannedFluff(page, "/login");

    const minHand = page.locator('[data-hand="minute"]').first();
    const hourHand = page.locator('[data-hand="hour"]').first();
    await expect(minHand).toBeVisible();
    await expect(hourHand).toBeVisible();

    await page.getByTestId("desk-lamp-cord").click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.waitForTimeout(120);
    const midTransform = await minHand.getAttribute("transform");
    expect(midTransform && midTransform.length > 0, `Expected live GSAP transform on [data-hand="minute"], got ${midTransform}`).toBe(true);
    await page.getByTestId("desk-lamp-cord").click();

    const ts = Date.now().toString().slice(-6);
    const candEmail = `e2e-p13-cand-${ts}@example.com`;
    const empEmail = `e2e-p13-emp-${ts}@example.com`;

    await page.getByRole("button", { name: "Invite", exact: true }).click();
    await page.getByPlaceholder("Alex Mercer").fill("P13 Candidate");
    await page.getByPlaceholder("hdt_inv_... or invite code").fill(INVITE_CODE);
    await page.getByPlaceholder("alex@example.com").fill(candEmail);
    await page.getByPlaceholder("••••••••").fill("HiredoT2026!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("skip-onboarding-btn").click();
    await expect(page.getByRole("heading", { name: "Cockpit" })).toBeVisible();

    const header = page.getByTestId("app-header");
    await expect(header).toBeVisible();
    const hBoxTop = await header.boundingBox();
    expect(hBoxTop && Math.round(hBoxTop.y) === 0 && Math.round(hBoxTop.height) === 56).toBe(true);

    await page.goto("/feed");
    await expect(page.getByRole("heading", { name: "Feed" })).toBeVisible();
    await assertNoBannedFluff(page, "/feed");
    await page.evaluate(() => window.scrollTo(0, 600));
    const hBoxScrolled = await header.boundingBox();
    expect(hBoxScrolled && Math.round(hBoxScrolled.y) === 0 && Math.round(hBoxScrolled.height) === 56).toBe(true);

    const stripStyle = await page.locator(".no-scrollbar").first().evaluate((el) => getComputedStyle(el).scrollbarWidth);
    expect(stripStyle).toBe("none");

    expect((await page.request.get("/api/v1/employer/profile")).status()).toBe(403);
    expect((await page.request.get("/api/v1/employer/applicants")).status()).toBe(403);
    expect((await page.request.get("/api/v1/ops/runner-logs")).status()).toBe(403);
    expect((await page.request.get("/api/v1/admin/access-codes")).status()).toBe(403);

    await page.goto("/employer/cockpit");
    await expect(page).toHaveURL(/\/cockpit/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/cockpit/);

    promoteCanaryAdmin(candEmail);
    await page.reload();
    await page.getByTestId("account-menu-button").click();
    await expect(page.getByTestId("admin-view-employer")).toBeVisible();
    await page.getByTestId("nav-admin-console").click();
    await expect(page.getByTestId("admin-console-page")).toBeVisible();
    await page.getByRole("button", { name: /Runner & Logs/i }).click();
    await expect(page.getByText("Watchlist Scanner")).toBeVisible();

    await page.getByTestId("account-menu-button").click();
    await page.getByTestId("admin-view-employer").click();
    await expect(page).toHaveURL(/\/employer\/cockpit/);
    await page.getByTestId("account-menu-button").click();
    await page.getByTestId("admin-view-candidate").click();
    await expect(page).toHaveURL(/\/cockpit/);
    await page.getByTestId("account-menu-button").click();
    await page.getByTestId("account-signout-button").click();
    await expect(page).toHaveURL(/\/login/);

    await page.getByRole("button", { name: "Invite", exact: true }).click();
    await page.getByPlaceholder("Alex Mercer").fill("P13 Employer");
    await page.getByPlaceholder("hdt_inv_... or invite code").fill(INVITE_CODE);
    await page.getByPlaceholder("alex@example.com").fill(empEmail);
    await page.getByPlaceholder("••••••••").fill("HiredoT2026!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("switch-onboarding-role").click();
    await page.getByTestId("skip-onboarding-btn").click();
    await expect(page).toHaveURL(/\/employer\/cockpit/);

    const dockAria = await page
      .getByTestId("desktop-dock")
      .locator("a")
      .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    expect(dockAria).toEqual(["Cockpit", "Roles", "Applicants", "Company", "Settings"]);

    expect((await page.request.get("/api/v1/applications")).status()).toBe(403);
    expect((await page.request.get("/api/v1/resumes")).status()).toBe(403);
    expect((await page.request.get("/api/v1/analytics/overview")).status()).toBe(403);
    expect((await page.request.get("/api/v1/ops/runner-logs")).status()).toBe(403);

    await page.goto("/feed");
    await expect(page).toHaveURL(/\/employer\/cockpit/);

    for (const r of ["/employer/roles", "/employer/applicants", "/employer/company"]) {
      await page.goto(r);
      await expect(page.locator("main")).toBeVisible();
      await assertNoBannedFluff(page, r);
    }

    expect(errs, `Errors: ${JSON.stringify(errs)}`).toEqual([]);
  });
});
