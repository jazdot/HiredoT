import { test, expect } from "@playwright/test";
import { cleanupE2eDb, getInviteCode } from "../e2e-helpers.mjs";

const INVITE_CODE = getInviteCode();

const VIEWPORTS = [
  { name: "mobile-390", width: 390, height: 844, isDesktop: false },
  { name: "tablet-980", width: 980, height: 1280, isDesktop: true },
  { name: "desktop-1440", width: 1440, height: 900, isDesktop: true },
] as const;

test.describe("Phase 12 Craft Audit — Multi-Viewport Layout, Logo, Lamp, JIT & Zero Overlap", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("Login dark-mode SVG ink, pull-cord at 980px & 1440px, single-line tabs on 390px, and zero top-bar glitch", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));

    // 1. 390px mobile: single-line tabs & non-colliding theme button
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/login");
    await expect(page.getByTestId("hiredot-logo-stacked")).toBeVisible();

    const tabHeights = await page.locator('[data-testid="login-tabs"] button').evaluateAll((btns) =>
      btns.map((b) => b.getBoundingClientRect().height)
    );
    expect(tabHeights.length).toBe(3);
    for (const h of tabHeights) {
      expect(h, `Login tab wrapped onto >1 line (height=${h})`).toBeLessThanOrEqual(44);
    }

    const themeBtnBox = await page.getByLabel("Toggle theme", { exact: true }).boundingBox();
    const logoBox = await page.getByTestId("hiredot-logo-stacked").boundingBox();
    expect(themeBtnBox).toBeTruthy();
    expect(logoBox).toBeTruthy();
    expect(themeBtnBox!.y + themeBtnBox!.height).toBeLessThanOrEqual(logoBox!.y + 4);

    // Toggle dark mode on mobile and verify inline SVG fills switched from #18181B -> #F4F1EA
    await page.getByLabel("Toggle theme", { exact: true }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    const darkLogoColors = await page.getByTestId("hiredot-logo-stacked").evaluate((svg) => {
      const texts = Array.from(svg.querySelectorAll("text")).map((t) => t.getAttribute("fill"));
      const rects = Array.from(svg.querySelectorAll("rect")).map((r) => r.getAttribute("fill"));
      return { texts, rects };
    });
    expect(darkLogoColors.texts).not.toContain("#18181B");
    expect(darkLogoColors.rects).not.toContain("#18181B");
    expect(darkLogoColors.texts).toContain("#F4F1EA");
    expect(darkLogoColors.rects).toContain("#F4F1EA");
    await page.getByLabel("Toggle theme", { exact: true }).click();

    // 2. 980px Chrome Desktop Mode AND 1440px Desktop: Pull-Cord Desk Lamp visible & functional
    for (const w of [980, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      const cord = page.getByTestId("desk-lamp-cord");
      await expect(cord).toBeVisible();
      const box = await cord.boundingBox();
      expect(box && box.width > 0 && box.height > 0, `Desk lamp cord hidden at ${w}px`).toBe(true);

      await cord.click();
      await expect(page.locator("html")).toHaveClass(/dark/);
      await cord.click();
      await expect(page.locator("html")).not.toHaveClass(/dark/);
    }

    expect(errors).toEqual([]);
  });

  test("Distraction-free Onboarding outside AppShell, Step 1 start, zero arrow overlap, floating dock & above-the-fold feed across 390/980/1440 x Light/Dark", async ({
    page,
  }) => {
    expect(INVITE_CODE).toBeTruthy();
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));

    const ts = Date.now().toString().slice(-6);
    const email = `e2e-p12-${ts}@example.com`;

    await page.setViewportSize({ width: 980, height: 1000 });
    await page.goto("/login");
    await page.getByRole("button", { name: "Invite", exact: true }).click();
    await page.getByPlaceholder("Alex Mercer").fill("Phase12 Auditor");
    await page.getByPlaceholder("hdt_inv_... or invite code").fill(INVITE_CODE);
    await page.getByPlaceholder("alex@example.com").fill(email);
    await page.getByPlaceholder("••••••••").fill("HiredoT2026!");
    await page.getByRole("button", { name: "Create Account" }).click();

    // Distraction-free Onboarding rendered OUTSIDE AppShell, starting directly at Step 1 of 3
    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await expect(page.getByText("Step 1 of 3")).toBeVisible();
    await expect(page.getByTestId("desktop-dock")).toHaveCount(0);
    await expect(page.getByTestId("mobile-bottom-nav")).toHaveCount(0);
    await expect(page.getByTestId("desktop-track-switcher")).toHaveCount(0);

    // Step 1 -> Step 2: check "Next: Dream Watchlist" arrow never overlaps button text
    await page.getByRole("button", { name: /Next: Target Compass/i }).click();
    const nextBtn = page.getByTestId("next-dream-watchlist-btn");
    await expect(nextBtn).toBeVisible();
    const noOverlap = await nextBtn.evaluate((btn) => {
      const span = btn.querySelector("span");
      const svg = btn.querySelector("svg");
      if (!span || !svg) return false;
      const tb = span.getBoundingClientRect();
      const sb = svg.getBoundingClientRect();
      return tb.right <= sb.left + 1;
    });
    expect(noOverlap, "Next: Dream Watchlist label overlapped SVG arrow").toBe(true);

    await nextBtn.click();
    await page.getByTestId("complete-candidate-onboarding").click();
    await expect(page.getByTestId("onboarding-launchpad")).toBeVisible({ timeout: 45000 });
    await page.getByRole("button", { name: "Open Cockpit" }).click();

    // Verify Bento Cockpit tiles at 1440px
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByRole("heading", { name: "Executive Cockpit" })).toBeVisible();
    await expect(page.getByText("FIRST-MOVER WINDOW")).toBeVisible();
    await expect(page.getByText("Weekly Hiring Cadence")).toBeVisible();

    // Verify above-the-fold Feed on 390x844 Mobile with uncompleted JIT banner
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("mobile-bottom-nav").getByRole("link", { name: "Feed" }).click();
    await expect(page.getByRole("heading", { name: "Live Job Discovery" })).toBeVisible();

    const jitBanner = page.getByTestId("jit-banner-feed_comp");
    await expect(jitBanner).toBeVisible();
    const jitBox = await jitBanner.boundingBox();
    expect(jitBox && jitBox.height <= 96, `JIT banner too tall (${jitBox?.height}px)`).toBe(true);

    const firstCard = page.getByTestId("job-card").first();
    await expect(firstCard).toBeVisible();
    const cardBox = await firstCard.boundingBox();
    expect(cardBox && cardBox.y < 680, `First job card pushed below fold (y=${cardBox?.y})`).toBe(true);

    // Open JIT Sheet & save
    await page.getByTestId("jit-setup-btn-feed_comp").click();
    await expect(page.getByTestId("jit-sheet-feed_comp")).toBeVisible();
    await page.getByPlaceholder("150000").fill("140000");
    await page.getByRole("button", { name: /Save & Apply/i }).click();
    await expect(jitBanner).toBeHidden();

    // Audit all 3 viewports x Light & Dark across primary routes
    const routes = ["/cockpit", "/feed", "/pipeline", "/studio", "/crm", "/analytics", "/ops?tab=profile", "/ops?tab=settings"];

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const route of routes) {
        await page.goto(route);
        await expect(page.locator("main")).toBeVisible();

        if (vp.isDesktop) {
          const dock = page.getByTestId("desktop-dock");
          await expect(dock).toBeVisible();
          const db = await dock.boundingBox();
          expect(db && db.x < 30 && db.width <= 72).toBe(true);
          await expect(page.getByTestId("mobile-bottom-nav")).toBeHidden();
        } else {
          await expect(page.getByTestId("mobile-bottom-nav")).toBeVisible();
          await expect(page.getByTestId("desktop-dock")).toBeHidden();
        }

        const overflowLight = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        expect(overflowLight, `Horizontal overflow in Light at ${vp.name} ${route}`).toBe(false);

        if (route === "/ops?tab=settings") {
          for (const id of [
            "byok-provider",
            "byok-budget",
            "byok-fast",
            "byok-deep",
            "byok-base-url",
            "byok-embed",
            "byok-api-key",
          ]) {
            await expect(page.locator(`label[for="${id}"]`)).toBeVisible();
          }
        }

        // Switch Dark & verify zero overflow
        await page.getByLabel("Toggle theme", { exact: true }).click();
        await expect(page.locator("html")).toHaveClass(/dark/);
        const overflowDark = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        expect(overflowDark, `Horizontal overflow in Dark at ${vp.name} ${route}`).toBe(false);
        await page.getByLabel("Toggle theme", { exact: true }).click();
      }
    }

    expect(errors).toEqual([]);
  });
});
