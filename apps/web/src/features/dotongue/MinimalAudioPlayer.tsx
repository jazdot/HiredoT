import React, { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0:00";
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

interface MinimalAudioPlayerProps {
  src: string;
  initialDuration?: number;
  compact?: boolean;
  label?: string;
}

export function MinimalAudioPlayer({
  src,
  initialDuration = 0,
  compact = false,
  label = "Play audio",
}: MinimalAudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(initialDuration);
  }, [src, initialDuration]);

  const toggle = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      try {
        await el.play();
      } catch {
        setPlaying(false);
      }
    } else {
      el.pause();
    }
  };

  const handleSeek = (clientX: number) => {
    const el = audioRef.current;
    const track = trackRef.current;
    if (!el || !track) return;
    const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    if (!total) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    el.currentTime = ratio * total;
    setCurrentTime(ratio * total);
  };

  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="flex items-center gap-2.5 w-full min-w-0">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = (e.currentTarget as HTMLAudioElement).duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime((e.currentTarget as HTMLAudioElement).currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
      />

      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause" : label}
        className={`dotrade-press shrink-0 rounded-full flex items-center justify-center transition-colors ${
          compact ? "w-7 h-7" : "w-8 h-8"
        } ${
          playing
            ? "bg-[#138A42] text-white"
            : "bg-inkPrimary text-canvas hover:opacity-90"
        }`}
      >
        {playing ? (
          <Pause className={compact ? "w-3 h-3 fill-current" : "w-3.5 h-3.5 fill-current"} />
        ) : (
          <Play className={compact ? "w-3 h-3 fill-current ml-0.5" : "w-3.5 h-3.5 fill-current ml-0.5"} />
        )}
      </button>

      {!compact && (
        <>
          <div
            ref={trackRef}
            role="slider"
            aria-label="Audio progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            tabIndex={0}
            onClick={(e) => handleSeek(e.clientX)}
            onKeyDown={(e) => {
              const el = audioRef.current;
              if (!el) return;
              if (e.key === "ArrowRight") el.currentTime = Math.min(duration, el.currentTime + 1);
              if (e.key === "ArrowLeft") el.currentTime = Math.max(0, el.currentTime - 1);
            }}
            className="flex-1 h-6 flex items-center cursor-pointer group"
          >
            <div className="w-full h-1.5 rounded-full bg-subtle overflow-hidden relative">
              <div
                className="h-full rounded-full bg-inkPrimary transition-[width] duration-75"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          <span className="shrink-0 font-mono tabular-nums text-[11px] text-inkMuted w-9 text-right">
            {formatTime(playing || currentTime > 0 ? currentTime : duration)}
          </span>
        </>
      )}
    </div>
  );
}
