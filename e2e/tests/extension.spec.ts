import { test, expect, chromium } from "@playwright/test";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIST = path.resolve(__dirname, "../../apps/extension/dist");
const API_ORIGIN = "http://localhost:8088";

test("Manifest V3 Chromium Extension: raw JD confirmation, capture to DB/UI, and non-submit autofill", async () => {
  const rawJd =
    "Build resilient Python, FastAPI, PostgreSQL, and Redis data ingestion pipelines with 99.9% reliability.";

  const fixtureHtml = `<!doctype html>
  <html>
    <head><title>Principal Systems Engineer — Meridian Extension Test</title></head>
    <body>
      <h1 class="app-title">Principal Systems Engineer (MV3 E2E)</h1>
      <div class="company-name">Meridian Extension Labs</div>
      <div class="location">Remote</div>
      <div id="content">${rawJd}</div>
      <form id="apply-form" onsubmit="event.preventDefault(); window.__submitCount = (window.__submitCount || 0) + 1;">
        <input name="full_name" id="full_name" type="text" />
        <input name="email" id="email" type="email" />
        <input name="phone" id="phone" type="tel" />
        <textarea name="summary" id="summary"></textarea>
        <button id="submit-btn" type="submit" onclick="window.__submitClickCount = (window.__submitClickCount || 0) + 1;">Submit Application</button>
      </form>
      <script>
        window.__submitCount = 0;
        window.__submitClickCount = 0;
      </script>
    </body>
  </html>`;

  const fixtureServer = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(fixtureHtml);
  });
  await new Promise<void>((resolve) => fixtureServer.listen(0, "127.0.0.1", resolve));
  const fixtureAddr = fixtureServer.address() as { port: number };
  const fixtureUrl = `http://127.0.0.1:${fixtureAddr.port}/jobs/principal-systems-${Date.now()}`;

  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${EXT_DIST}`,
      `--load-extension=${EXT_DIST}`,
    ],
  });

  try {
    // 1. Resolve extensionId dynamically from service worker
    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent("serviceworker", { timeout: 15000 });
    }
    const extensionId = sw.url().split("/")[2];
    expect(extensionId).toBeTruthy();

    // 2. Create real scoped hdt_ API key via live API
    const loginResp = await context.request.post(`${API_ORIGIN}/api/v1/auth/login`, {
      data: { email: "demo@hiredot.app", password: "HiredoT2026!" },
    });
    expect(loginResp.status()).toBe(200);
    const { access_token } = await loginResp.json();

    const keyName = `mv3-e2e-${Date.now()}`;
    const keyResp = await context.request.post(`${API_ORIGIN}/api/v1/auth/api-keys`, {
      headers: { Authorization: `Bearer ${access_token}` },
      data: {
        name: keyName,
        scopes: ["jobs:read", "jobs:write", "profile:read", "applications:write"],
      },
    });
    expect(keyResp.status()).toBe(201);
    const { raw_key, id: keyId } = await keyResp.json();
    expect(raw_key.startsWith("hdt_")).toBe(true);

    // 3. Open realistic job posting fixture tab
    const jobPage = await context.newPage();
    await jobPage.goto(fixtureUrl);
    await expect(jobPage.locator("h1.app-title")).toHaveText("Principal Systems Engineer (MV3 E2E)");

    // 4. Open extension popup & verify confirmation card + raw JD + Fit preview + Capture
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    await popup.getByLabel("API Base URL").fill(API_ORIGIN);
    await popup.getByLabel("HiredoT API Key").fill(raw_key);
    await popup.getByRole("button", { name: "Save Key" }).click();
    await popup.getByRole("button", { name: "Refresh Tab" }).click();

    await expect(popup.getByTestId("confirmation-card")).toBeVisible();
    await expect(popup.getByTestId("raw-jd-preview")).toHaveText(rawJd);
    await expect(popup.getByTestId("fit-preview")).toContainText("Fit ~");

    await popup.getByRole("button", { name: "Save to HiredoT" }).click();
    await expect(popup.getByTestId("extension-status")).toContainText(/Captured|Merged/i);

    // Verify job persisted in live HiredoT API & renders in Web UI
    const webPage = await context.newPage();
    await webPage.goto(API_ORIGIN);
    await webPage.getByPlaceholder("Search title, stack, or company...").fill("Principal Systems Engineer (MV3 E2E)");
    await expect(webPage.getByText("Principal Systems Engineer (MV3 E2E)").first()).toBeVisible();

    // 5. Trigger extension autofill -> verify fields filled AND submitCount === 0
    await popup.bringToFront();
    await popup.getByRole("button", { name: "Autofill (No Submit)" }).click();
    await expect(popup.getByTestId("extension-status")).toContainText(/Stopped strictly before Submit/i);

    const formState = await jobPage.evaluate(() => ({
      fullName: (document.getElementById("full_name") as HTMLInputElement).value,
      email: (document.getElementById("email") as HTMLInputElement).value,
      phone: (document.getElementById("phone") as HTMLInputElement).value,
      submitCount: (window as unknown as { __submitCount: number }).__submitCount,
      submitClickCount: (window as unknown as { __submitClickCount: number }).__submitClickCount,
    }));
    expect(formState.fullName).toBe("Alex Mercer");
    expect(formState.email).toBe("demo@hiredot.app");
    expect(formState.phone).toBe("+1-415-555-0192");
    expect(formState.submitCount).toBe(0);
    expect(formState.submitClickCount).toBe(0);

    // Clean up test API key
    await context.request.delete(`${API_ORIGIN}/api/v1/auth/api-keys/${keyId}`, {
      headers: { Authorization: `Bearer ${access_token}` },
    });
  } finally {
    await context.close();
    fixtureServer.close();
  }
});
