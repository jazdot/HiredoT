import { test, expect } from "@playwright/test";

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

async function loginAs(page, email, password) {
  await page.goto("/");
  await expect(page.getByAltText("HiredoT — Hired On Time")).toBeVisible();
  await assertNoBrokenImages(page);
  await page.getByPlaceholder("alex@example.com").fill(email);
  await page.getByPlaceholder("••••••••").fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).last().click();
  await expect(page.getByRole("heading", { name: "Live Job Discovery" })).toBeVisible();
}

test.describe("HiredoT End-to-End Verification (Gate 8)", () => {
  test("Desktop (1440x900) full candidate & employer journeys in Light + Dark C6 themes", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = attachErrorCollectors(page);

    // 1. Login & check Warm Alabaster light background (#F4F1EA)
    await loginAs(page, "demo@hiredot.app", "HiredoT2026!");
    const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(lightBg).toBe("rgb(244, 241, 234)");
    await assertNoBrokenImages(page);

    // Toggle Dark Mode -> Onyx (#121214) & verify dark logo loads cleanly
    await page.getByLabel("Toggle theme").click();
    const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(darkBg).toBe("rgb(18, 18, 20)");
    await assertNoBrokenImages(page);
    await page.getByLabel("Toggle theme").click();

    // 2. Feed & First-Mover filter + Add Job URL modal
    const searchInput = page.getByPlaceholder("Search title, stack, or company...");
    await searchInput.fill("Staff Backend Engineer");
    await expect(page.getByText("Staff Backend Engineer (Python & pgvector)").first()).toBeVisible();
    await searchInput.fill("");

    const runTag = Date.now().toString().slice(-6);
    const capturedTitle = `Distributed AI Engineer ${runTag}`;
    await page.getByRole("button", { name: /Add Job URL/i }).click();
    await page.getByPlaceholder("Senior Backend Engineer").fill(capturedTitle);
    await page.getByPlaceholder("Acme Systems").fill(`VectorLabs ${runTag}`);
    await page.getByPlaceholder("https://jobs.ashbyhq.com/company/role").fill(`https://jobs.ashbyhq.com/vectorlabs/dist-ai-${runTag}`);
    await page.getByPlaceholder("Paste raw JD text here...").fill("Python FastAPI PostgreSQL Redis microservices role.");
    await page.getByRole("button", { name: "Capture & Deduplicate" }).click();
    await searchInput.fill(capturedTitle);
    await page.getByRole("button", { name: /Fresh <2h/i }).click();
    await expect(page.getByText(capturedTitle).first()).toBeVisible();
    await page.getByRole("button", { name: /Fresh <2h/i }).click();
    await searchInput.fill("");

    // 3. 8-Block Evaluation Drawer
    await page.getByRole("button", { name: "Evaluate" }).first().click();
    await page.getByRole("button", { name: /Run 8-Block Eval|Re-run 8-Block Eval/i }).click();
    await expect(page.getByText("A. Role & Domain Summary")).toBeVisible({ timeout: 240000 });
    await expect(page.getByText("hiredot-fast").first()).toBeVisible();
    await expect(page.getByText("B. Requirement Match & Gap Mitigation")).toBeVisible();
    await expect(page.getByTestId("eval-subscores")).toBeVisible();
    await expect(page.getByTestId("eval-subscores")).toContainText("Technical (40%)");
    await expect(page.getByText("G. Legitimacy & Risk Audit")).toBeVisible();
    await page.getByTestId("generate-draft-answers-btn").click();
    await expect(page.getByRole("button", { name: "Regenerate Draft Answers" })).toBeVisible({ timeout: 240000 });
    await page.getByLabel("Close evaluation drawer").click();

    // 4. Studio: Fact-Check Block Gate + Valid Typst PDF + MasterProfile + STAR Bank
    await page.getByRole("link", { name: "Tailor" }).click();
    await expect(page.getByRole("heading", { name: /Resume & Proof Studio/i })).toBeVisible();

    // Test hallucinated 95% blocked
    await page.getByLabel("Test Custom Edit / Fact Gate").check();
    await page.getByPlaceholder(/Override 1st bullet/i).fill("Reduced latency by 95% and saved $9M.");
    await page.getByRole("button", { name: /Tailor, Verify & Compile PDF/i }).click();
    await expect(page.getByText(/PDF EXPORT BLOCKED/i)).toBeVisible();

    // Uncheck custom edit -> valid Typst PDF compiled & downloadable
    await page.getByLabel("Test Custom Edit / Fact Gate").uncheck();
    await page.getByRole("button", { name: /Tailor, Verify & Compile PDF/i }).click();
    await expect(page.getByText(/Fact Verification Gate PASSED/i)).toBeVisible();
    const pdfHref = await page.getByRole("link", { name: /Download ATS PDF/i }).getAttribute("href");
    const pdfResp = await page.request.get(pdfHref);
    expect(pdfResp.status()).toBe(200);
    expect(pdfResp.headers()["content-type"]).toContain("application/pdf");

    await page.getByRole("button", { name: "MasterProfile" }).click();
    await expect(page.getByText("Structured MasterProfile JSON")).toBeVisible();
    await page.getByRole("button", { name: "STAR Bank" }).click();
    await expect(page.getByText("Cutting p95 API latency by 42%")).toBeVisible();

    // 5. Pipeline Kanban & Table view
    await page.getByRole("link", { name: "Pipeline" }).click();
    await expect(page.getByRole("heading", { name: "Application Pipeline" })).toBeVisible();
    await page.getByRole("button", { name: "Table" }).click();
    await expect(page.locator("table")).toBeVisible();
    await page.getByRole("button", { name: "Kanban" }).click();

    // 6. CRM Company Dossier & Gambit Draft
    await page.getByRole("link", { name: "CRM" }).click();
    await expect(page.getByRole("heading", { name: /Career CRM/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: "OnTime Labs" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Open Dossier" }).first().click();
    await expect(page.getByText(/Live roles:/i)).toBeVisible();
    await page.keyboard.press("Escape").catch(() => {});
    // close modal via click
    await page.locator(".fixed button").first().click();
    await page.getByRole("button", { name: "Gambit Draft" }).first().click();
    await expect(page.getByText(/Gambit Mode — Human-Editable Draft Only/i)).toBeVisible();
    await page.locator(".fixed button").first().click();

    // 7. Analytics & AI Cost Ledger
    await page.getByRole("link", { name: "Analytics" }).click();
    await expect(page.getByText("Recent AI Usage Ledger")).toBeVisible();
    await expect(page.getByText(/hiredot-fast/i).first()).toBeVisible();

    // 8. Settings: Email Sync Parse + Undo & API Key creation
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByPlaceholder("Sender (recruiter@company.com)").fill("maya@ontime.dev");
    await page.getByPlaceholder(/Email Subject/i).fill("Interview Invitation — Staff Backend Engineer");
    await page.getByPlaceholder("Paste email body to parse...").fill("We invite you to an interview at OnTime Labs.");
    await page.getByRole("button", { name: "Parse Inbound Email" }).click();
    await expect(page.getByText("Interview Invitation — Staff Backend Engineer").first()).toBeVisible();

    // Create API key
    const keyName = `e2e-ext-key-${Date.now()}`;
    await page.getByPlaceholder("Chrome Extension / Claude MCP").fill(keyName);
    await page.getByRole("button", { name: "Create Key" }).click();
    await expect(page.getByText(/Copy now \(shown once\):/i)).toBeVisible();
    await page.getByRole("button", { name: "Revoke" }).first().click();

    // 9. Employer Portal Journey
    await page.getByRole("button", { name: "Sign out" }).click();
    await loginAs(page, "talent@ontime.dev", "HiredoT2026!");
    await page.getByRole("link", { name: "Employer" }).click();
    await expect(page.getByText("Verified On-Time").first()).toBeVisible();
    await page.getByPlaceholder("Role Title").fill("Lead Cloud Architect");
    await page.getByPlaceholder("https://company.com/jobs/1").fill("https://ontime.dev/careers/cloud-arch");
    await page.getByPlaceholder(/Job description/i).fill("Design resilient cloud architectures with PostgreSQL and Python.");
    await page.getByRole("button", { name: "Publish Verified Role" }).click();
    await expect(page.getByText("Lead Cloud Architect")).toBeVisible();

    expect(errors, `Console/Page errors: ${JSON.stringify(errors)}`).toEqual([]);
  });

  test("Mobile (390x844) bottom nav, Light & Dark modes, and zero horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = attachErrorCollectors(page);

    await loginAs(page, "demo@hiredot.app", "HiredoT2026!");
    await expect(page.getByLabel("Mobile navigation")).toBeVisible();

    const routes = [
      { action: async () => page.getByLabel("Mobile navigation").getByRole("link", { name: "Feed" }).click(), heading: "Live Job Discovery" },
      { action: async () => page.getByLabel("Mobile navigation").getByRole("link", { name: "Pipeline" }).click(), heading: "Application Pipeline" },
      { action: async () => page.getByLabel("Mobile navigation").getByRole("link", { name: "Tailor" }).click(), heading: "Resume & Proof Studio" },
      { action: async () => page.getByLabel("Mobile navigation").getByRole("link", { name: "CRM" }).click(), heading: "Career CRM & Company Dossiers" },
    ];

    for (const r of routes) {
      await r.action();
      await expect(page.getByRole("heading", { name: r.heading })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `Horizontal overflow detected at ${r.heading}`).toBe(false);
    }

    // Check More sheet -> Analytics in Dark Mode
    await page.getByLabel("Toggle theme").click();
    await page.getByLabel("Mobile navigation").getByRole("button", { name: "More" }).click();
    await page.getByRole("button", { name: "Analytics & AI Ledger" }).click();
    await expect(page.getByRole("heading", { name: /Funnel Analytics/i })).toBeVisible();
    const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(darkOverflow).toBe(false);
    await assertNoBrokenImages(page);
    expect(errors).toEqual([]);
  });
});
