"use client";

import { useEffect, useState } from "react";
import type { AvatarSize, PlinthTone, UserPreferences } from "@/lib/types";

interface SettingsPopoverProps {
  open: boolean;
  prefs: UserPreferences;
  cookie: string;
  hasEnvCookie: boolean;
  onClose: () => void;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onSaveCookie: (cookie: string, sessionOnly: boolean) => void;
  onClearCookie: () => void;
}

const SIZE_OPTIONS: Array<{ value: AvatarSize; label: string }> = [
  { value: "352x352", label: "352" },
  { value: "420x420", label: "420" },
  { value: "720x720", label: "720 HD" },
  { value: "150x150", label: "Head" },
];

const PLINTH_OPTIONS: Array<{ value: PlinthTone; label: string }> = [
  { value: "studio", label: "Studio" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function SettingsPopover({
  open,
  prefs,
  cookie,
  hasEnvCookie,
  onClose,
  onUpdatePrefs,
  onSaveCookie,
  onClearCookie,
}: SettingsPopoverProps) {
  const [cookieDraft, setCookieDraft] = useState(cookie);
  const [sessionOnly, setSessionOnly] = useState(prefs.cookieSessionOnly);

  useEffect(() => {
    if (open) {
      setCookieDraft(cookie);
      setSessionOnly(prefs.cookieSessionOnly);
    }
  }, [open, cookie, prefs.cookieSessionOnly]);

  if (!open) return null;

  return (
    <>
      <div className="popover-backdrop" onClick={onClose} />
      <div className="settings-popover" role="dialog" aria-label="Studio settings">
        <div className="popover-section">
          <span className="popover-label">Avatar Resolution</span>
          <div className="segmented">
            {SIZE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={prefs.thumbSize === opt.value ? "active" : ""}
                onClick={() => onUpdatePrefs({ thumbSize: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="popover-section">
          <span className="popover-label">Card Plinth Contrast</span>
          <div className="segmented three">
            {PLINTH_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={prefs.plinth === opt.value ? "active" : ""}
                onClick={() => onUpdatePrefs({ plinth: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="popover-row">
          <span>Card Width ({prefs.cardSize}px)</span>
          <input
            type="range"
            min={140}
            max={290}
            value={prefs.cardSize}
            onChange={(e) => onUpdatePrefs({ cardSize: Number(e.target.value) })}
          />
        </div>

        <label className="popover-row" style={{ cursor: "pointer" }}>
          <span>Always show names below cards</span>
          <input
            type="checkbox"
            checked={prefs.alwaysShowNames}
            onChange={(e) => onUpdatePrefs({ alwaysShowNames: e.target.checked })}
          />
        </label>

        <div className="popover-divider" />

        <div className="popover-section">
          <div className="popover-row">
            <span className="popover-label">
              Roblox Cookie {hasEnvCookie ? "(Env Active)" : ""}
            </span>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "0.74rem", color: "var(--muted)", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={sessionOnly}
                onChange={(e) => setSessionOnly(e.target.checked)}
              />
              Session only
            </label>
          </div>

          <textarea
            className="cookie-textarea"
            rows={3}
            value={cookieDraft}
            onChange={(e) => setCookieDraft(e.target.value)}
            placeholder="Paste .ROBLOSECURITY for friends.roblox.com (sent only to 127.0.0.1)"
          />

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
            <button
              type="button"
              className="pill-btn"
              onClick={() => {
                setCookieDraft("");
                onClearCookie();
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="pill-btn primary"
              onClick={() => onSaveCookie(cookieDraft.trim(), sessionOnly)}
            >
              Save Cookie
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
