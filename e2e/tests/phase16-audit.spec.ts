import { expect, test } from "@playwright/test";
import { cleanupE2eDb, getInviteCode, signUpViaUi } from "../e2e-helpers.mjs";

const INVITE_CODE = getInviteCode();

test.describe("Phase 16 — Streaming Check Fit, Diff Studio, Clean Network & Zero Sparkles", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("verifies zero sparkles across routes, unwrapped drawer title, clean Network & Resume scoping", async ({ page }) => {
    expect(INVITE_CODE).toBeTruthy();
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(`pageerror:${err.message}`));

    const ts = Date.now().toString().slice(-6);
    const email = `e2e-p16-${ts}@example.com`;

    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto("/login");
    await signUpViaUi(page, {
      email,
      password: "HiredoT2026!",
      fullName: "Phase16 Auditor",
      dob: "1995-04-12",
      role: "candidate",
      inviteCode: INVITE_CODE,
    });

    // Skip optional onboarding directly into Home
    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("skip-onboarding-btn").click();

    // 1. Zero sparkles on Home
    await expect(page.getByText("Top Matches")).toBeVisible({ timeout: 15000 });
    expect(await page.locator("svg.lucide-sparkles").count()).toBe(0);
    expect(await page.locator("body").innerText()).not.toContain("✨");

    // 2. Jobs Feed + Open Evaluation Drawer: unwrapped title, zero Thorough mode, single Fit Card
    await page.goto("/feed");
    await expect(page.getByPlaceholder("Search role, skill, or company")).toBeVisible();
    expect(await page.locator("svg.lucide-sparkles").count()).toBe(0);

    const firstCard = page.getByTestId("job-card").first();
    if (await firstCard.isVisible({ timeout: 5000 }).catch(() => false)) {
      await firstCard.click();
      const drawerTitle = page.getByTestId("drawer-job-title");
      await expect(drawerTitle).toBeVisible();
      const titleClass = (await drawerTitle.getAttribute("class")) || "";
      expect(titleClass).not.toContain("truncate");
      expect(titleClass).not.toContain("whitespace-nowrap");
      expect(await page.locator("body").innerText()).not.toContain("Thorough mode");
      expect(await page.locator("svg.lucide-sparkles").count()).toBe(0);
      await page.getByLabel("Close evaluation drawer").click();
    }

    // 3. Network (/crm): zero Deep 32B, zero k-anon, zero Open Dossier, clean search bar
    await page.goto("/crm");
    await expect(page.getByRole("heading", { name: "Network" })).toBeVisible();
    const crmText = await page.locator("body").innerText();
    expect(crmText).not.toContain("Use Deep 32B Model");
    expect(crmText).not.toContain("k-anon");
    expect(crmText).not.toContain("Open Dossier");
    expect(await page.locator("svg.lucide-sparkles").count()).toBe(0);
    await expect(page.getByPlaceholder("Search companies…")).toBeVisible();

    // 4. Resume (/studio): sparse-profile guard shown before experiences added
    await page.goto("/studio");
    await page.getByRole("button", { name: "Tailor Resume" }).click();
    await expect(page.getByTestId("sparse-profile-guard")).toBeVisible();
    expect(await page.locator("svg.lucide-sparkles").count()).toBe(0);

    // Add 1 experience & verify tailor creates Before/After Changes view with diff summary
    await page.getByRole("button", { name: "Your Profile" }).click();
    await page.getByPlaceholder("Company").first().fill("Meridian Mobility");
    await page.getByPlaceholder("Title").first().fill("Automotive Validation Engineer");
    await page.getByPlaceholder("One verified bullet per line...").first().fill("Validated CANoe and HIL infotainment benches in Bengaluru.");
    await page.getByRole("button", { name: "Save Profile" }).click();
    await expect(page.getByText("Profile saved.")).toBeVisible();

    await page.getByRole("button", { name: "Tailor Resume" }).click();
    await expect(page.getByTestId("sparse-profile-guard")).toHaveCount(0);
    await page.getByTestId("tailor-resume-btn").click();
    await expect(page.getByTestId("studio-verdict-banner")).toBeVisible({ timeout: 240000 });
    await expect(page.getByTestId("studio-what-changed")).toBeVisible();
    await expect(page.getByTestId("studio-changes-view")).toBeVisible();
    expect(await page.locator("body").innerText()).not.toContain("• []");

    const fatal = consoleErrors.filter((e) => !e.includes("favicon") && !e.includes("fonts.g"));
    expect(fatal).toEqual([]);
  });
});
