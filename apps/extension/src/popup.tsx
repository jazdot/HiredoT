import React, { useCallback, useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import type {
  CandidateProfileDTO,
  JobCaptureRequestDTO,
  JobCaptureResponseDTO,
} from "@hiredot/shared-dto";
import { computeQuickFitPreview } from "./autofill";

async function findTargetJobTab(): Promise<chrome.tabs.Tab | null> {
  const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const active = activeTabs[0];
  if (active && active.id && active.url && /^https?:\/\//i.test(active.url)) {
    return active;
  }
  const allTabs = await chrome.tabs.query({});
  const httpTabs = allTabs
    .filter((t) => Boolean(t.id && t.url && /^https?:\/\//i.test(t.url)))
    .sort((a, b) => (b.id || 0) - (a.id || 0));
  return httpTabs[0] || null;
}

async function sendToTabWithInject<T>(tabId: number, msg: unknown): Promise<T | null> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, msg, async (resp) => {
      if (!chrome.runtime.lastError && resp) {
        resolve(resp as T);
        return;
      }
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
        chrome.tabs.sendMessage(tabId, msg, (retryResp) => {
          if (chrome.runtime.lastError || !retryResp) resolve(null);
          else resolve(retryResp as T);
        });
      } catch {
        resolve(null);
      }
    });
  });
}

function PopupApp() {
  const [apiBase, setApiBase] = useState("http://localhost:8088");
  const [apiKey, setApiKey] = useState("");
  const [draft, setDraft] = useState<JobCaptureRequestDTO | null>(null);
  const [profile, setProfile] = useState<CandidateProfileDTO | null>(null);
  const [fitPreview, setFitPreview] = useState<number | null>(null);
  const [status, setStatus] = useState<string>("");
  const [targetTabId, setTargetTabId] = useState<number | null>(null);

  const loadProfile = useCallback((base: string, key: string) => {
    if (!key) return;
    fetch(`${base.replace(/\/$/, "")}/api/v1/profile`, { headers: { "X-API-Key": key } })
      .then((r) => (r.ok ? r.json() : null))
      .then((p: CandidateProfileDTO | null) => {
        if (p) setProfile(p);
      })
      .catch(() => {});
  }, []);

  const extractFromActiveTab = useCallback(async () => {
    const tab = await findTargetJobTab();
    if (!tab?.id) return;
    setTargetTabId(tab.id);
    const resp = await sendToTabWithInject<{ ok: boolean; payload?: JobCaptureRequestDTO }>(
      tab.id,
      { type: "HIREDOT_EXTRACT_JOB" }
    );
    if (resp?.ok && resp.payload) {
      setDraft(resp.payload);
    }
  }, []);

  useEffect(() => {
    chrome.storage?.local.get(["hiredot_api_base", "hiredot_api_key"], (items) => {
      const base = (items.hiredot_api_base as string) || "http://localhost:8088";
      const key = (items.hiredot_api_key as string) || "";
      setApiBase(base);
      setApiKey(key);
      if (key) loadProfile(base, key);
    });
    extractFromActiveTab();
  }, [extractFromActiveTab, loadProfile]);

  useEffect(() => {
    if (draft && profile) {
      setFitPreview(computeQuickFitPreview(draft.description_raw, profile));
    }
  }, [draft, profile]);

  const saveConfig = () => {
    const cleanBase = apiBase.trim().replace(/\/$/, "");
    const cleanKey = apiKey.trim();
    chrome.storage?.local.set({ hiredot_api_base: cleanBase, hiredot_api_key: cleanKey });
    loadProfile(cleanBase, cleanKey);
    setStatus("Credentials saved.");
  };

  const handleCapture = async () => {
    if (!draft || !apiKey) {
      setStatus("Configure X-API-Key first.");
      return;
    }
    setStatus("Saving...");
    const resp = await fetch(`${apiBase.replace(/\/$/, "")}/api/v1/jobs/capture`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey.trim() },
      body: JSON.stringify(draft),
    });
    if (!resp.ok) {
      setStatus(`Error (${resp.status})`);
      return;
    }
    const data = (await resp.json()) as JobCaptureResponseDTO;
    setStatus(data.deduped ? "Merged with existing canonical job & saved." : "Captured & saved to Pipeline.");
  };

  const handleAutofill = async () => {
    if (!profile) {
      setStatus("Load MasterProfile with valid X-API-Key first.");
      return;
    }
    const tabId = targetTabId || (await findTargetJobTab())?.id;
    if (!tabId) {
      setStatus("No active job page tab detected.");
      return;
    }
    const resp = await sendToTabWithInject<{
      ok: boolean;
      result?: { filledFields: string[]; skippedSubmitControls: number };
    }>(tabId, { type: "HIREDOT_AUTOFILL", profile });
    if (resp?.ok && resp.result) {
      setStatus(
        `Filled ${resp.result.filledFields.length} ${resp.result.filledFields.length === 1 ? "field" : "fields"}. Stopped strictly before Submit (${resp.result.skippedSubmitControls} submit control(s) guarded).`
      );
    } else {
      setStatus("Unable to access page DOM for autofill.");
    }
  };

  return (
    <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid #E2DDD2",
          paddingBottom: 8,
        }}
      >
        <strong style={{ fontSize: 15 }}>HiredoT Companion</strong>
        {fitPreview !== null && (
          <span
            data-testid="fit-preview"
            style={{
              background: "#F6EFE0",
              color: "#7A5714",
              border: "1px solid rgba(184,137,45,0.4)",
              padding: "2px 8px",
              borderRadius: 4,
              fontSize: 12,
              fontWeight: 700,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            Fit ~{fitPreview.toFixed(1)}
          </span>
        )}
      </div>

      <div style={{ background: "#FFFFFF", border: "1px solid #E2DDD2", borderRadius: 8, padding: 10, fontSize: 12 }}>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>API Connection</div>
        <input
          aria-label="API Base URL"
          value={apiBase}
          onChange={(e) => setApiBase(e.target.value)}
          placeholder="http://localhost:8088"
          style={{ width: "100%", boxSizing: "border-box", padding: 6, marginBottom: 6, border: "1px solid #CBC4B6", borderRadius: 4 }}
        />
        <input
          aria-label="HiredoT API Key"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="hdt_..."
          style={{ width: "100%", boxSizing: "border-box", padding: 6, marginBottom: 6, border: "1px solid #CBC4B6", borderRadius: 4 }}
        />
        <div style={{ display: "flex", gap: 6 }}>
          <button
            onClick={saveConfig}
            style={{ padding: "5px 10px", fontSize: 11, borderRadius: 4, border: "1px solid #CBC4B6", background: "#ECE8DE", cursor: "pointer" }}
          >
            Save Key
          </button>
          <button
            onClick={extractFromActiveTab}
            style={{ padding: "5px 10px", fontSize: 11, borderRadius: 4, border: "1px solid #CBC4B6", background: "#FFFFFF", cursor: "pointer" }}
          >
            Refresh Tab
          </button>
        </div>
      </div>

      {draft ? (
        <div
          data-testid="confirmation-card"
          style={{ background: "#FFFFFF", border: "1px solid #E2DDD2", borderRadius: 8, padding: 10, fontSize: 12 }}
        >
          <div style={{ fontWeight: 700 }}>{draft.title}</div>
          <div style={{ color: "#57534E", marginTop: 2 }}>
            {draft.company_name} · {draft.source_type}
          </div>
          <div style={{ color: "#57534E", fontSize: 11, marginTop: 6, fontWeight: 600 }}>
            Raw JD Confirmation Preview ({draft.description_raw.length} chars)
          </div>
          <pre
            data-testid="raw-jd-preview"
            style={{
              margin: "4px 0 0 0",
              padding: 6,
              background: "#F4F1EA",
              border: "1px solid #E2DDD2",
              borderRadius: 4,
              maxHeight: 96,
              overflowY: "auto",
              whiteSpace: "pre-wrap",
              fontSize: 11,
              fontFamily: "inherit",
            }}
          >
            {draft.description_raw}
          </pre>
          <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
            <button
              onClick={handleCapture}
              style={{
                flex: 1,
                padding: "8px 10px",
                borderRadius: 6,
                border: "none",
                background: "#18181B",
                color: "#F4F1EA",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Save to HiredoT
            </button>
            <button
              onClick={handleAutofill}
              style={{
                flex: 1,
                padding: "8px 10px",
                borderRadius: 6,
                border: "1px solid #CBC4B6",
                background: "#FFFFFF",
                color: "#18181B",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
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
        <div
          data-testid="extension-status"
          style={{ fontSize: 11, color: "#1E6B4B", background: "#FFFFFF", border: "1px solid #E2DDD2", padding: 8, borderRadius: 6 }}
        >
          {status}
        </div>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(<PopupApp />);
