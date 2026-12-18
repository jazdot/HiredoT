import { test, expect } from "@playwright/test";
import { cleanupE2eDb, getInviteCode } from "../e2e-helpers.mjs";

const INVITE_CODE = getInviteCode();

test.describe("PWA, Security Headers & Layout Integrity Audit", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("PWA manifest, icons, service worker, security headers, ⌘K & Share Capture", async ({ page }) => {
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

    // Register clean canary session via invite code and test Share Capture + ⌘K
    const ts = Date.now().toString().slice(-6);
    const regResp = await page.request.post("/api/v1/auth/register", {
      data: {
        email: `e2e-pwa-${ts}@example.com`,
        password: "HiredoT2026!",
        full_name: "PWA Canary",
        role: "candidate",
        invite_code: INVITE_CODE,
      },
    });
    expect(regResp.status()).toBe(201);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/share-capture?url=https://boards.greenhouse.io/example/jobs/123&title=Senior+Engineer");
    await expect(page.getByRole("heading", { name: "Web Share Job Capture" })).toBeVisible();
    await expect(page.getByPlaceholder("Job Title")).toHaveValue("Senior Engineer");

    await page.keyboard.press("Control+k");
    await expect(page.getByPlaceholder(/Jump to workspace/i)).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto("/ops?tab=analytics");
    await expect(page.getByText("Recent AI Usage Ledger")).toBeVisible();

    expect(consoleErrors, `Console errors: ${JSON.stringify(consoleErrors)}`).toEqual([]);
    expect(pageErrors, `Page errors: ${JSON.stringify(pageErrors)}`).toEqual([]);
    expect(failedResponses, `Failed HTTP responses: ${JSON.stringify(failedResponses)}`).toEqual([]);
  });
});
