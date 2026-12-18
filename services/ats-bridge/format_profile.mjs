/**
 * Deterministic converters from HiredoT structured MasterProfile & TailoredResume JSON
 * into career-ops markdown and verification payloads.
 */

export function masterProfileToMarkdown(profile = {}) {
  const contact = profile.contact_json || profile.contact || {};
  const name = contact.full_name || profile.full_name || "Candidate";
  const lines = [`# ${name}`, ""];

  if (profile.headline) {
    lines.push(profile.headline, "");
  }
  const contactBits = [contact.email, contact.phone, contact.location, ...(contact.links || [])]
    .filter(Boolean);
  if (contactBits.length) {
    lines.push(contactBits.join(" | "), "");
  }

  if (profile.summary) {
    lines.push("## Summary", "", String(profile.summary).trim(), "");
  }

  const experiences = profile.experiences_json || profile.experiences || [];
  if (experiences.length) {
    lines.push("## Experience", "");
    for (const exp of experiences) {
      const company = exp.company || "Company";
      const loc = exp.location ? ` -- ${exp.location}` : "";
      lines.push(`### ${company}${loc}`, "");
      lines.push(`**${exp.title || exp.role || "Role"}**`);
      lines.push(`${exp.dates || [exp.start_date, exp.end_date || "Present"].filter(Boolean).join(" - ") || "Dates"}`, "");
      for (const bullet of exp.bullets || []) {
        lines.push(`- ${bullet}`);
      }
      lines.push("");
    }
  }

  const skills = profile.skills_json || profile.skills || [];
  if (skills.length) {
    lines.push("## Skills", "");
    const flat = skills.map((s) => (typeof s === "string" ? s : s.name || s.label || "")).filter(Boolean);
    lines.push(flat.join(", "), "");
  }

  const projects = profile.projects_json || profile.projects || [];
  if (projects.length) {
    lines.push("## Projects", "");
    for (const p of projects) {
      lines.push(`### ${p.name || "Project"}`, "");
      if (p.description) lines.push(p.description);
      for (const b of p.bullets || []) lines.push(`- ${b}`);
      lines.push("");
    }
  }

  const education = profile.education_json || profile.education || [];
  if (education.length) {
    lines.push("## Education", "");
    for (const ed of education) {
      const line = [ed.degree, ed.field, ed.institution, ed.dates].filter(Boolean).join(" — ");
      if (line) lines.push(`- ${line}`);
    }
    lines.push("");
  }

  const certs = profile.certifications_json || profile.certifications || [];
  if (certs.length) {
    lines.push("## Certifications", "");
    for (const c of certs) {
      const line = typeof c === "string" ? c : [c.name, c.issuer, c.date].filter(Boolean).join(" — ");
      if (line) lines.push(`- ${line}`);
    }
    lines.push("");
  }

  const proofs = profile.proof_points_json || profile.proof_points || [];
  if (proofs.length) {
    lines.push("## Verified Proof Points", "");
    for (const pt of proofs) {
      const text = typeof pt === "string" ? pt : pt.statement || pt.text || JSON.stringify(pt);
      lines.push(`- ${text}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function tailoredResumeToMarkdown(tailored = {}) {
  const lines = [];
  if (tailored.headline) lines.push(tailored.headline, "");
  if (tailored.summary) lines.push("## Summary", "", tailored.summary, "");

  const experiences = tailored.experience || tailored.experiences || [];
  if (experiences.length) {
    lines.push("## Experience", "");
    for (const exp of experiences) {
      const company = exp.company || "Company";
      const loc = exp.location ? ` -- ${exp.location}` : "";
      lines.push(`### ${company}${loc}`, "");
      lines.push(`**${exp.role || exp.title || "Role"}**`);
      lines.push(`${exp.dates || "Dates"}`, "");
      for (const b of exp.bullets || []) {
        lines.push(`- ${b}`);
      }
      lines.push("");
    }
  }

  const skills = tailored.skills || [];
  if (skills.length) {
    lines.push("## Skills", "", skills.join(", "), "");
  }

  const projects = tailored.projects || [];
  if (projects.length) {
    lines.push("## Projects", "");
    for (const p of projects) {
      lines.push(`### ${p.name || "Project"}`, "");
      if (p.description) lines.push(p.description);
      for (const b of p.bullets || []) lines.push(`- ${b}`);
      lines.push("");
    }
  }

  return lines.join("\n");
}

export function normalizePayloadForStructure(tailored = {}) {
  const exps = (tailored.experience || tailored.experiences || []).map((e) => ({
    company: e.company || "",
    role: e.role || e.title || "",
    dates: e.dates || [e.start_date, e.end_date || "Present"].filter(Boolean).join(" - "),
    location: e.location || "",
    bullets: e.bullets || [],
  }));
  return { ...tailored, experience: exps };
}
