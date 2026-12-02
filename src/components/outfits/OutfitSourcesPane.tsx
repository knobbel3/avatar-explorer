"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Check,
  Copy,
  Loader2,
  Package,
  Search,
  Shirt,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useStudio } from "@/components/StudioProvider";
import {
  compactAssetType,
  isWearableAsset,
  parseCatalogInput,
} from "@/lib/outfit-utils";
import type {
  AvatarSpecResponse,
  CatalogItemSummaryResponse,
  CatalogSearchItem,
  CatalogSearchResponse,
  OutfitAssetEntry,
  OutfitRecipe,
  SavedWardrobeItem,
  SearchUsersResponse,
} from "@/lib/types";

export type SourcesPaneTab = "accessories" | "players" | "outfits";
type AccessoriesSourceMode = "catalog" | "saved";

interface CatalogCategorySpec {
  id: string;
  label: string;
  group?: "Accessories" | "Classic Clothing" | "Layered Clothing" | "Heads, Faces & Body";
  category: number;
  subcategory?: number;
}

const CATALOG_CATEGORIES: ReadonlyArray<CatalogCategorySpec> = [
  { id: "all", label: "All Wearables", category: 1 },
  { id: "hat", label: "Hats & Head", group: "Accessories", category: 11, subcategory: 54 },
  { id: "hair", label: "Hair", group: "Accessories", category: 18, subcategory: 20 },
  { id: "face-acc", label: "Face Accessories", group: "Accessories", category: 11, subcategory: 21 },
  { id: "neck", label: "Neck", group: "Accessories", category: 11, subcategory: 22 },
  { id: "shoulder", label: "Shoulder", group: "Accessories", category: 11, subcategory: 23 },
  { id: "front", label: "Front", group: "Accessories", category: 11, subcategory: 24 },
  { id: "back", label: "Back", group: "Accessories", category: 11, subcategory: 25 },
  { id: "waist", label: "Waist", group: "Accessories", category: 11, subcategory: 26 },
  { id: "gear", label: "Gear", group: "Accessories", category: 11, subcategory: 5 },
  { id: "shirt", label: "Classic Shirts", group: "Classic Clothing", category: 3, subcategory: 56 },
  { id: "pants", label: "Classic Pants", group: "Classic Clothing", category: 3, subcategory: 57 },
  { id: "tshirt", label: "Classic T-Shirts", group: "Classic Clothing", category: 3, subcategory: 55 },
  { id: "jacket", label: "Jackets", group: "Layered Clothing", category: 3, subcategory: 61 },
  { id: "sweater", label: "Sweaters", group: "Layered Clothing", category: 3, subcategory: 62 },
  { id: "lc-shirt", label: "3D Shirts", group: "Layered Clothing", category: 3, subcategory: 59 },
  { id: "lc-pants", label: "3D Pants", group: "Layered Clothing", category: 3, subcategory: 60 },
  { id: "dress", label: "Dresses & Skirts", group: "Layered Clothing", category: 3, subcategory: 65 },
  { id: "shoes", label: "Shoes", group: "Layered Clothing", category: 3, subcategory: 64 },
  {
    id: "dynamic-head",
    label: "Dynamic Heads",
    group: "Heads, Faces & Body",
    category: 18,
    subcategory: 66,
  },
  {
    id: "classic-face",
    label: "Classic Faces",
    group: "Heads, Faces & Body",
    category: 18,
    subcategory: 10,
  },
  {
    id: "classic-head",
    label: "Classic Heads",
    group: "Heads, Faces & Body",
    category: 18,
    subcategory: 15,
  },
  {
    id: "body-bundles",
    label: "Body Bundles",
    group: "Heads, Faces & Body",
    category: 18,
    subcategory: 37,
  },
];

const CATEGORY_GROUPS: ReadonlyArray<NonNullable<CatalogCategorySpec["group"]>> = [
  "Accessories",
  "Classic Clothing",
  "Layered Clothing",
  "Heads, Faces & Body",
];

function matchesSavedCategory(item: SavedWardrobeItem, catId: string): boolean {
  if (catId === "all") return true;
  const t = compactAssetType(item.assetType);
  switch (catId) {
    case "hat":
      return t === "hat" || t === "hataccessory";
    case "hair":
      return t === "hair" || t === "hairaccessory";
    case "face-acc":
      return t === "faceaccessory" || t === "eyebrowaccessory" || t === "eyelashaccessory";
    case "neck":
      return t === "neckaccessory";
    case "shoulder":
      return t === "shoulderaccessory";
    case "front":
      return t === "frontaccessory";
    case "back":
      return t === "backaccessory";
    case "waist":
      return t === "waistaccessory";
    case "gear":
      return t === "gear";
    case "shirt":
      return t === "shirt";
    case "pants":
      return t === "pants";
    case "tshirt":
      return t === "tshirt" || t === "shirtgraphic";
    case "jacket":
      return t === "jacketaccessory";
    case "sweater":
      return t === "sweateraccessory";
    case "lc-shirt":
      return t === "shirtaccessory" || t === "tshirtaccessory";
    case "lc-pants":
      return t === "pantsaccessory" || t === "shortsaccessory";
    case "dress":
      return t === "dressskirtaccessory";
    case "shoes":
      return t === "leftshoeaccessory" || t === "rightshoeaccessory" || t.includes("shoe");
    case "dynamic-head":
      return t === "dynamichead";
    case "classic-face":
      return t === "face";
    case "classic-head":
      return t === "head";
    case "body-bundles":
      return (
        item.itemType === "Bundle" ||
        t === "torso" ||
        t === "leftarm" ||
        t === "rightarm" ||
        t === "leftleg" ||
        t === "rightleg"
      );
    default:
      return true;
  }
}

function formatPriceTag(
  price: number | null | undefined,
  isOffSale: boolean | null | undefined,
  fallbackType?: string
): string {
  if (isOffSale) return "Off-Sale";
  if (price === 0) return "Free";
  if (typeof price === "number") return `R$ ${price.toLocaleString()}`;
  return fallbackType || "Accessory";
}

function parseUserIdInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    return Number.isInteger(id) && id > 0 ? id : null;
  }
  const urlMatch = trimmed.match(/roblox\.com\/users\/(\d+)/i);
  if (urlMatch) {
    const id = Number(urlMatch[1]);
    return Number.isInteger(id) && id > 0 ? id : null;
  }
  return null;
}

interface OutfitSourcesPaneProps {
  recipe: OutfitRecipe;
  onToggleAsset: (entry: OutfitAssetEntry) => void;
  onToggleBundleItems: (entries: OutfitAssetEntry[]) => void;
  onReplaceOutfit: (recipe: OutfitRecipe, suggestedName?: string, linkedId?: string | null) => void;
  onMixItems: (
    items: OutfitAssetEntry[],
    opts?: { bodyFromRecipe?: OutfitRecipe; mode?: "add" | "replace" }
  ) => void;
}

export function OutfitSourcesPane({
  recipe,
  onToggleAsset,
  onToggleBundleItems,
  onReplaceOutfit,
  onMixItems,
}: OutfitSourcesPaneProps) {
  const {
    allWardrobeItems,
    allOutfitItems,
    wardrobeMap,
    toggleWardrobeItem,
    removeOutfitsWithUndo,
    duplicateCustomOutfit,
    pushToast,
  } = useStudio();

  const [tab, setTab] = useState<SourcesPaneTab>("accessories");

  // Accessories tab state
  const [sourceMode, setSourceMode] = useState<AccessoriesSourceMode>("catalog");
  const [categoryId, setCategoryId] = useState<string>("all");
  const [accQuery, setAccQuery] = useState("");
  const [catalogItems, setCatalogItems] = useState<CatalogSearchItem[]>([]);
  const [catalogCursor, setCatalogCursor] = useState<string | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogLoadingMore, setCatalogLoadingMore] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [directItem, setDirectItem] = useState<CatalogItemSummaryResponse | null>(null);
  const [loadingBundleId, setLoadingBundleId] = useState<number | null>(null);

  const bundleCacheRef = useRef<Map<number, CatalogItemSummaryResponse>>(new Map());
  const [bundleWearableIds, setBundleWearableIds] = useState<Map<number, number[]>>(
    () => new Map()
  );
  const catalogReqIdRef = useRef(0);

  // Players tab state
  const [playerInput, setPlayerInput] = useState("");
  const [loadingPlayer, setLoadingPlayer] = useState(false);
  const [playerError, setPlayerError] = useState<string | null>(null);

  // Outfits tab state
  const [outfitQuery, setOutfitQuery] = useState("");

  const activeCategory = useMemo(
    () => CATALOG_CATEGORIES.find((c) => c.id === categoryId) ?? CATALOG_CATEGORIES[0],
    [categoryId]
  );

  const equippedAssetIds = useMemo(
    () => new Set(recipe.items.map((i) => i.assetId)),
    [recipe.items]
  );

  const equippedBundleIds = useMemo(() => {
    const set = new Set<number>();
    for (const item of recipe.items) {
      if (item.cached?.bundle?.id) set.add(item.cached.bundle.id);
    }
    for (const [bundleId, ids] of bundleWearableIds) {
      if (ids.length > 0 && ids.every((id) => equippedAssetIds.has(id))) {
        set.add(bundleId);
      }
    }
    return set;
  }, [bundleWearableIds, equippedAssetIds, recipe.items]);

  const fetchCatalogPage = useCallback(
    async (opts: {
      cat: CatalogCategorySpec;
      keyword: string;
      cursor?: string | null;
      append?: boolean;
    }) => {
      const reqId = ++catalogReqIdRef.current;
      const append = Boolean(opts.append && opts.cursor);
      if (append) {
        setCatalogLoadingMore(true);
      } else {
        setCatalogLoading(true);
        setCatalogError(null);
      }

      try {
        const directTarget = !append ? parseCatalogInput(opts.keyword) : null;
        const cleanKeyword = directTarget ? "" : opts.keyword.trim();

        const qs = new URLSearchParams();
        qs.set("category", String(opts.cat.category));
        if (opts.cat.subcategory) qs.set("subcategory", String(opts.cat.subcategory));
        if (cleanKeyword) qs.set("q", cleanKeyword);
        if (opts.cursor) qs.set("cursor", opts.cursor);
        qs.set("limit", "30");

        const searchPromise = fetch(`/api/catalog/search?${qs.toString()}`).then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as Partial<CatalogSearchResponse> & {
            error?: string;
          };
          if (!res.ok || !Array.isArray(data.items)) {
            throw new Error(data.error || `Catalog search failed (HTTP ${res.status})`);
          }
          return data as CatalogSearchResponse;
        });

        const directPromise = directTarget
          ? fetch(
              `/api/catalog/assets/${directTarget.id}?type=${
                directTarget.kind === "bundle" ? "Bundle" : "Asset"
              }`
            )
              .then(async (res) => {
                if (!res.ok) return null;
                return (await res.json()) as CatalogItemSummaryResponse;
              })
              .catch(() => null)
          : Promise.resolve(null);

        const [searchRes, directRes] = await Promise.all([searchPromise, directPromise]);
        if (catalogReqIdRef.current !== reqId) return;

        if (!append) {
          setDirectItem(directRes);
          setCatalogItems(searchRes.items);
        } else {
          setCatalogItems((prev) => {
            const seen = new Set(prev.map((p) => p.key));
            const merged = [...prev];
            for (const item of searchRes.items) {
              if (!seen.has(item.key)) {
                seen.add(item.key);
                merged.push(item);
              }
            }
            return merged;
          });
        }
        setCatalogCursor(searchRes.nextCursor ?? null);
      } catch (err) {
        if (catalogReqIdRef.current !== reqId) return;
        setCatalogError(
          err instanceof Error ? err.message : "Failed to load Roblox Catalog items"
        );
      } finally {
        if (catalogReqIdRef.current === reqId) {
          setCatalogLoading(false);
          setCatalogLoadingMore(false);
        }
      }
    },
    []
  );

  // Trigger catalog search cleanly when tab/mode/category/query updates
  useEffect(() => {
    if (tab !== "accessories" || sourceMode !== "catalog") return;
    const delay = accQuery.trim() ? 320 : 0;
    const timer = setTimeout(() => {
      void fetchCatalogPage({
        cat: activeCategory,
        keyword: accQuery,
        cursor: null,
        append: false,
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [accQuery, activeCategory, fetchCatalogPage, sourceMode, tab]);

  const filteredSaved = useMemo(() => {
    const q = accQuery.trim().toLowerCase();
    return allWardrobeItems.filter((item) => {
      if (!matchesSavedCategory(item, categoryId)) return false;
      if (!q) return true;
      return `${item.name} ${item.creatorName || ""} ${item.tags.join(" ")} ${item.assetType}`
        .toLowerCase()
        .includes(q);
    });
  }, [accQuery, allWardrobeItems, categoryId]);

  const filteredOutfits = useMemo(() => {
    const q = outfitQuery.trim().toLowerCase();
    const list = [...allOutfitItems].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return list;
    return list.filter((o) =>
      `${o.name} ${o.note} ${o.tags.join(" ")}`.toLowerCase().includes(q)
    );
  }, [allOutfitItems, outfitQuery]);

  const displayedCatalogItems = useMemo(() => {
    if (!directItem) return catalogItems;
    const directCard: CatalogSearchItem = {
      key: directItem.key,
      id: directItem.id,
      itemType: directItem.itemType,
      name: directItem.name,
      assetType: directItem.assetType,
      creatorName: directItem.creatorName,
      price: directItem.price,
      isOffSale: directItem.isOffSale,
      thumbnailUrl: directItem.thumbnailUrl,
      catalogUrl: directItem.catalogUrl,
    };
    return [directCard, ...catalogItems.filter((i) => i.key !== directCard.key)];
  }, [catalogItems, directItem]);

  const handleEquipCatalogOrSavedItem = async (item: {
    id: number;
    itemType: "Asset" | "Bundle";
    name: string;
    assetType: string;
    assetTypeId?: number;
    creatorName: string | null;
    price: number | null;
    isOffSale: boolean | null;
    thumbnailUrl: string | null;
  }) => {
    if (item.itemType === "Asset") {
      onToggleAsset({
        assetId: item.id,
        assetType: item.assetType,
        ...(typeof item.assetTypeId === "number" ? { assetTypeId: item.assetTypeId } : {}),
        cached: {
          name: item.name,
          creatorName: item.creatorName,
          price: item.price,
          isOffSale: item.isOffSale,
          thumbnailUrl: item.thumbnailUrl,
          priceCheckedAt: Date.now(),
        },
      });
      return;
    }

    setLoadingBundleId(item.id);
    try {
      let details = bundleCacheRef.current.get(item.id) || null;
      if (!details) {
        const res = await fetch(`/api/catalog/assets/${item.id}?type=Bundle`);
        const data = (await res.json().catch(() => ({}))) as Partial<CatalogItemSummaryResponse> & {
          error?: string;
        };
        if (!res.ok || !data.id) {
          throw new Error(data.error || `Failed to load bundle (${res.status})`);
        }
        details = data as CatalogItemSummaryResponse;
        bundleCacheRef.current.set(item.id, details);
        const wIds = (details.bundleItems || []).map((w) => w.id);
        setBundleWearableIds((prev) => {
          const next = new Map(prev);
          next.set(item.id, wIds);
          return next;
        });
      }

      const wearables = details.bundleItems || [];
      if (wearables.length === 0) {
        pushToast(`Bundle "${item.name}" has no wearable body parts`, "error");
        return;
      }

      const bundleMeta = details.bundle || {
        id: item.id,
        name: details.name || item.name,
        price: details.price ?? item.price,
        isOffSale: details.isOffSale ?? item.isOffSale,
      };
      const now = Date.now();
      const entries: OutfitAssetEntry[] = wearables.map((w) => ({
        assetId: w.id,
        assetType: w.assetType || "Accessory",
        ...(typeof w.assetTypeId === "number" ? { assetTypeId: w.assetTypeId } : {}),
        cached: {
          name: w.name,
          creatorName: details.creatorName ?? item.creatorName,
          price: null,
          isOffSale: true,
          thumbnailUrl: details.thumbnailUrl ?? item.thumbnailUrl,
          priceCheckedAt: now,
          bundle: bundleMeta,
        },
      }));
      onToggleBundleItems(entries);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : `Could not load bundle "${item.name}"`,
        "error"
      );
    } finally {
      setLoadingBundleId(null);
    }
  };

  const handleLoadPlayerAvatar = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = playerInput.trim();
    if (!raw) return;

    setPlayerError(null);
    setLoadingPlayer(true);

    try {
      let targetUserId = parseUserIdInput(raw);
      const cleanName = raw.replace(/^@+/, "").trim();

      if (!targetUserId) {
        if (!cleanName) {
          setPlayerError("Enter a valid Roblox username or User ID.");
          return;
        }
        const searchRes = await fetch(`/api/users/search?q=${encodeURIComponent(cleanName)}`);
        const searchData = (await searchRes.json().catch(() => ({}))) as Partial<SearchUsersResponse> & {
          error?: string;
        };
        if (!searchRes.ok) {
          throw new Error(searchData.error || `User lookup failed (HTTP ${searchRes.status})`);
        }
        const users = searchData.users || [];
        const qLower = cleanName.toLowerCase();
        const exactUsername = users.find((u) => u.username.toLowerCase() === qLower);
        const exactDisplay = users.find((u) => u.displayName.toLowerCase() === qLower);
        const picked = exactUsername || exactDisplay || (users.length === 1 ? users[0] : null);

        if (!picked) {
          setPlayerError(`Player "${raw}" not found.`);
          return;
        }
        targetUserId = picked.id;
      }

      const specRes = await fetch(`/api/users/${targetUserId}/avatar-spec`);
      const specData = (await specRes.json().catch(() => ({}))) as Partial<AvatarSpecResponse> & {
        error?: string;
      };
      if (!specRes.ok || !specData.recipe) {
        throw new Error(specData.error || `Player "${raw}" could not be loaded.`);
      }

      const loadedName =
        specData.user?.username || specData.user?.displayName || cleanName || `Player ${targetUserId}`;
      onReplaceOutfit(specData.recipe, loadedName, null);
      pushToast(`Loaded @${loadedName}`, "success");
    } catch (err) {
      setPlayerError(
        err instanceof Error ? err.message : `Player "${raw}" could not be found.`
      );
    } finally {
      setLoadingPlayer(false);
    }
  };

  return (
    <aside className="oc-pane oc-pane-left" aria-label="Outfit Sources">
      <div className="oc-pane-tabs" role="tablist">
        {(
          [
            ["accessories", "Accessories", Shirt],
            ["players", "Players", Users],
            ["outfits", "Outfits", Sparkles],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`oc-pane-tab ${tab === key ? "active" : ""}`}
            onClick={() => setTab(key)}
          >
            <Icon size={13} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="oc-pane-body">
        {tab === "accessories" && (
          <div className="oc-section-col">
            <div className="oc-source-toggle" role="tablist" aria-label="Accessory source">
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === "catalog"}
                className={`oc-source-btn ${sourceMode === "catalog" ? "active" : ""}`}
                onClick={() => setSourceMode("catalog")}
              >
                Catalog
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === "saved"}
                className={`oc-source-btn ${sourceMode === "saved" ? "active" : ""}`}
                onClick={() => setSourceMode("saved")}
              >
                Saved ({allWardrobeItems.length})
              </button>
            </div>

            <div className="oc-search-row">
              <Search size={13} className="oc-search-icon" />
              <input
                type="text"
                value={accQuery}
                onChange={(e) => setAccQuery(e.target.value)}
                placeholder={
                  sourceMode === "catalog"
                    ? "Search catalog, Asset ID, or URL…"
                    : "Filter saved accessories…"
                }
              />
              {accQuery && (
                <button
                  type="button"
                  className="oc-search-clear"
                  onClick={() => setAccQuery("")}
                  title="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <select
              className="oc-cat-select"
              aria-label="Category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="all">All Wearables</option>
              {CATEGORY_GROUPS.map((group) => (
                <optgroup key={group} label={group}>
                  {CATALOG_CATEGORIES.filter((c) => c.group === group).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            {sourceMode === "catalog" ? (
              catalogLoading && displayedCatalogItems.length === 0 ? (
                <div className="oc-empty-hint">
                  <Loader2 size={18} className="spin" />
                  <p>Searching Roblox Catalog…</p>
                </div>
              ) : catalogError && displayedCatalogItems.length === 0 ? (
                <div className="oc-empty-hint">
                  <p>{catalogError}</p>
                  <button
                    type="button"
                    className="chip-btn"
                    onClick={() =>
                      void fetchCatalogPage({
                        cat: activeCategory,
                        keyword: accQuery,
                        cursor: null,
                        append: false,
                      })
                    }
                  >
                    Retry
                  </button>
                </div>
              ) : displayedCatalogItems.length === 0 ? (
                <div className="oc-empty-hint">
                  <p>No catalog items match your search.</p>
                </div>
              ) : (
                <>
                  {catalogError && (
                    <div className="oc-inline-error" role="alert">
                      {catalogError}
                    </div>
                  )}
                  <div className="oc-acc-grid">
                    {displayedCatalogItems.map((item) => {
                      const isBundle = item.itemType === "Bundle";
                      const wearing = isBundle
                        ? equippedBundleIds.has(item.id)
                        : equippedAssetIds.has(item.id);
                      const busyBundle = isBundle && loadingBundleId === item.id;
                      const saved = wardrobeMap.has(item.key);
                      const priceLabel = formatPriceTag(
                        item.price,
                        item.isOffSale,
                        item.assetType
                      );

                      return (
                        <div
                          key={item.key}
                          className={`oc-acc-card ${wearing ? "wearing" : ""}`}
                        >
                          <button
                            type="button"
                            className="oc-acc-card-hit"
                            disabled={busyBundle}
                            onClick={() => void handleEquipCatalogOrSavedItem(item)}
                            title={
                              isBundle
                                ? `${item.name} (Bundle · ${priceLabel})`
                                : `${item.name} (${priceLabel})`
                            }
                          >
                            <div className="oc-acc-thumb">
                              {item.thumbnailUrl ? (
                                <img src={item.thumbnailUrl} alt={item.name} loading="lazy" />
                              ) : (
                                <span>{item.assetType}</span>
                              )}
                              {busyBundle ? (
                                <span className="oc-acc-wearing-badge" title="Loading bundle…">
                                  <Loader2 size={11} className="spin" />
                                </span>
                              ) : wearing ? (
                                <span className="oc-acc-wearing-badge" title="Equipped">
                                  <Check size={11} />
                                </span>
                              ) : isBundle ? (
                                <span className="oc-acc-bundle-pill" title="Bundle">
                                  <Package size={10} />
                                </span>
                              ) : null}
                            </div>
                            <div className="oc-acc-name">{item.name}</div>
                            <div className="oc-acc-price">{priceLabel}</div>
                          </button>

                          <button
                            type="button"
                            className={`oc-acc-save-btn ${saved ? "active" : ""}`}
                            title={saved ? "Saved in Accessories" : "Save to Accessories"}
                            onClick={() =>
                              toggleWardrobeItem({
                                id: item.id,
                                itemType: item.itemType,
                                name: item.name,
                                assetType: item.assetType,
                                creatorName: item.creatorName,
                                price: item.price,
                                isOffSale: item.isOffSale,
                                thumbnailUrl: item.thumbnailUrl,
                                catalogUrl: item.catalogUrl,
                              })
                            }
                          >
                            <Bookmark
                              size={11}
                              color={saved ? "var(--bookmark)" : "currentColor"}
                              fill={saved ? "var(--bookmark)" : "none"}
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {catalogCursor && (
                    <button
                      type="button"
                      className="pill-btn"
                      disabled={catalogLoadingMore}
                      style={{ width: "100%", height: 30, fontSize: "0.75rem" }}
                      onClick={() =>
                        void fetchCatalogPage({
                          cat: activeCategory,
                          keyword: accQuery,
                          cursor: catalogCursor,
                          append: true,
                        })
                      }
                    >
                      {catalogLoadingMore ? (
                        <>
                          <Loader2 size={12} className="spin" />
                          <span>Loading…</span>
                        </>
                      ) : (
                        <span>Load More</span>
                      )}
                    </button>
                  )}
                </>
              )
            ) : filteredSaved.length === 0 ? (
              <div className="oc-empty-hint">
                <p>
                  {allWardrobeItems.length === 0
                    ? "No saved items yet. Bookmark items from Catalog or Explorer."
                    : "No saved items match this category or search."}
                </p>
              </div>
            ) : (
              <div className="oc-acc-grid">
                {filteredSaved.map((item) => {
                  const isBundle = item.itemType === "Bundle";
                  const wearing = isBundle
                    ? equippedBundleIds.has(item.id)
                    : equippedAssetIds.has(item.id);
                  const busyBundle = isBundle && loadingBundleId === item.id;
                  const priceLabel = formatPriceTag(item.price, item.isOffSale, item.assetType);

                  return (
                    <div
                      key={item.key}
                      className={`oc-acc-card ${wearing ? "wearing" : ""}`}
                    >
                      <button
                        type="button"
                        className="oc-acc-card-hit"
                        disabled={busyBundle}
                        onClick={() => void handleEquipCatalogOrSavedItem(item)}
                        title={item.name}
                      >
                        <div className="oc-acc-thumb">
                          {item.thumbnailUrl ? (
                            <img src={item.thumbnailUrl} alt={item.name} loading="lazy" />
                          ) : (
                            <span>{item.assetType}</span>
                          )}
                          {busyBundle ? (
                            <span className="oc-acc-wearing-badge" title="Loading bundle…">
                              <Loader2 size={11} className="spin" />
                            </span>
                          ) : wearing ? (
                            <span className="oc-acc-wearing-badge" title="Equipped">
                              <Check size={11} />
                            </span>
                          ) : isBundle ? (
                            <span className="oc-acc-bundle-pill" title="Bundle">
                              <Package size={10} />
                            </span>
                          ) : null}
                        </div>
                        <div className="oc-acc-name">{item.name}</div>
                        <div className="oc-acc-price">{priceLabel}</div>
                      </button>

                      <button
                        type="button"
                        className="oc-acc-save-btn active"
                        title="Remove from Saved Accessories"
                        onClick={() =>
                          toggleWardrobeItem({
                            id: item.id,
                            itemType: item.itemType,
                            name: item.name,
                            assetType: item.assetType,
                            creatorName: item.creatorName,
                            price: item.price,
                            isOffSale: item.isOffSale,
                            thumbnailUrl: item.thumbnailUrl,
                            catalogUrl: item.catalogUrl,
                          })
                        }
                      >
                        <Bookmark size={11} color="var(--bookmark)" fill="var(--bookmark)" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "players" && (
          <div className="oc-section-col">
            <form className="oc-player-lookup-form" onSubmit={handleLoadPlayerAvatar}>
              <input
                type="text"
                value={playerInput}
                onChange={(e) => {
                  setPlayerInput(e.target.value);
                  if (playerError) setPlayerError(null);
                }}
                placeholder="Username, User ID, or profile URL"
                aria-label="Roblox player username or ID"
              />
              <button
                type="submit"
                className="pill-btn primary"
                disabled={loadingPlayer || !playerInput.trim()}
                style={{ height: 30, padding: "0 10px", fontSize: "0.75rem", flexShrink: 0 }}
              >
                {loadingPlayer ? (
                  <Loader2 size={12} className="spin" />
                ) : (
                  "Load Avatar"
                )}
              </button>
            </form>

            {playerError && (
              <div className="oc-inline-error" role="alert">
                {playerError}
              </div>
            )}

            <p className="oc-scale-note">
              Enter any Roblox username, User ID, or profile URL to load their current avatar
              directly onto the stage.
            </p>
          </div>
        )}

        {tab === "outfits" && (
          <div className="oc-section-col">
            <div className="oc-search-row">
              <Search size={13} className="oc-search-icon" />
              <input
                type="text"
                value={outfitQuery}
                onChange={(e) => setOutfitQuery(e.target.value)}
                placeholder="Filter saved outfits…"
              />
              {outfitQuery && (
                <button
                  type="button"
                  className="oc-search-clear"
                  onClick={() => setOutfitQuery("")}
                  title="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {filteredOutfits.length === 0 ? (
              <div className="oc-empty-hint">
                <p>No saved outfits yet. Build one here or save one from Explorer.</p>
              </div>
            ) : (
              <div className="oc-outfit-list">
                {filteredOutfits.map((outfit) => {
                  const wearableCnt = outfit.recipe.items.filter(isWearableAsset).length;
                  return (
                    <div key={outfit.id} className="oc-saved-outfit-row">
                      <div className="oc-saved-outfit-thumb">
                        {outfit.thumbnailDataUrl ? (
                          <img src={outfit.thumbnailDataUrl} alt={outfit.name} />
                        ) : (
                          <Sparkles size={15} color="var(--muted)" />
                        )}
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="oc-saved-outfit-name" title={outfit.name}>
                          {outfit.name}
                        </div>
                        <div className="oc-saved-outfit-meta">
                          {outfit.recipe.rigType} · {wearableCnt} items
                        </div>
                      </div>
                      <div className="oc-saved-outfit-actions">
                        <button
                          type="button"
                          className="chip-btn"
                          title="Load outfit into editor"
                          onClick={() => onReplaceOutfit(outfit.recipe, outfit.name, outfit.id)}
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          className="chip-btn"
                          title="Mix this outfit's items into current draft"
                          onClick={() =>
                            onMixItems(outfit.recipe.items.filter(isWearableAsset), {
                              mode: "add",
                            })
                          }
                        >
                          Mix
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 26, height: 26 }}
                          title="Duplicate outfit"
                          onClick={() => duplicateCustomOutfit(outfit.id)}
                        >
                          <Copy size={12} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 26, height: 26 }}
                          title="Delete outfit"
                          onClick={() => removeOutfitsWithUndo([outfit.id])}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
