"use client";

import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import type { AvatarSize, PlinthTone, UserPreferences } from "@/lib/types";

interface SettingsPopoverProps {
  open: boolean;
  prefs: UserPreferences;
  counts: {
    bookmarks: number;
    outfits: number;
    wardrobe: number;
  };
  onClose: () => void;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onExportBackup: () => void;
  onImportBackup: (rawJson: string, mode: "merge" | "replace") => Promise<void>;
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
  counts,
  onClose,
  onUpdatePrefs,
  onExportBackup,
  onImportBackup,
}: SettingsPopoverProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [importing, setImporting] = useState(false);

  if (!open) return null;

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (
      importMode === "replace" &&
      (counts.bookmarks > 0 || counts.outfits > 0 || counts.wardrobe > 0)
    ) {
      const confirmed = window.confirm(
        "Replace mode will overwrite your current local bookmarks, outfits, and wardrobe items with this backup. Continue?"
      );
      if (!confirmed) return;
    }

    setImporting(true);
    try {
      const rawText = await file.text();
      await onImportBackup(rawText, importMode);
    } finally {
      setImporting(false);
    }
  };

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
            <span className="popover-label">Studio Data Backup (IndexedDB)</span>
            <span style={{ fontSize: "0.7rem", color: "var(--muted)" }}>
              {counts.bookmarks}P · {counts.outfits}O · {counts.wardrobe}A
            </span>
          </div>

          <div className="segmented" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <button
              type="button"
              className={importMode === "merge" ? "active" : ""}
              onClick={() => setImportMode("merge")}
              title="Keep existing data and merge imported items"
            >
              Merge on Import
            </button>
            <button
              type="button"
              className={importMode === "replace" ? "active" : ""}
              onClick={() => setImportMode("replace")}
              title="Overwrite current data with backup file"
            >
              Replace on Import
            </button>
          </div>

          <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
            <button
              type="button"
              className="pill-btn"
              style={{ flex: 1 }}
              onClick={onExportBackup}
            >
              <Download size={13} />
              <span>Export .json</span>
            </button>

            <button
              type="button"
              className="pill-btn"
              style={{ flex: 1 }}
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={13} />
              <span>{importing ? "Importing..." : "Import .json"}</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: "none" }}
            onChange={handleFileSelected}
          />
        </div>
      </div>
    </>
  );
}
