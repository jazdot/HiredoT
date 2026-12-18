import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export interface HorizontalScrollStripProps {
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
  edgeFromClassName?: string;
  ariaLabel?: string;
}

export function HorizontalScrollStrip({
  children,
  className = "",
  innerClassName = "flex items-center gap-1.5",
  edgeFromClassName = "from-canvas",
  ariaLabel,
}: HorizontalScrollStripProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const measure = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    measure();
    const el = scrollerRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure, children]);

  const scrollByDelta = (delta: number) => {
    scrollerRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  return (
    <div className={`relative group/scroll min-w-0 ${className}`}>
      <div
        ref={scrollerRef}
        onScroll={measure}
        aria-label={ariaLabel}
        className={`no-scrollbar overflow-x-auto scroll-smooth ${innerClassName}`}
      >
        {children}
      </div>

      {canScrollLeft && (
        <div
          className={`pointer-events-none absolute inset-y-0 left-0 w-9 bg-gradient-to-r ${edgeFromClassName} to-transparent flex items-center justify-start`}
        >
          <button
            type="button"
            onClick={() => scrollByDelta(-180)}
            aria-label="Scroll left"
            data-testid="scroll-chevron-left"
            className="pointer-events-auto ml-0.5 w-6 h-6 rounded-full bg-surface/95 border border-borderSubtle shadow-sm flex items-center justify-center text-inkPrimary hover:border-borderStrong transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {canScrollRight && (
        <div
          className={`pointer-events-none absolute inset-y-0 right-0 w-9 bg-gradient-to-l ${edgeFromClassName} to-transparent flex items-center justify-end`}
        >
          <button
            type="button"
            onClick={() => scrollByDelta(180)}
            aria-label="Scroll right"
            data-testid="scroll-chevron-right"
            className="pointer-events-auto mr-0.5 w-6 h-6 rounded-full bg-surface/95 border border-borderSubtle shadow-sm flex items-center justify-center text-inkPrimary hover:border-borderStrong transition-colors"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
