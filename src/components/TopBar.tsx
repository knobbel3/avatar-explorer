"use client";

import { Contrast, Heart, Moon, PanelLeft, Search, SlidersHorizontal, Sun } from "lucide-react";
import type { PlinthTone, UserPreferences } from "@/lib/types";
import { SettingsPopover } from "./SettingsPopover";

interface TopBarProps {
  searchInput: string;
  savedCount: number;
  cookieActive: boolean;
  cookie: string;
  hasEnvCookie: boolean;
  prefs: UserPreferences;
  settingsOpen: boolean;
  onSearchInputChange: (val: string) => void;
  onSubmitSearch: () => void;
  onToggleSidebar: () => void;
  onOpenSaved: () => void;
  onToggleSettings: () => void;
  onCloseSettings: () => void;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onSaveCookie: (cookie: string, sessionOnly: boolean) => void;
  onClearCookie: () => void;
}

const NEXT_PLINTH: Record<PlinthTone, PlinthTone> = {
  studio: "light",
  light: "dark",
  dark: "studio",
};

export function TopBar({
  searchInput,
  savedCount,
  cookieActive,
  cookie,
  hasEnvCookie,
  prefs,
  settingsOpen,
  onSearchInputChange,
  onSubmitSearch,
  onToggleSidebar,
  onOpenSaved,
  onToggleSettings,
  onCloseSettings,
  onUpdatePrefs,
  onSaveCookie,
  onClearCookie,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className={`icon-btn ${prefs.sidebarOpen ? "active" : ""}`}
          title="Toggle Exploration Sidebar ([)"
          onClick={onToggleSidebar}
        >
          <PanelLeft size={16} />
        </button>
      </div>

      <form
        className="omnibox"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmitSearch();
        }}
      >
        <Search size={15} className="omnibox-icon" />
        <input
          type="text"
          value={searchInput}
          onChange={(e) => onSearchInputChange(e.target.value)}
          placeholder="Search username, User ID, or paste roblox.com/users/..."
          autoComplete="off"
        />
        <button type="submit" className="omnibox-submit">
          Explore
        </button>
      </form>

      <div className="topbar-right">
        <button
          type="button"
          className="pill-btn"
          title="Open Saved Avatars"
          onClick={onOpenSaved}
        >
          <Heart size={14} color={savedCount > 0 ? "var(--heart)" : "currentColor"} fill={savedCount > 0 ? "var(--heart)" : "none"} />
          <span>Saved</span>
          <span className="count-pill">{savedCount}</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          title={`Card backdrop: ${prefs.plinth} (click to cycle contrast for dark/light outfits)`}
          onClick={() => onUpdatePrefs({ plinth: NEXT_PLINTH[prefs.plinth] })}
        >
          <Contrast size={15} />
        </button>

        <button
          type="button"
          className="icon-btn"
          title="Switch Dark / Light theme"
          onClick={() => onUpdatePrefs({ theme: prefs.theme === "dark" ? "light" : "dark" })}
        >
          {prefs.theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
        </button>

        <button
          type="button"
          className={`pill-btn ${settingsOpen ? "active" : ""}`}
          title="Resolution, density & Roblox cookie"
          onClick={onToggleSettings}
        >
          <span className={`cookie-dot ${cookieActive ? "on" : ""}`} />
          <SlidersHorizontal size={14} />
        </button>

        <SettingsPopover
          open={settingsOpen}
          prefs={prefs}
          cookie={cookie}
          hasEnvCookie={hasEnvCookie}
          onClose={onCloseSettings}
          onUpdatePrefs={onUpdatePrefs}
          onSaveCookie={onSaveCookie}
          onClearCookie={onClearCookie}
        />
      </div>
    </header>
  );
}
