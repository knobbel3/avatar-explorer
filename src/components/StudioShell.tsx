"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bookmark,
  Compass,
  Contrast,
  KeyRound,
  LayoutGrid,
  Moon,
  Package,
  PanelLeft,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
} from "lucide-react";
import type { PlinthTone } from "@/lib/types";
import { getReadyWorkspaces, type WorkspaceIconKey } from "@/lib/workspaces";
import { AccountPopover } from "./AccountPopover";
import { SettingsPopover } from "./SettingsPopover";
import { useStudio } from "./StudioProvider";
import { ToastHost } from "./ToastHost";

const NEXT_PLINTH: Record<PlinthTone, PlinthTone> = {
  studio: "light",
  light: "dark",
  dark: "studio",
};

function WorkspaceNavIcon({ icon }: { icon: WorkspaceIconKey }) {
  if (icon === "bookmark") return <Bookmark size={14} />;
  if (icon === "sparkles") return <Sparkles size={14} />;
  if (icon === "package") return <Package size={14} />;
  return <Compass size={14} />;
}

export function StudioShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    prefs,
    updatePrefs,
    authSession,
    authChecking,
    handleAuthVerified,
    handleAuthDisconnected,
    accountOpen,
    setAccountOpen,
    settingsOpen,
    setSettingsOpen,
    savedMap,
    outfitsMap,
    wardrobeMap,
    explorerBindings,
    toasts,
    dismissToast,
    exportBackupJson,
    importBackupJson,
  } = useStudio();

  const readyWorkspaces = getReadyWorkspaces();
  const isHub = pathname === "/";
  const isExplorer = pathname.startsWith("/explorer");
  const isAuth = authSession.status === "authenticated" && Boolean(authSession.user);
  const isInvalid = authSession.status === "invalid";
  const bookmarksCount = savedMap.size;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          {isExplorer && explorerBindings && (
            <button
              type="button"
              className={`icon-btn ${prefs.sidebarOpen ? "active" : ""}`}
              title="Toggle Exploration Sidebar ([)"
              onClick={explorerBindings.onToggleSidebar}
            >
              <PanelLeft size={16} />
            </button>
          )}

          <Link
            href="/"
            className={`studio-brand ${isHub ? "on-hub" : ""}`}
            title={isHub ? "Avatar Studio" : "Back to Workspace Menu"}
          >
            <span className="studio-brand-mark">
              <LayoutGrid size={14} />
            </span>
            <span className="studio-brand-text">Avatar Studio</span>
          </Link>

          {!isHub && readyWorkspaces.length > 0 && (
            <nav className="workspace-switcher" aria-label="Workspaces">
              {readyWorkspaces.map((ws) => {
                const active = pathname === ws.href || pathname.startsWith(`${ws.href}/`);
                return (
                  <Link
                    key={ws.id}
                    href={ws.href}
                    className={`workspace-tab ${active ? "active" : ""}`}
                  >
                    <WorkspaceNavIcon icon={ws.icon} />
                    <span>{ws.shortTitle}</span>
                  </Link>
                );
              })}
            </nav>
          )}
        </div>

        {isExplorer && explorerBindings ? (
          <form
            className="omnibox"
            onSubmit={(e) => {
              e.preventDefault();
              explorerBindings.onSubmitSearch();
            }}
          >
            <Search size={15} className="omnibox-icon" />
            <input
              type="text"
              value={explorerBindings.searchInput}
              onChange={(e) => explorerBindings.onSearchInputChange(e.target.value)}
              placeholder="Search username, User ID, or paste roblox.com/users/..."
              autoComplete="off"
            />
            <button type="submit" className="omnibox-submit">
              Explore
            </button>
          </form>
        ) : (
          <div className="topbar-spacer" />
        )}

        <div className="topbar-right">
          {isExplorer && explorerBindings && !prefs.sidebarOpen && (
            <button
              type="button"
              className={`pill-btn ${explorerBindings.bookmarksActive ? "active" : ""}`}
              title={
                explorerBindings.bookmarksActive
                  ? "Back to exploration wall (B)"
                  : "Open Bookmarks (B)"
              }
              onClick={explorerBindings.onToggleBookmarks}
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

          {!isHub && (
            <button
              type="button"
              className="icon-btn"
              title={`Card backdrop: ${prefs.plinth} (click to cycle contrast for dark/light outfits)`}
              onClick={() => updatePrefs({ plinth: NEXT_PLINTH[prefs.plinth] })}
            >
              <Contrast size={15} />
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            title="Switch Dark / Light theme"
            onClick={() => updatePrefs({ theme: prefs.theme === "dark" ? "light" : "dark" })}
          >
            {prefs.theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <button
            type="button"
            className={`icon-btn ${settingsOpen ? "active" : ""}`}
            title="Studio settings & backup"
            onClick={() => {
              setAccountOpen(false);
              setSettingsOpen((v) => !v);
            }}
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
            onClick={() => {
              setSettingsOpen(false);
              setAccountOpen((v) => !v);
            }}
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
            counts={{
              bookmarks: savedMap.size,
              outfits: outfitsMap.size,
              wardrobe: wardrobeMap.size,
            }}
            onClose={() => setSettingsOpen(false)}
            onUpdatePrefs={updatePrefs}
            onExportBackup={exportBackupJson}
            onImportBackup={importBackupJson}
          />

          <AccountPopover
            open={accountOpen}
            session={authSession}
            checking={authChecking}
            defaultSessionOnly={prefs.cookieSessionOnly}
            onClose={() => setAccountOpen(false)}
            onVerified={handleAuthVerified}
            onDisconnected={handleAuthDisconnected}
            onExploreSelf={(user) => {
              if (isExplorer && explorerBindings) {
                explorerBindings.onExploreSelf(user);
              } else {
                router.push(`/explorer?user=${user.id}`);
              }
            }}
          />
        </div>
      </header>

      {children}

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
