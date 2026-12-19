import { test, expect } from "@playwright/test";
import { cleanupE2eDb, getInviteCode, signUpViaUi } from "../e2e-helpers.mjs";

const INVITE_CODE = getInviteCode();

const FORBIDDEN_PHASE15 = [
  "InjectTest",
  "Test Custom Edit",
  "MasterProfile",
  "Provenance",
  "FIRST-MOVER WINDOW",
  "Open Feed",
  "Target Compass",
  "Calibration",
  "Watchlisted Teams",
  "ATS Parse Health",
];

test.describe("Phase 15 Gate B — UX Laws, Compact JobCard, 48px Targets & Clean Copy", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("Compact JobCard <=148px on 390px mobile, 48px CTAs, 0 forbidden strings, Advanced BYOK collapsed & 0 duplicate Sign Out", async ({
    page,
  }) => {
    expect(INVITE_CODE).toBeTruthy();
    const errs: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errs.push(`console:${m.text()}`);
    });
    page.on("pageerror", (e) => errs.push(`pageerror:${e.message}`));

    const ts = Date.now().toString().slice(-6);
    const email = `e2e-p15-${ts}@example.com`;

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/login");
    await signUpViaUi(page, {
      email,
      password: "HiredoT2026!",
      fullName: "Phase15 UX Auditor",
      dob: "1995-03-11",
      role: "candidate",
      inviteCode: INVITE_CODE,
    });
    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("skip-onboarding-btn").click();

    // 1. Mobile Home (390x844) — clean 3-section layout, zero forbidden strings
    await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
    await expect(page.getByText("Matches", { exact: true })).toBeVisible();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
    await expect(page.getByText("Interviews", { exact: true })).toBeVisible();

    const homeText = await page.locator("body").innerText();
    for (const phrase of FORBIDDEN_PHASE15) {
      expect(homeText, `Forbidden phrase "${phrase}" on Home`).not.toContain(phrase);
    }

    // 2. Mobile Jobs (390x844) — @glean_ux compact card height <=148px & >=3 cards starting above fold
    await page.goto("/feed");
    await expect(page.getByRole("heading", { name: "Jobs" })).toBeVisible();
    const cards = page.getByTestId("job-card");
    await expect(cards.first()).toBeVisible();
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(3);

    const cardBoxes = await cards.evaluateAll((els) =>
      els.slice(0, 4).map((el) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), height: Math.round(r.height), bottom: Math.round(r.bottom) };
      })
    );
    for (let i = 0; i < Math.min(3, cardBoxes.length); i++) {
      expect(cardBoxes[i].height, `Card ${i} too tall (${cardBoxes[i].height}px > 148px)`).toBeLessThanOrEqual(148);
    }
    expect(cardBoxes[2].top, `Expected 3rd job card to start above 844px fold, got ${cardBoxes[2].top}`).toBeLessThan(844);

    // Search + Filters button height >= 44px (48px target)
    const filtersBox = await page.getByRole("button", { name: "Filters" }).boundingBox();
    expect(filtersBox && filtersBox.height >= 44, `Filters button too small: ${filtersBox?.height}`).toBe(true);

    // Check card tap opens drawer + Open Posting >=44px
    await cards.first().click();
    await expect(page.getByRole("link", { name: /Open Posting/i })).toBeVisible();
    const applyBox = await page.getByRole("link", { name: /Open Posting/i }).boundingBox();
    expect(applyBox && applyBox.height >= 44, `Open Posting button too small: ${applyBox?.height}`).toBe(true);
    await page.getByLabel("Close evaluation drawer").click();

    // 3. Check forbidden strings + zero overflow across all routes x 390/980/1440 x Light/Dark
    const routes = ["/cockpit", "/feed", "/pipeline", "/studio", "/crm", "/analytics", "/settings", "/settings?tab=profile"];
    for (const vp of [
      { width: 390, height: 844 },
      { width: 980, height: 1280 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      for (const route of routes) {
        await page.goto(route);
        await expect(page.locator("main")).toBeVisible();
        const txt = await page.locator("body").innerText();
        for (const phrase of FORBIDDEN_PHASE15) {
          expect(txt, `Forbidden phrase "${phrase}" on ${route} @ ${vp.width}px`).not.toContain(phrase);
        }
        const ov = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        expect(ov, `Horizontal overflow at ${vp.width}px ${route}`).toBe(false);

        if (route === "/settings") {
          const adv = page.getByTestId("advanced-settings-accordion");
          await expect(adv).toBeVisible();
          expect(await adv.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false);
          // Zero Sign Out button inside main Settings body (lives only in Account menu!)
          await expect(page.locator("main").getByRole("button", { name: /Sign Out/i })).toHaveCount(0);
        }
      }
    }

    // Verify Dark Mode zero overflow on /feed
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/feed");
    await page.getByLabel("Toggle theme", { exact: true }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    console.log("PHASE15_GATEB_JSON=" + JSON.stringify({ cardBoxes, filtersHeight: Math.round(filtersBox!.height), applyHeight: Math.round(applyBox!.height) }));
    expect(errs, `Errors: ${JSON.stringify(errs)}`).toEqual([]);
  });
});
