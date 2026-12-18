import React from "react";
import { useTheme } from "../context/ThemeContext";
import { cn } from "./ui";

export function HiredoTLogo({
  variant = "horizontal",
  className,
}: {
  variant?: "stacked" | "horizontal" | "mark";
  className?: string;
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const ink = isDark ? "#F4F1EA" : "#18181B";
  const dial = isDark ? "#18181B" : "#F4F1EA";
  const stone = isDark ? "#9A948C" : "#857F77";
  const gold = isDark ? "#D4A853" : "#B8892D";

  if (variant === "mark") {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 100 100"
        role="img"
        aria-label="HiredoT"
        data-testid="hiredot-logo-mark"
        className={cn("shrink-0", className)}
      >
        <path
          d="M 36.5 29 V 21.5 C 36.5 17.5 39.5 15 43.5 15 H 56.5 C 60.5 15 63.5 17.5 63.5 21.5 V 29"
          fill="none"
          stroke={ink}
          strokeWidth="7.6"
          strokeLinecap="round"
        />
        <rect x="12" y="28" width="76" height="56" rx="15" fill={ink} />
        <circle cx="50" cy="56" r="19.5" fill={dial} />
        <path
          d="M 50 43.5 V 56 L 58.833 61.100"
          fill="none"
          stroke={ink}
          strokeWidth="5.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="50" cy="56" r="5.2" fill={gold} />
      </svg>
    );
  }

  if (variant === "stacked") {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 270 224"
        role="img"
        aria-label="HiredoT — Hired On Time"
        data-testid="hiredot-logo-stacked"
        className={cn("shrink-0", className)}
      >
        <g transform="translate(76, 14) scale(1.18)">
          <path
            d="M 36.5 29 V 21.5 C 36.5 17.5 39.5 15 43.5 15 H 56.5 C 60.5 15 63.5 17.5 63.5 21.5 V 29"
            fill="none"
            stroke={ink}
            strokeWidth="7.6"
            strokeLinecap="round"
          />
          <rect x="12" y="28" width="76" height="56" rx="15" fill={ink} />
          <circle cx="50" cy="56" r="19.5" fill={dial} />
          <path
            d="M 50 43.5 V 56 L 58.833 61.100"
            fill="none"
            stroke={ink}
            strokeWidth="5.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="50" cy="56" r="5.2" fill={gold} />
        </g>
        <text
          x="135"
          y="178"
          textAnchor="middle"
          fontFamily="'Plus Jakarta Sans', 'Inter', Arial, sans-serif"
          fontSize="44"
          fontWeight="700"
          letterSpacing="-1.41"
          fill={ink}
        >
          Hire<tspan fill={stone}>do</tspan>
          <tspan fill={gold}>T</tspan>
        </text>
        <text
          x="135"
          y="195.6"
          textAnchor="middle"
          fontFamily="'Plus Jakarta Sans', 'Inter', Arial, sans-serif"
          fontSize="11"
          fontWeight="700"
          letterSpacing="6.38"
          fill={ink}
        >
          HIRED{" "}
          <tspan fill={stone}>ON</tspan>{" "}
          <tspan fill={gold}>TIME</tspan>
        </text>
      </svg>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 380 124"
      role="img"
      aria-label="HiredoT — Hired On Time"
      data-testid="hiredot-logo-horizontal"
      className={cn("shrink-0", className)}
    >
      <g transform="translate(14, 15) scale(0.92)">
        <path
          d="M 36.5 29 V 21.5 C 36.5 17.5 39.5 15 43.5 15 H 56.5 C 60.5 15 63.5 17.5 63.5 21.5 V 29"
          fill="none"
          stroke={ink}
          strokeWidth="7.6"
          strokeLinecap="round"
        />
        <rect x="12" y="28" width="76" height="56" rx="15" fill={ink} />
        <circle cx="50" cy="56" r="19.5" fill={dial} />
        <path
          d="M 50 43.5 V 56 L 58.833 61.100"
          fill="none"
          stroke={ink}
          strokeWidth="5.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="50" cy="56" r="5.2" fill={gold} />
      </g>
      <text
        x="122"
        y="70"
        fontFamily="'Plus Jakarta Sans', 'Inter', Arial, sans-serif"
        fontSize="52"
        fontWeight="700"
        letterSpacing="-1.66"
        fill={ink}
      >
        Hire<tspan fill={stone}>do</tspan>
        <tspan fill={gold}>T</tspan>
      </text>
      <text
        x="125"
        y="90.8"
        fontFamily="'Plus Jakarta Sans', 'Inter', Arial, sans-serif"
        fontSize="13"
        fontWeight="700"
        letterSpacing="7.54"
        fill={ink}
      >
        HIRED{" "}
        <tspan fill={stone}>ON</tspan>{" "}
        <tspan fill={gold}>TIME</tspan>
      </text>
    </svg>
  );
}
