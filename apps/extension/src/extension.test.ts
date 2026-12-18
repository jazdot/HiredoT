import { describe, expect, it, vi } from "vitest";
import { extractJobFromDocument } from "./extractor";
import { autofillFormFields, isForbiddenSubmitElement } from "./autofill";
import type { CandidateProfileDTO } from "@hiredot/shared-dto";

describe("HiredoT Extension (Gate 7)", () => {
  it("extracts raw unmodified JD text and detects direct ATS", () => {
    document.body.innerHTML = `
      <h1 class="app-title">Staff Platform Engineer</h1>
      <div class="company-name">Acme AI</div>
      <div class="location">Remote</div>
      <div id="content">Exact raw JD: Python, FastAPI, PostgreSQL 16, and 99.9% SLA.</div>
    `;
    const extracted = extractJobFromDocument(
      document,
      "https://boards.greenhouse.io/acmeai/jobs/4242"
    );
    expect(extracted.title).toBe("Staff Platform Engineer");
    expect(extracted.company_name).toBe("Acme AI");
    expect(extracted.source_type).toBe("ats_direct");
    expect(extracted.ats_provider).toBe("greenhouse");
    expect(extracted.description_raw).toBe(
      "Exact raw JD: Python, FastAPI, PostgreSQL 16, and 99.9% SLA."
    );
  });

  it("autofills candidate fields while strictly guarding against submit actions", () => {
    document.body.innerHTML = `
      <form id="app-form">
        <input name="full_name" type="text" />
        <input name="email" type="email" />
        <input name="phone" type="tel" />
        <button id="submit-btn" type="submit">Submit Application</button>
        <input id="submit-input" type="submit" value="Apply Now" />
      </form>
    `;
    const form = document.getElementById("app-form") as HTMLFormElement;
    const submitSpy = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener("submit", submitSpy);

    const submitBtn = document.getElementById("submit-btn")!;
    const clickSpy = vi.fn();
    submitBtn.addEventListener("click", clickSpy);

    const profile: CandidateProfileDTO = {
      id: "1",
      user_id: "1",
      headline: "Senior Engineer",
      summary: "Distributed systems builder",
      target_roles: [],
      target_locations: [],
      work_modes: [],
      exclude_keywords: [],
      min_salary: null,
      salary_currency: "USD",
      years_experience: 6,
      visa_status: null,
      contact_json: {
        full_name: "Alice Doe",
        email: "alice@example.com",
        phone: "+1-555-0100",
      },
      skills_json: ["Python"],
      experiences_json: [],
      education_json: [],
      projects_json: [],
      certifications_json: [],
      proof_points_json: [],
      updated_at: new Date().toISOString(),
    };

    const res = autofillFormFields(document, profile);
    expect(res.filledFields).toContain("full_name");
    expect(res.filledFields).toContain("email");
    expect(res.filledFields).toContain("phone");
    expect(res.skippedSubmitControls).toBe(2);
    expect(isForbiddenSubmitElement(submitBtn)).toBe(true);
    expect(submitSpy).not.toHaveBeenCalled();
    expect(clickSpy).not.toHaveBeenCalled();
  });
});
