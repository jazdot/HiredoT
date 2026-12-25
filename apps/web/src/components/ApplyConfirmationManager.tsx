import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { api } from "../api/client";
import { cleanDisplayName } from "../lib/format";
import { Button, cn } from "./ui";

const CHANNEL_CHIPS = [
  { id: "direct_ats", label: "Applied directly" },
  { id: "job_board", label: "Easy apply" },
  { id: "referral", label: "Referral" },
];

export function ApplyConfirmationManager() {
  const qc = useQueryClient();
  const [activeIntentId, setActiveIntentId] = useState<string | null>(null);
  const [channel, setChannel] = useState<string>("direct_ats");
  const [note, setNote] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const { data: intents = [], refetch } = useQuery({
    queryKey: ["pending-apply-intents"],
    queryFn: api.listPendingIntents,
    refetchInterval: 60000,
  });

  const checkPendingPrompt = (list = intents) => {
    const now = Date.now();
    const candidate = list.find(
      (i) => i.status === "pending" && now - new Date(i.clicked_at).getTime() >= 2500
    );
    if (candidate) {
      setActiveIntentId(candidate.id);
    }
  };

  useEffect(() => {
    checkPendingPrompt(intents);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intents]);

  useEffect(() => {
    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      refetch().then((res) => {
        if (res.data) checkPendingPrompt(res.data);
      });
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refetch]);

  const resolveMut = useMutation({
    mutationFn: (payload: { id: string; action: "applied" | "skip" | "dismiss" }) =>
      api.resolveApplyIntent(payload.id, {
        action: payload.action,
        feedback: payload.action === "applied" ? { channel, notes: note.trim() } : {},
      }),
    onSuccess: (_data, vars) => {
      setActiveIntentId(null);
      setNote("");
      qc.invalidateQueries({ queryKey: ["pending-apply-intents"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      if (vars.action === "applied") {
        setToast("Moved to Applications (Applied).");
        window.setTimeout(() => setToast(null), 3200);
      }
    },
  });

  const activeIntent = intents.find((i) => i.id === activeIntentId) || null;

  return (
    <>
      {toast && (
        <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-full bg-inkPrimary text-canvas text-xs font-medium shadow-xl flex items-center gap-2">
          <Check className="w-3.5 h-3.5 text-gold" />
          {toast}
        </div>
      )}

      {activeIntent && (
        <div
          data-testid="apply-confirm-sheet"
          className="fixed inset-0 z-[55] bg-black/45 flex items-end md:items-center justify-center p-0 md:p-4"
        >
          <div className="w-full max-w-md rounded-t-[28px] md:rounded-[24px] bg-surface border border-borderSubtle shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-inkPrimary break-words">
                  Did you apply to {cleanDisplayName(activeIntent.job_title)}?
                </h2>
                <p className="text-xs text-inkSecondary mt-0.5 break-words">
                  {cleanDisplayName(activeIntent.company_name)} · {activeIntent.location_raw}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => resolveMut.mutate({ id: activeIntent.id, action: "skip" })}
                className="p-1.5 rounded-full hover:bg-subtle text-inkMuted"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {CHANNEL_CHIPS.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setChannel(ch.id)}
                    className={cn(
                      "px-3 h-9 rounded-full text-xs font-medium border transition-colors",
                      channel === ch.id
                        ? "bg-goldSoft border-gold/50 text-[#7A5714] dark:text-gold"
                        : "bg-canvas border-borderSubtle text-inkSecondary hover:text-inkPrimary"
                    )}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional quick note (recruiter, salary discussed...)"
                className="w-full h-11 px-3 rounded-xl bg-canvas border border-borderSubtle text-xs text-inkPrimary focus:outline-none focus:border-gold"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Button
                pill
                data-testid="confirm-applied-btn"
                onClick={() => resolveMut.mutate({ id: activeIntent.id, action: "applied" })}
                disabled={resolveMut.isPending}
                className="w-full h-12"
              >
                Yes, I Applied
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  pill
                  data-testid="confirm-ask-later-btn"
                  onClick={() => resolveMut.mutate({ id: activeIntent.id, action: "skip" })}
                  disabled={resolveMut.isPending}
                  className="h-11 text-xs"
                >
                  Ask Later
                </Button>
                <button
                  type="button"
                  data-testid="confirm-dismiss-btn"
                  onClick={() => resolveMut.mutate({ id: activeIntent.id, action: "dismiss" })}
                  disabled={resolveMut.isPending}
                  className="h-11 rounded-full text-xs font-medium text-inkSecondary hover:text-inkPrimary hover:bg-subtle transition-colors"
                >
                  No, Didn&apos;t Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
