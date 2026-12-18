import React, { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { KeyRound, Moon, ShieldCheck, Sun } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { HiredoTLogo } from "../../components/HiredoTLogo";
import { Button, cn } from "../../components/ui";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return true;
  if (import.meta.env.MODE === "test") return true;
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

export function AuthPage() {
  const { login, codeLogin, register, registrationMode } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [mode, setMode] = useState<"login" | "code" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<"candidate" | "employer">("candidate");
  const [inviteCode, setInviteCode] = useState("");
  const [accessKey, setAccessKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const cordGroupRef = useRef<SVGGElement | null>(null);
  const dragStartY = useRef<number | null>(null);
  const dragged = useRef(false);
  const justHandledPointer = useRef(false);

  const isLight = theme === "light";

  useEffect(() => {
    if (prefersReducedMotion() || !cardRef.current) return;
    const nodes = cardRef.current.querySelectorAll("[data-auth-stagger]");
    if (!nodes.length) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        nodes,
        { y: 12, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.42, stagger: 0.055, ease: "power3.out", clearProps: "transform,opacity" }
      );
    }, cardRef);
    return () => ctx.revert();
  }, []);

  const triggerPullCordBounce = () => {
    if (!prefersReducedMotion() && cordGroupRef.current) {
      gsap.fromTo(
        cordGroupRef.current,
        { y: 26 },
        { y: 0, duration: 0.65, ease: "elastic.out(1, 0.36)" }
      );
    }
    toggleTheme();
  };

  const handlePointerDown = (e: React.PointerEvent<SVGGElement>) => {
    dragStartY.current = e.clientY;
    dragged.current = false;
    justHandledPointer.current = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore in jsdom
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGGElement>) => {
    if (dragStartY.current === null || !cordGroupRef.current) return;
    const dy = Math.max(0, Math.min(42, e.clientY - dragStartY.current));
    if (dy > 6) dragged.current = true;
    if (!prefersReducedMotion()) {
      gsap.set(cordGroupRef.current, { y: dy });
    }
  };

  const handlePointerUp = () => {
    if (dragStartY.current === null) return;
    dragStartY.current = null;
    if (dragged.current) {
      justHandledPointer.current = true;
      triggerPullCordBounce();
    } else if (!prefersReducedMotion() && cordGroupRef.current) {
      gsap.set(cordGroupRef.current, { y: 0 });
    }
    dragged.current = false;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") {
        await login(email, password);
      } else if (mode === "code") {
        await codeLogin(accessKey.trim());
      } else {
        await register(email, password, fullName, role, inviteCode);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const coneFill = mode === "code" ? "#34A877" : "#D4A853";

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center p-4 sm:p-6 transition-colors duration-200">
      {/* Dedicated Top Utility Strip (never floats over card or logo) */}
      <div className="w-full max-w-5xl mx-auto flex items-center justify-end pb-3 md:pb-2">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle theme"
          className="dotrade-press w-10 h-10 rounded-full border border-borderSubtle bg-surface text-inkSecondary hover:text-inkPrimary flex items-center justify-center shadow-sm"
        >
          {theme === "dark" ? <Sun className="w-4 h-4 text-gold" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      <div className="w-full max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-10 items-center my-auto">
        {/* Desktop & Tablet (>= 768px) Interactive Desk Lamp Stage */}
        <div className="hidden md:flex flex-col items-center justify-center p-4 select-none">
          <div className="relative w-full max-w-md flex flex-col items-center">
            <svg
              viewBox="0 0 360 360"
              className="w-72 h-72 lg:w-80 lg:h-80 overflow-visible"
              aria-hidden="false"
            >
              <defs>
                <linearGradient id="lamp-cone" x1="0.5" y1="0" x2="0.5" y2="1">
                  <stop offset="0%" stopColor={coneFill} stopOpacity={isLight ? 0.34 : 0.04} />
                  <stop offset="100%" stopColor={coneFill} stopOpacity="0" />
                </linearGradient>
                <linearGradient id="brass-grad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#D4A853" />
                  <stop offset="100%" stopColor="#8F691F" />
                </linearGradient>
              </defs>

              <polygon
                points="178,125 270,125 340,320 96,320"
                fill="url(#lamp-cone)"
                style={{ transition: "opacity 220ms ease" }}
              />

              <rect
                x="48"
                y="316"
                width="264"
                height="4"
                rx="2"
                fill="currentColor"
                className="text-borderStrong"
              />

              <rect
                x="92"
                y="304"
                width="96"
                height="12"
                rx="6"
                fill="currentColor"
                className="text-inkPrimary"
              />
              <rect x="116" y="298" width="48" height="6" rx="3" fill="url(#brass-grad)" />

              <path
                d="M140 298 L108 192 L166 96"
                fill="none"
                stroke="currentColor"
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-inkPrimary"
              />
              <circle cx="108" cy="192" r="7" fill="url(#brass-grad)" />

              <path
                d="M162 88 C182 70, 232 72, 260 120 L176 125 Z"
                fill="currentColor"
                className="text-inkPrimary"
              />
              <ellipse
                cx="219"
                cy="122"
                rx="18"
                ry="7"
                fill={isLight ? coneFill : "#3D404B"}
              />

              <g
                ref={cordGroupRef}
                data-testid="desk-lamp-cord"
                role="button"
                tabIndex={0}
                aria-label="Pull lamp cord to toggle theme"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onClick={() => {
                  if (justHandledPointer.current) {
                    justHandledPointer.current = false;
                    return;
                  }
                  triggerPullCordBounce();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    triggerPullCordBounce();
                  }
                }}
                className="cursor-grab active:cursor-grabbing focus:outline-none"
              >
                <g data-testid="lamp-pull-cord">
                  <rect x="190" y="122" width="24" height="98" fill="transparent" />
                  <line
                    x1="201"
                    y1="122"
                    x2="201"
                    y2="196"
                    stroke="#B8892D"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <circle cx="201" cy="204" r="9" fill="url(#brass-grad)" />
                  <circle cx="201" cy="204" r="3" fill="#F4F1EA" opacity="0.8" />
                </g>
              </g>
            </svg>

            <p className="mt-2 text-[11px] font-mono uppercase tracking-[0.2em] text-inkMuted text-center">
              {isLight ? "PULL CORD FOR ONYX DARK" : "PULL CORD FOR ALABASTER LIGHT"}
            </p>
          </div>
        </div>

        {/* Unified Rounded-24px Auth Card */}
        <div
          ref={cardRef}
          className="w-full max-w-md mx-auto rounded-[24px] bg-surface border border-borderSubtle shadow-[var(--card-shadow)] p-6 sm:p-8 space-y-5"
        >
          <div data-auth-stagger className="flex flex-col items-center text-center space-y-2.5">
            <HiredoTLogo variant="stacked" className="h-20 w-auto" />
            <p className="text-xs text-inkSecondary max-w-xs">
              Editorial-precision career intelligence, fact-locked resumes, and direct application CRM.
            </p>
          </div>

          {/* Single-Line Segmented 3-Tab Switcher */}
          <div
            data-auth-stagger
            data-testid="login-tabs"
            className="grid grid-cols-3 gap-1 p-1 bg-subtle rounded-full border border-borderSubtle"
          >
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
              }}
              className={cn(
                "dotrade-press whitespace-nowrap py-2 px-2 text-xs sm:text-sm font-medium rounded-full transition-colors inline-flex items-center justify-center",
                mode === "login" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary hover:text-inkPrimary"
              )}
            >
              Sign In
            </button>
            <button
              type="button"
              data-testid="toggle-temp-key"
              onClick={() => {
                setMode("code");
                setError(null);
              }}
              className={cn(
                "dotrade-press whitespace-nowrap py-2 px-2 text-xs sm:text-sm font-medium rounded-full transition-colors inline-flex items-center justify-center gap-1",
                mode === "code" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary hover:text-inkPrimary"
              )}
            >
              <KeyRound className="w-3 h-3 shrink-0" />
              <span>Access Key</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setError(null);
              }}
              className={cn(
                "dotrade-press whitespace-nowrap py-2 px-2 text-xs sm:text-sm font-medium rounded-full transition-colors inline-flex items-center justify-center",
                mode === "register" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary hover:text-inkPrimary"
              )}
            >
              Invite
            </button>
          </div>

          <form data-auth-stagger onSubmit={handleSubmit} className="space-y-4">
            {mode === "code" ? (
              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1.5">
                  Temporary Access Key
                </label>
                <input
                  required
                  value={accessKey}
                  onChange={(e) => setAccessKey(e.target.value)}
                  placeholder="hdt_gst_..."
                  autoComplete="off"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                />
                <p className="text-[11px] text-inkMuted mt-1.5">
                  Time-boxed, revocable session issued by an admin.
                </p>
              </div>
            ) : (
              <>
                {mode === "register" && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-inkSecondary mb-1.5">Full Name</label>
                      <input
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Alex Mercer"
                        className="w-full px-3.5 py-2 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-inkSecondary mb-1.5">Workspace</label>
                      <div className="grid grid-cols-2 gap-2">
                        {(["candidate", "employer"] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setRole(r)}
                            className={cn(
                              "dotrade-press py-2 px-3 text-xs font-medium rounded-xl border capitalize",
                              role === r
                                ? "border-gold bg-goldSoft text-inkPrimary"
                                : "border-borderSubtle bg-canvas text-inkSecondary"
                            )}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                    {registrationMode === "invite_only" && (
                      <div>
                        <label className="block text-xs font-medium text-inkSecondary mb-1.5">
                          Invite Code <span className="text-inkMuted font-normal">(invite-only)</span>
                        </label>
                        <input
                          value={inviteCode}
                          onChange={(e) => setInviteCode(e.target.value)}
                          placeholder="hdt_inv_... or invite code"
                          className="w-full px-3.5 py-2 text-sm font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                        />
                      </div>
                    )}
                  </>
                )}

                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1.5">Email</label>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="alex@example.com"
                    className="w-full px-3.5 py-2 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1.5">Password</label>
                  <input
                    required
                    type="password"
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
              </>
            )}

            {error && (
              <div className="p-2.5 rounded-xl bg-statusDanger/10 border border-statusDanger/30 text-xs text-statusDanger">
                {error}
              </div>
            )}

            <Button type="submit" disabled={busy} pill className="w-full py-2.5">
              {busy
                ? "Please wait..."
                : mode === "login"
                ? "Sign In"
                : mode === "code"
                ? "Sign In with Access Key"
                : "Create Account"}
            </Button>
          </form>

          <div
            data-auth-stagger
            className="pt-3 border-t border-borderSubtle flex items-center justify-between text-[11px] font-mono text-inkMuted"
          >
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-inkSecondary" />
              {registrationMode === "invite_only" ? "Protected Session · Invite-Only" : "Protected Session"}
            </span>
            <span className="inline-flex items-center gap-1.5 text-statusLive">
              <span className="w-1.5 h-1.5 rounded-full bg-statusLive" />
              Online
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
