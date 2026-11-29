"use client";

import { useEffect, useState } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, Loader2, LogOut, RefreshCw } from "lucide-react";
import type { AuthSessionResponse, AvatarUser } from "@/lib/types";

interface AccountPopoverProps {
  open: boolean;
  session: AuthSessionResponse;
  checking: boolean;
  defaultSessionOnly: boolean;
  onClose: () => void;
  onVerified: (nextSession: AuthSessionResponse, sessionOnly: boolean) => void;
  onDisconnected: (nextSession: AuthSessionResponse) => void;
  onExploreSelf: (user: AvatarUser) => void;
}

export function AccountPopover({
  open,
  session,
  checking,
  defaultSessionOnly,
  onClose,
  onVerified,
  onDisconnected,
  onExploreSelf,
}: AccountPopoverProps) {
  const [replacing, setReplacing] = useState(false);
  const [cookieInput, setCookieInput] = useState("");
  const [sessionOnly, setSessionOnly] = useState(defaultSessionOnly);
  const [submitting, setSubmitting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [inlineError, setInlineError] = useState("");

  useEffect(() => {
    if (open) {
      setReplacing(false);
      setCookieInput("");
      setSessionOnly(defaultSessionOnly);
      setInlineError("");
    }
  }, [open, defaultSessionOnly]);

  if (!open) return null;

  const isAuthenticated = session.status === "authenticated" && Boolean(session.user);
  const showForm = !isAuthenticated || replacing;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = cookieInput.trim();
    if (!trimmed) {
      setInlineError("Enter your .ROBLOSECURITY cookie.");
      return;
    }

    setSubmitting(true);
    setInlineError("");
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cookie: trimmed, sessionOnly }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<AuthSessionResponse> & {
        error?: string;
      };
      if (!res.ok || data.status !== "authenticated") {
        setInlineError(data.error || "Could not verify cookie.");
        return;
      }
      setCookieInput("");
      setReplacing(false);
      onVerified(data as AuthSessionResponse, sessionOnly);
    } catch {
      setInlineError("Network error while verifying cookie.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setInlineError("");
    try {
      const res = await fetch("/api/auth/session", { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as AuthSessionResponse;
      onDisconnected(
        res.ok
          ? data
          : { status: "none", source: null, user: null, hasEnvCookie: session.hasEnvCookie }
      );
      setReplacing(false);
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <>
      <div className="popover-backdrop" onClick={onClose} />
      <div className="account-popover" role="dialog" aria-label="Roblox account">
        {checking && !isAuthenticated && !replacing ? (
          <div className="account-checking">
            <Loader2 size={15} className="spin" />
            <span>Checking Roblox session...</span>
          </div>
        ) : !showForm && session.user ? (
          <>
            <div className="account-card">
              <div className="account-card-avatar">
                {session.user.avatarUrl && (
                  <img src={session.user.avatarUrl} alt={session.user.displayName} />
                )}
              </div>
              <div className="account-card-meta">
                <div className="account-card-name">{session.user.displayName}</div>
                <div className="account-card-handle">@{session.user.username}</div>
                <div className="account-status-pill ok">
                  <CheckCircle2 size={11} />
                  <span>{session.source === "env" ? "Connected via env" : "Signed in"}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="pill-btn primary"
              style={{ width: "100%" }}
              onClick={() => {
                const u = session.user!;
                onClose();
                onExploreSelf({
                  id: u.id,
                  username: u.username,
                  displayName: u.displayName,
                  hasVerifiedBadge: false,
                  avatarUrl: null,
                });
              }}
            >
              <span>Explore My Friends</span>
              <ArrowRight size={14} />
            </button>

            <div className="popover-divider" />

            <div className="account-footer-actions">
              <button
                type="button"
                className="pill-btn"
                style={{ flex: 1 }}
                onClick={() => {
                  setInlineError("");
                  setReplacing(true);
                }}
              >
                <RefreshCw size={13} />
                <span>Replace</span>
              </button>

              {session.source === "cookie" && (
                <button
                  type="button"
                  className="pill-btn"
                  style={{ flex: 1 }}
                  disabled={disconnecting}
                  onClick={handleDisconnect}
                >
                  <LogOut size={13} />
                  <span>{disconnecting ? "Clearing..." : "Disconnect"}</span>
                </button>
              )}
            </div>
          </>
        ) : (
          <form className="popover-section" onSubmit={handleSubmit}>
            <div className="popover-row">
              <span className="popover-label" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <KeyRound size={12} />
                <span>{replacing ? "Replace Roblox Cookie" : "Connect Roblox Account"}</span>
              </span>

              <label className="session-only-label">
                <input
                  type="checkbox"
                  checked={sessionOnly}
                  onChange={(e) => setSessionOnly(e.target.checked)}
                />
                <span>Session only</span>
              </label>
            </div>

            {session.status === "invalid" && !inlineError && (
              <div className="account-inline-error">
                <AlertCircle size={13} style={{ flexShrink: 0 }} />
                <span>{session.error || "Saved cookie expired or invalid."}</span>
              </div>
            )}

            <input
              type="password"
              className="cookie-password-input"
              value={cookieInput}
              onChange={(e) => {
                setCookieInput(e.target.value);
                if (inlineError) setInlineError("");
              }}
              placeholder=".ROBLOSECURITY cookie"
              autoComplete="off"
              spellCheck={false}
              autoFocus
            />

            {inlineError && (
              <div className="account-inline-error">
                <AlertCircle size={13} style={{ flexShrink: 0 }} />
                <span>{inlineError}</span>
              </div>
            )}

            <div className="account-footer-actions">
              {replacing ? (
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => {
                    setReplacing(false);
                    setInlineError("");
                  }}
                >
                  Cancel
                </button>
              ) : session.status === "invalid" && session.source === "cookie" ? (
                <button
                  type="button"
                  className="pill-btn"
                  disabled={disconnecting}
                  onClick={handleDisconnect}
                >
                  Clear
                </button>
              ) : null}

              <button
                type="submit"
                className="pill-btn primary"
                style={{ flex: 1 }}
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 size={13} className="spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <span>Verify & Connect</span>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}
