"use client";

import { useMemo, useState, type ReactNode } from "react";
import { CheckSquare, Plus, Square, Trash2 } from "lucide-react";

export interface BulkSelectionTagEntry {
  tag: string;
  count: number;
  pinned: boolean;
}

interface BulkSelectionBarProps {
  allTags: BulkSelectionTagEntry[];
  selectedItems: Array<{ tags?: string[] }>;
  allVisibleSelected: boolean;
  onToggleSelectAllVisible: () => void;
  onBulkAddTag: (tag: string) => void;
  onBulkRemoveTag: (tag: string) => void;
  onBulkRemove: () => void;
  extraActions?: ReactNode;
}

const BULK_TAG_CHIP_LIMIT = 10;

function filterAndRankTags(
  tags: BulkSelectionTagEntry[],
  rawQuery: string,
  limit?: number
): BulkSelectionTagEntry[] {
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

export function BulkSelectionBar({
  allTags,
  selectedItems,
  allVisibleSelected,
  onToggleSelectAllVisible,
  onBulkAddTag,
  onBulkRemoveTag,
  onBulkRemove,
  extraActions,
}: BulkSelectionBarProps) {
  const [bulkTagDraft, setBulkTagDraft] = useState("");

  const bulkQuery = bulkTagDraft.trim().replace(/^#+/, "").toLowerCase();
  const bulkVisibleTags = useMemo(() => {
    if (bulkQuery) {
      return filterAndRankTags(allTags, bulkQuery, 12);
    }
    const onSelected = new Set<string>();
    for (const item of selectedItems) {
      for (const t of item.tags || []) onSelected.add(t);
    }
    const picked = new Set<string>(onSelected);
    for (const t of allTags) {
      if (picked.size >= BULK_TAG_CHIP_LIMIT) break;
      picked.add(t.tag);
    }
    return allTags.filter((t) => picked.has(t.tag));
  }, [allTags, bulkQuery, selectedItems]);

  const bulkExactExists = bulkQuery ? allTags.some((t) => t.tag === bulkQuery) : false;

  const handleToggleBulkTag = (tag: string) => {
    if (selectedItems.length === 0) return;
    const allHave = selectedItems.every((i) => (i.tags || []).includes(tag));
    if (allHave) onBulkRemoveTag(tag);
    else onBulkAddTag(tag);
  };

  const handleApplyBulkTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkQuery || selectedItems.length === 0) return;
    onBulkAddTag(bulkQuery);
    setBulkTagDraft("");
  };

  return (
    <section className="bulk-bar">
      <div className="bulk-bar-row">
        <div className="bulk-bar-left">
          <button type="button" className="chip-btn" onClick={onToggleSelectAllVisible}>
            {allVisibleSelected ? <CheckSquare size={12} /> : <Square size={12} />}
            <span>{allVisibleSelected ? "Deselect visible" : "Select visible"}</span>
          </button>
          <span className="context-count">{selectedItems.length} selected</span>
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
              disabled={selectedItems.length === 0}
            />
            <button
              type="submit"
              className="chip-btn"
              disabled={selectedItems.length === 0 || !bulkQuery}
            >
              <Plus size={12} />
              <span>Add</span>
            </button>
          </form>

          {extraActions}

          <button
            type="button"
            className="chip-btn danger"
            disabled={selectedItems.length === 0}
            onClick={onBulkRemove}
          >
            <Trash2 size={12} />
            <span>Remove</span>
          </button>
        </div>
      </div>

      {selectedItems.length > 0 && (allTags.length > 0 || bulkQuery) && (
        <div className="bulk-existing-tags">
          <span className="context-count" style={{ fontSize: "0.72rem" }}>
            {bulkQuery ? "Matching tags:" : "Toggle tag on selected:"}
          </span>

          {bulkVisibleTags.map(({ tag }, idx) => {
            const countWithTag = selectedItems.filter((i) => (i.tags || []).includes(tag)).length;
            const allHave = countWithTag === selectedItems.length;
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
                onBulkAddTag(bulkQuery);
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
  );
}
