import test from "node:test";
import assert from "node:assert/strict";
import { createBridgeServer, handleLiveness } from "./server.mjs";

test("ats-bridge health, url-key, verify-cv pass/block, and verify-story", async () => {
  const server = await createBridgeServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const h = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(h.status, "ok");
    assert.ok(h.providerCount > 50, `Expected >50 providers, got ${h.providerCount}`);

    const uk = await fetch(`${base}/url-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://boards.greenhouse.io/acme/jobs/12345?utm_source=linkedin&gh_jid=12345",
      }),
    }).then((r) => r.json());
    assert.equal(uk.normalized_url, "https://boards.greenhouse.io/acme/jobs/12345?gh_jid=12345");

    const masterProfile = {
      contact_json: { full_name: "Alice Doe", email: "alice@example.com" },
      headline: "Senior Backend Engineer",
      summary: "Built distributed Python and FastAPI microservices handling 10k RPS.",
      skills_json: ["Python", "FastAPI", "PostgreSQL", "Redis"],
      experiences_json: [
        {
          company: "Acme Corp",
          location: "Remote",
          title: "Senior Backend Engineer",
          dates: "2022 - Present",
          bullets: [
            "Reduced API p95 latency by 35% using Redis caching and SQL indexing.",
            "Led migration of 12 Python services to PostgreSQL 16.",
          ],
        },
      ],
    };

    const validCv = await fetch(`${base}/verify-cv`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        master_profile: masterProfile,
        tailored_resume: {
          headline: "Senior Backend Engineer",
          summary: "Built Python and FastAPI microservices handling 10k RPS.",
          skills: ["Python", "FastAPI", "PostgreSQL", "Redis"],
          experience: [
            {
              company: "Acme Corp",
              location: "Remote",
              role: "Senior Backend Engineer",
              dates: "2022 - Present",
              bullets: [
                "Reduced API p95 latency by 35% using Redis caching and SQL indexing.",
              ],
            },
          ],
        },
      }),
    }).then((r) => r.json());
    assert.equal(validCv.passed, true, JSON.stringify(validCv));

    const fabricatedCv = await fetch(`${base}/verify-cv`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        master_profile: masterProfile,
        tailored_resume: {
          headline: "Staff Architect",
          summary: "Scaled Kubernetes clusters to 500M daily users at Google.",
          skills: ["Python", "Kubernetes"],
          experience: [
            {
              company: "Acme Corp",
              location: "Remote",
              role: "Senior Backend Engineer",
              dates: "2022 - Present",
              bullets: [
                "Reduced API p95 latency by 92% and saved $4.2M annually.",
              ],
            },
          ],
        },
      }),
    }).then((r) => r.json());
    assert.equal(fabricatedCv.passed, false, "Fabricated metric must be blocked");
    assert.ok(fabricatedCv.offending_claims.length > 0);

    const story = await fetch(`${base}/verify-story`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        master_profile: masterProfile,
        story: {
          title: "Latency Optimization",
          competency_tags: ["Performance"],
          situation: "API tail latency spiked during peak load.",
          task: "Improve throughput without adding instances.",
          action: "Introduced Redis caching and SQL indexing.",
          result: "Reduced API p95 latency by 35%.",
        },
      }),
    }).then((r) => r.json());
    assert.ok(["profile_verified", "derived_unverified"].includes(story.provenance));
  } finally {
    server.close();
  }
});


test("ats-bridge SSRF guard rejects private IPs, file://, metadata, and private redirects", async () => {
  const server = await createBridgeServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const vectors = [
      "http://127.0.0.1:8000/health/live",
      "http://localhost:8091/scan",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.120.12.12:8088",
      "http://[::1]/",
      "file:///etc/passwd",
    ];
    for (const v of vectors) {
      const res = await fetch(`${base}/liveness`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: v }),
      }).then((r) => r.json());
      assert.equal(res.result, "invalid", `Expected invalid for ${v}, got ${JSON.stringify(res)}`);

      const scanRes = await fetch(`${base}/scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Evil", careers_url: v }),
      }).then((r) => r.json());
      assert.match(scanRes.error || "", /SSRF guard blocked/i, `Scan must block ${v}`);
    }

    // Redirect hop pointing to private metadata IP must be blocked
    const redirectVerdict = await handleLiveness(
      { url: "https://example.com/job/123" },
      {
        fetchImpl: async () =>
          new Response("", {
            status: 302,
            headers: { location: "http://169.254.169.254/latest/meta-data/" },
          }),
      }
    );
    assert.equal(redirectVerdict.result, "invalid");
    assert.equal(redirectVerdict.code, "ssrf_redirect_blocked");
  } finally {
    server.close();
  }
});
