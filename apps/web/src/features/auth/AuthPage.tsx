import React, { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { Button, Card } from "../../components/ui";
import { KeyRound, Moon, Sun } from "lucide-react";

export function AuthPage() {
  const { login, codeLogin, register, registrationMode } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<"login" | "register" | "code">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<"candidate" | "employer">("candidate");
  const [inviteCode, setInviteCode] = useState("");
  const [accessKey, setAccessKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="min-h-screen bg-canvas flex flex-col items-center justify-center p-4 relative">
      <button
        type="button"
        onClick={toggleTheme}
        aria-label="Toggle theme"
        className="absolute top-4 right-4 p-2 rounded-md border border-borderSubtle bg-surface text-inkSecondary hover:text-inkPrimary"
      >
        {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>

      <Card className="w-full max-w-md p-6 sm:p-8 space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <img
            src="/brand/svg/hiredot-lockup-stacked.svg"
            alt="HiredoT — Hired On Time"
            className="h-20 w-auto object-contain"
          />
          <p className="text-xs text-inkSecondary">
            Editorial precision job discovery, fact-locked resumes, and application CRM.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-subtle rounded-md">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`py-1.5 text-xs font-medium rounded ${
              mode === "login" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setError(null);
            }}
            className={`py-1.5 text-xs font-medium rounded ${
              mode === "register" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === "code" ? (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-inkSecondary">
                Temporary Access Key
              </label>
              <input
                required
                value={accessKey}
                onChange={(e) => setAccessKey(e.target.value)}
                placeholder="hdt_gst_..."
                className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-borderStrong rounded-md text-inkPrimary focus:outline-none focus:ring-2 focus:ring-gold/50"
              />
              <p className="text-[11px] text-inkSecondary">
                Redeem an administrator-issued passkey for a time-limited, isolated guest session.
              </p>
            </div>
          ) : (
            <>
              {mode === "register" && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">Full Name</label>
                    <input
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Mercer"
                      className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary focus:outline-none focus:ring-2 focus:ring-gold/50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">Account Type</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(["candidate", "employer"] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setRole(r)}
                          className={`py-2 px-3 text-xs font-medium rounded-md border capitalize ${
                            role === r
                              ? "border-gold bg-goldSoft text-inkPrimary"
                              : "border-borderSubtle bg-canvas text-inkSecondary"
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                  {registrationMode === "invite_only" && (
                    <div>
                      <label className="block text-xs font-medium text-inkSecondary mb-1">
                        Invite Code <span className="text-inkMuted font-normal">(invite-only preview)</span>
                      </label>
                      <input
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        placeholder="hdt_inv_... or invite code"
                        className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-borderStrong rounded-md text-inkPrimary focus:outline-none focus:ring-2 focus:ring-gold/50"
                      />
                    </div>
                  )}
                </>
              )}

              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1">Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@example.com"
                  className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary focus:outline-none focus:ring-2 focus:ring-gold/50"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1">Password</label>
                <input
                  required
                  type="password"
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary focus:outline-none focus:ring-2 focus:ring-gold/50"
                />
              </div>
            </>
          )}

          {error && (
            <div className="p-2.5 rounded bg-statusDanger/10 border border-statusDanger/30 text-xs text-statusDanger">
              {error}
            </div>
          )}

          <Button type="submit" disabled={busy} className="w-full">
            {busy
              ? "Please wait..."
              : mode === "login"
              ? "Sign In"
              : mode === "code"
              ? "Sign In with Access Key"
              : "Create Account"}
          </Button>
        </form>

        <div className="pt-2 border-t border-borderSubtle text-center">
          <button
            type="button"
            data-testid="toggle-temp-key"
            onClick={() => {
              setMode(mode === "code" ? "login" : "code");
              setError(null);
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-inkSecondary hover:text-gold transition-colors"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {mode === "code" ? "Back to Email Sign In" : "Have a Temporary Access Key?"}
          </button>
        </div>
      </Card>
    </div>
  );
}
