import { autofillFormFields } from "./autofill";
import { extractJobFromDocument } from "./extractor";
import type { CandidateProfileDTO } from "@hiredot/shared-dto";

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "HIREDOT_EXTRACT_JOB") {
    const payload = extractJobFromDocument(document, window.location.href);
    sendResponse({ ok: true, payload });
    return true;
  }
  if (msg?.type === "HIREDOT_AUTOFILL" && msg.profile) {
    const res = autofillFormFields(document, msg.profile as CandidateProfileDTO);
    sendResponse({ ok: true, result: res });
    return true;
  }
  return false;
});
