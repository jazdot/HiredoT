import type { JobCaptureRequestDTO } from "@hiredot/shared-dto";

export function detectAtsSource(url: string): { source_type: string; ats_provider?: string } {
  const lower = url.toLowerCase();
  if (lower.includes("greenhouse.io")) return { source_type: "ats_direct", ats_provider: "greenhouse" };
  if (lower.includes("jobs.lever.co")) return { source_type: "ats_direct", ats_provider: "lever" };
  if (lower.includes("ashbyhq.com")) return { source_type: "ats_direct", ats_provider: "ashby" };
  if (lower.includes("myworkdayjobs.com")) return { source_type: "ats_direct", ats_provider: "workday" };
  if (lower.includes("linkedin.com")) return { source_type: "linkedin" };
  if (lower.includes("naukri.com")) return { source_type: "naukri" };
  if (lower.includes("bayt.com")) return { source_type: "bayt" };
  return { source_type: "extension" };
}

function firstText(doc: Document, selectors: string[]): string {
  for (const sel of selectors) {
    const el = doc.querySelector(sel);
    const txt = el?.textContent?.trim();
    if (txt) return txt;
  }
  return "";
}

/**
 * Extract raw unmodified JD text, title, company, and location from current page DOM.
 */
export function extractJobFromDocument(doc: Document, pageUrl: string): JobCaptureRequestDTO {
  const { source_type, ats_provider } = detectAtsSource(pageUrl);

  const title =
    firstText(doc, [
      "h1.top-card-layout__title",
      ".job-details-jobs-unified-top-card__job-title h1",
      ".posting-headline h2",
      ".app-title",
      "h1[data-automation-id=\"jobPostingHeader\"]",
      "h1",
    ]) || doc.title || "Untitled Role";

  const companyName =
    firstText(doc, [
      ".topcard__org-name-link",
      ".job-details-jobs-unified-top-card__company-name",
      ".company-name",
      ".posting-categories .company",
      "[data-testid=\"company-name\"]",
    ]) || new URL(pageUrl).hostname.replace(/^www\.|^jobs\.|^boards\./, "");

  const locationRaw = firstText(doc, [
    ".topcard__flavor--bullet",
    ".job-details-jobs-unified-top-card__bullet",
    ".location",
    ".posting-categories .location",
  ]);

  const descEl =
    doc.querySelector(
      ".show-more-less-html__markup, .jobs-description__content, #content, .posting-page .content, [data-automation-id=\"jobPostingDescription\"], main, article"
    ) || doc.body;
  // Preserve exact unmodified JD text
  const descriptionRaw = (descEl?.textContent || "").trim();

  const lowerAll = `${title} ${locationRaw} ${descriptionRaw}`.toLowerCase();
  const workMode = lowerAll.includes("remote")
    ? "remote"
    : lowerAll.includes("hybrid")
      ? "hybrid"
      : "onsite";

  return {
    title,
    company_name: companyName,
    source_url: pageUrl,
    source_type,
    ats_provider,
    location_raw: locationRaw || null,
    work_mode: workMode,
    description_raw: descriptionRaw || title,
    save_to_pipeline: true,
  };
}
