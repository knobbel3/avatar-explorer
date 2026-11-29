"use client";

import type { AvatarSize, PlinthTone, UserPreferences } from "@/lib/types";

interface SettingsPopoverProps {
  open: boolean;
  prefs: UserPreferences;
  onClose: () => void;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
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
  onClose,
  onUpdatePrefs,
}: SettingsPopoverProps) {
  if (!open) return null;

  return (
    <>
      <div className="popover-backdrop" onClick={onClose} />
      <div className="settings-popover" role="dialog" aria-label="Display settings">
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
      </div>
    </>
  );
}
