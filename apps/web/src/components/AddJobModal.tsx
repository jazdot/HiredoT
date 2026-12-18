import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { api } from "../api/client";
import { Button, Card } from "./ui";

export function AddJobModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [workMode, setWorkMode] = useState("remote");
  const [locationRaw, setLocationRaw] = useState("");
  const [descriptionRaw, setDescriptionRaw] = useState("");
  const [saveToPipeline, setSaveToPipeline] = useState(true);

  const mut = useMutation({
    mutationFn: () =>
      api.captureJob({
        title,
        company_name: companyName,
        source_url: sourceUrl,
        source_type: "manual",
        work_mode: workMode,
        location_raw: locationRaw || undefined,
        description_raw: descriptionRaw || title,
        save_to_pipeline: saveToPipeline,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
      setTitle("");
      setCompanyName("");
      setSourceUrl("");
      setDescriptionRaw("");
      onClose();
    },
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <Card className="w-full max-w-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-inkPrimary">Add Job URL</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-inkSecondary hover:text-inkPrimary p-1"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            mut.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Role Title *</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Senior Backend Engineer"
                className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary focus:outline-none focus:ring-2 focus:ring-gold/50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Company *</label>
              <input
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Acme Systems"
                className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary focus:outline-none focus:ring-2 focus:ring-gold/50"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Posting URL *</label>
            <input
              required
              type="url"
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              placeholder="https://jobs.ashbyhq.com/company/role"
              className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary font-mono focus:outline-none focus:ring-2 focus:ring-gold/50"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Work Mode</label>
              <select
                value={workMode}
                onChange={(e) => setWorkMode(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary"
              >
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">Onsite</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Location</label>
              <input
                value={locationRaw}
                onChange={(e) => setLocationRaw(e.target.value)}
                placeholder="London / Remote"
                className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Job Description</label>
            <textarea
              rows={4}
              value={descriptionRaw}
              onChange={(e) => setDescriptionRaw(e.target.value)}
              placeholder="Paste raw JD text here..."
              className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary focus:outline-none focus:ring-2 focus:ring-gold/50"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-inkSecondary cursor-pointer">
            <input
              type="checkbox"
              checked={saveToPipeline}
              onChange={(e) => setSaveToPipeline(e.target.checked)}
              className="rounded border-borderStrong"
            />
            Save immediately to Pipeline (Saved stage)
          </label>

          {mut.isError && (
            <p className="text-xs text-statusDanger">{(mut.error as Error).message}</p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={mut.isPending}>
              {mut.isPending ? "Capturing..." : "Capture & Deduplicate"}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
