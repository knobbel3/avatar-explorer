"use client";

import { Copy, ExternalLink, EyeOff, Filter, ImageOff, RotateCcw, X, Zap } from "lucide-react";
import type { AvatarUser } from "@/lib/types";

interface ContextStripProps {
  user: AvatarUser;
  loadedCount: number;
  visibleCount: number;
  filterText: string;
  hideSeen: boolean;
  hideBroken: boolean;
  seenTotal: number;
  canLoadAll: boolean;
  loadingAll: boolean;
  onFilterChange: (val: string) => void;
  onToggleHideSeen: () => void;
  onResetSeen: () => void;
  onToggleHideBroken: () => void;
  onLoadAll: () => void;
  onInspectSeed: () => void;
  onCopyText: (text: string, label: string) => void;
}

export function ContextStrip({
  user,
  loadedCount,
  visibleCount,
  filterText,
  hideSeen,
  hideBroken,
  seenTotal,
  canLoadAll,
  loadingAll,
  onFilterChange,
  onToggleHideSeen,
  onResetSeen,
  onToggleHideBroken,
  onLoadAll,
  onInspectSeed,
  onCopyText,
}: ContextStripProps) {
  const handleText = user.username ? `@${user.username}` : String(user.id);
  const totalFriends = user.friendsCount;

  return (
    <section className="context-strip">
      <div className="context-seed">
        {user.avatarUrl ? (
          <img
            className="context-avatar"
            src={user.avatarUrl}
            alt={user.displayName}
            title="Quick-Look this player"
            onClick={onInspectSeed}
          />
        ) : (
          <div className="context-avatar" onClick={onInspectSeed} />
        )}

        <div className="context-names">
          <span className="context-display">
            {user.displayName || user.username || `User ${user.id}`}
          </span>
          {user.hasVerifiedBadge && <span className="verified-pill">Verified</span>}

          <button
            type="button"
            className="copy-handle-btn"
            title="Click to copy username"
            onClick={() => onCopyText(user.username || String(user.id), handleText)}
          >
            <span>{handleText}</span>
            <Copy size={11} />
          </button>

          <span className="context-count">
            · {visibleCount !== loadedCount ? `${visibleCount} shown / ` : ""}
            {loadedCount}
            {totalFriends !== null && totalFriends !== undefined ? ` of ${totalFriends}` : ""} friends
          </span>
        </div>
      </div>

      <div className="context-tools">
        <div className="inline-filter">
          <Filter size={12} />
          <input
            type="text"
            value={filterText}
            onChange={(e) => onFilterChange(e.target.value)}
            placeholder="Filter friends..."
          />
          {filterText && (
            <button
              type="button"
              className="inline-filter-clear"
              onClick={() => onFilterChange("")}
              title="Clear filter"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <button
          type="button"
          className={`chip-btn ${hideSeen ? "active" : ""}`}
          title="Hide avatars already seen in earlier branches"
          onClick={onToggleHideSeen}
        >
          <EyeOff size={12} />
          <span>Hide Seen ({seenTotal})</span>
        </button>

        {seenTotal > 0 && (
          <button
            type="button"
            className="chip-btn"
            title="Reset seen avatar history"
            onClick={onResetSeen}
          >
            <RotateCcw size={12} />
          </button>
        )}

        <button
          type="button"
          className={`chip-btn ${hideBroken ? "active" : ""}`}
          title="Hide deleted accounts, blocked renders, and blank thumbnails"
          onClick={onToggleHideBroken}
        >
          <ImageOff size={12} />
          <span>Hide Deleted</span>
        </button>

        {canLoadAll && (
          <button
            type="button"
            className="chip-btn"
            disabled={loadingAll}
            title="Fetch full friend list (up to 200) in one batch"
            onClick={onLoadAll}
          >
            <Zap size={12} />
            <span>{loadingAll ? "Loading..." : "Load All"}</span>
          </button>
        )}

        <a
          className="chip-btn"
          href={`https://www.roblox.com/users/${user.id}/profile`}
          target="_blank"
          rel="noopener noreferrer"
          title="Open on Roblox"
        >
          <ExternalLink size={12} />
        </a>
      </div>
    </section>
  );
}
