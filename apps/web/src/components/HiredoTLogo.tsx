import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { useTheme } from "../context/ThemeContext";

export interface HiredoTLogoProps {
  variant?: "mark" | "horizontal" | "stacked";
  className?: string;
  animation?: "none" | "loading" | "login" | "landing";
  triggerSpin?: number;
  isSubmitting?: boolean;
}

function prefersStaticLogo(): boolean {
  if (import.meta.env.MODE === "test") return true;
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    return true;
  }
  return false;
}

export function HiredoTLogo({
  variant = "horizontal",
  className = "",
  animation = "none",
  triggerSpin = 0,
  isSubmitting = false,
}: HiredoTLogoProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const inkPrimary = isDark ? "#F4F1EA" : "#18181B";
  const dialFill = isDark ? "#18181B" : "#F4F1EA";
  const inkMuted = isDark ? "#9A948C" : "#857F77";
  const accentGold = isDark ? "#D4A853" : "#B8892D";

  const rootRef = useRef<SVGSVGElement | null>(null);
  const briefcaseRef = useRef<SVGGElement | null>(null);
  const dialRef = useRef<SVGCircleElement | null>(null);
  const minuteHandRef = useRef<SVGLineElement | null>(null);
  const hourHandRef = useRef<SVGLineElement | null>(null);
  const pinionRef = useRef<SVGCircleElement | null>(null);
  const wordmarkRef = useRef<SVGGElement | null>(null);
  const lastSpinRef = useRef<number>(triggerSpin);
  const wordTextRef = useRef<SVGTextElement | null>(null);
  const [subAlign, setSubAlign] = useState<{ x: number; width: number } | null>(null);

  useLayoutEffect(() => {
    if (variant === "mark" || !wordTextRef.current) return;
    try {
      const bb = wordTextRef.current.getBBox();
      if (bb.width > 10) {
        setSubAlign({ x: bb.x, width: bb.width });
      }
    } catch {
      // jsdom does not implement getBBox
    }
  }, [variant]);

  useEffect(() => {
    if (prefersStaticLogo() || !rootRef.current) return;
    const mode = isSubmitting ? "loading" : animation;
    if (mode === "none") return;

    const ctx = gsap.context(() => {
      if (mode === "loading") {
        if (minuteHandRef.current) {
          gsap.to(minuteHandRef.current, {
            rotation: "+=360",
            svgOrigin: "50 56",
            duration: 1.4,
            ease: "power2.inOut",
            repeat: -1,
          });
        }
        if (hourHandRef.current) {
          gsap.to(hourHandRef.current, {
            rotation: "+=30",
            svgOrigin: "50 56",
            duration: 16.8,
            ease: "none",
            repeat: -1,
          });
        }
        if (pinionRef.current) {
          gsap.to(pinionRef.current, {
            scale: 1.14,
            svgOrigin: "50 56",
            duration: 0.7,
            yoyo: true,
            repeat: -1,
            ease: "sine.inOut",
          });
        }
      } else if (mode === "login") {
        if (briefcaseRef.current) {
          gsap.fromTo(
            briefcaseRef.current,
            { y: 5, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.42, ease: "power2.out" }
          );
        }
        if (minuteHandRef.current) {
          gsap.fromTo(
            minuteHandRef.current,
            { rotation: -360, svgOrigin: "50 56" },
            { rotation: 0, svgOrigin: "50 56", duration: 0.85, ease: "back.out(1.7)" }
          );
        }
        if (hourHandRef.current) {
          gsap.fromTo(
            hourHandRef.current,
            { rotation: -120, svgOrigin: "50 56" },
            { rotation: 0, svgOrigin: "50 56", duration: 0.85, ease: "back.out(1.7)" }
          );
        }
      } else if (mode === "landing") {
        if (briefcaseRef.current) {
          gsap.fromTo(
            briefcaseRef.current,
            { scale: 0.92, svgOrigin: "50 56" },
            { scale: 1, svgOrigin: "50 56", duration: 0.42, ease: "back.out(1.5)" }
          );
        }
        if (dialRef.current) {
          gsap.fromTo(
            dialRef.current,
            { scale: 0.75, svgOrigin: "50 56" },
            { scale: 1, svgOrigin: "50 56", duration: 0.35, ease: "power2.out" }
          );
        }
        if (minuteHandRef.current) {
          gsap.fromTo(
            minuteHandRef.current,
            { rotation: -720, svgOrigin: "50 56" },
            { rotation: 0, svgOrigin: "50 56", duration: 0.65, ease: "expo.out" }
          );
        }
        if (hourHandRef.current) {
          gsap.fromTo(
            hourHandRef.current,
            { rotation: -60, svgOrigin: "50 56" },
            { rotation: 0, svgOrigin: "50 56", duration: 0.65, ease: "expo.out" }
          );
        }
        if (pinionRef.current) {
          gsap.fromTo(
            pinionRef.current,
            { scale: 1.25, svgOrigin: "50 56" },
            { scale: 1, svgOrigin: "50 56", duration: 0.45, delay: 0.2, ease: "power2.out" }
          );
        }
        if (wordmarkRef.current) {
          gsap.fromTo(
            wordmarkRef.current,
            { x: -8, opacity: 0 },
            { x: 0, opacity: 1, duration: 0.45, delay: 0.12, ease: "power2.out" }
          );
        }
      }
    }, rootRef);

    return () => ctx.revert();
  }, [animation, isSubmitting]);

  useEffect(() => {
    if (triggerSpin === lastSpinRef.current) return;
    lastSpinRef.current = triggerSpin;
    if (prefersStaticLogo() || !rootRef.current || isSubmitting) return;
    if (animation !== "login") return;

    const ctx = gsap.context(() => {
      if (minuteHandRef.current) {
        gsap.to(minuteHandRef.current, {
          rotation: "+=360",
          svgOrigin: "50 56",
          duration: 0.65,
          ease: "back.out(1.4)",
        });
      }
      if (hourHandRef.current) {
        const tl = gsap.timeline();
        tl.to(hourHandRef.current, {
          rotation: 30,
          svgOrigin: "50 56",
          duration: 0.25,
          ease: "power2.out",
        }).to(hourHandRef.current, {
          rotation: 0,
          svgOrigin: "50 56",
          duration: 0.4,
          ease: "back.out(1.7)",
        });
      }
    }, rootRef);

    return () => ctx.revert();
  }, [triggerSpin, animation, isSubmitting]);

  const chronoInner = (
    <g ref={briefcaseRef}>
      <path
        d="M 38 28 V 21 Q 38 15 44 15 H 56 Q 62 15 62 21 V 28"
        fill="none"
        stroke={inkPrimary}
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="12" y="28" width="76" height="56" rx="15" fill={inkPrimary} />
      <circle ref={dialRef} cx="50" cy="56" r="19.5" fill={dialFill} />
      <line
        ref={minuteHandRef}
        data-hand="minute"
        x1="50"
        y1="56"
        x2="50"
        y2="43.5"
        stroke={inkPrimary}
        strokeWidth="5.0"
        strokeLinecap="round"
      />
      <line
        ref={hourHandRef}
        data-hand="hour"
        x1="50"
        y1="56"
        x2="58.833"
        y2="61.1"
        stroke={inkPrimary}
        strokeWidth="5.4"
        strokeLinecap="round"
      />
      <circle ref={pinionRef} cx="50" cy="56" r="5.2" fill={accentGold} />
    </g>
  );

  if (variant === "mark") {
    return (
      <svg
        ref={rootRef}
        viewBox="10 12 80 76"
        role="img"
        aria-label="HiredoT"
        data-testid="hiredot-logo-mark"
        className={className}
      >
        {chronoInner}
      </svg>
    );
  }

  if (variant === "stacked") {
    return (
      <svg
        ref={rootRef}
        viewBox="18 10 234 196"
        role="img"
        aria-label="HiredoT — Hired On Time"
        data-testid="hiredot-logo-stacked"
        className={className}
      >
        <svg x="78" y="14" width="114" height="108" viewBox="10 12 80 76">
          {chronoInner}
        </svg>
        <g ref={wordmarkRef}>
          <text
            ref={wordTextRef}
            data-logo-wordmark="true"
            x="135"
            y="168"
            fill={inkPrimary}
            textAnchor="middle"
            fontFamily="'Plus Jakarta Sans', 'Inter', system-ui, sans-serif"
            fontSize="44"
            fontWeight="800"
            letterSpacing="-1.2"
          >
            <tspan fill={inkPrimary}>Hire</tspan>
            <tspan fill={inkMuted}>do</tspan>
            <tspan fill={accentGold}>T</tspan>
          </text>
          <text
            data-logo-subtext="true"
            x={subAlign ? subAlign.x : 51}
            y="194"
            textLength={subAlign ? subAlign.width : 168}
            lengthAdjust="spacing"
            fill={inkPrimary}
            textAnchor="start"
            fontFamily="'JetBrains Mono', monospace"
            fontSize="13"
            fontWeight="600"
          >
            <tspan fill={inkPrimary}>HIRED </tspan>
            <tspan fill={inkMuted}>ON </tspan>
            <tspan fill={accentGold}>TIME</tspan>
          </text>
        </g>
      </svg>
    );
  }

  // Tightly cropped horizontal lockup (~92% mark height fill)
  return (
    <svg
      ref={rootRef}
      viewBox="10 12 362 84"
      role="img"
      aria-label="HiredoT — Hired On Time"
      data-testid="hiredot-logo-horizontal"
      className={className}
    >
      <svg x="12" y="15" width="84" height="78" viewBox="10 12 80 76">
        {chronoInner}
      </svg>
      <g ref={wordmarkRef}>
        <text
          ref={wordTextRef}
          data-logo-wordmark="true"
          x="108"
          y="63"
          fill={inkPrimary}
          fontFamily="'Plus Jakarta Sans', 'Inter', system-ui, sans-serif"
          fontSize="50"
          fontWeight="800"
          letterSpacing="-1.2"
        >
          <tspan fill={inkPrimary}>Hire</tspan>
          <tspan fill={inkMuted}>do</tspan>
          <tspan fill={accentGold}>T</tspan>
        </text>
        <text
          data-logo-subtext="true"
          x={subAlign ? subAlign.x : 108}
          y="87"
          textLength={subAlign ? subAlign.width : 196}
          lengthAdjust="spacing"
          fill={inkPrimary}
          textAnchor="start"
          fontFamily="'JetBrains Mono', monospace"
          fontSize="14"
          fontWeight="600"
        >
          <tspan fill={inkPrimary}>HIRED </tspan>
          <tspan fill={inkMuted}>ON </tspan>
          <tspan fill={accentGold}>TIME</tspan>
        </text>
      </g>
    </svg>
  );
}
