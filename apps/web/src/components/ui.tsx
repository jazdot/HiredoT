import React from "react";
import DOMPurify from "dompurify";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import { clsx } from "clsx";

export function cn(...parts: Array<string | false | null | undefined>) {
  return clsx(parts);
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "gold";
  size?: "sm" | "md";
}) {
  const base =
    "inline-flex items-center justify-center gap-1.5 font-medium transition-colors rounded-md focus:outline-none focus:ring-2 focus:ring-gold/50 disabled:opacity-50 disabled:cursor-not-allowed";
  const sizes = {
    sm: "text-xs px-2.5 py-1.5",
    md: "text-sm px-3.5 py-2",
  };
  const variants = {
    primary: "bg-[#18181B] text-[#F4F1EA] hover:bg-[#27272A] dark:bg-[#F4F1EA] dark:text-[#18181B] dark:hover:bg-[#E5E0D5]",
    secondary: "bg-surface border border-borderStrong text-inkPrimary hover:bg-subtle",
    ghost: "text-inkSecondary hover:bg-subtle hover:text-inkPrimary",
    danger: "bg-statusDanger text-white hover:opacity-90",
    gold: "bg-goldSoft border border-gold/40 text-gold hover:bg-gold/15",
  };
  return (
    <button className={cn(base, sizes[size], variants[variant], className)} {...props}>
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
    <div
      className={cn(
        "bg-surface border border-borderSubtle rounded-lg shadow-[0_1px_2px_rgba(24,24,27,0.04)]",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function TrustPill({ label }: { label: string }) {
  const lower = label.toLowerCase();
  let style = "bg-subtle text-inkSecondary border-borderSubtle";
  if (lower.includes("fresh") || lower.includes("on-time") || lower.includes("4.5")) {
    style = "bg-goldSoft text-[#7A5714] dark:text-gold border-gold/40 font-semibold";
  } else if (lower.includes("live") || lower.includes("direct ats") || lower.includes("replies")) {
    style = "bg-statusLive/10 text-statusLive border-statusLive/25";
  } else if (lower.includes("reposted") || lower.includes("expired")) {
    style = "bg-statusWarn/10 text-statusWarn border-statusWarn/30";
  }
  return (
    <span
      className={cn(
        "inline-flex items-center px-2 py-0.5 text-[11px] font-mono tabular-nums rounded border",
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
          className="bg-surface border border-borderSubtle rounded-lg p-4 animate-pulse space-y-2.5"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="h-4 w-52 bg-subtle rounded" />
            <div className="h-5 w-20 bg-subtle rounded" />
          </div>
          <div className="h-3 w-36 bg-subtle rounded" />
          <div className="flex gap-2 pt-1">
            <div className="h-4 w-24 bg-subtle rounded" />
            <div className="h-4 w-28 bg-subtle rounded" />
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
