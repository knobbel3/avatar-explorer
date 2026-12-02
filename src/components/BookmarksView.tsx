"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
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
  Search,
  Settings2,
  Sparkles,
  Square,
  Star,
  StickyNote,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { AvatarUser, BookmarkSort, SavedAvatar } from "@/lib/types";

interface TagEntry {
  tag: string;
  count: number;
  pinned: boolean;
}

type ManageTagSort = "pinned" | "count" | "az";

interface BookmarksViewProps {
  allItems: SavedAvatar[];
  filteredItems: SavedAvatar[];
  allTags: TagEntry[];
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
  onTogglePinTag: (tag: string) => void;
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

const TOOLBAR_TAG_LIMIT = 12;
const BULK_TAG_CHIP_LIMIT = 10;
const QUICK_TAG_CHIP_LIMIT = 10;
const CARD_VISIBLE_TAG_LIMIT = 3;

function toAvatarUser(item: SavedAvatar): AvatarUser {
  return {
    id: item.id,
    username: item.username,
    displayName: item.displayName,
    hasVerifiedBadge: false,
    avatarUrl: item.avatarUrl,
  };
}

function filterAndRankTags(tags: TagEntry[], rawQuery: string, limit?: number): TagEntry[] {
  const q = rawQuery.trim().replace(/^#+/, "").toLowerCase();
  if (!q) return typeof limit === "number" ? tags.slice(0, limit) : tags;
  const matched = tags
    .filter((t) => t.tag.includes(q))
    .sort((a, b) => {
      const aStarts = a.tag.startsWith(q) ? 1 : 0;
      const bStarts = b.tag.startsWith(q) ? 1 : 0;
      return bStarts - aStarts || Number(b.pinned) - Number(a.pinned) || b.count - a.count;
    });
  return typeof limit === "number" ? matched.slice(0, limit) : matched;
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
  onTogglePinTag,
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
  const router = useRouter();
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [bulkTagDraft, setBulkTagDraft] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  // "+N more" toolbar tag picker popover state
  const [moreTagsOpen, setMoreTagsOpen] = useState(false);
  const [moreTagsSearch, setMoreTagsSearch] = useState("");

  // Tag Manager popover state
  const [manageTagsOpen, setManageTagsOpen] = useState(false);
  const [manageSearch, setManageSearch] = useState("");
  const [manageSort, setManageSort] = useState<ManageTagSort>("pinned");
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
    if (allTags.length === 0) {
      setManageTagsOpen(false);
      setMoreTagsOpen(false);
    }
  }, [allTags.length]);

  const untaggedCount = allItems.filter((i) => !i.tags || i.tags.length === 0).length;
  const selectedList = useMemo(
    () => allItems.filter((i) => selectedIds.has(i.id)),
    [allItems, selectedIds]
  );
  const selectedIdArray = useMemo(() => selectedList.map((i) => i.id), [selectedList]);
  const hasAnyTagFilter = includeTags.length > 0 || excludeTags.length > 0 || untaggedOnly;

  // Toolbar inline tags: active filters + pinned + top tags up to TOOLBAR_TAG_LIMIT
  const { inlineTags, overflowTagCount } = useMemo(() => {
    if (allTags.length <= TOOLBAR_TAG_LIMIT) {
      return { inlineTags: allTags, overflowTagCount: 0 };
    }
    const existingSet = new Set(allTags.map((t) => t.tag));
    const visibleSet = new Set<string>();
    for (const t of includeTags) {
      if (existingSet.has(t)) visibleSet.add(t);
    }
    for (const t of excludeTags) {
      if (existingSet.has(t)) visibleSet.add(t);
    }
    for (const t of allTags) {
      if (t.pinned) visibleSet.add(t.tag);
    }
    for (const t of allTags) {
      if (visibleSet.size >= TOOLBAR_TAG_LIMIT) break;
      visibleSet.add(t.tag);
    }
    const inline = allTags.filter((t) => visibleSet.has(t.tag));
    return {
      inlineTags: inline,
      overflowTagCount: Math.max(0, allTags.length - inline.length),
    };
  }, [allTags, excludeTags, includeTags]);

  const morePopoverTags = useMemo(
    () => filterAndRankTags(allTags, moreTagsSearch),
    [allTags, moreTagsSearch]
  );

  // Manage Tags filtered & sorted list
  const managedTags = useMemo(() => {
    const q = manageSearch.trim().replace(/^#+/, "").toLowerCase();
    const list = q ? allTags.filter((t) => t.tag.includes(q)) : [...allTags];
    list.sort((a, b) => {
      if (manageSort === "az") return a.tag.localeCompare(b.tag);
      if (manageSort === "count") return b.count - a.count || a.tag.localeCompare(b.tag);
      return Number(b.pinned) - Number(a.pinned) || b.count - a.count || a.tag.localeCompare(b.tag);
    });
    return list;
  }, [allTags, manageSearch, manageSort]);

  // Bulk Select live-filtered existing tags
  const bulkQuery = bulkTagDraft.trim().replace(/^#+/, "").toLowerCase();
  const bulkVisibleTags = useMemo(() => {
    if (bulkQuery) {
      return filterAndRankTags(allTags, bulkQuery, 12);
    }
    const onSelected = new Set<string>();
    for (const item of selectedList) {
      for (const t of item.tags || []) onSelected.add(t);
    }
    const picked = new Set<string>(onSelected);
    for (const t of allTags) {
      if (picked.size >= BULK_TAG_CHIP_LIMIT) break;
      picked.add(t.tag);
    }
    return allTags.filter((t) => picked.has(t.tag));
  }, [allTags, bulkQuery, selectedList]);

  const bulkExactExists = bulkQuery ? allTags.some((t) => t.tag === bulkQuery) : false;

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

  const handleToggleBulkTag = (tag: string) => {
    if (selectedIdArray.length === 0) return;
    const allHave = selectedList.every((i) => (i.tags || []).includes(tag));
    if (allHave) onBulkRemoveTag(selectedIdArray, tag);
    else onBulkAddTag(selectedIdArray, tag);
  };

  const handleApplyBulkTag = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = bulkTagDraft.trim().replace(/^#+/, "").toLowerCase();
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
                setBulkTagDraft("");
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
                    ? "Click again to clear all bookmarks (with Undo)"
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

              {inlineTags.map(({ tag, count, pinned }) => {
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
                    {pinned && (
                      <Star
                        size={10}
                        color="var(--bookmark)"
                        fill="var(--bookmark)"
                        style={{ flexShrink: 0 }}
                      />
                    )}
                    <span>
                      {isExc ? "−" : isInc ? "+" : "#"}
                      {tag}
                    </span>
                    <span className="tag-pill-count">{count}</span>
                  </button>
                );
              })}

              {(overflowTagCount > 0 || moreTagsOpen) && (
                <div className="tag-more-anchor">
                  <button
                    type="button"
                    className={`tag-pill more-pill ${moreTagsOpen ? "active" : ""}`}
                    title={`Search and filter all ${allTags.length} tags`}
                    onClick={() => {
                      setManageTagsOpen(false);
                      setMoreTagsSearch("");
                      setMoreTagsOpen((v) => !v);
                    }}
                  >
                    <Search size={10} />
                    <span>
                      {overflowTagCount > 0 ? `+${overflowTagCount} more` : `All (${allTags.length})`}
                    </span>
                  </button>

                  {moreTagsOpen && (
                    <>
                      <div
                        className="popover-backdrop"
                        onClick={() => {
                          setMoreTagsOpen(false);
                          setMoreTagsSearch("");
                        }}
                      />
                      <div className="more-tags-popover" role="dialog" aria-label="Browse all tags">
                        <div className="popover-row">
                          <span className="popover-label">All Tags ({allTags.length})</span>
                          <button
                            type="button"
                            className="sidebar-clear-btn"
                            onClick={() => {
                              setMoreTagsOpen(false);
                              setMoreTagsSearch("");
                            }}
                          >
                            Done
                          </button>
                        </div>

                        <div className="popover-search-box">
                          <Search size={12} />
                          <input
                            type="text"
                            value={moreTagsSearch}
                            autoFocus
                            placeholder={`Search ${allTags.length} tags...`}
                            onChange={(e) => setMoreTagsSearch(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                setMoreTagsOpen(false);
                                setMoreTagsSearch("");
                              }
                            }}
                          />
                          {moreTagsSearch && (
                            <button
                              type="button"
                              className="inline-filter-clear"
                              onClick={() => setMoreTagsSearch("")}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>

                        <p className="tag-manager-hint">
                          Click to include · Click again or right-click to exclude.
                        </p>

                        <div className="more-tags-grid">
                          {morePopoverTags.length === 0 ? (
                            <span className="tag-manager-hint">No matching tags.</span>
                          ) : (
                            morePopoverTags.map(({ tag, count, pinned }) => {
                              const isInc = includeTags.includes(tag);
                              const isExc = excludeTags.includes(tag);
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  className={`tag-pill ${isInc ? "active" : ""} ${isExc ? "excluded" : ""}`}
                                  onClick={() => onCycleTagFilter(tag, false)}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    onCycleTagFilter(tag, true);
                                  }}
                                >
                                  {pinned && (
                                    <Star
                                      size={10}
                                      color="var(--bookmark)"
                                      fill="var(--bookmark)"
                                      style={{ flexShrink: 0 }}
                                    />
                                  )}
                                  <span>
                                    {isExc ? "−" : isInc ? "+" : "#"}
                                    {tag}
                                  </span>
                                  <span className="tag-pill-count">{count}</span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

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
                title="Pin, rename, merge, or delete tags globally"
                onClick={() => {
                  setMoreTagsOpen(false);
                  setManageTagsOpen((v) => !v);
                  setEditingTag(null);
                  setManageSearch("");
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

                    <div className="tag-manager-controls">
                      <div className="popover-search-box" style={{ flex: 1 }}>
                        <Search size={12} />
                        <input
                          type="text"
                          value={manageSearch}
                          placeholder="Search tags..."
                          onChange={(e) => setManageSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setManageTagsOpen(false);
                          }}
                        />
                        {manageSearch && (
                          <button
                            type="button"
                            className="inline-filter-clear"
                            onClick={() => setManageSearch("")}
                          >
                            <X size={11} />
                          </button>
                        )}
                      </div>

                      <select
                        className="tag-manager-sort"
                        aria-label="Sort tags"
                        value={manageSort}
                        onChange={(e) => setManageSort(e.target.value as ManageTagSort)}
                      >
                        <option value="pinned">Pinned</option>
                        <option value="count">Most used</option>
                        <option value="az">A–Z</option>
                      </select>
                    </div>

                    <p className="tag-manager-hint">
                      Star to pin to sidebar & toolbar. Renaming to an existing tag merges them.
                    </p>

                    <div className="tag-manager-list">
                      {managedTags.length === 0 ? (
                        <div className="tag-manager-hint" style={{ padding: "8px 2px" }}>
                          No tags matching &ldquo;{manageSearch}&rdquo;.
                        </div>
                      ) : (
                        managedTags.map(({ tag, count, pinned }) => (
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
                                <button
                                  type="button"
                                  className={`tag-pin-btn ${pinned ? "pinned" : ""}`}
                                  title={pinned ? `Unpin #${tag}` : `Pin #${tag}`}
                                  onClick={() => onTogglePinTag(tag)}
                                >
                                  <Star size={12} fill={pinned ? "currentColor" : "none"} />
                                </button>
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
                        ))
                      )}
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
                  onKeyDown={(e) => {
                    if (e.key === "Tab" && bulkQuery && bulkVisibleTags.length > 0) {
                      e.preventDefault();
                      handleToggleBulkTag(bulkVisibleTags[0].tag);
                      setBulkTagDraft("");
                    }
                  }}
                  placeholder="Filter or add tag (Tab / Enter)..."
                  disabled={selectedIdArray.length === 0}
                />
                <button
                  type="submit"
                  className="chip-btn"
                  disabled={selectedIdArray.length === 0 || !bulkQuery}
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

          {selectedList.length > 0 && (allTags.length > 0 || bulkQuery) && (
            <div className="bulk-existing-tags">
              <span className="context-count" style={{ fontSize: "0.72rem" }}>
                {bulkQuery ? "Matching tags:" : "Toggle tag on selected:"}
              </span>

              {bulkVisibleTags.map(({ tag }, idx) => {
                const countWithTag = selectedList.filter((i) => (i.tags || []).includes(tag)).length;
                const allHave = countWithTag === selectedList.length;
                const someHave = countWithTag > 0 && !allHave;
                const isTopMatch = Boolean(bulkQuery && idx === 0);
                return (
                  <button
                    key={tag}
                    type="button"
                    className={`tag-pill ${allHave ? "active" : ""} ${someHave ? "partial" : ""} ${isTopMatch ? "top-match" : ""}`}
                    title={
                      allHave
                        ? `Remove #${tag} from selected`
                        : `Add #${tag} to all selected`
                    }
                    onClick={() => {
                      handleToggleBulkTag(tag);
                      if (bulkQuery) setBulkTagDraft("");
                    }}
                  >
                    <span>
                      {allHave ? "✓ " : someHave ? "◐ " : "+ "}#{tag}
                    </span>
                  </button>
                );
              })}

              {bulkQuery && !bulkExactExists && (
                <button
                  type="button"
                  className="tag-pill suggestion"
                  onClick={() => {
                    onBulkAddTag(selectedIdArray, bulkQuery);
                    setBulkTagDraft("");
                  }}
                >
                  + Create &ldquo;#{bulkQuery}&rdquo;
                </button>
              )}

              {!bulkQuery && allTags.length > bulkVisibleTags.length && (
                <span className="context-count" style={{ fontSize: "0.7rem" }}>
                  +{allTags.length - bulkVisibleTags.length} more — type to filter
                </span>
              )}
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

            // Prioritize active included filter tags so matched tags stay visible inside the 3-tag cap
            const orderedTags =
              includeTags.length > 0
                ? [
                    ...tags.filter((t) => includeTags.includes(t)),
                    ...tags.filter((t) => !includeTags.includes(t)),
                  ]
                : tags;
            const visibleCardTags = orderedTags.slice(0, CARD_VISIBLE_TAG_LIMIT);
            const hiddenCardTagCount = Math.max(0, orderedTags.length - visibleCardTags.length);

            // Live-filtered Quick-Tag chips only computed for the single open card
            const cardQuery = isQuickTagOpen
              ? cardTagDraft.trim().replace(/^#+/, "").toLowerCase()
              : "";
            let cardPopoverTags: TagEntry[] = [];
            if (isQuickTagOpen) {
              if (cardQuery) {
                cardPopoverTags = filterAndRankTags(allTags, cardQuery, 12);
              } else {
                const picked = new Set<string>(tags);
                for (const t of allTags) {
                  if (picked.size >= QUICK_TAG_CHIP_LIMIT) break;
                  picked.add(t.tag);
                }
                cardPopoverTags = allTags.filter((t) => picked.has(t.tag));
              }
            }
            const cardExactExists = cardQuery
              ? allTags.some((t) => t.tag === cardQuery)
              : false;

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
                          title="Open in Outfit Creator"
                          onClick={() => router.push(`/outfits?importUser=${item.id}`)}
                        >
                          <Sparkles size={12} />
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
                        placeholder="Filter or create tag (Tab / Enter)..."
                        onChange={(e) => setCardTagDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            setQuickTagCardId(null);
                            setCardTagDraft("");
                          } else if (e.key === "Tab" && cardQuery && cardPopoverTags.length > 0) {
                            e.preventDefault();
                            onToggleItemTag(item.id, cardPopoverTags[0].tag);
                            setCardTagDraft("");
                          }
                        }}
                      />
                    </form>

                    {(cardPopoverTags.length > 0 || (cardQuery && !cardExactExists)) && (
                      <div className="card-quick-tag-chips">
                        {cardPopoverTags.map(({ tag }, idx) => {
                          const has = tags.includes(tag);
                          const isTopMatch = Boolean(cardQuery && idx === 0);
                          return (
                            <button
                              key={tag}
                              type="button"
                              className={`tag-pill ${has ? "active" : ""} ${isTopMatch ? "top-match" : ""}`}
                              onClick={() => {
                                onToggleItemTag(item.id, tag);
                                if (cardQuery) setCardTagDraft("");
                              }}
                            >
                              <span>
                                {has ? "✓ " : ""}#{tag}
                              </span>
                            </button>
                          );
                        })}

                        {cardQuery && !cardExactExists && (
                          <button
                            type="button"
                            className="tag-pill suggestion"
                            onClick={() => {
                              onToggleItemTag(item.id, cardQuery);
                              setCardTagDraft("");
                            }}
                          >
                            + Create &ldquo;#{cardQuery}&rdquo;
                          </button>
                        )}
                      </div>
                    )}

                    {!cardQuery && allTags.length > cardPopoverTags.length && (
                      <span className="quick-tag-hint">
                        Type to search all {allTags.length} tags
                      </span>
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

                    {orderedTags.length > 0 && (
                      <div className="bookmark-card-tags">
                        {visibleCardTags.map((t) => {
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

                        {hiddenCardTagCount > 0 ? (
                          <button
                            type="button"
                            className="mini-tag overflow-more"
                            title={orderedTags.map((t) => `#${t}`).join(", ")}
                            onClick={() => {
                              if (selectMode) return;
                              setCardTagDraft("");
                              setQuickTagCardId(isQuickTagOpen ? null : item.id);
                            }}
                          >
                            +{hiddenCardTagCount}
                          </button>
                        ) : (
                          !selectMode && (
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
                          )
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
