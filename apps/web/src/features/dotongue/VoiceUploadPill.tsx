import React, { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, CloudUpload, Pause, Play, RefreshCw } from "lucide-react";

export type UploadVisualState = "idle" | "dragover" | "uploading" | "complete" | "error";

const ALLOWED_EXTS = new Set(["wav", "mp3", "m4a", "ogg", "flac", "webm"]);
const ACCEPT_ATTR = ".wav,.mp3,.m4a,.ogg,.flac,.webm,audio/*";

function formatShortDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const clamped = Math.min(15, Math.round(sec));
  return `0:${clamped < 10 ? "0" : ""}${clamped}`;
}

interface VoiceUploadPillProps {
  file: File | null;
  state: UploadVisualState;
  progress: number;
  errorMsg?: string | null;
  disabled?: boolean;
  onFileSelected: (file: File) => void;
  onValidationError: (msg: string) => void;
  onClear?: () => void;
}

export function VoiceUploadPill({
  file,
  state,
  progress,
  errorMsg,
  disabled = false,
  onFileSelected,
  onValidationError,
  onClear,
}: VoiceUploadPillProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewDur, setPreviewDur] = useState(0);
  const [showUpload, setShowUpload] = useState(false);

  const previewUrl = useMemo(() => {
    if (!file) return null;
    return URL.createObjectURL(file);
  }, [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (state === "complete") {
      setShowUpload(true);
      const t = window.setTimeout(() => setShowUpload(false), 620);
      return () => window.clearTimeout(t);
    }
    setShowUpload(false);
  }, [state]);

  const effectiveState: UploadVisualState =
    state === "uploading" || state === "complete"
      ? state
      : dragActive
      ? "dragover"
      : state;

  const validateAndPick = (candidate: File | undefined | null) => {
    if (!candidate) return;
    const ext = candidate.name.split(".").pop()?.toLowerCase() || "";
    if (!ALLOWED_EXTS.has(ext) && !candidate.type.startsWith("audio/")) {
      onValidationError("Unsupported format");
      return;
    }
    if (candidate.size > 25 * 1024 * 1024) {
      onValidationError("Max 25 MB");
      return;
    }
    setPreviewDur(0);
    setPreviewPlaying(false);
    onFileSelected(candidate);
  };

  const openPicker = () => {
    if (disabled || state === "uploading" || state === "complete") return;
    inputRef.current?.click();
  };

  const clampedPct = Math.max(0, Math.min(100, Math.round(progress)));

  // Ready file preview pill (idle + file selected)
  if (file && effectiveState === "idle") {
    return (
      <div className="space-y-2">
        <div className="dt-upload-shell w-full flex items-center justify-between gap-2 px-3 py-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {previewUrl && (
              <audio
                ref={previewAudioRef}
                src={previewUrl}
                preload="metadata"
                onLoadedMetadata={(e) => {
                  const d = (e.currentTarget as HTMLAudioElement).duration;
                  if (Number.isFinite(d) && d > 0) setPreviewDur(d);
                }}
                onPlay={() => setPreviewPlaying(true)}
                onPause={() => setPreviewPlaying(false)}
                onEnded={() => setPreviewPlaying(false)}
              />
            )}
            <button
              type="button"
              onClick={() => {
                const el = previewAudioRef.current;
                if (!el) return;
                if (el.paused) el.play().catch(() => {});
                else el.pause();
              }}
              aria-label={previewPlaying ? "Pause clip" : "Play clip"}
              className="dotrade-press w-8 h-8 rounded-full bg-inkPrimary text-canvas flex items-center justify-center shrink-0"
            >
              {previewPlaying ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              )}
            </button>
            <div className="min-w-0">
              <p className="text-xs font-medium text-inkPrimary truncate">{file.name}</p>
              {previewDur > 0 && (
                <p className="text-[10px] font-mono tabular-nums text-inkMuted">
                  {formatShortDur(previewDur)}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (onClear) onClear();
              openPicker();
            }}
            aria-label="Replace audio"
            className="dotrade-press h-8 px-3 rounded-full bg-subtle hover:border-borderStrong border border-borderSubtle text-[11px] font-medium text-inkSecondary inline-flex items-center gap-1.5 shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            Replace
          </button>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTR}
          className="sr-only"
          onChange={(e) => {
            validateAndPick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <p className="text-center font-mono text-[10px] tracking-wider text-inkMuted">
          WAV &middot; MP3 &middot; M4A &middot; OGG &middot; FLAC &middot; WEBM
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2 relative">
      {/* Floating drag-over audio badge */}
      {effectiveState === "dragover" && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 z-10 dt-float-badge"
        >
          <div className="px-2.5 py-1 rounded-xl bg-surface border border-[#168A45]/40 shadow-md inline-flex items-center gap-1.5 text-[11px] font-mono text-[#138A42]">
            <AudioLines className="w-3.5 h-3.5" />
            audio
          </div>
        </div>
      )}

      {/* Floating horizontal percentage tracker during upload */}
      {effectiveState === "uploading" && (
        <div className="relative h-5 w-full pointer-events-none select-none">
          <span
            style={{ left: `${Math.max(8, Math.min(92, clampedPct))}%` }}
            className="absolute bottom-0 -translate-x-1/2 font-mono tabular-nums text-[11px] font-semibold text-[#138A42] dark:text-[#34A877] transition-[left] duration-150"
          >
            {clampedPct}%
          </span>
        </div>
      )}

      {/* Main Tactile Pill Container */}
      <div className="flex justify-center relative">
        <div
          role="button"
          tabIndex={0}
          data-testid="voice-upload-pill"
          data-state={effectiveState}
          onClick={openPicker}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openPicker();
            }
          }}
          onDragEnter={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!disabled && state !== "uploading" && state !== "complete") setDragActive(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!disabled && state !== "uploading" && state !== "complete") setDragActive(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragActive(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragActive(false);
            if (!disabled && state !== "uploading" && state !== "complete") {
              validateAndPick(e.dataTransfer.files?.[0]);
            }
          }}
          style={{
            maxWidth: effectiveState === "complete" ? "172px" : "100%",
          }}
          className={[
            "dt-upload-shell relative w-full h-[54px] flex items-center cursor-pointer select-none overflow-hidden",
            effectiveState === "dragover" ? "is-dragover" : "",
            effectiveState === "error" ? "is-error" : "",
            effectiveState === "complete" ? "is-complete justify-center" : "",
            disabled ? "opacity-60 pointer-events-none" : "",
          ].join(" ")}
        >
          {/* Uploading progress sweep + gliding audio mini-card */}
          {effectiveState === "uploading" && (
            <>
              <div
                className="dt-upload-fill absolute inset-y-[5px] left-[5px] rounded-full"
                style={{ width: `calc(${Math.max(10, clampedPct)}% - 10px)` }}
              />
              <div
                aria-hidden="true"
                style={{ left: `${Math.max(10, Math.min(88, clampedPct))}%` }}
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-8 h-6 rounded-lg bg-white/85 shadow-sm flex items-center justify-center transition-[left] duration-150"
              >
                <AudioLines className="w-3.5 h-3.5 text-[#138A42]" />
              </div>
            </>
          )}

          {/* Complete morphed emerald badge */}
          {effectiveState === "complete" && (
            <div className="relative z-10 inline-flex items-center gap-2 text-white font-semibold text-sm px-2">
              <svg
                className="w-4 h-4 shrink-0"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4.5 10.5l3.8 3.8 7.2-8.2" className="dt-check-path" />
              </svg>
              <span>Uploaded</span>
            </div>
          )}

          {/* Idle / Drag-over split pill */}
          {(effectiveState === "idle" || effectiveState === "dragover") && (
            <div className="relative z-10 w-full h-full flex items-center gap-1.5">
              <div
                className={`h-full w-12 rounded-full flex items-center justify-center shrink-0 transition-colors duration-200 ${
                  effectiveState === "dragover"
                    ? "bg-[#168A45]/15 text-[#138A42]"
                    : "bg-subtle text-inkSecondary"
                }`}
              >
                <CloudUpload className="w-4 h-4" />
              </div>
              <div
                className={`h-full flex-1 rounded-full flex items-center justify-center px-4 text-xs sm:text-sm font-medium transition-colors duration-200 ${
                  effectiveState === "dragover"
                    ? "bg-[#168A45]/10 text-[#138A42]"
                    : "bg-subtle text-inkPrimary"
                }`}
              >
                {effectiveState === "dragover" ? "Release to upload" : "Drop audio to upload"}
              </div>
            </div>
          )}

          {/* Uploading foreground label */}
          {effectiveState === "uploading" && (
            <div className="relative z-10 w-full flex items-center justify-between px-4 text-xs font-medium pointer-events-none">
              <span className="text-white/95 flex items-center gap-1.5">
                <CloudUpload className="w-3.5 h-3.5" />
                {clampedPct >= 72 ? "Encoding…" : "Uploading…"}
              </span>
              <span className="font-mono tabular-nums text-[11px] text-inkMuted opacity-0">
                {clampedPct}%
              </span>
            </div>
          )}

          {/* Error state */}
          {effectiveState === "error" && (
            <div className="relative z-10 w-full h-full rounded-full flex items-center justify-center gap-2 px-4 text-xs font-semibold text-[#C03636] dark:text-[#F07171]">
              <span>{errorMsg || "Upload failed"}</span>
              <span className="underline text-[11px] font-medium opacity-80">Retry</span>
            </div>
          )}
        </div>

        {/* 3 tiny emerald/mint sparkle bubbles on completion */}
        {showUpload && (
          <div aria-hidden="true" className="pointer-events-none absolute top-0 left-1/2 translate-x-14">
            <span
              style={{ ["--dx" as string]: "8px", ["--dy" as string]: "-10px" }}
              className="dt-sparkle absolute w-2 h-2 rounded-full bg-[#138A42]"
            />
            <span
              style={{
                ["--dx" as string]: "16px",
                ["--dy" as string]: "-4px",
                animationDelay: "60ms",
              }}
              className="dt-sparkle absolute w-1.5 h-1.5 rounded-full bg-[#52C47F]"
            />
            <span
              style={{
                ["--dx" as string]: "4px",
                ["--dy" as string]: "-16px",
                animationDelay: "120ms",
              }}
              className="dt-sparkle absolute w-1.5 h-1.5 rounded-full bg-[#9DE0B6]"
            />
          </div>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        className="sr-only"
        onChange={(e) => {
          validateAndPick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <p className="text-center font-mono text-[10px] tracking-wider text-inkMuted">
        WAV &middot; MP3 &middot; M4A &middot; OGG &middot; FLAC &middot; WEBM
      </p>
    </div>
  );
}
