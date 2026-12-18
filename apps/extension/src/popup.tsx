import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import type {
  CandidateProfileDTO,
  JobCaptureRequestDTO,
  JobCaptureResponseDTO,
} from "@hiredot/shared-dto";
import { computeQuickFitPreview } from "./autofill";

function PopupApp() {
  const [apiBase, setApiBase] = useState("http://127.0.0.1:8000");
  const [apiKey, setApiKey] = useState("");
  const [draft, setDraft] = useState<JobCaptureRequestDTO | null>(null);
  const [profile, setProfile] = useState<CandidateProfileDTO | null>(null);
  const [fitPreview, setFitPreview] = useState<number | null>(null);
  const [status, setStatus] = useState<string>("");

  useEffect(() => {
    chrome.storage?.local.get(["hiredot_api_base", "hiredot_api_key"], (items) => {
      const base = (items.hiredot_api_base as string) || "http://127.0.0.1:8000";
      const key = (items.hiredot_api_key as string) || "";
      setApiBase(base);
      setApiKey(key);
      if (key) {
        fetch(`${base}/api/v1/profile`, { headers: { "X-API-Key": key } })
          .then((r) => (r.ok ? r.json() : null))
          .then((p: CandidateProfileDTO | null) => {
            if (p) setProfile(p);
          })
          .catch(() => {});
      }
    });

    chrome.tabs?.query({ active: true, currentWindow: true }, (tabs) => {
      const tabId = tabs[0]?.id;
      if (!tabId) return;
      chrome.tabs.sendMessage(tabId, { type: "HIREDOT_EXTRACT_JOB" }, (resp) => {
        if (resp?.ok && resp.payload) {
          setDraft(resp.payload);
        }
      });
    });
  }, []);

  useEffect(() => {
    if (draft && profile) {
      setFitPreview(computeQuickFitPreview(draft.description_raw, profile));
    }
  }, [draft, profile]);

  const saveConfig = () => {
    chrome.storage?.local.set({ hiredot_api_base: apiBase, hiredot_api_key: apiKey });
    setStatus("Credentials saved.");
  };

  const handleCapture = async () => {
    if (!draft || !apiKey) {
      setStatus("Configure X-API-Key first.");
      return;
    }
    setStatus("Saving...");
    const resp = await fetch(`${apiBase}/api/v1/jobs/capture`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      body: JSON.stringify(draft),
    });
    if (!resp.ok) {
      setStatus(`Error (${resp.status})`);
      return;
    }
    const data = (await resp.json()) as JobCaptureResponseDTO;
    setStatus(data.deduped ? "Merged with existing canonical job & saved." : "Captured & saved to Pipeline.");
  };

  const handleAutofill = () => {
    if (!profile) {
      setStatus("Load MasterProfile with valid X-API-Key first.");
      return;
    }
    chrome.tabs?.query({ active: true, currentWindow: true }, (tabs) => {
      const tabId = tabs[0]?.id;
      if (!tabId) return;
      chrome.tabs.sendMessage(tabId, { type: "HIREDOT_AUTOFILL", profile }, (resp) => {
        if (resp?.ok) {
          setStatus(
            `Filled ${resp.result.filledFields.length} fields. Stopped strictly before Submit (${resp.result.skippedSubmitControls} submit control(s) guarded).`
          );
        }
      });
    });
  };

  return (
    <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #E2DDD2", paddingBottom: 8 }}>
        <strong style={{ fontSize: 15 }}>HiredoT Companion</strong>
        {fitPreview !== null && (
          <span style={{ background: "#F6EFE0", color: "#B8892D", padding: "2px 8px", borderRadius: 4, fontSize: 12, fontWeight: 700 }}>
            Fit ~{fitPreview.toFixed(1)}
          </span>
        )}
      </div>

      <div style={{ background: "#FFFFFF", border: "1px solid #E2DDD2", borderRadius: 8, padding: 10, fontSize: 12 }}>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>API Connection</div>
        <input
          value={apiBase}
          onChange={(e) => setApiBase(e.target.value)}
          placeholder="http://127.0.0.1:8000"
          style={{ width: "100%", boxSizing: "border-box", padding: 6, marginBottom: 6, border: "1px solid #CBC4B6", borderRadius: 4 }}
        />
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="hdt_..."
          style={{ width: "100%", boxSizing: "border-box", padding: 6, marginBottom: 6, border: "1px solid #CBC4B6", borderRadius: 4 }}
        />
        <button onClick={saveConfig} style={{ padding: "5px 10px", fontSize: 11, borderRadius: 4, border: "1px solid #CBC4B6", background: "#ECE8DE", cursor: "pointer" }}>
          Save Key
        </button>
      </div>

      {draft ? (
        <div style={{ background: "#FFFFFF", border: "1px solid #E2DDD2", borderRadius: 8, padding: 10, fontSize: 12 }}>
          <div style={{ fontWeight: 700 }}>{draft.title}</div>
          <div style={{ color: "#57534E", marginTop: 2 }}>
            {draft.company_name} · {draft.source_type}
          </div>
          <div style={{ color: "#857F77", fontSize: 11, marginTop: 4 }}>
            Raw JD captured ({draft.description_raw.length} chars)
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
            <button onClick={handleCapture} style={{ flex: 1, padding: "8px 10px", borderRadius: 6, border: "none", background: "#18181B", color: "#F4F1EA", fontWeight: 600, cursor: "pointer" }}>
              Save Job
            </button>
            <button onClick={handleAutofill} style={{ flex: 1, padding: "8px 10px", borderRadius: 6, border: "1px solid #CBC4B6", background: "#FFFFFF", color: "#18181B", fontWeight: 600, cursor: "pointer" }}>
              Autofill (No Submit)
            </button>
          </div>
        </div>
      ) : (
        <div style={{ background: "#FFFFFF", border: "1px solid #E2DDD2", borderRadius: 8, padding: 12, fontSize: 12, color: "#57534E" }}>
          Open any job posting on LinkedIn, Naukri, Bayt, Greenhouse, Lever, or Ashby to preview and capture.
        </div>
      )}

      {status && (
        <div style={{ fontSize: 11, color: "#1E6B4B", background: "#FFFFFF", border: "1px solid #E2DDD2", padding: 8, borderRadius: 6 }}>
          {status}
        </div>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(<PopupApp />);
