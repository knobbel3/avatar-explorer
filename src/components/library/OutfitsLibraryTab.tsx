"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bookmark,
  Box,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  History,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  StickyNote,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  computeRecipeCostSummary,
  isAnimationAsset,
  isWearableAsset,
} from "@/lib/outfit-utils";
import type { CustomOutfit, OutfitAssetEntry } from "@/lib/types";
import { BulkSelectionBar } from "@/components/BulkSelectionBar";
import { Outfit3DViewer } from "@/components/Outfit3DViewer";
import { useStudio } from "@/components/StudioProvider";

export type OutfitLibrarySort =
  | "newest"
  | "updated"
  | "favorites"
  | "az"
  | "cost-asc"
  | "cost-desc";

function formatMetaChips(item: OutfitAssetEntry): string[] {
  const chips: string[] = [];
  if (!item.meta) return chips;
  if (item.meta.position || item.meta.rotation || item.meta.scale) {
    chips.push("Adjusted");
  }
  if (typeof item.meta.order === "number") {
    chips.push(`Order ${item.meta.order}`);
  }
  if (typeof item.meta.puffiness === "number") {
    chips.push(`Puff ${item.meta.puffiness.toFixed(1)}`);
  }
  return chips;
}

export function computeOutfitCostSummary(outfit: CustomOutfit) {
  return computeRecipeCostSummary(outfit.recipe);
}

interface OutfitsLibraryTabProps {
  cardSize: number;
  initialInspectId?: string | null;
  filterAsset?: { id: number; name: string } | null;
  activeLinkedOutfitId?: string | null;
  equippedAssetIds?: ReadonlySet<number>;
  onClearFilterAsset?: () => void;
  onLoadOutfit?: (outfit: CustomOutfit) => void;
  onNewOutfit?: () => void;
  onTryAsset?: (entry: OutfitAssetEntry) => void;
  onInspectItem?: (target: { id: number; itemType: "Asset" | "Bundle"; initialData?: { name?: string; assetType?: string; thumbnailUrl?: string | null; price?: number | null; isOffSale?: boolean | null; creatorName?: string | null } }) => void;
}

export function OutfitsLibraryTab({
  cardSize,
  initialInspectId,
  filterAsset,
  activeLinkedOutfitId = null,
  equippedAssetIds,
  onClearFilterAsset,
  onLoadOutfit,
  onNewOutfit,
  onTryAsset,
  onInspectItem,
}: OutfitsLibraryTabProps) {
  const router = useRouter();
  const {
    authNonce,
    setAccountOpen,
    allOutfitItems,
    allOutfitTags,
    outfitsMap,
    wardrobeMap,
    renderingOutfitIds,
    renderOutfitThumbnail,
    restoreOutfitRevision,
    updateOutfitMeta,
    toggleOutfitTag,
    bulkAddOutfitTag,
    bulkRemoveOutfitTag,
    removeOutfitsWithUndo,
    clearAllOutfits,
    refreshOutfitPrices,
    toggleWardrobeItem,
    saveItemsToWardrobe,
  } = useStudio();

  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<OutfitLibrarySort>("newest");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [includeTags, setIncludeTags] = useState<string[]>([]);
  const [excludeTags, setExcludeTags] = useState<string[]>([]);
  const [untaggedOnly, setUntaggedOnly] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmClear, setConfirmClear] = useState(false);

  const [inspectId, setInspectId] = useState<string | null>(initialInspectId || null);
  const [inspectMode, setInspectMode] = useState<"2d" | "3d">("2d");
  const [inspectAnimationsOpen, setInspectAnimationsOpen] = useState(false);
  const [inspectRevisionsOpen, setInspectRevisionsOpen] = useState(false);
  const [inspectTagDraft, setInspectTagDraft] = useState("");

  useEffect(() => {
    if (initialInspectId && outfitsMap.has(initialInspectId)) {
      setInspectId(initialInspectId);
    }
  }, [initialInspectId, outfitsMap]);

  useEffect(() => {
    setInspectMode("2d");
    setInspectAnimationsOpen(false);
    setInspectRevisionsOpen(false);
    setInspectTagDraft("");
  }, [inspectId]);

  useEffect(() => {
    if (!inspectId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setInspectId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inspectId]);

  const costMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeOutfitCostSummary>>();
    for (const o of allOutfitItems) {
      map.set(o.id, computeOutfitCostSummary(o));
    }
    return map;
  }, [allOutfitItems]);

  const filteredOutfits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allOutfitItems.filter((o) => {
      if (filterAsset && !o.recipe.items.some((i) => i.assetId === filterAsset.id)) {
        return false;
      }
      if (favoritesOnly && !o.favorite) return false;

      const tags = o.tags || [];
      if (untaggedOnly) {
        if (tags.length > 0) return false;
      } else {
        if (includeTags.length > 0 && !includeTags.every((t) => tags.includes(t))) return false;
        if (excludeTags.length > 0 && excludeTags.some((t) => tags.includes(t))) return false;
      }

      if (q) {
        const itemNames = o.recipe.items
          .map((i) => i.cached?.name || "")
          .join(" ");
        const hay = `${o.name} ${o.note} ${tags.join(" ")} ${itemNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "favorites") {
        return Number(b.favorite) - Number(a.favorite) || b.updatedAt - a.updatedAt;
      }
      if (sortBy === "updated") return b.updatedAt - a.updatedAt;
      if (sortBy === "az") return a.name.localeCompare(b.name);
      if (sortBy === "cost-asc") {
        return (costMap.get(a.id)?.totalRobux ?? 0) - (costMap.get(b.id)?.totalRobux ?? 0);
      }
      if (sortBy === "cost-desc") {
        return (costMap.get(b.id)?.totalRobux ?? 0) - (costMap.get(a.id)?.totalRobux ?? 0);
      }
      return b.createdAt - a.createdAt;
    });

    return list;
  }, [
    allOutfitItems,
    costMap,
    excludeTags,
    favoritesOnly,
    filterAsset,
    includeTags,
    searchQuery,
    sortBy,
    untaggedOnly,
  ]);

  const cycleTagFilter = (tag: string, forceExclude = false) => {
    setUntaggedOnly(false);
    const isInc = includeTags.includes(tag);
    const isExc = excludeTags.includes(tag);

    if (forceExclude) {
      if (isExc) setExcludeTags((prev) => prev.filter((t) => t !== tag));
      else {
        setIncludeTags((prev) => prev.filter((t) => t !== tag));
        setExcludeTags((prev) => [...prev, tag]);
      }
      return;
    }

    if (isInc) {
      setIncludeTags((prev) => prev.filter((t) => t !== tag));
      setExcludeTags((prev) => (prev.includes(tag) ? prev : [...prev, tag]));
    } else if (isExc) {
      setExcludeTags((prev) => prev.filter((t) => t !== tag));
    } else {
      setIncludeTags((prev) => [...prev, tag]);
    }
  };

  useEffect(() => {
    const valid = new Set(allOutfitItems.map((o) => o.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [allOutfitItems]);

  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClear]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedOutfits = useMemo(
    () => allOutfitItems.filter((o) => selectedIds.has(o.id)),
    [allOutfitItems, selectedIds]
  );
  const selectedIdArray = useMemo(() => selectedOutfits.map((o) => o.id), [selectedOutfits]);
  const allVisibleSelected =
    filteredOutfits.length > 0 && filteredOutfits.every((o) => selectedIds.has(o.id));

  const handleToggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const item of filteredOutfits) next.delete(item.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const item of filteredOutfits) next.add(item.id);
        return next;
      });
    }
  };

  const inspectedOutfit = inspectId ? outfitsMap.get(inspectId) || null : null;
  const inspectedCost = inspectedOutfit ? costMap.get(inspectedOutfit.id) : null;
  const inspectedWearables = inspectedOutfit
    ? inspectedOutfit.recipe.items.filter(isWearableAsset)
    : [];
  const inspectedAnimations = inspectedOutfit
    ? inspectedOutfit.recipe.items.filter(isAnimationAsset)
    : [];
  const inspectedEmotes = inspectedOutfit?.recipe.emotes || [];
  const inspectedRendering = inspectedOutfit ? renderingOutfitIds.has(inspectedOutfit.id) : false;

  return (
    <div className="lib-tab-body">
      {/* Toolbar */}
      <div className="lib-toolbar">
        <div className="lib-search-box">
          <Search size={14} className="lib-search-icon" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search outfits, #tags, notes, or worn items..."
          />
          {searchQuery && (
            <button
              type="button"
              className="lib-clear-x"
              onClick={() => setSearchQuery("")}
              title="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="lib-toolbar-controls">
          <button
            type="button"
            className={`pill-btn ${favoritesOnly ? "active" : ""}`}
            onClick={() => setFavoritesOnly((v) => !v)}
            title="Filter favorites"
          >
            <Star
              size={13}
              color={favoritesOnly ? "var(--bookmark)" : "currentColor"}
              fill={favoritesOnly ? "var(--bookmark)" : "none"}
            />
            <span>Favorites</span>
          </button>

          <select
            className="lib-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as OutfitLibrarySort)}
            aria-label="Sort outfits"
          >
            <option value="newest">Newest Saved</option>
            <option value="updated">Recently Updated</option>
            <option value="favorites">Favorites First</option>
            <option value="az">Name A–Z</option>
            <option value="cost-asc">Robux: Low → High</option>
            <option value="cost-desc">Robux: High → Low</option>
          </select>

          <button
            type="button"
            className={`pill-btn ${selectMode ? "active" : ""}`}
            disabled={allOutfitItems.length === 0}
            title="Toggle bulk multi-select mode"
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedIds(new Set());
            }}
          >
            <CheckSquare size={13} />
            <span>{selectMode ? "Done" : "Select"}</span>
          </button>

          <button
            type="button"
            className="pill-btn primary"
            onClick={() => {
              if (onNewOutfit) onNewOutfit();
              else router.push("/creator?new=1");
            }}
            title="Start a blank outfit draft (Undoable)"
          >
            <Plus size={13} />
            <span>New Outfit</span>
          </button>

          <button
            type="button"
            className="pill-btn"
            disabled={refreshing || allOutfitItems.length === 0}
            title="Refresh item prices & availability from Roblox"
            onClick={async () => {
              setRefreshing(true);
              try {
                await refreshOutfitPrices();
              } finally {
                setRefreshing(false);
              }
            }}
          >
            <RefreshCw size={13} className={refreshing ? "spin" : ""} />
            <span>Prices</span>
          </button>

          {allOutfitItems.length > 0 && (
            <button
              type="button"
              className={`pill-btn ${confirmClear ? "danger" : ""}`}
              title={
                confirmClear
                  ? "Click again to clear all saved outfits (with Undo)"
                  : "Clear all saved outfits"
              }
              onClick={() => {
                if (confirmClear) {
                  setConfirmClear(false);
                  setSelectMode(false);
                  setSelectedIds(new Set());
                  clearAllOutfits();
                } else {
                  setConfirmClear(true);
                }
              }}
            >
              <Trash2 size={13} />
              <span>{confirmClear ? "Confirm Clear?" : "Clear"}</span>
            </button>
          )}
        </div>
      </div>

      {filterAsset && (
        <div className="lib-active-banner">
          <span>
            Showing outfits wearing <strong>{filterAsset.name}</strong>
          </span>
          <button type="button" className="chip-btn" onClick={onClearFilterAsset}>
            <X size={12} />
            <span>Show all outfits</span>
          </button>
        </div>
      )}

      {/* Tag Filter Strip */}
      {allOutfitTags.length > 0 && (
        <div className="lib-tag-strip">
          <button
            type="button"
            className={`tag-pill ${untaggedOnly ? "active" : ""}`}
            onClick={() => {
              const next = !untaggedOnly;
              setUntaggedOnly(next);
              if (next) {
                setIncludeTags([]);
                setExcludeTags([]);
              }
            }}
          >
            Untagged
          </button>

          {allOutfitTags.map((t) => {
            const inc = includeTags.includes(t.tag);
            const exc = excludeTags.includes(t.tag);
            return (
              <button
                key={t.tag}
                type="button"
                className={`tag-pill ${inc ? "active" : ""} ${exc ? "excluded" : ""}`}
                onClick={(e) => cycleTagFilter(t.tag, e.shiftKey)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  cycleTagFilter(t.tag, true);
                }}
                title="Click to include · Click again (or right-click) to exclude"
              >
                <span>
                  {exc ? "−" : "#"}
                  {t.tag}
                </span>
                <span className="tag-count">{t.count}</span>
              </button>
            );
          })}

          {(includeTags.length > 0 || excludeTags.length > 0 || untaggedOnly) && (
            <button
              type="button"
              className="chip-btn"
              onClick={() => {
                setIncludeTags([]);
                setExcludeTags([]);
                setUntaggedOnly(false);
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {/* Bulk Action Bar */}
      {selectMode && (
        <BulkSelectionBar
          allTags={allOutfitTags}
          selectedItems={selectedOutfits}
          allVisibleSelected={allVisibleSelected}
          onToggleSelectAllVisible={handleToggleSelectAllVisible}
          onBulkAddTag={(tag) => {
            if (selectedIdArray.length > 0) bulkAddOutfitTag(selectedIdArray, tag);
          }}
          onBulkRemoveTag={(tag) => {
            if (selectedIdArray.length > 0) bulkRemoveOutfitTag(selectedIdArray, tag);
          }}
          onBulkRemove={() => {
            if (selectedIdArray.length === 0) return;
            removeOutfitsWithUndo(selectedIdArray);
            setSelectedIds(new Set());
          }}
        />
      )}

      {/* Empty States */}
      {allOutfitItems.length === 0 ? (
        <section className="hero-empty">
          <h2>No Saved Outfits Yet</h2>
          <p>
            Open any player in <strong>Avatar Explorer</strong> Quick-Look and click{" "}
            <strong>Save Outfit</strong> to copy their avatar into Saved Outfits as a standalone
            outfit.
          </p>
        </section>
      ) : filteredOutfits.length === 0 ? (
        <section className="hero-empty">
          <h2>No Outfits Match Your Filters</h2>
          <p>Try clearing search keywords or tag filters.</p>
        </section>
      ) : (
        <section
          className="lib-grid"
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(${cardSize}px, 1fr))`,
          }}
        >
          {filteredOutfits.map((outfit) => {
            const cost = costMap.get(outfit.id);
            const selected = selectedIds.has(outfit.id);
            const isRendering = renderingOutfitIds.has(outfit.id);
            const isEditing = activeLinkedOutfitId === outfit.id;
            return (
              <article
                key={outfit.id}
                className={`lib-card ${selected ? "selected" : ""} ${isEditing ? "editing" : ""}`}
                onClick={() => {
                  if (selectMode) toggleSelect(outfit.id);
                  else setInspectId(outfit.id);
                }}
              >
                <div className="lib-card-stage">
                  {outfit.thumbnailDataUrl ? (
                    <img src={outfit.thumbnailDataUrl} alt={outfit.name} loading="lazy" />
                  ) : isRendering ? (
                    <div className="lib-render-placeholder">
                      <Loader2 size={20} className="spin" />
                      <span>Rendering outfit...</span>
                    </div>
                  ) : (
                    <div className="lib-render-placeholder" onClick={(e) => e.stopPropagation()}>
                      <Sparkles size={18} color="var(--muted)" />
                      <button
                        type="button"
                        className="chip-btn"
                        onClick={() => void renderOutfitThumbnail(outfit.id)}
                      >
                        <RefreshCw size={11} />
                        <span>Render</span>
                      </button>
                    </div>
                  )}

                  {outfit.thumbnailDataUrl && isRendering && (
                    <div className="lib-render-overlay">
                      <Loader2 size={18} className="spin" />
                    </div>
                  )}

                  {selectMode ? (
                    <button
                      type="button"
                      className={`select-badge${selected ? " selected" : ""}`}
                      title={selected ? "Deselect" : "Select"}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(outfit.id);
                      }}
                    >
                      {selected && <Check size={13} />}
                    </button>
                  ) : (
                    <div className="lib-card-top-left">
                      <span className="lib-mini-badge">{outfit.recipe.rigType}</span>
                      {isEditing && <span className="lib-editing-badge">Editing</span>}
                    </div>
                  )}

                  {!selectMode && (
                    <div className="lib-card-top-right" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="lib-overlay-btn"
                        title="View worn items & selectively try parts"
                        onClick={() => setInspectId(outfit.id)}
                      >
                        <Eye size={13} />
                      </button>
                      <button
                        type="button"
                        className="lib-overlay-btn"
                        title="Load outfit onto stage (Undoable)"
                        onClick={() => {
                          if (onLoadOutfit) onLoadOutfit(outfit);
                          else router.push(`/creator?outfitId=${outfit.id}`);
                        }}
                      >
                        <Sparkles size={12} />
                      </button>
                      <button
                        type="button"
                        className={`lib-overlay-btn ${outfit.favorite ? "fav" : ""}`}
                        title={outfit.favorite ? "Unfavorite" : "Favorite"}
                        onClick={() =>
                          updateOutfitMeta(outfit.id, { favorite: !outfit.favorite })
                        }
                      >
                        <Star
                          size={13}
                          color={outfit.favorite ? "var(--bookmark)" : "currentColor"}
                          fill={outfit.favorite ? "var(--bookmark)" : "none"}
                        />
                      </button>
                      <button
                        type="button"
                        className="lib-overlay-btn"
                        title="Delete outfit"
                        onClick={() => removeOutfitsWithUndo([outfit.id])}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="lib-card-body">
                  <div className="lib-card-title" title={outfit.name}>
                    {outfit.name}
                  </div>
                  <div className="lib-card-sub">
                    <span>{cost?.wearableCount ?? 0} items</span>
                    <span>·</span>
                    <span>
                      {cost && cost.totalRobux > 0
                        ? `R$ ${cost.totalRobux.toLocaleString()}`
                        : "R$ 0"}
                    </span>
                    {cost && cost.offSaleCount > 0 && (
                      <span className="lib-offsale-dot" title={`${cost.offSaleCount} off-sale`}>
                        +{cost.offSaleCount} off-sale
                      </span>
                    )}
                  </div>

                  {outfit.tags.length > 0 && (
                    <div className="lib-card-tags" onClick={(e) => e.stopPropagation()}>
                      {outfit.tags.slice(0, 3).map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="tag-pill mini"
                          onClick={() => cycleTagFilter(t)}
                        >
                          #{t}
                        </button>
                      ))}
                      {outfit.tags.length > 3 && (
                        <span className="lib-more-tags">+{outfit.tags.length - 3}</span>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Outfit Inspector Modal (2D / 3D) */}
      {inspectedOutfit && (
        <div className="lightbox-backdrop" onClick={() => setInspectId(null)}>
          <div className="lightbox-shell" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-card" role="dialog" aria-label="Outfit Inspector">
              <div className="lightbox-stage" style={{ height: 340 }}>
                <div className="stage-mode-toggle" role="tablist" aria-label="Outfit view mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inspectMode === "2d"}
                    className={inspectMode === "2d" ? "active" : ""}
                    onClick={() => setInspectMode("2d")}
                  >
                    <ImageIcon size={12} />
                    <span>2D</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inspectMode === "3d"}
                    className={inspectMode === "3d" ? "active" : ""}
                    onClick={() => setInspectMode("3d")}
                  >
                    <Box size={12} />
                    <span>3D</span>
                  </button>
                </div>

                <span
                  className="lib-mini-badge"
                  style={{ position: "absolute", top: 15, right: 54, zIndex: 4 }}
                >
                  {inspectedOutfit.recipe.rigType}
                </span>

                {inspectMode === "3d" ? (
                  <Outfit3DViewer
                    key={inspectedOutfit.id}
                    outfitId={inspectedOutfit.id}
                    recipe={inspectedOutfit.recipe}
                    authNonce={authNonce}
                    onRequireAuth={() => setAccountOpen(true)}
                    onFallback2D={() => setInspectMode("2d")}
                  />
                ) : inspectedOutfit.thumbnailDataUrl ? (
                  <>
                    <img src={inspectedOutfit.thumbnailDataUrl} alt={inspectedOutfit.name} />
                    {inspectedRendering && (
                      <div className="lib-render-overlay">
                        <Loader2 size={20} className="spin" />
                      </div>
                    )}
                  </>
                ) : inspectedRendering ? (
                  <div className="lib-render-placeholder">
                    <Loader2 size={22} className="spin" />
                    <span>Rendering outfit from recipe...</span>
                  </div>
                ) : (
                  <div className="lib-render-placeholder">
                    <Sparkles size={20} color="var(--muted)" />
                    <span>No render cached yet</span>
                    <button
                      type="button"
                      className="pill-btn primary"
                      onClick={() => void renderOutfitThumbnail(inspectedOutfit.id)}
                    >
                      <RefreshCw size={13} />
                      <span>Render Outfit</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  className="lightbox-close"
                  onClick={() => setInspectId(null)}
                  title="Close (Esc)"
                >
                  <X size={16} />
                </button>

                {inspectMode === "2d" && (
                  <div className="stage-2d-controls">
                    <button
                      type="button"
                      className="stage-mini-btn"
                      title="Re-render outfit from recipe"
                      disabled={inspectedRendering}
                      onClick={() =>
                        void renderOutfitThumbnail(inspectedOutfit.id, { forceRefresh: true })
                      }
                    >
                      <RefreshCw size={12} className={inspectedRendering ? "spin" : ""} />
                    </button>
                  </div>
                )}
              </div>

              <div className="lightbox-body">
                <div className="lightbox-identity" style={{ gap: 8 }}>
                  <input
                    type="text"
                    className="lib-inline-title-input"
                    value={inspectedOutfit.name}
                    onChange={(e) =>
                      updateOutfitMeta(inspectedOutfit.id, { name: e.target.value })
                    }
                    aria-label="Outfit name"
                  />

                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="pill-btn primary"
                      title="Load this outfit onto the stage (Undoable)"
                      onClick={() => {
                        setInspectId(null);
                        if (onLoadOutfit) onLoadOutfit(inspectedOutfit);
                        else router.push(`/creator?outfitId=${inspectedOutfit.id}`);
                      }}
                    >
                      <Sparkles size={12} />
                      <span>Load Outfit</span>
                    </button>

                    <button
                      type="button"
                      className={`icon-btn ${inspectedOutfit.favorite ? "active" : ""}`}
                      title="Toggle favorite"
                      onClick={() =>
                        updateOutfitMeta(inspectedOutfit.id, {
                          favorite: !inspectedOutfit.favorite,
                        })
                      }
                    >
                      <Star
                        size={14}
                        color={inspectedOutfit.favorite ? "var(--bookmark)" : "currentColor"}
                        fill={inspectedOutfit.favorite ? "var(--bookmark)" : "none"}
                      />
                    </button>
                  </div>
                </div>

                {/* Body colors, scales & cost summary */}
                <div className="lib-outfit-summary-row">
                  <div className="lib-swatches" title="Body colors (Head, Torso, Arms, Legs)">
                    {Object.entries(inspectedOutfit.recipe.bodyColors).map(([part, hex]) => (
                      <span
                        key={part}
                        className="lib-swatch"
                        style={{ background: hex }}
                        title={`${part}: ${hex}`}
                      />
                    ))}
                  </div>

                  <div style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                    <strong>
                      R$ {(inspectedCost?.totalRobux ?? 0).toLocaleString()}
                    </strong>{" "}
                    total
                    {inspectedCost && inspectedCost.bundles.length > 0
                      ? ` · ${inspectedCost.bundles.length} ${inspectedCost.bundles.length === 1 ? "bundle" : "bundles"}`
                      : ""}
                    {inspectedCost && inspectedCost.offSaleCount > 0
                      ? ` · ${inspectedCost.offSaleCount} off-sale`
                      : ""}
                  </div>
                </div>

                {inspectedOutfit.recipe.rigType === "R15" && (
                  <div className="lib-scales-row" title="R15 Avatar Scales">
                    <span>H {inspectedOutfit.recipe.scales.height.toFixed(2)}</span>
                    <span>W {inspectedOutfit.recipe.scales.width.toFixed(2)}</span>
                    <span>Head {inspectedOutfit.recipe.scales.head.toFixed(2)}</span>
                    <span>Prop {inspectedOutfit.recipe.scales.proportion.toFixed(2)}</span>
                    <span>Body {inspectedOutfit.recipe.scales.bodyType.toFixed(2)}</span>
                  </div>
                )}

                {/* Tags & Note */}
                <div className="ql-bookmark-meta">
                  <div className="ql-meta-header">
                    <span
                      className="popover-label"
                      style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                    >
                      <Tag size={11} />
                      <span>Tags & Note</span>
                    </span>
                  </div>

                  <div className="ql-tags-wrap">
                    {inspectedOutfit.tags.map((tag) => (
                      <span key={tag} className="tag-pill active">
                        <span>#{tag}</span>
                        <button
                          type="button"
                          className="tag-remove-x"
                          onClick={() => toggleOutfitTag(inspectedOutfit.id, tag)}
                        >
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                    <input
                      type="text"
                      className="ql-tag-input"
                      value={inspectTagDraft}
                      placeholder="+ Add #tag (Enter)"
                      onChange={(e) => setInspectTagDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === ",") {
                          e.preventDefault();
                          const clean = inspectTagDraft.trim().replace(/^#+/, "").toLowerCase();
                          if (clean && !inspectedOutfit.tags.includes(clean)) {
                            toggleOutfitTag(inspectedOutfit.id, clean);
                          }
                          setInspectTagDraft("");
                        }
                      }}
                    />
                  </div>

                  <div className="ql-note-wrap">
                    <StickyNote size={13} color="var(--muted)" />
                    <input
                      type="text"
                      className="ql-note-input"
                      value={inspectedOutfit.note}
                      placeholder="Outfit notes..."
                      onChange={(e) =>
                        updateOutfitMeta(inspectedOutfit.id, { note: e.target.value })
                      }
                    />
                  </div>
                </div>

                {/* Worn Wearable Items */}
                <div className="ql-accordion-header-row">
                  <span style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                    Worn Items ({inspectedWearables.length})
                  </span>

                  {inspectedWearables.length > 0 && (
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() =>
                        saveItemsToWardrobe(
                          inspectedWearables.map((i) => ({
                            id: i.assetId,
                            itemType: "Asset" as const,
                            name: i.cached?.name || `Asset ${i.assetId}`,
                            assetType: i.assetType,
                            creatorName: i.cached?.creatorName ?? null,
                            price: i.cached?.price ?? null,
                            isOffSale: i.cached?.isOffSale ?? null,
                            thumbnailUrl: i.cached?.thumbnailUrl ?? null,
                          }))
                        )
                      }
                    >
                      <Plus size={11} />
                      <span>Save All to Accessories</span>
                    </button>
                  )}
                </div>

                <div className="worn-grid">
                  {inspectedWearables.length === 0 ? (
                    <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                      No wearable accessories recorded on this outfit.
                    </span>
                  ) : (
                    inspectedWearables.map((entry) => {
                      const key = `Asset:${entry.assetId}`;
                      const inWardrobe = wardrobeMap.has(key);
                      const c = entry.cached;
                      const metaChips = formatMetaChips(entry);
                      const bundle = (c?.isOffSale || c?.price == null) ? c?.bundle : null;
                      const priceLabel = bundle
                        ? bundle.isOffSale
                          ? `Bundle Off-Sale (${bundle.name})`
                          : bundle.price === 0
                            ? `Bundle · Free (${bundle.name})`
                            : typeof bundle.price === "number"
                              ? `Bundle · R$ ${bundle.price.toLocaleString()} (${bundle.name})`
                              : `Bundle (${bundle.name})`
                        : c?.isOffSale
                          ? "Off-Sale"
                          : c?.price === 0
                            ? "Free"
                            : c?.price != null
                              ? `R$ ${c.price.toLocaleString()}`
                              : null;
                      const catalogUrl = `https://www.roblox.com/catalog/${entry.assetId}`;
                      const isWearing = Boolean(equippedAssetIds?.has(entry.assetId));

                      return (
                        <div key={entry.assetId} className="worn-row">
                          {c?.thumbnailUrl && <img src={c.thumbnailUrl} alt={c.name} />}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontWeight: 500,
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                            >
                              {c?.name || `Asset ${entry.assetId}`}
                            </div>
                            <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>
                              {entry.assetType}
                              {c?.creatorName ? ` · ${c.creatorName}` : ""}
                              {priceLabel ? ` · ${priceLabel}` : ""}
                              {metaChips.length > 0 ? ` · ${metaChips.join(" · ")}` : ""}
                            </div>
                          </div>

                          <div style={{ display: "inline-flex", gap: 4, flexShrink: 0 }}>
                            <button
                              type="button"
                              className={`chip-btn ${isWearing ? "active" : ""}`}
                              title={isWearing ? "Remove from current avatar" : "Try this item onto current avatar"}
                              onClick={() => {
                                if (onTryAsset) onTryAsset(entry);
                                else router.push(`/creator?addAsset=${entry.assetId}`);
                              }}
                            >
                              {isWearing ? <Check size={11} /> : <Sparkles size={11} />}
                              <span>{isWearing ? "Wearing" : "Try"}</span>
                            </button>

                            {onInspectItem && (
                              <button
                                type="button"
                                className="icon-btn worn-action-btn"
                                title="View item details, 3D preview & recommendations"
                                onClick={() =>
                                  onInspectItem({
                                    id: entry.assetId,
                                    itemType: "Asset",
                                    initialData: {
                                      name: c?.name,
                                      assetType: entry.assetType,
                                      thumbnailUrl: c?.thumbnailUrl ?? null,
                                      price: c?.price ?? null,
                                      isOffSale: c?.isOffSale ?? null,
                                      creatorName: c?.creatorName ?? null,
                                    },
                                  })
                                }
                              >
                                <Eye size={13} />
                              </button>
                            )}

                            <button
                              type="button"
                              className={`icon-btn worn-action-btn ${inWardrobe ? "active" : ""}`}
                              title={
                                inWardrobe
                                  ? "Saved in Accessories (click to remove)"
                                  : "Save item to Accessories"
                              }
                              onClick={() =>
                                toggleWardrobeItem({
                                  id: entry.assetId,
                                  itemType: "Asset",
                                  name: c?.name || `Asset ${entry.assetId}`,
                                  assetType: entry.assetType,
                                  creatorName: c?.creatorName ?? null,
                                  price: c?.price ?? null,
                                  isOffSale: c?.isOffSale ?? null,
                                  thumbnailUrl: c?.thumbnailUrl ?? null,
                                  catalogUrl,
                                })
                              }
                            >
                              <Bookmark
                                size={13}
                                color={inWardrobe ? "var(--bookmark)" : "currentColor"}
                                fill={inWardrobe ? "var(--bookmark)" : "none"}
                              />
                            </button>

                            <a
                              className="icon-btn worn-action-btn"
                              href={catalogUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open on Roblox Catalog"
                            >
                              <ExternalLink size={13} />
                            </a>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Collapsible Saved Revisions (last 5 edits) */}
                {inspectedOutfit.revisions && inspectedOutfit.revisions.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="worn-accordion-btn"
                      onClick={() => setInspectRevisionsOpen((v) => !v)}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <History size={13} />
                        <span>Revisions ({inspectedOutfit.revisions.length})</span>
                      </span>
                      {inspectRevisionsOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>

                    {inspectRevisionsOpen && (
                      <div className="worn-grid">
                        {inspectedOutfit.revisions.map((rev, idx) => (
                          <div key={`${rev.savedAt}-${idx}`} className="worn-row">
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontWeight: 500 }}>
                                {new Date(rev.savedAt).toLocaleString()}
                              </div>
                              <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>
                                {rev.recipe.rigType} ·{" "}
                                {rev.recipe.items.filter(isWearableAsset).length} items
                              </div>
                            </div>
                            <button
                              type="button"
                              className="chip-btn"
                              onClick={() => restoreOutfitRevision(inspectedOutfit.id, idx)}
                            >
                              <RotateCcw size={11} />
                              <span>Restore</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {/* Collapsible Animations & Emotes (Lossless HumanoidDescription data) */}
                {(inspectedAnimations.length > 0 || inspectedEmotes.length > 0) && (
                  <>
                    <button
                      type="button"
                      className="worn-accordion-btn"
                      onClick={() => setInspectAnimationsOpen((v) => !v)}
                    >
                      <span>
                        Animations & Pose ({inspectedAnimations.length}
                        {inspectedEmotes.length > 0 ? ` + ${inspectedEmotes.length} emotes` : ""})
                      </span>
                      {inspectAnimationsOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>

                    {inspectAnimationsOpen && (
                      <div className="worn-grid">
                        {inspectedAnimations.map((entry) => {
                          const c = entry.cached;
                          const catalogUrl = `https://www.roblox.com/catalog/${entry.assetId}`;
                          return (
                            <div key={entry.assetId} className="worn-row">
                              {c?.thumbnailUrl && <img src={c.thumbnailUrl} alt={c.name} />}
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div
                                  style={{
                                    fontWeight: 500,
                                    whiteSpace: "nowrap",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  {c?.name || `Asset ${entry.assetId}`}
                                </div>
                                <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>
                                  {entry.assetType}
                                  {c?.creatorName ? ` · ${c.creatorName}` : ""}
                                </div>
                              </div>
                              <a
                                className="icon-btn worn-action-btn"
                                href={catalogUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open on Roblox Catalog"
                              >
                                <ExternalLink size={13} />
                              </a>
                            </div>
                          );
                        })}

                        {inspectedEmotes.map((em) => (
                          <div key={`emote-${em.assetId}-${em.position}`} className="worn-row">
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div
                                style={{
                                  fontWeight: 500,
                                  whiteSpace: "nowrap",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {em.assetName || `Emote ${em.assetId}`}
                              </div>
                              <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>
                                Emote Slot #{em.position} · ID {em.assetId}
                              </div>
                            </div>
                            <a
                              className="icon-btn worn-action-btn"
                              href={`https://www.roblox.com/catalog/${em.assetId}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open on Roblox Catalog"
                            >
                              <ExternalLink size={13} />
                            </a>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
