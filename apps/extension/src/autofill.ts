import type { CandidateProfileDTO } from "@hiredot/shared-dto";

const SUBMIT_PATTERNS = /\b(submit|apply now|send application|complete application)\b/i;

/**
 * Guard ensuring HiredoT NEVER triggers or clicks any submission control.
 */
export function isForbiddenSubmitElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === "button") {
    const type = (el.getAttribute("type") || "submit").toLowerCase();
    const label = (el.textContent || el.getAttribute("aria-label") || "").trim();
    if (type === "submit" || SUBMIT_PATTERNS.test(label)) return true;
  }
  if (tag === "input") {
    const type = (el.getAttribute("type") || "").toLowerCase();
    const val = (el as HTMLInputElement).value || "";
    if (type === "submit" || SUBMIT_PATTERNS.test(val)) return true;
  }
  return false;
}

/**
 * Human-in-the-loop field-by-field autofill from MasterProfile.
 * Strictly populates non-submit form fields and NEVER submits or clicks Submit.
 */
export function autofillFormFields(
  doc: Document,
  profile: CandidateProfileDTO
): { filledFields: string[]; skippedSubmitControls: number } {
  const contact = profile.contact_json || {};
  const links = contact.links || [];
  const linkedin = links.find((l) => l.toLowerCase().includes("linkedin")) || "";
  const github = links.find((l) => l.toLowerCase().includes("github")) || links[0] || "";
  const fullName = contact.full_name || "";
  const nameParts = fullName.trim().split(/\s+/);

  const mappings: Array<{ match: RegExp; value: string; label: string }> = [
    { match: /first.?name|given.?name/i, value: nameParts[0] || "", label: "first_name" },
    { match: /last.?name|family.?name|surname/i, value: nameParts.slice(1).join(" "), label: "last_name" },
    { match: /full.?name|^name$/i, value: fullName, label: "full_name" },
    { match: /e-?mail/i, value: contact.email || "", label: "email" },
    { match: /phone|mobile|tel/i, value: contact.phone || "", label: "phone" },
    { match: /location|city|address/i, value: contact.location || "", label: "location" },
    { match: /linkedin/i, value: linkedin, label: "linkedin" },
    { match: /github|portfolio|website|url/i, value: github, label: "website" },
    { match: /summary|cover|about|headline/i, value: profile.summary || profile.headline || "", label: "summary" },
  ];

  const filledFields: string[] = [];
  let skippedSubmitControls = 0;

  const controls = Array.from(doc.querySelectorAll("input, textarea, button"));
  for (const el of controls) {
    if (isForbiddenSubmitElement(el)) {
      skippedSubmitControls += 1;
      continue;
    }
    if (el.tagName.toLowerCase() === "button") continue;
    const input = el as HTMLInputElement | HTMLTextAreaElement;
    const type = (input.getAttribute("type") || "text").toLowerCase();
    if (["hidden", "file", "submit", "button", "checkbox", "radio"].includes(type)) continue;

    const hint = [
      input.name,
      input.id,
      input.getAttribute("aria-label"),
      input.getAttribute("placeholder"),
      input.getAttribute("autocomplete"),
    ]
      .filter(Boolean)
      .join(" ");

    for (const m of mappings) {
      if (m.value && m.match.test(hint)) {
        input.value = m.value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        filledFields.push(m.label);
        break;
      }
    }
  }

  return { filledFields, skippedSubmitControls };
}

export function computeQuickFitPreview(jdText: string, profile: CandidateProfileDTO): number {
  const skills = (profile.skills_json || [])
    .map((s) => (typeof s === "string" ? s : s.name))
    .filter(Boolean);
  if (!skills.length) return 3.0;
  const lower = jdText.toLowerCase();
  const matched = skills.filter((s) => lower.includes(s.toLowerCase())).length;
  const ratio = matched / Math.min(skills.length, 6);
  return Math.round(Math.min(5.0, Math.max(1.5, 2.0 + ratio * 3.0)) * 10) / 10;
}
