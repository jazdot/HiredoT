import React, { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, Moon, Sun } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { HiredoTLogo } from "../../components/HiredoTLogo";
import { Button, cn } from "../../components/ui";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return true;
  if (import.meta.env.MODE === "test") return true;
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

type AuthStep = "auth" | "signup-password" | "signup-profile";

export function AuthPage() {
  const { login, verifyInvite, register } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [step, setStep] = useState<AuthStep>("auth");
  const [mode, setMode] = useState<"login" | "signup">("login");

  // Shared / Sign-In / Sign-Up Step 0
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showSignInPw, setShowSignInPw] = useState(false);
  const [inviteCode, setInviteCode] = useState("");

  // Multi-Step Mandatory Signup (Steps 1 & 2)
  const [signupToken, setSignupToken] = useState("");
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [fullName, setFullName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [role, setRole] = useState<"candidate" | "employer">("candidate");

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [logoSpinTick, setLogoSpinTick] = useState(0);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const cordGroupRef = useRef<SVGGElement | null>(null);
  const dragStartY = useRef<number | null>(null);
  const justHandledPointer = useRef(false);

  const isLight = theme === "light";
  const coneFill = "#D4A853";

  useEffect(() => {
    if (prefersReducedMotion() || !cardRef.current) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        "[data-auth-stagger]",
        { y: 12, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.42, stagger: 0.05, ease: "power2.out" }
      );
    }, cardRef);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    if (prefersReducedMotion() || !panelRef.current) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        panelRef.current,
        { opacity: 0, y: 6 },
        { opacity: 1, y: 0, duration: 0.24, ease: "power2.out" }
      );
    }, panelRef);
    return () => ctx.revert();
  }, [mode, step]);

  const triggerPullCordBounce = () => {
    if (!prefersReducedMotion() && cordGroupRef.current) {
      gsap.fromTo(
        cordGroupRef.current,
        { y: 26 },
        { y: 0, duration: 0.65, ease: "elastic.out(1, 0.36)" }
      );
    }
    toggleTheme();
    setLogoSpinTick((t) => t + 1);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGGElement>) => {
    dragStartY.current = e.clientY;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGGElement>) => {
    if (dragStartY.current === null || !cordGroupRef.current) return;
    const dy = Math.max(0, Math.min(34, e.clientY - dragStartY.current));
    gsap.set(cordGroupRef.current, { y: dy });
  };

  const handlePointerUp = () => {
    if (dragStartY.current === null) return;
    dragStartY.current = null;
    justHandledPointer.current = true;
    triggerPullCordBounce();
  };

  const pwValidLen = newPassword.length >= 8;
  const pwMatches = confirmPassword.length > 0 && newPassword === confirmPassword;

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await verifyInvite(email.trim(), inviteCode.trim());
      setSignupToken(res.signup_token);
      setVerifiedEmail(res.email);
      setLogoSpinTick((t) => t + 1);
      setStep("signup-password");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwValidLen) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (!pwMatches) {
      setError("Passwords do not match.");
      return;
    }
    setError(null);
    setLogoSpinTick((t) => t + 1);
    setStep("signup-profile");
  };

  const handleFinalRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fullName.trim()) {
      setError("Enter your full name.");
      return;
    }
    if (!dateOfBirth) {
      setError("Enter your date of birth.");
      return;
    }
    setBusy(true);
    try {
      await register({
        signup_token: signupToken,
        password: newPassword,
        full_name: fullName.trim(),
        date_of_birth: dateOfBirth,
        role,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center p-4 sm:p-6 transition-colors duration-200">
      {/* Mobile-only theme toggle (< 768px). Desktop uses the interactive pull-cord desk lamp. */}
      <div className="w-full max-w-5xl mx-auto flex md:hidden items-center justify-end pb-3">
        <button
          type="button"
          onClick={() => {
            toggleTheme();
            setLogoSpinTick((t) => t + 1);
          }}
          aria-label="Toggle theme"
          data-testid="mobile-theme-toggle"
          className="dotrade-press w-10 h-10 rounded-full border border-borderSubtle bg-surface text-inkSecondary hover:text-inkPrimary flex items-center justify-center shadow-sm"
        >
          {theme === "dark" ? <Sun className="w-4 h-4 text-gold" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      {/* Multi-Step Centered Flow (Step 1 of 2 & Step 2 of 2) */}
      {step !== "auth" ? (
        <div className="w-full max-w-md mx-auto my-auto space-y-5">
          <div className="flex flex-col items-center">
            <HiredoTLogo
              variant="stacked"
              animation="login"
              triggerSpin={logoSpinTick}
              isSubmitting={busy}
              className="h-20 md:h-24 w-auto"
            />
          </div>

          <div
            ref={cardRef}
            className="w-full rounded-[24px] bg-surface border border-borderSubtle shadow-[var(--card-shadow)] p-6 sm:p-8 space-y-5"
          >
            {/* Progress Header */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-inkPrimary">
                  {step === "signup-password" ? "Set your password" : "About you"}
                </span>
                <span className="font-mono tabular-nums text-inkMuted">
                  {step === "signup-password" ? "Step 1 of 2" : "Step 2 of 2"}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                <div
                  className="h-full rounded-full bg-inkPrimary transition-all duration-300"
                  style={{ width: step === "signup-password" ? "50%" : "100%" }}
                />
              </div>
            </div>

            <div ref={panelRef}>
              {step === "signup-password" ? (
                <form onSubmit={handlePasswordStep} className="space-y-4">
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-canvas border border-borderSubtle text-xs">
                    <span className="font-mono text-inkPrimary truncate">{verifiedEmail}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setStep("auth");
                        setMode("signup");
                      }}
                      className="text-inkSecondary hover:text-inkPrimary font-medium shrink-0 underline"
                    >
                      Change
                    </button>
                  </div>

                  <div>
                    <label htmlFor="signup-new-pw" className="block text-xs font-medium text-inkSecondary mb-1">
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        id="signup-new-pw"
                        type={showNewPw ? "text" : "password"}
                        required
                        autoFocus
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="At least 8 characters"
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPw((v) => !v)}
                        aria-label={showNewPw ? "Hide password" : "Show password"}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-inkMuted hover:text-inkPrimary"
                      >
                        {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="signup-confirm-pw" className="block text-xs font-medium text-inkSecondary mb-1">
                      Confirm Password
                    </label>
                    <div className="relative">
                      <input
                        id="signup-confirm-pw"
                        type={showConfirmPw ? "text" : "password"}
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPw((v) => !v)}
                        aria-label={showConfirmPw ? "Hide confirm password" : "Show confirm password"}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-inkMuted hover:text-inkPrimary"
                      >
                        {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                    <span className={cn("inline-flex items-center gap-1.5", pwValidLen ? "text-statusLive font-medium" : "text-inkMuted")}>
                      <Check className="w-3.5 h-3.5" /> At least 8 characters
                    </span>
                    <span className={cn("inline-flex items-center gap-1.5", pwMatches ? "text-statusLive font-medium" : "text-inkMuted")}>
                      <Check className="w-3.5 h-3.5" /> Passwords match
                    </span>
                  </div>

                  {error && (
                    <p role="alert" className="text-xs text-statusDanger bg-statusDanger/10 border border-statusDanger/25 rounded-xl px-3 py-2">
                      {error}
                    </p>
                  )}

                  <Button type="submit" pill className="w-full py-2.5" disabled={!pwValidLen || !pwMatches}>
                    <span>Continue</span>
                    <ArrowRight className="w-4 h-4" />
                  </Button>
                </form>
              ) : (
                <form onSubmit={handleFinalRegister} className="space-y-4">
                  <div>
                    <label htmlFor="signup-fullname" className="block text-xs font-medium text-inkSecondary mb-1">
                      Full Name
                    </label>
                    <input
                      id="signup-fullname"
                      required
                      autoFocus
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Mercer"
                      className="w-full px-3.5 py-2.5 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>

                  <div>
                    <label htmlFor="signup-dob" className="block text-xs font-medium text-inkSecondary mb-1">
                      Date of Birth
                    </label>
                    <input
                      id="signup-dob"
                      type="date"
                      required
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary font-mono tabular-nums"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-inkSecondary">How will you use HiredoT?</span>
                    <div className="grid grid-cols-2 p-1 rounded-full bg-subtle border border-borderSubtle">
                      <button
                        type="button"
                        data-testid="signup-role-candidate"
                        onClick={() => setRole("candidate")}
                        className={cn(
                          "dotrade-press py-2 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors",
                          role === "candidate" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
                        )}
                      >
                        I&apos;m looking for a job
                      </button>
                      <button
                        type="button"
                        data-testid="signup-role-employer"
                        onClick={() => setRole("employer")}
                        className={cn(
                          "dotrade-press py-2 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors",
                          role === "employer" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
                        )}
                      >
                        I&apos;m hiring talent
                      </button>
                    </div>
                  </div>

                  {error && (
                    <p role="alert" className="text-xs text-statusDanger bg-statusDanger/10 border border-statusDanger/25 rounded-xl px-3 py-2">
                      {error}
                    </p>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="secondary"
                      pill
                      onClick={() => {
                        setError(null);
                        setStep("signup-password");
                      }}
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </Button>
                    <Button type="submit" pill disabled={busy} className="flex-1 py-2.5">
                      {busy ? "Creating Account..." : "Create Account"}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Main 2-Column Split: Desk Lamp (Desktop >= 768px) + Identical-Height 2-Tab Card */
        <div className="w-full max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-10 items-center my-auto">
          <div className="hidden md:flex flex-col items-center justify-center p-4 select-none">
            <div className="relative w-full max-w-md flex flex-col items-center">
              <svg viewBox="0 0 360 360" className="w-72 h-72 lg:w-80 lg:h-80 overflow-visible" aria-hidden="false">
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
                <polygon points="178,125 270,125 340,320 96,320" fill="url(#lamp-cone)" style={{ transition: "opacity 220ms ease" }} />
                <rect x="48" y="316" width="264" height="4" rx="2" fill="currentColor" className="text-borderStrong" />
                <rect x="92" y="304" width="96" height="12" rx="6" fill="currentColor" className="text-inkPrimary" />
                <rect x="116" y="298" width="48" height="6" rx="3" fill="url(#brass-grad)" />
                <path d="M140 298 L108 192 L166 96" fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" className="text-inkPrimary" />
                <circle cx="108" cy="192" r="7" fill="url(#brass-grad)" />
                <path d="M162 88 C182 70, 232 72, 260 120 L176 125 Z" fill="currentColor" className="text-inkPrimary" />
                <ellipse cx="219" cy="122" rx="18" ry="7" fill={isLight ? coneFill : "#3D404B"} />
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
                    <line x1="201" y1="122" x2="201" y2="196" stroke="#B8892D" strokeWidth="2.5" strokeLinecap="round" />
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

          <div
            ref={cardRef}
            data-testid="auth-card"
            className="w-full max-w-md mx-auto rounded-[24px] bg-surface border border-borderSubtle shadow-[var(--card-shadow)] p-6 sm:p-8 space-y-5"
          >
            <div data-auth-stagger className="flex flex-col items-center text-center">
              <HiredoTLogo
                variant="stacked"
                animation="login"
                triggerSpin={logoSpinTick}
                isSubmitting={busy}
                className="h-20 md:h-24 w-auto"
              />
            </div>

            {/* Equal-Width 2-Tab Switcher: Sign In | Sign Up */}
            <div
              data-auth-stagger
              className="grid grid-cols-2 p-1 rounded-full bg-subtle border border-borderSubtle"
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "login"}
                onClick={() => {
                  setMode("login");
                  setError(null);
                  setLogoSpinTick((t) => t + 1);
                }}
                className={cn(
                  "dotrade-press whitespace-nowrap py-2 px-3 text-sm font-medium rounded-full transition-colors",
                  mode === "login" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary hover:text-inkPrimary"
                )}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signup"}
                onClick={() => {
                  setMode("signup");
                  setError(null);
                  setLogoSpinTick((t) => t + 1);
                }}
                className={cn(
                  "dotrade-press whitespace-nowrap py-2 px-3 text-sm font-medium rounded-full transition-colors",
                  mode === "signup" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary hover:text-inkPrimary"
                )}
              >
                Sign Up
              </button>
            </div>

            {/* Identical-Height 2-Field Form Body (zero card jump on tab switch) */}
            <div ref={panelRef} className="min-h-[214px] flex flex-col">
              {mode === "login" ? (
                <form onSubmit={handleSignIn} className="flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-3.5">
                    <div>
                      <label htmlFor="auth-email" className="block text-xs font-medium text-inkSecondary mb-1">
                        Email
                      </label>
                      <input
                        id="auth-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full px-3.5 py-2.5 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                      />
                    </div>
                    <div>
                      <label htmlFor="auth-password" className="block text-xs font-medium text-inkSecondary mb-1">
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="auth-password"
                          type={showSignInPw ? "text" : "password"}
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSignInPw((v) => !v)}
                          aria-label={showSignInPw ? "Hide password" : "Show password"}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-inkMuted hover:text-inkPrimary"
                        >
                          {showSignInPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {error && (
                      <p role="alert" className="text-xs text-statusDanger bg-statusDanger/10 border border-statusDanger/25 rounded-xl px-3 py-2">
                        {error}
                      </p>
                    )}
                    <Button type="submit" pill disabled={busy} className="w-full py-2.5">
                      {busy ? "Signing In..." : "Sign In"}
                    </Button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleVerifyInvite} noValidate className="flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-3.5">
                    <div>
                      <label htmlFor="signup-email" className="block text-xs font-medium text-inkSecondary mb-1">
                        Email
                      </label>
                      <input
                        id="signup-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full px-3.5 py-2.5 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                      />
                    </div>
                    <div>
                      <label htmlFor="signup-invite" className="block text-xs font-medium text-inkSecondary mb-1">
                        Invite Code
                      </label>
                      <input
                        id="signup-invite"
                        type="text"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        placeholder="Enter invite code"
                        className="w-full px-3.5 py-2.5 text-sm bg-canvas border border-borderStrong rounded-xl font-mono text-inkPrimary"
                      />
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {error && (
                      <p role="alert" className="text-xs text-statusDanger bg-statusDanger/10 border border-statusDanger/25 rounded-xl px-3 py-2">
                        {error}
                      </p>
                    )}
                    <Button type="submit" pill disabled={busy} className="w-full py-2.5">
                      {busy ? "Checking..." : "Continue"}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
