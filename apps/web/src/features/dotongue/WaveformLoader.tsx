import React from "react";

export function WaveformLoader({ active = true, className = "" }: { active?: boolean; className?: string }) {
  const heights = [10, 16, 22, 14, 24, 18, 12];
  const delays = [0, 120, 240, 90, 310, 180, 60];
  return (
    <div
      className={`inline-flex items-center gap-[3px] h-6 ${className}`}
      aria-hidden="true"
    >
      {heights.map((h, i) => (
        <span
          key={i}
          style={{
            height: `${h}px`,
            animationDelay: active ? `${delays[i]}ms` : undefined,
          }}
          className={`w-[3px] rounded-full bg-[#138A42] dark:bg-[#34A877] ${
            active ? "dt-wave-bar" : "opacity-40"
          }`}
        />
      ))}
    </div>
  );
}
