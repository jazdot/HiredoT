import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../api/client";
import { Button, Card } from "../../components/ui";

export function ShareCapturePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [title, setTitle] = useState(params.get("title") || "");
  const [companyName, setCompanyName] = useState("");
  const [sourceUrl, setSourceUrl] = useState(params.get("url") || "");
  const [descriptionRaw, setDescriptionRaw] = useState(params.get("text") || "");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!sourceUrl && params.get("text")) {
      const m = params.get("text")!.match(/https?:\/\/\S+/);
      if (m) setSourceUrl(m[0]);
    }
  }, [params, sourceUrl]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.captureJob({
        title: title || "Shared Role",
        company_name: companyName || "Shared Company",
        source_url: sourceUrl,
        source_type: "extension",
        description_raw: descriptionRaw || title,
        save_to_pipeline: true,
      });
      navigate("/pipeline");
    } catch (err) {
      setStatusMsg((err as Error).message);
    }
  };

  return (
    <Card className="max-w-lg mx-auto p-5 space-y-4">
      <h1 className="text-lg font-bold text-inkPrimary">Web Share Job Capture</h1>
      <form onSubmit={handleSave} className="space-y-3">
        <input
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Job Title"
          className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md"
        />
        <input
          required
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          placeholder="Company Name"
          className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md"
        />
        <input
          required
          type="url"
          value={sourceUrl}
          onChange={(e) => setSourceUrl(e.target.value)}
          placeholder="https://..."
          className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md font-mono"
        />
        <textarea
          rows={4}
          value={descriptionRaw}
          onChange={(e) => setDescriptionRaw(e.target.value)}
          className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md"
        />
        {statusMsg && <p className="text-xs text-statusDanger">{statusMsg}</p>}
        <Button type="submit">Save to Pipeline</Button>
      </form>
    </Card>
  );
}
