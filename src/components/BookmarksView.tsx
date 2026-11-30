"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  CheckSquare,
  Circle,
  Copy,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  Square,
  StickyNote,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type {
  AvatarUser,
  BookmarkSort,
  BookmarkStatusFilter,
  SavedAvatar,
} from "@/lib/types";

interface BookmarksViewProps {
  allItems: SavedAvatar[];
  filteredItems: SavedAvatar[];
  allTags: Array<{ tag: string; count: number }>;
  searchQuery: string;
  sortBy: BookmarkSort;
  statusFilter: BookmarkStatusFilter;
  activeTag: string | null;
  cardSize: number;
  alwaysShowNames: boolean;
  queuedIds: Set<number>;
  refreshing: boolean;
  returnLabel: string | null;
  onReturnToBranch: () => void;
  onSearchChange: (val: string) => void;
  onSortChange: (val: BookmarkSort) => void;
  onStatusFilterChange: (val: BookmarkStatusFilter) => void;
  onTagFilterChange: (tag: string | null) => void;
  onRefreshRenders: () => void;
  onQuickLook: (user: AvatarUser) => void;
  onToggleChecked: (id: number) => void;
  onQueueBranch: (user: AvatarUser) => void;
  onJumpBranch: (user: AvatarUser) => void;
  onCopyText: (text: string, label: string) => void;
  onRemove: (id: number) => void;
  onClearAll: () => void;
  onBulkAddTag: (ids: number[], tag: string) => void;
  onBulkSetChecked: (ids: number[], checked: boolean) => void;
  onBulkQueue: (users: AvatarUser[]) => void;
  onBulkRemove: (ids: number[]) => void;
}

function toAvatarUser(item: SavedAvatar): AvatarUser {
  return {
    id: item.id,
    username: item.username,
    displayName: item.displayName,
    hasVerifiedBadge: false,
    avatarUrl: item.avatarUrl,
  };
}

export function BookmarksView({
  allItems,
  filteredItems,
  allTags,
  searchQuery,
  sortBy,
  statusFilter,
  activeTag,
  cardSize,
  alwaysShowNames,
  queuedIds,
  refreshing,
  returnLabel,
  onReturnToBranch,
  onSearchChange,
  onSortChange,
  onStatusFilterChange,
  onTagFilterChange,
  onRefreshRenders,
  onQuickLook,
  onToggleChecked,
  onQueueBranch,
  onJumpBranch,
  onCopyText,
  onRemove,
  onClearAll,
  onBulkAddTag,
  onBulkSetChecked,
  onBulkQueue,
  onBulkRemove,
}: BookmarksViewProps) {
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [bulkTagDraft, setBulkTagDraft] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  // Drop deleted IDs from selection
  useEffect(() => {
    const valid = new Set(allItems.map((i) => i.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [allItems]);

  // Auto-reset two-step Clear confirmation
  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClear]);

  const checkedCount = allItems.filter((i) => i.checked).length;
  const uncheckedCount = allItems.length - checkedCount;
  const selectedList = allItems.filter((i) => selectedIds.has(i.id));
  const selectedIdArray = selectedList.map((i) => i.id);

  const toggleSelectId = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected =
    filteredItems.length > 0 && filteredItems.every((i) => selectedIds.has(i.id));

  const handleToggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const item of filteredItems) next.delete(item.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const item of filteredItems) next.add(item.id);
        return next;
      });
    }
  };

  const handleApplyBulkTag = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = bulkTagDraft.trim();
    if (!clean || selectedIdArray.length === 0) return;
    onBulkAddTag(selectedIdArray, clean);
    setBulkTagDraft("");
  };

  const handleCopyVisible = () => {
    const target = selectMode && selectedList.length > 0 ? selectedList : filteredItems;
    if (target.length === 0) return;
    const lines = target.map((u) => u.username || String(u.id)).join("\n");
    onCopyText(lines, `${target.length} username${target.length === 1 ? "" : "s"}`);
  };

  return (
    <div className="bookmarks-view">
      <section className="bookmarks-toolbar">
        <div className="bookmarks-toolbar-top">
          <div className="bookmarks-title-group">
            {returnLabel && (
              <button
                type="button"
                className="chip-btn"
                title={`Return to ${returnLabel}`}
                onClick={onReturnToBranch}
              >
                <ArrowLeft size={12} />
                <span>{returnLabel}</span>
              </button>
            )}
            <h2 className="bookmarks-heading">Bookmarks</h2>
            <span className="context-count">
              {filteredItems.length !== allItems.length
                ? `${filteredItems.length} of ${allItems.length}`
                : `${allItems.length} player${allItems.length === 1 ? "" : "s"}`}
            </span>
          </div>

          <div className="bookmarks-controls">
            <div className="inline-filter bookmarks-search">
              <Filter size={12} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search name, @handle, tag, note..."
              />
              {searchQuery && (
                <button
                  type="button"
                  className="inline-filter-clear"
                  onClick={() => onSearchChange("")}
                  title="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <select
              className="bookmarks-sort"
              aria-label="Sort bookmarks"
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as BookmarkSort)}
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="unchecked">To check first</option>
              <option value="az">Name A–Z</option>
            </select>

            <button
              type="button"
              className="chip-btn"
              disabled={allItems.length === 0 || refreshing}
              title="Re-fetch fresh avatar renders for all bookmarked players"
              onClick={onRefreshRenders}
            >
              {refreshing ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
              <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
            </button>

            <button
              type="button"
              className={`chip-btn ${selectMode ? "active" : ""}`}
              disabled={allItems.length === 0}
              title="Toggle bulk multi-select mode"
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedIds(new Set());
              }}
            >
              <CheckSquare size={12} />
              <span>{selectMode ? "Done" : "Select"}</span>
            </button>

            <button
              type="button"
              className="chip-btn"
              disabled={filteredItems.length === 0}
              title="Copy visible usernames (one per line)"
              onClick={handleCopyVisible}
            >
              <Copy size={12} />
              <span>Copy All</span>
            </button>

            {allItems.length > 0 && (
              <button
                type="button"
                className={`chip-btn ${confirmClear ? "danger" : ""}`}
                title={confirmClear ? "Click again to permanently clear all bookmarks" : "Clear all bookmarks"}
                onClick={() => {
                  if (confirmClear) {
                    setConfirmClear(false);
                    setSelectMode(false);
                    setSelectedIds(new Set());
                    onClearAll();
                  } else {
                    setConfirmClear(true);
                  }
                }}
              >
                <Trash2 size={12} />
                <span>{confirmClear ? "Confirm Clear?" : "Clear"}</span>
              </button>
            )}
          </div>
        </div>

        {allItems.length > 0 && (
          <div className="bookmarks-filter-row">
            <div className="status-pills">
              <button
                type="button"
                className={`chip-btn ${statusFilter === "all" ? "active" : ""}`}
                onClick={() => onStatusFilterChange("all")}
              >
                All ({allItems.length})
              </button>
              <button
                type="button"
                className={`chip-btn ${statusFilter === "unchecked" ? "active" : ""}`}
                onClick={() => onStatusFilterChange("unchecked")}
              >
                To Check ({uncheckedCount})
              </button>
              <button
                type="button"
                className={`chip-btn ${statusFilter === "checked" ? "active" : ""}`}
                onClick={() => onStatusFilterChange("checked")}
              >
                Checked ({checkedCount})
              </button>
            </div>

            {allTags.length > 0 && (
              <div className="tag-filter-strip">
                <Tag size={12} color="var(--muted)" style={{ flexShrink: 0 }} />
                {allTags.map(({ tag, count }) => (
                  <button
                    key={tag}
                    type="button"
                    className={`tag-pill ${activeTag === tag ? "active" : ""}`}
                    onClick={() => onTagFilterChange(activeTag === tag ? null : tag)}
                  >
                    <span>#{tag}</span>
                    <span className="tag-pill-count">{count}</span>
                  </button>
                ))}
                {activeTag && (
                  <button
                    type="button"
                    className="tag-pill clear"
                    onClick={() => onTagFilterChange(null)}
                  >
                    <X size={11} />
                    <span>Clear tag</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {selectMode && (
        <section className="bulk-bar">
          <div className="bulk-bar-left">
            <button
              type="button"
              className="chip-btn"
              onClick={handleToggleSelectAllVisible}
            >
              {allVisibleSelected ? <CheckSquare size={12} /> : <Square size={12} />}
              <span>{allVisibleSelected ? "Deselect visible" : "Select visible"}</span>
            </button>
            <span className="context-count">{selectedIdArray.length} selected</span>
          </div>

          <div className="bulk-bar-actions">
            <form className="bulk-tag-form" onSubmit={handleApplyBulkTag}>
              <input
                type="text"
                value={bulkTagDraft}
                onChange={(e) => setBulkTagDraft(e.target.value)}
                placeholder="Add tag to selected..."
                disabled={selectedIdArray.length === 0}
              />
              <button
                type="submit"
                className="chip-btn"
                disabled={selectedIdArray.length === 0 || !bulkTagDraft.trim()}
              >
                <Tag size={12} />
                <span>Tag</span>
              </button>
            </form>

            <button
              type="button"
              className="chip-btn"
              disabled={selectedIdArray.length === 0}
              onClick={() => onBulkSetChecked(selectedIdArray, true)}
            >
              <CheckCircle2 size={12} />
              <span>Mark Checked</span>
            </button>

            <button
              type="button"
              className="chip-btn"
              disabled={selectedIdArray.length === 0}
              onClick={() => onBulkSetChecked(selectedIdArray, false)}
            >
              <Circle size={12} />
              <span>Uncheck</span>
            </button>

            <button
              type="button"
              className="chip-btn"
              disabled={selectedList.length === 0}
              onClick={() => onBulkQueue(selectedList.map(toAvatarUser))}
            >
              <Plus size={12} />
              <span>Queue Friends</span>
            </button>

            <button
              type="button"
              className="chip-btn"
              disabled={selectedList.length === 0}
              onClick={handleCopyVisible}
            >
              <Copy size={12} />
              <span>Copy @</span>
            </button>

            <button
              type="button"
              className="chip-btn danger"
              disabled={selectedIdArray.length === 0}
              onClick={() => {
                onBulkRemove(selectedIdArray);
                setSelectedIds(new Set());
              }}
            >
              <Trash2 size={12} />
              <span>Remove</span>
            </button>
          </div>
        </section>
      )}

      {allItems.length === 0 ? (
        <section className="hero-empty">
          <h2>No Bookmarked Players Yet</h2>
          <p>
            Click the bookmark icon on any avatar card or inside Quick-Look while exploring friend
            lists. Your bookmarked players will appear here with tags, notes, and in-game triage.
          </p>
          {returnLabel && (
            <button type="button" className="pill-btn primary" onClick={onReturnToBranch}>
              <ArrowLeft size={14} />
              <span>Return to {returnLabel}</span>
            </button>
          )}
        </section>
      ) : filteredItems.length === 0 ? (
        <section className="hero-empty">
          <h2>No Matching Bookmarks</h2>
          <p>No bookmarked players match your current search, status, or tag filters.</p>
          <button
            type="button"
            className="pill-btn"
            onClick={() => {
              onSearchChange("");
              onStatusFilterChange("all");
              onTagFilterChange(null);
            }}
          >
            Reset Filters
          </button>
        </section>
      ) : (
        <section
          className="avatar-wall"
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(${cardSize}px, 1fr))`,
          }}
        >
          {filteredItems.map((item) => {
            const userObj = toAvatarUser(item);
            const display = item.displayName || item.username || `User ${item.id}`;
            const handle = item.username ? `@${item.username}` : `#${item.id}`;
            const isSelected = selectedIds.has(item.id);
            const isQueued = queuedIds.has(item.id);
            const tags = item.tags || [];
            const hasFooter = alwaysShowNames || tags.length > 0 || Boolean(item.note);

            return (
              <article
                key={item.id}
                className={`wall-card${item.checked ? " bookmark-checked" : ""}${isSelected ? " bookmark-selected" : ""}`}
              >
                <div
                  className="wall-plinth"
                  onClick={() => {
                    if (selectMode) toggleSelectId(item.id);
                    else onQuickLook(userObj);
                  }}
                  onMouseDown={(e) => {
                    if (e.button === 1) e.preventDefault();
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onQueueBranch(userObj);
                    }
                  }}
                >
                  {item.avatarUrl ? (
                    <img src={item.avatarUrl} alt={display} loading="eager" decoding="async" />
                  ) : (
                    <div className="wall-placeholder">No render</div>
                  )}

                  {selectMode ? (
                    <button
                      type="button"
                      className={`select-badge${isSelected ? " selected" : ""}`}
                      title={isSelected ? "Deselect" : "Select"}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelectId(item.id);
                      }}
                    >
                      {isSelected && <Check size={13} />}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`check-fab${item.checked ? " checked" : ""}`}
                      title={item.checked ? "Checked in-game (click to uncheck)" : "Mark as checked in-game"}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleChecked(item.id);
                      }}
                    >
                      <Check size={13} />
                      <span>{item.checked ? "Checked" : "Check"}</span>
                    </button>
                  )}

                  {!selectMode && (
                    <button
                      type="button"
                      className="save-fab"
                      title="Remove bookmark"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemove(item.id);
                      }}
                    >
                      <X size={13} />
                    </button>
                  )}

                  {!selectMode && (
                    <div className="wall-scrim">
                      {!alwaysShowNames && (
                        <div className="scrim-names">
                          <div className="scrim-display">{display}</div>
                          <div className="scrim-handle">{handle}</div>
                        </div>
                      )}

                      <div className="scrim-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className={`scrim-btn queue-btn${isQueued ? " queued" : ""}`}
                          title={isQueued ? "Already in sidebar queue" : "Queue friends into sidebar"}
                          onClick={() => onQueueBranch(userObj)}
                        >
                          {isQueued ? <Check size={13} /> : <Plus size={13} />}
                          <span className="scrim-btn-label">{isQueued ? "Queued" : "Queue"}</span>
                        </button>

                        <button
                          type="button"
                          className="scrim-btn accent friends-btn"
                          title="Explore their friends now"
                          onClick={() => onJumpBranch(userObj)}
                        >
                          <span className="scrim-btn-label">Friends</span>
                          <ArrowRight size={13} />
                        </button>

                        <button
                          type="button"
                          className="scrim-btn icon-only"
                          title={`Copy ${item.username || item.id}`}
                          onClick={() => onCopyText(item.username || String(item.id), handle)}
                        >
                          <Copy size={12} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {hasFooter && (
                  <div className="bookmark-card-footer">
                    {alwaysShowNames && (
                      <div style={{ minWidth: 0 }}>
                        <div className="scrim-display" style={{ color: "var(--text)" }}>
                          {display}
                        </div>
                        <div className="scrim-handle" style={{ color: "var(--muted)" }}>
                          {handle}
                        </div>
                      </div>
                    )}

                    {tags.length > 0 && (
                      <div className="bookmark-card-tags">
                        {tags.map((t) => (
                          <button
                            key={t}
                            type="button"
                            className={`mini-tag ${activeTag === t ? "active" : ""}`}
                            onClick={() => onTagFilterChange(activeTag === t ? null : t)}
                          >
                            #{t}
                          </button>
                        ))}
                      </div>
                    )}

                    {item.note && (
                      <div className="bookmark-card-note" title={item.note}>
                        <StickyNote size={11} style={{ flexShrink: 0 }} />
                        <span>{item.note}</span>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
