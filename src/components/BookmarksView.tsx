"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckSquare,
  Copy,
  Filter,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Square,
  StickyNote,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { AvatarUser, BookmarkSort, SavedAvatar } from "@/lib/types";

interface BookmarksViewProps {
  allItems: SavedAvatar[];
  filteredItems: SavedAvatar[];
  allTags: Array<{ tag: string; count: number }>;
  searchQuery: string;
  sortBy: BookmarkSort;
  includeTags: string[];
  excludeTags: string[];
  untaggedOnly: boolean;
  cardSize: number;
  alwaysShowNames: boolean;
  queuedIds: Set<number>;
  refreshing: boolean;
  onSearchChange: (val: string) => void;
  onSortChange: (val: BookmarkSort) => void;
  onCycleTagFilter: (tag: string, forceExclude?: boolean) => void;
  onToggleUntaggedOnly: () => void;
  onClearTagFilters: () => void;
  onRenameTagGlobally: (oldTag: string, newTag: string) => void;
  onDeleteTagGlobally: (tag: string) => void;
  onToggleItemTag: (id: number, tag: string) => void;
  onRefreshRenders: () => void;
  onQuickLook: (user: AvatarUser) => void;
  onQueueBranch: (user: AvatarUser) => void;
  onJumpBranch: (user: AvatarUser) => void;
  onCopyText: (text: string, label: string) => void;
  onRemove: (id: number) => void;
  onClearAll: () => void;
  onBulkAddTag: (ids: number[], tag: string) => void;
  onBulkRemoveTag: (ids: number[], tag: string) => void;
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
  includeTags,
  excludeTags,
  untaggedOnly,
  cardSize,
  alwaysShowNames,
  queuedIds,
  refreshing,
  onSearchChange,
  onSortChange,
  onCycleTagFilter,
  onToggleUntaggedOnly,
  onClearTagFilters,
  onRenameTagGlobally,
  onDeleteTagGlobally,
  onToggleItemTag,
  onRefreshRenders,
  onQuickLook,
  onQueueBranch,
  onJumpBranch,
  onCopyText,
  onRemove,
  onClearAll,
  onBulkAddTag,
  onBulkRemoveTag,
  onBulkQueue,
  onBulkRemove,
}: BookmarksViewProps) {
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [bulkTagDraft, setBulkTagDraft] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  // Tag Manager popover state
  const [manageTagsOpen, setManageTagsOpen] = useState(false);
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // Inline card Quick-Tag popover state
  const [quickTagCardId, setQuickTagCardId] = useState<number | null>(null);
  const [cardTagDraft, setCardTagDraft] = useState("");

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

  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClear]);

  useEffect(() => {
    if (allTags.length === 0) setManageTagsOpen(false);
  }, [allTags.length]);

  const untaggedCount = allItems.filter((i) => !i.tags || i.tags.length === 0).length;
  const selectedList = allItems.filter((i) => selectedIds.has(i.id));
  const selectedIdArray = selectedList.map((i) => i.id);
  const hasAnyTagFilter = includeTags.length > 0 || excludeTags.length > 0 || untaggedOnly;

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

  const handleCommitRename = (oldTag: string) => {
    const trimmed = renameDraft.trim().replace(/^#+/, "").toLowerCase();
    if (trimmed && trimmed !== oldTag) {
      onRenameTagGlobally(oldTag, trimmed);
    }
    setEditingTag(null);
    setRenameDraft("");
  };

  const handleAddCardTag = (e: React.FormEvent, itemId: number) => {
    e.preventDefault();
    const clean = cardTagDraft.trim().replace(/^#+/, "").toLowerCase();
    if (!clean) return;
    const item = allItems.find((i) => i.id === itemId);
    if (!item?.tags?.includes(clean)) {
      onToggleItemTag(itemId, clean);
    }
    setCardTagDraft("");
  };

  return (
    <div className="bookmarks-view view-fade-in">
      {quickTagCardId !== null && (
        <div
          className="popover-backdrop"
          onClick={() => {
            setQuickTagCardId(null);
            setCardTagDraft("");
          }}
        />
      )}

      <section className="bookmarks-toolbar">
        <div className="bookmarks-toolbar-top">
          <div className="bookmarks-title-group">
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
                setQuickTagCardId(null);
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
                title={
                  confirmClear
                    ? "Click again to permanently clear all bookmarks"
                    : "Clear all bookmarks"
                }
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

        {allItems.length > 0 && allTags.length > 0 && (
          <div className="bookmarks-filter-row">
            <div className="tag-filter-strip">
              <Tag size={12} color="var(--muted)" style={{ flexShrink: 0 }} />
              <button
                type="button"
                className={`tag-pill ${!hasAnyTagFilter ? "active" : ""}`}
                onClick={onClearTagFilters}
              >
                <span>All</span>
                <span className="tag-pill-count">{allItems.length}</span>
              </button>

              {allTags.map(({ tag, count }) => {
                const isInc = includeTags.includes(tag);
                const isExc = excludeTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    className={`tag-pill ${isInc ? "active" : ""} ${isExc ? "excluded" : ""}`}
                    title="Click to include · Click again or right-click to exclude"
                    onClick={() => onCycleTagFilter(tag, false)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onCycleTagFilter(tag, true);
                    }}
                  >
                    <span>
                      {isExc ? "−" : isInc ? "+" : "#"}
                      {tag}
                    </span>
                    <span className="tag-pill-count">{count}</span>
                  </button>
                );
              })}

              {untaggedCount > 0 && (
                <button
                  type="button"
                  className={`tag-pill ${untaggedOnly ? "active" : ""}`}
                  onClick={onToggleUntaggedOnly}
                >
                  <span>Untagged</span>
                  <span className="tag-pill-count">{untaggedCount}</span>
                </button>
              )}

              {hasAnyTagFilter && (
                <button type="button" className="tag-pill clear" onClick={onClearTagFilters}>
                  <X size={11} />
                  <span>Reset</span>
                </button>
              )}
            </div>

            <div className="tag-manager-anchor">
              <button
                type="button"
                className={`chip-btn ${manageTagsOpen ? "active" : ""}`}
                title="Rename, merge, or delete tags globally"
                onClick={() => {
                  setManageTagsOpen((v) => !v);
                  setEditingTag(null);
                }}
              >
                <Settings2 size={12} />
                <span>Manage Tags</span>
              </button>

              {manageTagsOpen && (
                <>
                  <div className="popover-backdrop" onClick={() => setManageTagsOpen(false)} />
                  <div className="tag-manager-popover" role="dialog" aria-label="Manage tags">
                    <div className="popover-row">
                      <span className="popover-label">Manage Tags ({allTags.length})</span>
                      <button
                        type="button"
                        className="sidebar-clear-btn"
                        onClick={() => setManageTagsOpen(false)}
                      >
                        Done
                      </button>
                    </div>
                    <p className="tag-manager-hint">
                      Renaming a tag to an existing tag merges them automatically.
                    </p>
                    <div className="tag-manager-list">
                      {allTags.map(({ tag, count }) => (
                        <div key={tag} className="tag-manager-row">
                          {editingTag === tag ? (
                            <form
                              className="tag-rename-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleCommitRename(tag);
                              }}
                            >
                              <input
                                type="text"
                                value={renameDraft}
                                autoFocus
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    setEditingTag(null);
                                    setRenameDraft("");
                                  }
                                }}
                              />
                              <button type="submit" className="chip-btn active">
                                <Check size={12} />
                              </button>
                            </form>
                          ) : (
                            <>
                              <span className="tag-manager-name">
                                #{tag} <span className="tag-pill-count">({count})</span>
                              </span>
                              <div className="tag-manager-actions">
                                <button
                                  type="button"
                                  className="sidebar-clear-btn"
                                  title={`Rename #${tag}`}
                                  onClick={() => {
                                    setEditingTag(tag);
                                    setRenameDraft(tag);
                                  }}
                                >
                                  <Pencil size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="sidebar-clear-btn danger-text"
                                  title={`Delete #${tag} from all bookmarks`}
                                  onClick={() => onDeleteTagGlobally(tag)}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </section>

      {selectMode && (
        <section className="bulk-bar">
          <div className="bulk-bar-row">
            <div className="bulk-bar-left">
              <button type="button" className="chip-btn" onClick={handleToggleSelectAllVisible}>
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
                  placeholder="New tag for selected..."
                  disabled={selectedIdArray.length === 0}
                />
                <button
                  type="submit"
                  className="chip-btn"
                  disabled={selectedIdArray.length === 0 || !bulkTagDraft.trim()}
                >
                  <Plus size={12} />
                  <span>Add</span>
                </button>
              </form>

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
          </div>

          {allTags.length > 0 && selectedList.length > 0 && (
            <div className="bulk-existing-tags">
              <span className="context-count" style={{ fontSize: "0.72rem" }}>
                Toggle tag on selected:
              </span>
              {allTags.map(({ tag }) => {
                const countWithTag = selectedList.filter((i) => (i.tags || []).includes(tag)).length;
                const allHave = countWithTag === selectedList.length;
                const someHave = countWithTag > 0 && !allHave;
                return (
                  <button
                    key={tag}
                    type="button"
                    className={`tag-pill ${allHave ? "active" : ""} ${someHave ? "partial" : ""}`}
                    title={
                      allHave
                        ? `Remove #${tag} from selected`
                        : `Add #${tag} to all selected`
                    }
                    onClick={() => {
                      if (allHave) onBulkRemoveTag(selectedIdArray, tag);
                      else onBulkAddTag(selectedIdArray, tag);
                    }}
                  >
                    <span>
                      {allHave ? "✓ " : someHave ? "◐ " : "+ "}#{tag}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {allItems.length === 0 ? (
        <section className="hero-empty">
          <h2>No Bookmarked Players Yet</h2>
          <p>
            Click the bookmark icon on any avatar card or inside Quick-Look while exploring friend
            lists. Organize your bookmarks with flexible tags and notes.
          </p>
        </section>
      ) : filteredItems.length === 0 ? (
        <section className="hero-empty">
          <h2>No Matching Bookmarks</h2>
          <p>No bookmarked players match your current search or tag filters.</p>
          <button
            type="button"
            className="pill-btn"
            onClick={() => {
              onSearchChange("");
              onClearTagFilters();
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
            const isQuickTagOpen = quickTagCardId === item.id;
            const hasFooter = alwaysShowNames || tags.length > 0 || Boolean(item.note);

            return (
              <article
                key={item.id}
                className={`wall-card${isSelected ? " bookmark-selected" : ""}${isQuickTagOpen ? " tag-popover-open" : ""}`}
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
                      className={`quick-tag-fab${isQuickTagOpen ? " active" : ""}`}
                      title="Quick-edit tags"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCardTagDraft("");
                        setQuickTagCardId(isQuickTagOpen ? null : item.id);
                      }}
                    >
                      <Tag size={12} />
                      <Plus size={10} />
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

                {isQuickTagOpen && (
                  <div
                    className="card-quick-tag-popover"
                    role="dialog"
                    aria-label="Quick edit tags"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <form
                      className="card-quick-tag-form"
                      onSubmit={(e) => handleAddCardTag(e, item.id)}
                    >
                      <input
                        type="text"
                        value={cardTagDraft}
                        autoFocus
                        placeholder="Add tag (Enter)..."
                        onChange={(e) => setCardTagDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            setQuickTagCardId(null);
                            setCardTagDraft("");
                          }
                        }}
                      />
                    </form>

                    {allTags.length > 0 && (
                      <div className="card-quick-tag-chips">
                        {allTags.map(({ tag }) => {
                          const has = tags.includes(tag);
                          return (
                            <button
                              key={tag}
                              type="button"
                              className={`tag-pill ${has ? "active" : ""}`}
                              onClick={() => onToggleItemTag(item.id, tag)}
                            >
                              <span>
                                {has ? "✓ " : ""}#{tag}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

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
                        {tags.map((t) => {
                          const isInc = includeTags.includes(t);
                          return (
                            <button
                              key={t}
                              type="button"
                              className={`mini-tag ${isInc ? "active" : ""}`}
                              onClick={() => onCycleTagFilter(t, false)}
                            >
                              #{t}
                            </button>
                          );
                        })}
                        {!selectMode && (
                          <button
                            type="button"
                            className="mini-tag add-more"
                            title="Add or edit tags"
                            onClick={() => {
                              setCardTagDraft("");
                              setQuickTagCardId(isQuickTagOpen ? null : item.id);
                            }}
                          >
                            +
                          </button>
                        )}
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
