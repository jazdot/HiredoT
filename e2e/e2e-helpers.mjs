import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

export function getInviteCode() {
  if (process.env.E2E_INVITE_CODE) return process.env.E2E_INVITE_CODE.trim();
  const envPath = path.join(REPO_ROOT, ".env");
  if (!fs.existsSync(envPath)) return "";
  const lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
  for (const ln of lines) {
    if (ln.startsWith("REGISTRATION_INVITE_CODES=")) {
      const val = ln.slice("REGISTRATION_INVITE_CODES=".length).trim();
      return val.split(",")[0].trim();
    }
  }
  return "";
}

export function makeTestPdfBuffer() {
  const lines = [
    "Alex Mercer",
    "Senior Python FastAPI Kubernetes Engineer",
    "7 years experience building PostgreSQL Redis microservices",
    "- Scaled FastAPI pgvector search pipeline by 3x",
    "alex.mercer@e2e.hiredot.local https://github.com/alexmercer",
  ];
  const ops = lines
    .map((ln, idx) => {
      const safe = ln.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
      const dy = idx === 0 ? 0 : -16;
      return `0 ${dy} Td (${safe}) Tj`;
    })
    .join(" ");
  const stream = Buffer.from(`BT /F1 12 Tf 50 740 Td ${ops} ET`, "latin1");
  const compressed = zlib.deflateSync(stream);

  const objs = [
    Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "latin1"),
    Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", "latin1"),
    Buffer.from(
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
      "latin1"
    ),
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
  const trailer = `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(Buffer.from(xref + trailer, "latin1"));
  return Buffer.concat(parts);
}

export function execProdSql(sql) {
  return execFileSync(
    "docker",
    [
      "compose",
      "-f",
      path.join(REPO_ROOT, "infra", "docker-compose.yml"),
      "exec",
      "-T",
      "postgres",
      "psql",
      "-U",
      "hiredot",
      "-d",
      "hiredot",
      "-c",
      sql,
    ],
    { encoding: "utf-8" }
  );
}

export function promoteCanaryAdmin(email) {
  const safe = email.replace(/[^a-zA-Z0-9_.+-@]/g, "");
  execProdSql(`UPDATE users SET role = 'admin', allow_lab_llm = true WHERE email = '${safe}';`);
}

export function cleanupE2eDb() {
  try {
    execProdSql(
      "DELETE FROM access_codes WHERE label LIKE 'E2E %'; " +
        "DELETE FROM users WHERE email LIKE 'e2e-%@example.com' OR email LIKE 'guest+%@guest.hiredot.app'; " +
        "DELETE FROM canonical_jobs WHERE title LIKE '%[E2E]%' OR title = 'Principal Systems Engineer (MV3 E2E)' OR title = 'E2E Cloud Architect'; " +
        "DELETE FROM companies WHERE name LIKE 'E2E %' OR name = 'Meridian Extension Labs';"
    );
  } catch {
    // ignore best-effort cleanup error
  }
}

export async function signUpViaUi(
  page,
  { email, password, fullName, dob = "1994-06-15", role = "candidate", inviteCode }
) {
  await page.getByRole("tab", { name: "Sign Up", exact: true }).click();
  await page.locator("#signup-email").fill(email);
  await page.locator("#signup-invite").fill(inviteCode);
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await page.locator("#signup-new-pw").fill(password);
  await page.locator("#signup-confirm-pw").fill(password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await page.locator("#signup-fullname").fill(fullName);
  await page.locator("#signup-dob").fill(dob);
  if (role === "employer") {
    await page.getByTestId("signup-role-employer").click();
  } else {
    await page.getByTestId("signup-role-candidate").click();
  }
  await page.getByRole("button", { name: "Create Account", exact: true }).click();
}
