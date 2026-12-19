import React from "react";
import DOMPurify from "dompurify";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import { clsx } from "clsx";
import { HorizontalScrollStrip } from "./HorizontalScrollStrip";

export function cn(...parts: Array<string | false | null | undefined>) {
  return clsx(parts);
}

export function Button({
  variant = "primary",
  size = "md",
  pill = false,
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "gold";
  size?: "sm" | "md" | "lg";
  pill?: boolean;
}) {
  const base =
    "dotrade-press inline-flex items-center justify-center gap-1.5 font-medium focus:outline-none focus:ring-2 focus:ring-gold/50 disabled:opacity-50 disabled:cursor-not-allowed";
  const sizes = {
    sm: "text-xs px-4 min-h-[40px]",
    md: "text-sm px-5 min-h-[48px]",
    lg: "text-sm px-6 min-h-[48px]",
  };
  const variants = {
    primary:
      "bg-[#18181B] text-[#F4F1EA] hover:bg-[#27272A] dark:bg-[#F4F1EA] dark:text-[#18181B] dark:hover:bg-[#E5E0D5]",
    secondary: "bg-surface border border-borderStrong text-inkPrimary hover:bg-subtle",
    ghost: "text-inkSecondary hover:bg-subtle hover:text-inkPrimary",
    danger: "bg-statusDanger text-white hover:opacity-90",
    gold: "bg-goldSoft border border-gold/40 text-[#7A5714] dark:text-gold hover:bg-gold/15",
  };
  return (
    <button
      className={cn(base, sizes[size], variants[variant], pill ? "rounded-full" : "rounded-xl", className)}
      {...props}
    >
      {children}
    </button>
  );
}

export function Card({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("dotrade-card", className)} {...props}>
      {children}
    </div>
  );
}

export function SegmentedMeter({
  percent,
  segments = 12,
  tone = "onyx",
  className,
}: {
  percent: number;
  segments?: number;
  tone?: "onyx" | "gold" | "live";
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * segments);
  const fillClass =
    tone === "gold"
      ? "bg-gold"
      : tone === "live"
      ? "bg-statusLive"
      : "bg-inkPrimary";
  return (
    <div className={cn("flex items-center gap-1", className)} aria-label={`${clamped}% complete`}>
      {Array.from({ length: segments }).map((_, idx) => (
        <span
          key={idx}
          className={cn(
            "h-2 flex-1 rounded-full transition-colors duration-200",
            idx < filled ? fillClass : "bg-subtle"
          )}
        />
      ))}
    </div>
  );
}

export function PillTrack<T extends string>({
  items,
  value,
  onChange,
  size = "md",
  className,
}: {
  items: Array<{ id: T; label: string; count?: number | string }>;
  value: T;
  onChange: (id: T) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div className={cn("inline-flex max-w-full rounded-full bg-subtle border border-borderSubtle p-1 overflow-hidden", className)}>
      <HorizontalScrollStrip edgeFromClassName="from-subtle" innerClassName="flex items-center gap-1">
        {items.map((item) => {
          const active = item.id === value;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChange(item.id)}
              className={cn(
                "dotrade-press shrink-0 inline-flex items-center gap-1.5 rounded-full font-medium whitespace-nowrap",
                size === "sm" ? "px-3 py-1 text-xs" : "px-3.5 py-1.5 text-xs",
                active
                  ? "bg-surface text-inkPrimary shadow-sm"
                  : "text-inkSecondary hover:text-inkPrimary"
              )}
            >
              <span>{item.label}</span>
              {item.count !== undefined && (
                <span
                  className={cn(
                    "font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded-full",
                    active ? "bg-subtle text-inkPrimary" : "text-inkMuted"
                  )}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </HorizontalScrollStrip>
    </div>
  );
}

export function TrustPill({ label }: { label: string }) {
  const lower = label.toLowerCase();
  let style = "bg-subtle text-inkSecondary border-borderSubtle";
  if (lower.includes("fresh") || lower.includes("on-time") || lower.includes("fast responder") || lower.includes("4.5") || lower.includes("watchlist") || lower.includes("tracked")) {
    style = "bg-goldSoft text-[#7A5714] dark:text-gold border-gold/40 font-semibold";
  } else if (lower.includes("live") || lower.includes("direct ats") || lower.includes("replies")) {
    style = "bg-statusLive/10 text-statusLive border-statusLive/25";
  } else if (lower.includes("reposted") || lower.includes("expired")) {
    style = "bg-statusWarn/10 text-statusWarn border-statusWarn/30";
  }
  return (
    <span
      className={cn(
        "inline-flex items-center px-2.5 py-0.5 text-[11px] font-mono tabular-nums rounded-full border",
        style
      )}
    >
      {label}
    </span>
  );
}

export function SkeletonList({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="dotrade-card p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="h-4 w-56 animate-shimmer rounded-full" />
            <div className="h-5 w-20 animate-shimmer rounded-full" />
          </div>
          <div className="h-3 w-40 animate-shimmer rounded-full" />
          <div className="flex gap-2 pt-1">
            <div className="h-5 w-24 animate-shimmer rounded-full" />
            <div className="h-5 w-28 animate-shimmer rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className="p-8 text-center flex flex-col items-center justify-center gap-3">
      {icon && <div className="text-inkMuted">{icon}</div>}
      <div className="space-y-1 max-w-md">
        <h3 className="text-sm font-semibold text-inkPrimary">{title}</h3>
        <p className="text-xs text-inkSecondary">{description}</p>
      </div>
      {action && <div className="pt-1">{action}</div>}
    </Card>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Card className="p-5 border-statusDanger/40 bg-statusDanger/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-2.5">
        <AlertCircle className="w-4 h-4 text-statusDanger mt-0.5 shrink-0" />
        <div>
          <p className="text-sm font-medium text-inkPrimary">Unable to load data</p>
          <p className="text-xs text-inkSecondary">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RefreshCw className="w-3.5 h-3.5" /> Retry
        </Button>
      )}
    </Card>
  );
}

export function OptimisticIndicator({ active, label = "Updating..." }: { active: boolean; label?: string }) {
  if (!active) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-gold font-mono tabular-nums">
      <Loader2 className="w-3.5 h-3.5 animate-spin" />
      {label}
    </span>
  );
}

export function SafeHtml({ html, className }: { html: string; className?: string }) {
  const clean = React.useMemo(() => DOMPurify.sanitize(html), [html]);
  return <div className={className} dangerouslySetInnerHTML={{ __html: clean }} />;
}
