import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const SHOTS_DIR = path.resolve(process.cwd(), "audit-screenshots");

test.describe("Track D & E — Comprehensive UI/UX, PWA & Security Audit", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
  });

  test("PWA manifest, icons, service worker, security headers, and full interactive desktop+mobile audit", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedResponses: string[] = [];

    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });
    page.on("pageerror", (e) => pageErrors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 400 && !r.url().includes("/pdf")) {
        failedResponses.push(`${r.status()} ${r.url()}`);
      }
    });

    // 1. Track E: Security headers, PWA Manifest, all icons HTTP 200, and Service Worker registration
    const homeResp = await page.goto("/login");
    expect(homeResp?.status()).toBe(200);
    const hdrs = homeResp?.headers() || {};
    expect(hdrs["x-content-type-options"]).toBe("nosniff");
    expect(hdrs["x-frame-options"]).toBe("DENY");
    expect(hdrs["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(hdrs["permissions-policy"]).toContain("camera=()");
    expect(hdrs["content-security-policy"]).toContain("default-src 'self'");

    const manifestResp = await page.request.get("/manifest.webmanifest");
    expect(manifestResp.status()).toBe(200);
    const manifest = await manifestResp.json();
    expect(manifest.display).toBe("standalone");
    expect(manifest.background_color).toBe("#F4F1EA");
    expect(manifest.theme_color).toBe("#18181B");
    expect(manifest.share_target?.action).toBe("/share-capture");

    for (const icon of manifest.icons) {
      const ir = await page.request.get(icon.src);
      expect(ir.status(), `Manifest icon ${icon.src} failed`).toBe(200);
      const buf = await ir.body();
      expect(buf.byteLength, `Icon ${icon.src} empty`).toBeGreaterThan(200);
    }

    const swReady = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg && reg.active);
    });
    expect(swReady).toBe(true);

    // 2. Desktop 1440x900 Light Mode audit
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByAltText("HiredoT — Hired On Time")).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS_DIR, "01-login-light.png") });

    await page.getByPlaceholder("alex@example.com").fill("demo@hiredot.app");
    await page.getByPlaceholder("••••••••").fill("HiredoT2026!");
    await page.getByRole("button", { name: "Sign In", exact: true }).last().click();
    await expect(page.getByRole("heading", { name: "Live Job Discovery" })).toBeVisible();

    // Verify zero brand duplication on desktop (only 1 visible HiredoT logo img)
    const visibleBrandImgs = await page.evaluate(() => {
      return Array.from(document.querySelectorAll("img"))
        .filter((img) => {
          const style = getComputedStyle(img);
          const rect = img.getBoundingClientRect();
          return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
        })
        .map((img) => img.getAttribute("src"));
    });
    expect(visibleBrandImgs.length).toBe(1);
    await page.screenshot({ path: path.join(SHOTS_DIR, "02-feed-light.png") });

    // Eval drawer
    await page.getByRole("button", { name: "Evaluate" }).first().click();
    await page.getByRole("button", { name: /Run 8-Block Eval|Re-run 8-Block Eval/i }).click();
    await expect(page.getByText("A. Role & Domain Summary")).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS_DIR, "03-eval-drawer-light.png") });
    await page.getByLabel("Close evaluation drawer").click();

    // Pipeline + Undo toast + Table toggle
    await page.getByRole("link", { name: "Pipeline" }).click();
    await expect(page.getByRole("heading", { name: "Application Pipeline" })).toBeVisible();
    const firstStageSel = page.locator("select").first();
    const origStage = await firstStageSel.inputValue();
    const nextStage = origStage === "saved" ? "evaluating" : "saved";
    await firstStageSel.selectOption(nextStage);
    await expect(page.getByText(/Moved/i)).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS_DIR, "04-pipeline-undo-light.png") });
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(firstStageSel).toHaveValue(origStage);

    // Studio + Live Typst PDF Canvas Preview
    await page.getByRole("link", { name: "Tailor" }).click();
    await expect(page.getByRole("heading", { name: /Resume & Proof Studio/i })).toBeVisible();
    await expect(page.getByTestId("typst-pdf-canvas").locator("canvas").first()).toBeVisible({ timeout: 15000 });
    const canvasDims = await page.getByTestId("typst-pdf-canvas").locator("canvas").first().evaluate((c) => ({
      w: (c as HTMLCanvasElement).width,
      h: (c as HTMLCanvasElement).height,
    }));
    expect(canvasDims.w).toBeGreaterThan(200);
    expect(canvasDims.h).toBeGreaterThan(200);
    await page.screenshot({ path: path.join(SHOTS_DIR, "05-studio-pdf-light.png") });

    // Dark Mode audit on Analytics, CRM, Settings
    await page.getByLabel("Toggle theme").click();
    await page.getByRole("link", { name: "CRM" }).click();
    await expect(page.getByRole("heading", { name: /Career CRM/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: "OnTime Labs" }).first()).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS_DIR, "06-crm-dark.png") });

    await page.getByRole("link", { name: "Analytics" }).click();
    await expect(page.getByText("Recent AI Usage Ledger")).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS_DIR, "07-analytics-dark.png") });

    // Verify tabular-nums on KPI
    const fontVar = await page.locator(".tabular-nums").first().evaluate((el) => getComputedStyle(el).fontVariantNumeric);
    expect(fontVar).toContain("tabular-nums");

    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page.getByText("Optional Read-Only IMAP Sync")).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS_DIR, "08-settings-dark.png") });

    // Cmd+K Command Palette & Share Capture
    await page.keyboard.press("Control+k");
    await expect(page.getByPlaceholder(/Jump to workspace/i)).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto("/share-capture?url=https://boards.greenhouse.io/example/jobs/123&title=Senior+Engineer");
    await expect(page.getByRole("heading", { name: "Web Share Job Capture" })).toBeVisible();
    await expect(page.getByPlaceholder("Job Title")).toHaveValue("Senior Engineer");

    // Employer view check
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByPlaceholder("alex@example.com").fill("talent@ontime.dev");
    await page.getByPlaceholder("••••••••").fill("HiredoT2026!");
    await page.getByRole("button", { name: "Sign In", exact: true }).last().click();
    await page.getByRole("link", { name: "Employer" }).click();
    await expect(page.getByText("Public ATS Board Auto-Sync")).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS_DIR, "09-employer-dark.png") });
    await page.getByLabel("Toggle theme").click();
    await page.getByRole("button", { name: "Sign out" }).click();

    // 3. Mobile 390x844 Light + Dark audit
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByPlaceholder("alex@example.com").fill("demo@hiredot.app");
    await page.getByPlaceholder("••••••••").fill("HiredoT2026!");
    await page.getByRole("button", { name: "Sign In", exact: true }).last().click();
    await expect(page.getByLabel("Mobile navigation")).toBeVisible();

    for (const [name, file] of [
      ["Feed", "10-mobile-feed-light.png"],
      ["Pipeline", "11-mobile-pipeline-light.png"],
      ["Tailor", "12-mobile-studio-light.png"],
      ["CRM", "13-mobile-crm-light.png"],
    ] as const) {
      await page.getByLabel("Mobile navigation").getByRole("link", { name }).click();
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow, `Mobile horizontal overflow on ${name}`).toBe(false);
      await page.screenshot({ path: path.join(SHOTS_DIR, file) });
    }

    await page.getByLabel("Toggle theme").click();
    await page.getByLabel("Mobile navigation").getByRole("button", { name: "More" }).click();
    await page.getByRole("button", { name: "Analytics & AI Ledger" }).click();
    await expect(page.getByRole("heading", { name: /Funnel Analytics/i })).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS_DIR, "14-mobile-analytics-dark.png") });

    expect(consoleErrors, `Console errors: ${JSON.stringify(consoleErrors)}`).toEqual([]);
    expect(pageErrors, `Page errors: ${JSON.stringify(pageErrors)}`).toEqual([]);
    expect(failedResponses, `Failed HTTP responses: ${JSON.stringify(failedResponses)}`).toEqual([]);
  });
});
