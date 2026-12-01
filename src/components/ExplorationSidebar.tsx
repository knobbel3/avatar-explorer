"use client";

import { useMemo, useState } from "react";
import { Bookmark, ChevronDown, ChevronRight, Hash, Search, Star, X } from "lucide-react";
import type { WorkspaceBranch } from "@/lib/types";

interface SidebarTagItem {
  tag: string;
  count: number;
  pinned: boolean;
}

interface ExplorationSidebarProps {
  open: boolean;
  viewMode: "empty" | "search" | "friends" | "bookmarks";
  branches: WorkspaceBranch[];
  activeUserId: number | null;
  bookmarksCount: number;
  tags: SidebarTagItem[];
  activeSingleTag: string | null;
  onOpenBookmarks: () => void;
  onSelectBookmarkTag: (tag: string) => void;
  onTogglePinTag: (tag: string) => void;
  onSelectBranch: (userId: number) => void;
  onCloseBranch: (userId: number) => void;
  onClearInactive: () => void;
}

const SIDEBAR_DEFAULT_TAG_LIMIT = 8;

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
  onTogglePinTag,
  onSelectBranch,
  onCloseBranch,
  onClearInactive,
}: ExplorationSidebarProps) {
  const [tagsExpanded, setTagsExpanded] = useState(true);
  const [tagQuery, setTagQuery] = useState("");
  const [showAllTags, setShowAllTags] = useState(false);

  const normalizedQuery = tagQuery.trim().replace(/^#+/, "").toLowerCase();

  const visibleTags = useMemo(() => {
    if (normalizedQuery) {
      return tags
        .filter((t) => t.tag.includes(normalizedQuery))
        .sort((a, b) => {
          const aStarts = a.tag.startsWith(normalizedQuery) ? 1 : 0;
          const bStarts = b.tag.startsWith(normalizedQuery) ? 1 : 0;
          return bStarts - aStarts || Number(b.pinned) - Number(a.pinned) || b.count - a.count;
        });
    }
    if (showAllTags || tags.length <= SIDEBAR_DEFAULT_TAG_LIMIT) {
      return tags;
    }

    const picked = new Set<string>();
    if (activeSingleTag && tags.some((t) => t.tag === activeSingleTag)) {
      picked.add(activeSingleTag);
    }
    for (const t of tags) {
      if (t.pinned) picked.add(t.tag);
    }
    for (const t of tags) {
      if (picked.size >= SIDEBAR_DEFAULT_TAG_LIMIT) break;
      picked.add(t.tag);
    }
    return tags.filter((t) => picked.has(t.tag));
  }, [activeSingleTag, normalizedQuery, showAllTags, tags]);

  if (!open) return null;

  const isBookmarksRootActive = viewMode === "bookmarks" && !activeSingleTag;
  const hasManyTags = tags.length > SIDEBAR_DEFAULT_TAG_LIMIT;
  const hiddenCount = Math.max(0, tags.length - visibleTags.length);

  return (
    <aside className="sidebar" aria-label="Workspace navigation">
      <div className="sidebar-pinned">
        <div
          role="button"
          tabIndex={0}
          className={`pinned-nav-row ${isBookmarksRootActive ? "active" : ""}`}
          title={
            isBookmarksRootActive
              ? "Return to exploration wall (B)"
              : viewMode === "bookmarks"
                ? "Show all bookmarks"
                : "Open Bookmarks (B)"
          }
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
          <div className="sidebar-tags-section">
            {hasManyTags && (
              <div className="sidebar-tag-search">
                <Search size={11} />
                <input
                  type="text"
                  value={tagQuery}
                  onChange={(e) => setTagQuery(e.target.value)}
                  placeholder={`Filter ${tags.length} tags...`}
                />
                {tagQuery && (
                  <button
                    type="button"
                    className="inline-filter-clear"
                    title="Clear tag filter"
                    onClick={() => setTagQuery("")}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            )}

            <div className="sidebar-tags-list">
              {visibleTags.length === 0 ? (
                <div className="sidebar-tags-empty">No matching tags</div>
              ) : (
                visibleTags.map(({ tag, count, pinned }) => {
                  const isTagActive = viewMode === "bookmarks" && activeSingleTag === tag;
                  return (
                    <div
                      key={tag}
                      role="button"
                      tabIndex={0}
                      className={`sidebar-tag-row ${isTagActive ? "active" : ""}`}
                      onClick={() => onSelectBookmarkTag(tag)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectBookmarkTag(tag);
                        }
                      }}
                    >
                      <span className="sidebar-tag-left">
                        <Hash size={12} />
                        <span>{tag}</span>
                      </span>

                      <span className="sidebar-tag-right">
                        <button
                          type="button"
                          className={`sidebar-pin-btn ${pinned ? "pinned" : ""}`}
                          title={pinned ? `Unpin #${tag}` : `Pin #${tag} to top`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onTogglePinTag(tag);
                          }}
                        >
                          <Star size={11} fill={pinned ? "currentColor" : "none"} />
                        </button>
                        <span className="sidebar-tag-count">{count}</span>
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            {!normalizedQuery && hasManyTags && (hiddenCount > 0 || showAllTags) && (
              <button
                type="button"
                className="sidebar-tags-more-btn"
                onClick={() => setShowAllTags((v) => !v)}
              >
                {showAllTags ? "Show fewer tags" : `Show all ${tags.length} tags (+${hiddenCount})`}
              </button>
            )}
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
                  : branch.status === "ready" || branch.exhausted
                    ? totalCount != null
                      ? `${totalCount} friends`
                      : "0 friends"
                    : branch.status === "error"
                      ? "Failed to load"
                      : totalCount != null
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
