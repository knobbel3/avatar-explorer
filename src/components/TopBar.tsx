"use client";

import {
  Bookmark,
  Contrast,
  KeyRound,
  Moon,
  PanelLeft,
  Search,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import type { AuthSessionResponse, AvatarUser, PlinthTone, UserPreferences } from "@/lib/types";
import { AccountPopover } from "./AccountPopover";
import { SettingsPopover } from "./SettingsPopover";

interface TopBarProps {
  searchInput: string;
  bookmarksCount: number;
  bookmarksActive: boolean;
  authSession: AuthSessionResponse;
  authChecking: boolean;
  prefs: UserPreferences;
  accountOpen: boolean;
  settingsOpen: boolean;
  onSearchInputChange: (val: string) => void;
  onSubmitSearch: () => void;
  onToggleSidebar: () => void;
  onToggleBookmarks: () => void;
  onToggleAccount: () => void;
  onCloseAccount: () => void;
  onToggleSettings: () => void;
  onCloseSettings: () => void;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onAuthVerified: (session: AuthSessionResponse, sessionOnly: boolean) => void;
  onAuthDisconnected: (session: AuthSessionResponse) => void;
  onExploreSelf: (user: AvatarUser) => void;
}

const NEXT_PLINTH: Record<PlinthTone, PlinthTone> = {
  studio: "light",
  light: "dark",
  dark: "studio",
};

export function TopBar({
  searchInput,
  bookmarksCount,
  bookmarksActive,
  authSession,
  authChecking,
  prefs,
  accountOpen,
  settingsOpen,
  onSearchInputChange,
  onSubmitSearch,
  onToggleSidebar,
  onToggleBookmarks,
  onToggleAccount,
  onCloseAccount,
  onToggleSettings,
  onCloseSettings,
  onUpdatePrefs,
  onAuthVerified,
  onAuthDisconnected,
  onExploreSelf,
}: TopBarProps) {
  const isAuth = authSession.status === "authenticated" && Boolean(authSession.user);
  const isInvalid = authSession.status === "invalid";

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
        {!prefs.sidebarOpen && (
          <button
            type="button"
            className={`pill-btn ${bookmarksActive ? "active" : ""}`}
            title={bookmarksActive ? "Back to exploration wall (B)" : "Open Bookmarks (B)"}
            onClick={onToggleBookmarks}
          >
            <Bookmark
              size={14}
              color={bookmarksCount > 0 ? "var(--bookmark)" : "currentColor"}
              fill={bookmarksCount > 0 ? "var(--bookmark)" : "none"}
            />
            <span>Bookmarks</span>
            <span className="count-pill">{bookmarksCount}</span>
          </button>
        )}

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
          className={`icon-btn ${settingsOpen ? "active" : ""}`}
          title="Display settings"
          onClick={onToggleSettings}
        >
          <SlidersHorizontal size={15} />
        </button>

        <button
          type="button"
          className={`pill-btn account-btn ${accountOpen ? "active" : ""} ${isInvalid ? "invalid" : ""}`}
          title={
            isAuth
              ? `Signed in as @${authSession.user!.username}`
              : isInvalid
                ? "Roblox cookie expired or invalid"
                : "Connect Roblox account"
          }
          onClick={onToggleAccount}
        >
          {isAuth && authSession.user?.avatarUrl ? (
            <span className="account-mini-avatar-wrap">
              <img
                className="account-mini-avatar"
                src={authSession.user.avatarUrl}
                alt={authSession.user.displayName}
              />
              <span className="account-dot on" />
            </span>
          ) : (
            <>
              <span className={`account-dot ${isAuth ? "on" : isInvalid ? "error" : "off"}`} />
              {!isAuth && !isInvalid && <KeyRound size={13} />}
            </>
          )}
          <span className="account-btn-label">
            {isAuth
              ? authSession.user!.username || authSession.user!.displayName
              : isInvalid
                ? "Expired"
                : authChecking
                  ? "Checking"
                  : "Connect"}
          </span>
        </button>

        <SettingsPopover
          open={settingsOpen}
          prefs={prefs}
          onClose={onCloseSettings}
          onUpdatePrefs={onUpdatePrefs}
        />

        <AccountPopover
          open={accountOpen}
          session={authSession}
          checking={authChecking}
          defaultSessionOnly={prefs.cookieSessionOnly}
          onClose={onCloseAccount}
          onVerified={onAuthVerified}
          onDisconnected={onAuthDisconnected}
          onExploreSelf={onExploreSelf}
        />
      </div>
    </header>
  );
}
