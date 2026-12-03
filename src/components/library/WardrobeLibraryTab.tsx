"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  CheckSquare,
  ExternalLink,
  Eye,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { SavedWardrobeItem, WardrobeSlotGroup } from "@/lib/types";
import { BulkSelectionBar } from "@/components/BulkSelectionBar";
import { useStudio } from "@/components/StudioProvider";

export type WardrobeSort = "newest" | "az" | "price-asc" | "price-desc" | "favorites";
export type WardrobeAvailabilityFilter = "all" | "onsale" | "free" | "offsale";
export type WardrobeUsageFilter = "all" | "unused" | "used";

const SLOT_TABS: Array<{ id: "all" | WardrobeSlotGroup; label: string }> = [
  { id: "all", label: "All" },
  { id: "hair", label: "Hair" },
  { id: "hat", label: "Hats" },
  { id: "face", label: "Face" },
  { id: "back", label: "Back" },
  { id: "accessories", label: "Accessories" },
  { id: "classic-clothing", label: "Classic Clothing" },
  { id: "layered-clothing", label: "Layered Clothing" },
  { id: "bundles", label: "Bundles" },
];

const SLOT_SHORT_LABELS: Record<WardrobeSlotGroup, string> = {
  hair: "Hair",
  hat: "Hat",
  face: "Face",
  back: "Back",
  accessories: "Accessory",
  "classic-clothing": "Classic",
  "layered-clothing": "Layered",
  bundles: "Bundle",
};

interface WardrobeLibraryTabProps {
  cardSize: number;
  initialTagItemKey?: string | null;
  equippedAssetIds?: ReadonlySet<number>;
  onViewOutfitsUsingAsset: (assetId: number, name: string) => void;
  onTryAsset?: (item: SavedWardrobeItem) => void;
  onInspectItem?: (target: { id: number; itemType: "Asset" | "Bundle"; initialData?: Partial<SavedWardrobeItem> }) => void;
  onMoreFromCreator?: (creatorName: string) => void;
  onAddSelectedToDraft?: (items: SavedWardrobeItem[]) => void;
  onStartOutfitFromSelected?: (items: SavedWardrobeItem[]) => void;
}

export function WardrobeLibraryTab({
  cardSize,
  initialTagItemKey,
  equippedAssetIds,
  onViewOutfitsUsingAsset,
  onTryAsset,
  onInspectItem,
  onMoreFromCreator,
  onAddSelectedToDraft,
  onStartOutfitFromSelected,
}: WardrobeLibraryTabProps) {
  const router = useRouter();
  const {
    allWardrobeItems,
    allWardrobeTags,
    allOutfitItems,
    addWardrobeByInput,
    updateWardrobeItemMeta,
    toggleWardrobeItemTag,
    bulkAddWardrobeTag,
    bulkRemoveWardrobeTag,
    removeWardrobeItemsWithUndo,
    clearAllWardrobeItems,
    refreshWardrobePrices,
  } = useStudio();

  const [addInput, setAddInput] = useState("");
  const [addingByUrl, setAddingByUrl] = useState(false);

  const [slotFilter, setSlotFilter] = useState<"all" | WardrobeSlotGroup>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [availability, setAvailability] = useState<WardrobeAvailabilityFilter>("all");
  const [usageFilter, setUsageFilter] = useState<WardrobeUsageFilter>("all");
  const [maxPriceInput, setMaxPriceInput] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<WardrobeSort>("newest");
  const [includeTags, setIncludeTags] = useState<string[]>([]);
  const [excludeTags, setExcludeTags] = useState<string[]>([]);
  const [untaggedOnly, setUntaggedOnly] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [confirmClear, setConfirmClear] = useState(false);

  const [quickTagKey, setQuickTagKey] = useState<string | null>(initialTagItemKey || null);
  const [quickTagDraft, setQuickTagDraft] = useState("");

  useEffect(() => {
    if (initialTagItemKey) {
      setQuickTagKey(initialTagItemKey);
    }
  }, [initialTagItemKey]);

  // Compute how many Saved Outfits reference each Asset ID
  const outfitUsageCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const outfit of allOutfitItems) {
      const seenInOutfit = new Set<number>();
      for (const entry of outfit.recipe.items) {
        if (!seenInOutfit.has(entry.assetId)) {
          seenInOutfit.add(entry.assetId);
          counts.set(entry.assetId, (counts.get(entry.assetId) || 0) + 1);
        }
      }
    }
    return counts;
  }, [allOutfitItems]);

  const slotCounts = useMemo(() => {
    const counts = new Map<"all" | WardrobeSlotGroup, number>();
    counts.set("all", allWardrobeItems.length);
    for (const item of allWardrobeItems) {
      counts.set(item.slotGroup, (counts.get(item.slotGroup) || 0) + 1);
    }
    return counts;
  }, [allWardrobeItems]);

  const maxPrice = maxPriceInput.trim() !== "" ? Number(maxPriceInput) : null;

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allWardrobeItems.filter((item) => {
      if (slotFilter !== "all" && item.slotGroup !== slotFilter) return false;
      if (favoritesOnly && !item.favorite) return false;

      if (availability === "free" && item.price !== 0) return false;
      if (availability === "offsale" && !item.isOffSale) return false;
      if (availability === "onsale" && (item.isOffSale || item.price === null)) return false;

      if (maxPrice !== null && Number.isFinite(maxPrice) && maxPrice >= 0) {
        if (item.isOffSale || item.price === null || item.price > maxPrice) return false;
      }

      const usedCount = item.itemType === "Asset" ? outfitUsageCounts.get(item.id) || 0 : 0;
      if (usageFilter === "unused" && usedCount > 0) return false;
      if (usageFilter === "used" && usedCount === 0) return false;

      const tags = item.tags || [];
      if (untaggedOnly) {
        if (tags.length > 0) return false;
      } else {
        if (includeTags.length > 0 && !includeTags.every((t) => tags.includes(t))) return false;
        if (excludeTags.length > 0 && excludeTags.some((t) => tags.includes(t))) return false;
      }

      if (q) {
        const hay =
          `${item.name} ${item.creatorName || ""} ${item.id} ${tags.join(" ")} ${item.note || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "favorites") {
        return Number(b.favorite) - Number(a.favorite) || b.savedAt - a.savedAt;
      }
      if (sortBy === "az") return a.name.localeCompare(b.name);
      if (sortBy === "price-asc") {
        const pa = a.isOffSale || a.price == null ? Number.MAX_SAFE_INTEGER : a.price;
        const pb = b.isOffSale || b.price == null ? Number.MAX_SAFE_INTEGER : b.price;
        return pa - pb;
      }
      if (sortBy === "price-desc") {
        const pa = a.isOffSale || a.price == null ? -1 : a.price;
        const pb = b.isOffSale || b.price == null ? -1 : b.price;
        return pb - pa;
      }
      return b.savedAt - a.savedAt;
    });

    return list;
  }, [
    allWardrobeItems,
    availability,
    excludeTags,
    favoritesOnly,
    includeTags,
    maxPrice,
    outfitUsageCounts,
    searchQuery,
    slotFilter,
    sortBy,
    untaggedOnly,
    usageFilter,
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
    const valid = new Set(allWardrobeItems.map((i) => i.key));
    setSelectedKeys((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const k of prev) {
        if (valid.has(k)) next.add(k);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [allWardrobeItems]);

  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClear]);

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectedItems = useMemo(
    () => allWardrobeItems.filter((i) => selectedKeys.has(i.key)),
    [allWardrobeItems, selectedKeys]
  );
  const selectedKeyArray = useMemo(() => selectedItems.map((i) => i.key), [selectedItems]);
  const allVisibleSelected =
    filteredItems.length > 0 && filteredItems.every((i) => selectedKeys.has(i.key));

  const handleToggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const item of filteredItems) next.delete(item.key);
        return next;
      });
    } else {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const item of filteredItems) next.add(item.key);
        return next;
      });
    }
  };

  const handleAddByUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addInput.trim() || addingByUrl) return;
    setAddingByUrl(true);
    try {
      const saved = await addWardrobeByInput(addInput, {
        actionLabel: "+ Tag",
        onAction: (item) => setQuickTagKey(item.key),
      });
      if (saved) setAddInput("");
    } finally {
      setAddingByUrl(false);
    }
  };

  const formatPriceBadge = (item: SavedWardrobeItem): { label: string; offSale: boolean } => {
    if (item.isOffSale) return { label: "Off-Sale", offSale: true };
    if (item.price === 0) return { label: "Free", offSale: false };
    if (item.price != null) return { label: `R$ ${item.price.toLocaleString()}`, offSale: false };
    return { label: "—", offSale: false };
  };

  return (
    <div className="lib-tab-body">
      {/* Add by Catalog URL / Asset ID Bar */}
      <form className="lib-add-url-bar" onSubmit={handleAddByUrl}>
        <Plus size={15} className="lib-search-icon" />
        <input
          type="text"
          value={addInput}
          onChange={(e) => setAddInput(e.target.value)}
          placeholder="Save any item by Asset ID, roblox.com/catalog/..., or roblox.com/bundles/..."
        />
        <button
          type="submit"
          className="pill-btn primary"
          disabled={!addInput.trim() || addingByUrl}
        >
          {addingByUrl ? <Loader2 size={13} className="spin" /> : <Plus size={13} />}
          <span>Save Accessory</span>
        </button>
      </form>

      {/* Auto-Slot Tabs */}
      <div className="lib-slot-tabs" role="tablist" aria-label="Accessory categories">
        {SLOT_TABS.map((tab) => {
          const count = slotCounts.get(tab.id) || 0;
          if (tab.id !== "all" && count === 0 && slotFilter !== tab.id) return null;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={slotFilter === tab.id}
              className={`lib-slot-pill ${slotFilter === tab.id ? "active" : ""}`}
              onClick={() => setSlotFilter(tab.id)}
            >
              <span>{tab.label}</span>
              <span className="count-pill">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Filter & Sort Toolbar */}
      <div className="lib-toolbar">
        <div className="lib-search-box">
          <Search size={14} className="lib-search-icon" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by item name, creator, #tag, or Asset ID..."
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
          <select
            className="lib-select"
            value={availability}
            onChange={(e) => setAvailability(e.target.value as WardrobeAvailabilityFilter)}
            aria-label="Filter availability"
          >
            <option value="all">Any Sale Status</option>
            <option value="onsale">On Sale</option>
            <option value="free">Free (R$ 0)</option>
            <option value="offsale">Off-Sale</option>
          </select>

          <input
            type="number"
            min={0}
            className="lib-price-input"
            value={maxPriceInput}
            onChange={(e) => setMaxPriceInput(e.target.value)}
            placeholder="Max R$"
            title="Maximum Robux price"
          />

          <select
            className="lib-select"
            value={usageFilter}
            onChange={(e) => setUsageFilter(e.target.value as WardrobeUsageFilter)}
            aria-label="Filter outfit usage"
          >
            <option value="all">All Usage</option>
            <option value="unused">Unused yet</option>
            <option value="used">Used in outfits</option>
          </select>

          <button
            type="button"
            className={`icon-btn ${favoritesOnly ? "active" : ""}`}
            onClick={() => setFavoritesOnly((v) => !v)}
            title="Favorites only"
          >
            <Star
              size={14}
              color={favoritesOnly ? "var(--bookmark)" : "currentColor"}
              fill={favoritesOnly ? "var(--bookmark)" : "none"}
            />
          </button>

          <select
            className="lib-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as WardrobeSort)}
            aria-label="Sort wardrobe"
          >
            <option value="newest">Newest Saved</option>
            <option value="favorites">Favorites First</option>
            <option value="az">Name A–Z</option>
            <option value="price-asc">Price: Low → High</option>
            <option value="price-desc">Price: High → Low</option>
          </select>

          <button
            type="button"
            className={`pill-btn ${selectMode ? "active" : ""}`}
            disabled={allWardrobeItems.length === 0}
            title="Toggle bulk multi-select mode"
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedKeys(new Set());
              setQuickTagKey(null);
            }}
          >
            <CheckSquare size={13} />
            <span>{selectMode ? "Done" : "Select"}</span>
          </button>

          <button
            type="button"
            className="pill-btn"
            disabled={refreshing || allWardrobeItems.length === 0}
            title="Refresh prices & availability from Roblox"
            onClick={async () => {
              setRefreshing(true);
              try {
                await refreshWardrobePrices();
              } finally {
                setRefreshing(false);
              }
            }}
          >
            <RefreshCw size={13} className={refreshing ? "spin" : ""} />
            <span>Prices</span>
          </button>

          {allWardrobeItems.length > 0 && (
            <button
              type="button"
              className={`pill-btn ${confirmClear ? "danger" : ""}`}
              title={
                confirmClear
                  ? "Click again to clear all saved accessories (with Undo)"
                  : "Clear all saved accessories"
              }
              onClick={() => {
                if (confirmClear) {
                  setConfirmClear(false);
                  setSelectMode(false);
                  setSelectedKeys(new Set());
                  clearAllWardrobeItems();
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

      {/* Tag Strip */}
      {allWardrobeTags.length > 0 && (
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

          {allWardrobeTags.map((t) => {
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
              Clear tags
            </button>
          )}
        </div>
      )}

      {/* Bulk Action Bar */}
      {selectMode && (
        <BulkSelectionBar
          allTags={allWardrobeTags}
          selectedItems={selectedItems}
          allVisibleSelected={allVisibleSelected}
          onToggleSelectAllVisible={handleToggleSelectAllVisible}
          extraActions={(() => {
            const selectedAssetIds = selectedItems
              .filter((i) => i.itemType === "Asset")
              .map((i) => i.id);
            return (
              <>
                <button
                  type="button"
                  className="chip-btn"
                  disabled={selectedAssetIds.length === 0}
                  title="Start a blank outfit wearing these selected items (Undoable)"
                  onClick={() => {
                    const assetItems = selectedItems.filter((i) => i.itemType === "Asset");
                    if (onStartOutfitFromSelected) {
                      onStartOutfitFromSelected(assetItems);
                      setSelectMode(false);
                      setSelectedKeys(new Set());
                    } else {
                      router.push(`/creator?startAssets=${selectedAssetIds.join(",")}`);
                    }
                  }}
                >
                  <Sparkles size={12} />
                  <span>Start Outfit</span>
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  disabled={selectedAssetIds.length === 0}
                  title="Equip these selected items onto your active draft"
                  onClick={() => {
                    const assetItems = selectedItems.filter((i) => i.itemType === "Asset");
                    if (onAddSelectedToDraft) {
                      onAddSelectedToDraft(assetItems);
                      setSelectMode(false);
                      setSelectedKeys(new Set());
                    } else {
                      router.push(`/creator?addAssets=${selectedAssetIds.join(",")}`);
                    }
                  }}
                >
                  <Plus size={12} />
                  <span>Add to Draft</span>
                </button>
              </>
            );
          })()}
          onBulkAddTag={(tag) => {
            if (selectedKeyArray.length > 0) bulkAddWardrobeTag(selectedKeyArray, tag);
          }}
          onBulkRemoveTag={(tag) => {
            if (selectedKeyArray.length > 0) bulkRemoveWardrobeTag(selectedKeyArray, tag);
          }}
          onBulkRemove={() => {
            if (selectedKeyArray.length === 0) return;
            removeWardrobeItemsWithUndo(selectedKeyArray);
            setSelectedKeys(new Set());
          }}
        />
      )}

      {/* Empty States */}
      {allWardrobeItems.length === 0 ? (
        <section className="hero-empty">
          <h2>No Saved Accessories Yet</h2>
          <p>
            Click the bookmark icon on any worn item in <strong>Avatar Explorer</strong> Quick-Look
            or inside a saved outfit—or paste a Roblox Catalog URL above—and items will automatically
            group by slot here.
          </p>
        </section>
      ) : filteredItems.length === 0 ? (
        <section className="hero-empty">
          <h2>No Accessories Match</h2>
          <p>Try switching category tabs or clearing active filters.</p>
        </section>
      ) : (
        <section
          className="lib-grid"
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(${Math.max(155, cardSize - 15)}px, 1fr))`,
          }}
        >
          {filteredItems.map((item) => {
            const selected = selectedKeys.has(item.key);
            const isWearing = item.itemType === "Asset" && Boolean(equippedAssetIds?.has(item.id));
            const usedCount =
              item.itemType === "Asset" ? outfitUsageCounts.get(item.id) || 0 : 0;
            const priceBadge = formatPriceBadge(item);
            const tagPopoverOpen = quickTagKey === item.key;

            return (
              <article
                key={item.key}
                className={`lib-card ${selected ? "selected" : ""} ${isWearing ? "wearing" : ""}`}
                onClick={() => {
                  if (selectMode) {
                    toggleSelect(item.key);
                  } else if (onInspectItem) {
                    onInspectItem({
                      id: item.id,
                      itemType: item.itemType,
                      initialData: item,
                    });
                  }
                }}
              >
                <div className="lib-card-stage">
                  {item.thumbnailUrl ? (
                    <img src={item.thumbnailUrl} alt={item.name} loading="lazy" />
                  ) : (
                    <div className="wall-placeholder">{SLOT_SHORT_LABELS[item.slotGroup]}</div>
                  )}

                  {selectMode ? (
                    <button
                      type="button"
                      className={`select-badge${selected ? " selected" : ""}`}
                      title={selected ? "Deselect" : "Select"}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(item.key);
                      }}
                    >
                      {selected && <Check size={13} />}
                    </button>
                  ) : (
                    <div className="lib-card-top-left" onClick={(e) => e.stopPropagation()}>
                      <span className="lib-mini-badge">
                        {SLOT_SHORT_LABELS[item.slotGroup]}
                      </span>
                      {isWearing && (
                        <span className="oc-acc-wearing-badge" style={{ position: "static" }} title="Currently worn">
                          <Check size={11} />
                        </span>
                      )}
                    </div>
                  )}

                  {!selectMode && usedCount > 0 && (
                    <div className="lib-card-bottom-left" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="lib-used-badge"
                        title={`Used in ${usedCount} saved outfit${usedCount === 1 ? "" : "s"} — click to view`}
                        onClick={() => onViewOutfitsUsingAsset(item.id, item.name)}
                      >
                        Used in {usedCount}
                      </button>
                    </div>
                  )}

                  {!selectMode && (
                    <div className="lib-card-top-right" onClick={(e) => e.stopPropagation()}>
                      {onInspectItem && (
                        <button
                          type="button"
                          className="lib-overlay-btn"
                          title="View item details, 3D preview & recommendations"
                          onClick={() =>
                            onInspectItem({
                              id: item.id,
                              itemType: item.itemType,
                              initialData: item,
                            })
                          }
                        >
                          <Eye size={13} />
                        </button>
                      )}

                      {item.itemType === "Asset" ? (
                        <button
                          type="button"
                          className={`lib-overlay-btn ${isWearing ? "active" : ""}`}
                          title={isWearing ? "Remove from active outfit" : "Try on active avatar"}
                          onClick={() => {
                            if (onTryAsset) onTryAsset(item);
                            else router.push(`/creator?addAsset=${item.id}`);
                          }}
                        >
                          {isWearing ? <Check size={13} /> : <Sparkles size={13} />}
                        </button>
                      ) : (
                        onInspectItem && (
                          <button
                            type="button"
                            className="lib-overlay-btn"
                            title="Inspect bundle pieces"
                            onClick={() =>
                              onInspectItem({
                                id: item.id,
                                itemType: "Bundle",
                                initialData: item,
                              })
                            }
                          >
                            <Package size={13} />
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        className={`lib-overlay-btn ${item.favorite ? "fav" : ""}`}
                        title={item.favorite ? "Unfavorite" : "Favorite"}
                        onClick={() =>
                          updateWardrobeItemMeta(item.key, { favorite: !item.favorite })
                        }
                      >
                        <Star
                          size={13}
                          color={item.favorite ? "var(--bookmark)" : "currentColor"}
                          fill={item.favorite ? "var(--bookmark)" : "none"}
                        />
                      </button>

                      <button
                        type="button"
                        className={`lib-overlay-btn ${tagPopoverOpen ? "active" : ""}`}
                        title="Edit #tags"
                        onClick={() => {
                          setQuickTagKey(tagPopoverOpen ? null : item.key);
                          setQuickTagDraft("");
                        }}
                      >
                        <Tag size={13} />
                      </button>

                      <a
                        className="lib-overlay-btn"
                        href={item.catalogUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open on Roblox Catalog"
                      >
                        <ExternalLink size={13} />
                      </a>

                      <button
                        type="button"
                        className="lib-overlay-btn"
                        title="Remove from Accessories"
                        onClick={() => removeWardrobeItemsWithUndo([item.key])}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="lib-card-body">
                  <div className="lib-card-title" title={item.name}>
                    {item.name}
                  </div>

                  <div className="lib-card-sub">
                    <span className={priceBadge.offSale ? "lib-offsale-dot" : "lib-price-text"}>
                      {priceBadge.label}
                    </span>
                    {item.creatorName && (
                      <>
                        <span>·</span>
                        <button
                          type="button"
                          className="lib-creator-link"
                          title={
                            onMoreFromCreator
                              ? `Browse catalog items by "${item.creatorName}"`
                              : `Filter Saved Items by creator "${item.creatorName}"`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onMoreFromCreator) onMoreFromCreator(item.creatorName!);
                            else setSearchQuery(item.creatorName!);
                          }}
                        >
                          {item.creatorName}
                        </button>
                      </>
                    )}
                  </div>

                  {item.tags.length > 0 && (
                    <div className="lib-card-tags" onClick={(e) => e.stopPropagation()}>
                      {item.tags.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="tag-pill mini"
                          onClick={() => cycleTagFilter(t)}
                        >
                          #{t}
                        </button>
                      ))}
                    </div>
                  )}

                  {tagPopoverOpen && (
                    <div className="lib-inline-tag-editor" onClick={(e) => e.stopPropagation()}>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!quickTagDraft.trim()) return;
                          toggleWardrobeItemTag(item.key, quickTagDraft);
                          setQuickTagDraft("");
                        }}
                      >
                        <input
                          type="text"
                          value={quickTagDraft}
                          onChange={(e) => setQuickTagDraft(e.target.value)}
                          placeholder="+ #tag (Enter)"
                          autoFocus
                        />
                      </form>
                      {item.tags.length > 0 && (
                        <div className="lib-card-tags">
                          {item.tags.map((t) => (
                            <span key={t} className="tag-pill mini active">
                              <span>#{t}</span>
                              <button
                                type="button"
                                className="tag-remove-x"
                                onClick={() => toggleWardrobeItemTag(item.key, t)}
                              >
                                <X size={9} />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
