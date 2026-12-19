/**
 * HiredoT ATS Bridge (Node 22+ ESM)
 * Directly wraps vendor/career-ops modules for ATS scanning, URL canonicalization,
 * liveness verification (with multi-hop SSRF defense), deterministic CV fact/structure/title gates,
 * and story provenance verification.
 */
import http from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadProviders, resolveProvider } from "../../vendor/career-ops/providers/_registry.mjs";
import { makeHttpCtx } from "../../vendor/career-ops/providers/_http.mjs";
import {
  canonicalJobKey,
  isAggregatorUrl,
  normalizeUrl,
  postingKey,
} from "../../vendor/career-ops/url-key.mjs";
import { checkLivenessViaApi } from "../../vendor/career-ops/liveness-api.mjs";
import {
  rejectPrivateOrInvalid,
  validateUrlSecurity,
} from "../../vendor/career-ops/liveness-browser.mjs";
import { verifyFacts } from "../../vendor/career-ops/verify-cv-facts.mjs";
import { verifyStructure } from "../../vendor/career-ops/verify-cv-structure.mjs";
import {
  checkTitles,
  parseCvExperience,
  parseTailoredExperience,
} from "../../vendor/career-ops/cv-title-check.mjs";
import { classifyStoryBank } from "../../vendor/career-ops/story-provenance-check.mjs";
import {
  masterProfileToMarkdown,
  normalizePayloadForStructure,
  tailoredResumeToMarkdown,
} from "./format_profile.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDERS_DIR = path.resolve(__dirname, "../../vendor/career-ops/providers");
const PORT = Number(process.env.ATS_BRIDGE_PORT || 8091);
const HOST = process.env.ATS_BRIDGE_HOST || "127.0.0.1";
const MAX_REDIRECT_HOPS = 5;

let providersPromise = null;
function getProviders() {
  if (!providersPromise) {
    providersPromise = loadProviders(PROVIDERS_DIR);
  }
  return providersPromise;
}

function jsonResponse(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 5 * 1024 * 1024) {
      throw Object.assign(new Error("Payload too large"), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf-8"));
}

/**
 * Two-layer SSRF guard: literal IP/protocol/hostname check + DNS resolution IP check.
 * Returns null if safe, otherwise { code, reason }.
 */
export async function assertSafePublicUrl(urlString) {
  const privateErr = rejectPrivateOrInvalid(urlString);
  if (privateErr) {
    return {
      code: privateErr.code || "private_or_invalid_url",
      reason: privateErr.reason || "Blocked private or invalid URL",
    };
  }
  try {
    await validateUrlSecurity(urlString);
    return null;
  } catch (err) {
    return {
      code: err?.livenessCode || "ssrf_dns_blocked",
      reason: err?.message || "Blocked private DNS resolution",
    };
  }
}

async function handleUrlKey(body) {
  if (Array.isArray(body.urls)) {
    return {
      results: body.urls.map((u) => ({
        input: u,
        normalized_url: normalizeUrl(u),
        canonical_key: canonicalJobKey(u),
        posting_key: postingKey(u),
        is_aggregator: isAggregatorUrl(u),
      })),
    };
  }
  const url = String(body.url || "");
  return {
    input: url,
    normalized_url: normalizeUrl(url),
    canonical_key: canonicalJobKey(url),
    posting_key: postingKey(url),
    is_aggregator: isAggregatorUrl(url),
  };
}

async function handleScan(body) {
  const providers = await getProviders();
  const entries = Array.isArray(body.companies) ? body.companies : [body];
  const ctx = makeHttpCtx();
  const results = [];

  for (const rawEntry of entries) {
    const targetUrl = String(rawEntry.careers_url || rawEntry.url || rawEntry.api || "");
    if (targetUrl) {
      const ssrfErr = await assertSafePublicUrl(targetUrl);
      if (ssrfErr) {
        results.push({
          company: rawEntry.name || "Unknown",
          provider: null,
          jobs: [],
          error: `SSRF guard blocked scan URL: ${ssrfErr.reason}`,
        });
        continue;
      }
    }

    const entry = {
      name: rawEntry.name || "Unknown",
      careers_url: rawEntry.careers_url || rawEntry.url || "",
      api: rawEntry.api || undefined,
      provider: rawEntry.provider || undefined,
      board_token: rawEntry.board_token || undefined,
      token: rawEntry.board_token || rawEntry.token || undefined,
      slug: rawEntry.slug || undefined,
    };
    const resolved = resolveProvider(entry, providers, { skipIds: ["local-parser"] });
    if (!resolved) {
      results.push({ company: entry.name, provider: null, jobs: [], error: "No matching ATS provider" });
      continue;
    }
    if (resolved.error) {
      results.push({ company: entry.name, provider: null, jobs: [], error: resolved.error });
      continue;
    }
    try {
      const jobs = await resolved.provider.fetch(entry, ctx);
      const limit = Number(rawEntry.limit || 200);
      const normalized = (Array.isArray(jobs) ? jobs : []).slice(0, limit).map((j) => ({
        title: j.title || "",
        url: normalizeUrl(j.url || "") || j.url || "",
        raw_url: j.url || "",
        company: j.company || entry.name,
        location: j.location || "",
        workplace_type: j.workplaceType || j.workplace_type || "",
        posted_at: j.postedAt || j.posted_at || null,
        external_id: j.id ? String(j.id) : null,
        description: j.description || j.content || "",
      }));
      results.push({
        company: entry.name,
        provider: resolved.provider.id,
        jobs: normalized,
        error: null,
      });
    } catch (err) {
      results.push({
        company: entry.name,
        provider: resolved.provider.id,
        jobs: [],
        error: err.message || String(err),
      });
    }
  }
  return Array.isArray(body.companies) ? { results } : results[0];
}

const CLOSED_PHRASES = [
  "this job is no longer available",
  "no longer accepting applications",
  "position has been filled",
  "job posting not found",
  "posting has expired",
  "role has been closed",
];

async function safeFetchWithRedirectGuard(initialUrl, fetchImpl = fetch) {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const ssrfErr = await assertSafePublicUrl(currentUrl);
    if (ssrfErr) {
      return {
        blocked: true,
        result: "invalid",
        code: hop > 0 ? "ssrf_redirect_blocked" : ssrfErr.code,
        reason: ssrfErr.reason,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let resp;
    try {
      resp = await fetchImpl(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "HiredoT-Liveness/1.0 (+https://hiredot.app)" },
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get("location");
      if (!loc) {
        return { blocked: false, resp, finalUrl: currentUrl };
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    return { blocked: false, resp, finalUrl: currentUrl };
  }
  return {
    blocked: true,
    result: "invalid",
    code: "too_many_redirects",
    reason: "Exceeded maximum redirect hops",
  };
}

export async function handleLiveness(body, { fetchImpl = fetch } = {}) {
  const url = String(body.url || "");
  if (!url) return { result: "invalid", code: "missing_url", reason: "No URL provided" };

  const initialGuard = await assertSafePublicUrl(url);
  if (initialGuard) {
    return { result: "invalid", code: initialGuard.code, reason: initialGuard.reason };
  }

  try {
    const apiVerdict = await checkLivenessViaApi(url);
    if (apiVerdict && apiVerdict.result !== "inconclusive") {
      return apiVerdict;
    }
  } catch {
    // Fall through to safe manual-redirect HTTP check
  }

  try {
    const outcome = await safeFetchWithRedirectGuard(url, fetchImpl);
    if (outcome.blocked) {
      return { result: outcome.result, code: outcome.code, reason: outcome.reason };
    }
    const { resp } = outcome;
    if (resp.status === 404 || resp.status === 410) {
      return { result: "expired", code: `http_${resp.status}`, reason: `HTTP ${resp.status} returned` };
    }
    if (resp.status >= 200 && resp.status < 400) {
      const text = (await resp.text()).slice(0, 60000).toLowerCase();
      const closedHit = CLOSED_PHRASES.find((p) => text.includes(p));
      if (closedHit) {
        return { result: "expired", code: "closed_marker", reason: `Matched closed marker: ${closedHit}` };
      }
      return { result: "active", code: `http_${resp.status}`, reason: `HTTP ${resp.status} live` };
    }
    return { result: "inconclusive", code: `http_${resp.status}`, reason: `Unexpected HTTP ${resp.status}` };
  } catch (err) {
    return { result: "inconclusive", code: "fetch_error", reason: err.message || String(err) };
  }
}

function handleVerifyCv(body) {
  const masterProfile = body.master_profile || {};
  const tailored = body.tailored_resume || {};
  const tmpDir = mkdtempSync(path.join(tmpdir(), "hiredot-cv-gate-"));

  try {
    const masterMd = masterProfileToMarkdown(masterProfile);
    const masterPath = path.join(tmpDir, "cv.md");
    const emptyCfgPath = path.join(tmpDir, "cv-facts.json");
    writeFileSync(masterPath, masterMd, "utf-8");
    writeFileSync(emptyCfgPath, JSON.stringify({ allow_metrics: [], allow_facts: [], allow_swaps: [] }), "utf-8");

    const targetMd = tailoredResumeToMarkdown(tailored);
    const structurePayload = normalizePayloadForStructure(tailored);

    const factReport = verifyFacts(targetMd, {
      sourcePaths: [masterPath],
      configPath: emptyCfgPath,
      cwd: tmpDir,
      evidence: true,
    });
    const structureReport = verifyStructure(structurePayload, masterMd);
    const titleReport = checkTitles(
      parseCvExperience(masterMd),
      parseTailoredExperience(structurePayload)
    );

    const normalizeClaimValue = (raw) => {
      if (raw == null) return "";
      if (typeof raw === "string") return raw.trim();
      if (Array.isArray(raw)) return raw.map(normalizeClaimValue).filter(Boolean).join(", ");
      if (typeof raw === "object") return normalizeClaimValue(raw.value ?? raw.claim ?? raw.text ?? raw.snippet ?? "");
      return String(raw).trim();
    };
    const offendingClaims = [
      ...(factReport.invented || []).map((m) => ({ kind: "invented_metric", value: normalizeClaimValue(m) })),
      ...(factReport.unsupportedFacts || []).map((f) => ({
        kind: f.kind || "unsupported_fact",
        value: normalizeClaimValue(f.value ?? f.claim ?? f.snippet ?? ""),
        line: f.line ?? null,
      })),
      ...(factReport.forbidden || []).map((p) => ({ kind: "forbidden_phrase", value: normalizeClaimValue(p) })),
    ].filter((c) => c.value && c.value !== "[]" && c.value !== "{}");

    const passed = factReport.verdict !== "block";
    return {
      passed,
      verdict: factReport.verdict,
      offending_claims: offendingClaims,
      fact_report: factReport,
      structure_report: structureReport,
      title_report: titleReport,
    };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function handleVerifyStory(body) {
  const masterProfile = body.master_profile || {};
  const story = body.story || {};
  const masterMd = masterProfileToMarkdown(masterProfile);

  const tags = Array.isArray(story.competency_tags) && story.competency_tags.length
    ? story.competency_tags.join(", ")
    : "General";
  const provLine =
    story.provenance === "user_stated"
      ? `**Provenance:** user-stated ${new Date().toISOString().slice(0, 10)}`
      : story.provenance === "user_cannot_confirm"
        ? "**Provenance:** user-cannot-confirm"
        : "";

  const storyMd = [
    `### [${tags}] ${story.title || "Untitled Story"}`,
    `**Situation:** ${story.situation || ""}`,
    `**Task:** ${story.task || ""}`,
    `**Action:** ${story.action || ""}`,
    `**Result:** ${story.result || ""}`,
    provLine,
    "",
  ]
    .filter(Boolean)
    .join("\n");

  const report = classifyStoryBank(storyMd, masterMd);
  let provenance = "profile_verified";
  if (story.provenance === "user_cannot_confirm" || (report.userCannotConfirm || []).length > 0) {
    provenance = "user_cannot_confirm";
  } else if ((report.derivedUnverified || []).length > 0 || (report.supportedByResume || []).length > 0) {
    provenance = story.provenance === "user_stated" ? "user_stated" : "derived_unverified";
  }
  return { provenance, report };
}

export async function createBridgeServer() {
  const providers = await getProviders();
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
      if (req.method === "GET" && url.pathname === "/health") {
        return jsonResponse(res, 200, {
          status: "ok",
          service: "hiredot-ats-bridge",
          nodeVersion: process.version,
          providerCount: providers.size,
        });
      }
      if (req.method !== "POST") {
        return jsonResponse(res, 405, { error: "Method not allowed" });
      }
      const body = await readJsonBody(req);
      if (url.pathname === "/url-key") return jsonResponse(res, 200, await handleUrlKey(body));
      if (url.pathname === "/scan") return jsonResponse(res, 200, await handleScan(body));
      if (url.pathname === "/liveness") return jsonResponse(res, 200, await handleLiveness(body));
      if (url.pathname === "/verify-cv") return jsonResponse(res, 200, handleVerifyCv(body));
      if (url.pathname === "/verify-story") return jsonResponse(res, 200, handleVerifyStory(body));
      return jsonResponse(res, 404, { error: "Not found" });
    } catch (err) {
      const code = err.statusCode || 500;
      return jsonResponse(res, code, { error: err.message || String(err) });
    }
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await createBridgeServer();
  server.listen(PORT, HOST, () => {
    console.log(`HiredoT ATS Bridge listening on http://${HOST}:${PORT}`);
  });
}
