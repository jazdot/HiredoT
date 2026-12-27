import { expect, test } from "@playwright/test";
import zlib from "node:zlib";
import { cleanupE2eDb, getInviteCode, signUpViaUi } from "../e2e-helpers.mjs";

const INVITE_CODE = getInviteCode();

function makeCustomPdfBuffer(lines: string[]): Buffer {
  const ops = lines
    .map((ln, idx) => {
      const safe = ln.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
      const dy = idx === 0 ? 0 : -14;
      return `0 ${dy} Td (${safe}) Tj`;
    })
    .join(" ");
  const stream = Buffer.from(`BT /F1 10 Tf 40 760 Td ${ops} ET`, "latin1");
  const compressed = zlib.deflateSync(stream);
  const objs = [
    Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "latin1"),
    Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", "latin1"),
    Buffer.from("3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n", "latin1"),
    Buffer.concat([
      Buffer.from(`4 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
      compressed,
      Buffer.from("\nendstream\nendobj\n", "latin1"),
    ]),
    Buffer.from("5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n", "latin1"),
  ];
  const parts = [Buffer.from("%PDF-1.4\n", "latin1")];
  let offset = parts[0].length;
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(offset);
    parts.push(obj);
    offset += obj.length;
  }
  const xrefOffset = offset;
  let xref = `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  parts.push(Buffer.from(xref + `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}

test.describe("Phase 18 — Resume Replace Overwrite, Fast Feed, JIT Persistence & UI Polish", () => {
  test.afterAll(() => {
    cleanupE2eDb();
  });

  test("verifies INR JIT persistence across reload, 1-row resume card, labeled sections, no duplicate Remote, and zero sparkles", async ({
    page,
  }) => {
    expect(INVITE_CODE).toBeTruthy();
    const errs: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errs.push(m.text());
    });
    page.on("pageerror", (e) => errs.push(`pageerror:${e.message}`));

    const ts = Date.now().toString().slice(-6);
    const email = `e2e-p18-${ts}@example.com`;

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/login");
    await signUpViaUi(page, {
      email,
      password: "HiredoT2026!",
      fullName: "Phase18 Auditor",
      dob: "1998-05-10",
      role: "candidate",
      inviteCode: INVITE_CODE,
    });
    await expect(page.getByTestId("onboarding-flow")).toBeVisible();
    await page.getByTestId("skip-onboarding-btn").click();

    // 1. Feed search placeholder fits cleanly on 390px mobile
    await page.goto("/feed");
    const searchInput = page.getByPlaceholder("Search roles or companies");
    await expect(searchInput).toBeVisible();

    // 2. Save INR-only (empty min_salary) in feed_comp JIT banner -> disappears & stays gone on reload
    await expect(page.getByTestId("jit-banner-feed_comp")).toBeVisible();
    await page.getByTestId("jit-setup-btn-feed_comp").click();
    const sheet = page.getByTestId("jit-sheet-feed_comp");
    await expect(sheet).toBeVisible();
    await sheet.locator("select").selectOption("INR");
    await sheet.getByRole("button", { name: /Save & Apply/i }).click();
    await expect(page.getByTestId("jit-banner-feed_comp")).toHaveCount(0);
    await page.reload();
    await expect(page.getByPlaceholder("Search roles or companies")).toBeVisible();
    await expect(page.getByTestId("jit-banner-feed_comp")).toHaveCount(0);

    // 3. Profile Resume Vault upload -> full overwrite + 1-row card + labeled sections
    await page.goto("/studio");
    const pdfBuf = makeCustomPdfBuffer([
      "Phase18 Candidate",
      "+91 92070 30710 Bengaluru, India",
      "p18@example.com linkedin.com/in/p18-cloud github.com/p18-cloud",
      "SUMMARY",
      "Software and Cloud Engineer (nearly 2 years experience) using Python, FastAPI, AWS, Docker, and Kubernetes.",
      "SKILLS",
      "Programming & Web Python, React, FastAPI, Git",
      "Cloud & Systems AWS, Docker, Kubernetes, Terraform, Ansible, Linux",
      "WORK EXPERIENCE",
      "Tata Elxsi Bengaluru, India",
      "Senior Engineer (Cloud & DevOps) June 2025 - Present",
      "Student Intern Jan 2025 - June 2025",
      "- Built provisioning pipelines with Terraform and Ansible cutting errors by 40%.",
      "RESEARCH & PROJECTS",
      "- Lab State Registry (FastAPI): Built registry logging VM lifecycle events.",
      "- UAV Swarm Framework (ROS 2): Multi-drone Gazebo simulation.",
      "EDUCATION",
      "M.Tech in Robotics, College of Engineering Trivandrum 2023 - 2025",
    ]);

    await page.getByTestId("profile-resume-file-input").setInputFiles({
      name: "Phase18_Cloud_Resume.pdf",
      mimeType: "application/pdf",
      buffer: pdfBuf,
    });

    await expect(page.getByTestId("uploaded-resume-card")).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("resume-upload-animator")).toBeVisible();

    // Wait for profile fields to refresh
    await expect(page.getByTestId("profile-target-locations")).toHaveValue(/Bengaluru/i, { timeout: 10000 });

    // 1-row balanced buttons inside uploaded-resume-card
    const viewBtn = page.getByTestId("view-uploaded-resume-btn");
    const replaceBtn = page.getByTestId("replace-uploaded-resume-btn");
    const dlLink = page.getByRole("link", { name: "Download uploaded resume" });
    await expect(viewBtn).toBeVisible();
    await expect(replaceBtn).toBeVisible();
    await expect(dlLink).toBeVisible();
    const bView = await viewBtn.boundingBox();
    const bRep = await replaceBtn.boundingBox();
    const bDl = await dlLink.boundingBox();
    expect(bView && bRep && bDl).toBeTruthy();
    expect(Math.abs((bView!.y + bView!.height / 2) - (bRep!.y + bRep!.height / 2))).toBeLessThan(10);
    expect(Math.abs((bRep!.y + bRep!.height / 2) - (bDl!.y + bDl!.height / 2))).toBeLessThan(10);

    // Explicit labels + new editable sections present
    await expect(page.getByText("Company", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Role Title", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Dates", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Location", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Target Locations & Work Modes")).toBeVisible();
    await expect(page.getByText("Projects & Research")).toBeVisible();
    await expect(page.getByText("Education", { exact: true })).toBeVisible();

    // No sparkles & non-Typst loading label inside uploaded PDF viewer
    await viewBtn.click();
    await expect(page.getByText(/Rendering Typst/i)).toHaveCount(0);
    await page.getByRole("button", { name: "Close" }).click();

    // Check Job Sheet has no duplicate "Remote · Remote"
    await page.goto("/feed");
    const jobCards = page.locator("[data-testid='job-card']");
    const cardCount = await jobCards.count();
    if (cardCount > 0) {
      await jobCards.first().click();
      const sheetEl = page.getByTestId("job-detail-sheet");
      await expect(sheetEl).toBeVisible();
      const sheetText = await sheetEl.innerText();
      expect(sheetText).not.toMatch(/Remote\s*·\s*Remote/i);
    }

    const bodyText = await page.locator("body").innerText();
    expect(bodyText).not.toContain("\u2728");
    expect(errs).toEqual([]);
  });
});
