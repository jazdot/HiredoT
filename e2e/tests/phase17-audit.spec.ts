import { expect, test } from "@playwright/test";
import { cleanupE2eDb, getInviteCode, makeTestPdfBuffer, signUpViaUi } from "../e2e-helpers.mjs";

const INVITE_CODE = getInviteCode();

test.describe("Phase 17 — U-Notch Dock, Push-Over Drawer, Draggable Sheet, Apply Loop, Resume Vault & Infinite Scroll", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("verifies mobile U-notch dock, push-over drawer, scroll header, logo alignment, draggable single-line sheet, apply loop, resume vault & pagination", async ({
    page,
  }) => {
    expect(INVITE_CODE).toBeTruthy();
    const errs: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errs.push(m.text());
    });
    page.on("pageerror", (e) => errs.push(`pageerror:${e.message}`));

    const ts = Date.now().toString().slice(-6);
    const email = `e2e-p17-${ts}@example.com`;

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/login");
    await signUpViaUi(page, {
      email,
      password: "HiredoT2026!",
      fullName: "Phase17 Auditor",
      dob: "1995-04-12",
      role: "candidate",
      inviteCode: INVITE_CODE,
    });
    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("skip-onboarding-btn").click();

    // 1. Mobile U-Notch Dock order & zero More button
    const nav = page.getByTestId("mobile-bottom-nav");
    await expect(nav).toBeVisible();
    await expect(page.getByTestId("u-notch-svg")).toBeVisible();
    await expect(nav.getByText("More")).toHaveCount(0);
    await expect(nav.getByTestId("mobile-nav-home")).toBeVisible();
    await expect(nav.getByTestId("mobile-nav-jobs")).toBeVisible();
    await expect(nav.getByTestId("mobile-nav-applications")).toBeVisible();
    await expect(nav.getByTestId("mobile-nav-insights")).toBeVisible();
    await expect(nav.getByTestId("mobile-nav-profile")).toBeVisible();

    const dockBoxes = await Promise.all([
      nav.getByTestId("mobile-nav-home").boundingBox(),
      nav.getByTestId("mobile-nav-jobs").boundingBox(),
      nav.getByTestId("mobile-nav-applications").boundingBox(),
      nav.getByTestId("mobile-nav-insights").boundingBox(),
      nav.getByTestId("mobile-nav-profile").boundingBox(),
    ]);
    for (let i = 0; i < 4; i++) {
      expect(dockBoxes[i]!.x).toBeLessThan(dockBoxes[i + 1]!.x);
    }
    // Center Applications FAB elevated higher than flanking items
    expect(dockBoxes[2]!.y).toBeLessThan(dockBoxes[0]!.y - 10);

    // 2. Redundant Home <h1> removed
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toHaveCount(0);

    // 3. Borderless header at scrollY=0, gains border when scrolled
    const hdr = page.getByTestId("app-header");
    await expect(hdr).toHaveAttribute("data-scrolled", "false");

    // 4. Logo width alignment: HIRED ON TIME spans HiredoT within <=6px
    const logoDelta = await page.evaluate(() => {
      const wm = document.querySelector('[data-testid="app-header"] [data-logo-wordmark]') as SVGTextElement | null;
      const st = document.querySelector('[data-testid="app-header"] [data-logo-subtext]') as SVGTextElement | null;
      if (!wm || !st) return 999;
      return Math.abs(st.getBoundingClientRect().width - wm.getBoundingClientRect().width);
    });
    expect(logoDelta).toBeLessThanOrEqual(6);

    // 5. Push-Over Side Drawer opens and pushes foreground right with rounded-[28px]
    await page.getByTestId("menu-drawer-button").click();
    const fg = page.getByTestId("push-over-foreground");
    await expect(fg).toHaveAttribute("data-open", "true");
    await expect(page.getByTestId("push-over-drawer")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(fg).toHaveAttribute("data-open", "false");

    // 6. Jobs page: no redundant h1, scroll-aware header, infinite scroll if total > 20, draggable single-line sheet
    await nav.getByTestId("mobile-nav-jobs").click();
    await expect(page.getByRole("heading", { level: 1, name: "Jobs" })).toHaveCount(0);
    await expect(page.getByPlaceholder("Search role, skill, or company")).toBeVisible();
    expect(await page.locator("svg.lucide-sparkles").count()).toBe(0);

    const firstCard = page.getByTestId("job-card").first();
    await expect(firstCard).toBeVisible();
    const showingText = await page.getByTestId("feed-showing-count").innerText();
    const m = showingText.match(/Showing\s+(\d+)\s+of\s+(\d+)/);
    if (m && Number(m[2]) > 20) {
      const loadMoreBtn = page.getByTestId("feed-load-more-btn");
      if (await loadMoreBtn.isVisible().catch(() => false)) {
        await loadMoreBtn.click();
      } else {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      }
      await expect
        .poll(async () => await page.getByTestId("job-card").count(), { timeout: 10000 })
        .toBeGreaterThan(20);
      await expect(hdr).toHaveAttribute("data-scrolled", "true");
    }

    // 7. Draggable Job Detail Sheet + single-line 3-button action row
    await firstCard.click();
    const sheet = page.getByTestId("job-detail-sheet");
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId("sheet-drag-handle")).toBeVisible();

    const actBoxes = await Promise.all([
      page.getByTestId("check-fit-btn").boundingBox(),
      sheet.getByRole("button", { name: /Tailor/i }).boundingBox(),
      page.getByTestId("drawer-apply-btn").boundingBox(),
    ]);
    const ys = actBoxes.map((b) => Math.round(b!.y));
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(2);

    // Click Apply -> creates pending intent, then navigate to Applications to confirm card!
    await page.getByTestId("drawer-apply-btn").evaluate((el) => {
      el.addEventListener("click", (e) => e.preventDefault(), { once: true });
      (el as HTMLAnchorElement).click();
    });

    // Drag-down gesture closes sheet
    const handleBox = await page.getByTestId("sheet-drag-handle").boundingBox();
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + 10);
    await page.mouse.down();
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + 220, { steps: 6 });
    await page.mouse.up();
    await expect(sheet).toHaveCount(0);

    // Pending intent shows in Applications -> Mark Applied moves it into Applied!
    await nav.getByTestId("mobile-nav-applications").click();
    await expect(page.getByTestId("pending-intents-card")).toBeVisible({ timeout: 10000 });
    await page.locator('[data-testid^="mark-applied-intent-"]').first().click();
    await expect(page.getByTestId("pending-intents-card")).toHaveCount(0);

    // 8. Profile Hub + Resume Vault upload & persistence across reload
    await nav.getByTestId("mobile-nav-profile").click();
    await expect(page.getByTestId("resume-upload-dropzone")).toBeVisible();
    await page.getByTestId("profile-resume-file-input").setInputFiles({
      name: "Phase17_Vault_Test.pdf",
      mimeType: "application/pdf",
      buffer: makeTestPdfBuffer(),
    });
    await expect(page.getByTestId("resume-upload-animator")).toBeVisible();
    await expect(page.getByTestId("uploaded-resume-card")).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId("uploaded-resume-filename")).toContainText("Phase17_Vault_Test.pdf");
    await expect(page.getByTestId("view-uploaded-resume-btn")).toBeVisible();
    await expect(page.getByTestId("replace-uploaded-resume-btn")).toBeVisible();

    await page.reload();
    await expect(page.getByTestId("uploaded-resume-filename")).toContainText("Phase17_Vault_Test.pdf");

    const fatal = errs.filter((e) => !e.includes("favicon") && !e.includes("fonts.g"));
    expect(fatal).toEqual([]);
  });
});
