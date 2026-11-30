"use client";

import { useState } from "react";
import { Bookmark, ChevronDown, ChevronRight, Hash, X } from "lucide-react";
import type { WorkspaceBranch } from "@/lib/types";

interface ExplorationSidebarProps {
  open: boolean;
  viewMode: "empty" | "search" | "friends" | "bookmarks";
  branches: WorkspaceBranch[];
  activeUserId: number | null;
  bookmarksCount: number;
  tags: Array<{ tag: string; count: number }>;
  activeSingleTag: string | null;
  onOpenBookmarks: () => void;
  onSelectBookmarkTag: (tag: string) => void;
  onSelectBranch: (userId: number) => void;
  onCloseBranch: (userId: number) => void;
  onClearInactive: () => void;
}

export function ExplorationSidebar({
  open,
  viewMode,
  branches,
  activeUserId,
  bookmarksCount,
  tags,
  activeSingleTag,
  onOpenBookmarks,
  onSelectBookmarkTag,
  onSelectBranch,
  onCloseBranch,
  onClearInactive,
}: ExplorationSidebarProps) {
  const [tagsExpanded, setTagsExpanded] = useState(true);

  if (!open) return null;

  const isBookmarksRootActive = viewMode === "bookmarks" && !activeSingleTag;

  return (
    <aside className="sidebar" aria-label="Workspace navigation">
      <div className="sidebar-pinned">
        <div
          role="button"
          tabIndex={0}
          className={`pinned-nav-row ${isBookmarksRootActive ? "active" : ""}`}
          title="Open Bookmarks (B)"
          onClick={onOpenBookmarks}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onOpenBookmarks();
            }
          }}
        >
          <span className="pinned-nav-left">
            <Bookmark
              size={15}
              color={bookmarksCount > 0 ? "var(--bookmark)" : "currentColor"}
              fill={bookmarksCount > 0 ? "var(--bookmark)" : "none"}
            />
            <span>Bookmarks</span>
          </span>

          <span className="pinned-nav-right">
            <span className="count-pill">{bookmarksCount}</span>
            {tags.length > 0 && (
              <button
                type="button"
                className="pinned-chevron-btn"
                title={tagsExpanded ? "Collapse tags" : "Expand tags"}
                onClick={(e) => {
                  e.stopPropagation();
                  setTagsExpanded((v) => !v);
                }}
              >
                {tagsExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
            )}
          </span>
        </div>

        {tags.length > 0 && tagsExpanded && (
          <div className="sidebar-tags-list">
            {tags.map(({ tag, count }) => {
              const isTagActive = viewMode === "bookmarks" && activeSingleTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  className={`sidebar-tag-row ${isTagActive ? "active" : ""}`}
                  onClick={() => onSelectBookmarkTag(tag)}
                >
                  <span className="sidebar-tag-left">
                    <Hash size={12} />
                    <span>{tag}</span>
                  </span>
                  <span className="sidebar-tag-count">{count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="sidebar-header">
        <span className="sidebar-title">Branches & Queue ({branches.length})</span>
        {branches.length > 1 && (
          <button type="button" className="sidebar-clear-btn" onClick={onClearInactive}>
            Clear others
          </button>
        )}
      </div>

      <div className="sidebar-list">
        {branches.length === 0 ? (
          <div className="sidebar-empty">
            Middle-click or click <strong>+</strong> on any avatar card to queue their friend list
            here while keeping your spot.
          </div>
        ) : (
          branches.map((branch) => {
            const isActive = viewMode === "friends" && branch.user.id === activeUserId;
            const loadedCount = branch.friends.length;
            const totalCount = branch.user.friendsCount;
            const countLabel =
              loadedCount > 0
                ? totalCount
                  ? `${loadedCount}/${totalCount}`
                  : `${loadedCount} loaded`
                : branch.status === "prefetching" || branch.status === "loading"
                  ? "Preloading..."
                  : totalCount
                    ? `${totalCount} friends`
                    : "Queued";

            return (
              <div
                key={branch.user.id}
                role="button"
                tabIndex={0}
                className={`branch-row ${isActive ? "active" : ""}`}
                onClick={() => onSelectBranch(branch.user.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectBranch(branch.user.id);
                  }
                }}
              >
                <div className="branch-avatar-wrap">
                  {branch.user.avatarUrl && (
                    <img src={branch.user.avatarUrl} alt={branch.user.displayName} />
                  )}
                  {(branch.status === "ready" ||
                    branch.status === "prefetching" ||
                    branch.status === "loading") && (
                    <span
                      className={`branch-status-dot ${branch.status === "ready" ? "ready" : "prefetching"}`}
                      title={branch.status === "ready" ? "Preloaded & ready" : "Loading in background"}
                    />
                  )}
                </div>

                <div className="branch-meta">
                  <div className="branch-name">
                    {branch.user.displayName || branch.user.username || `User ${branch.user.id}`}
                  </div>
                  <div className="branch-sub">
                    {countLabel}
                    {branch.viaUsername ? ` · via @${branch.viaUsername}` : ""}
                  </div>
                </div>

                <button
                  type="button"
                  className="branch-close"
                  title="Close branch"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseBranch(branch.user.id);
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
