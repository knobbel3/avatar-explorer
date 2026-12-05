"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  Check,
  ChevronDown,
  Eye,
  Link2,
  Loader2,
  Package,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useStudio } from "@/components/StudioProvider";
import {
  CATALOG_SORT_OPTIONS,
  DEFAULT_CATALOG_PARENTS,
  MOTION_ASSETS_FILTER_ID,
  catalogTypeFilterParams,
  formatCatalogPriceLabel,
  getCachedCatalogSearch,
  mergeLiveTaxonomyWithDefaults,
  setCachedCatalogSearch,
  type CatalogParentCategorySpec,
  type CatalogSubFilterSpec,
} from "@/lib/catalog-taxonomy";
import { isAnimationAsset, parseCatalogInput } from "@/lib/outfit-utils";
import type {
  CatalogItemSummaryResponse,
  CatalogSearchItem,
  CatalogSearchResponse,
  CatalogTaxonomyResponse,
  OutfitAssetEntry,
} from "@/lib/types";
import type { ItemDetailTarget } from "./ItemDetailModal";

export interface CatalogCreatorFilter {
  name: string;
  type?: "User" | "Group" | null;
}

interface CreatorCatalogTabProps {
  equippedAssetIds: ReadonlySet<number>;
  authNonce: number;
  creatorFilter: CatalogCreatorFilter | null;
  onClearCreatorFilter: () => void;
  onTryAsset: (entry: OutfitAssetEntry) => void;
  onInspectItem: (target: ItemDetailTarget) => void;
  onRequireAuth: () => void;
}

export function CreatorCatalogTab({
  equippedAssetIds,
  authNonce,
  creatorFilter,
  onClearCreatorFilter,
  onTryAsset,
  onInspectItem,
  onRequireAuth,
}: CreatorCatalogTabProps) {
  const { authSession, wardrobeMap, toggleWardrobeItem, pushToast } = useStudio();
  const isAuthed = authSession.status === "authenticated";

  const [parents, setParents] = useState<CatalogParentCategorySpec[]>(() => [
    ...DEFAULT_CATALOG_PARENTS,
  ]);
  const [parentId, setParentId] = useState<string>("all");
  const [subFilterId, setSubFilterId] = useState<string>("");

  const [keywordDraft, setKeywordDraft] = useState("");
  const [submittedKeyword, setSubmittedKeyword] = useState("");
  const [sortType, setSortType] = useState<number>(0);

  const [freeOnly, setFreeOnly] = useState(false);
  const [limitedOnly, setLimitedOnly] = useState(false);
  const [includeOffSale, setIncludeOffSale] = useState(false);
  const [minPriceDraft, setMinPriceDraft] = useState("");
  const [maxPriceDraft, setMaxPriceDraft] = useState("");
  const [minPrice, setMinPrice] = useState<number | null>(null);
  const [maxPrice, setMaxPrice] = useState<number | null>(null);
  const [pricePopoverOpen, setPricePopoverOpen] = useState(false);

  const [directInput, setDirectInput] = useState("");
  const [directLoading, setDirectLoading] = useState(false);

  const [items, setItems] = useState<CatalogSearchItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rateLimitWait, setRateLimitWait] = useState<number>(0);

  const reqSeqRef = useRef(0);
  const priceAnchorRef = useRef<HTMLDivElement | null>(null);

  // Hydrate live Roblox taxonomy once in background
  useEffect(() => {
    let cancelled = false;
    fetch("/api/catalog/taxonomy")
      .then((res) => (res.ok ? (res.json() as Promise<CatalogTaxonomyResponse>) : null))
      .then((data) => {
        if (!cancelled && data?.categories?.length) {
          setParents(mergeLiveTaxonomyWithDefaults(data));
        }
      })
      .catch(() => {
        // Keep static verified fallback
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Rate limit countdown ticker
  useEffect(() => {
    if (rateLimitWait <= 0) return;
    const t = setInterval(() => {
      setRateLimitWait((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [rateLimitWait]);

  // Close price popover on outside click
  useEffect(() => {
    if (!pricePopoverOpen) return;
    const onDown = (e: MouseEvent) => {
      if (priceAnchorRef.current && !priceAnchorRef.current.contains(e.target as Node)) {
        setPricePopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [pricePopoverOpen]);

  const activeParent = useMemo(
    () => parents.find((p) => p.id === parentId) || parents[0],
    [parentId, parents]
  );

  const activeSubFilter: CatalogSubFilterSpec | null = useMemo(() => {
    if (!activeParent || activeParent.subfilters.length === 0) return null;
    return (
      activeParent.subfilters.find((s) => s.id === subFilterId) ||
      activeParent.subfilters[0]
    );
  }, [activeParent, subFilterId]);

  const effectiveMinPrice = freeOnly ? 0 : minPrice;
  const effectiveMaxPrice = freeOnly ? 0 : maxPrice;

  const queryParamsString = useMemo(() => {
    const qs = catalogTypeFilterParams(activeParent, activeSubFilter);

    if (submittedKeyword) qs.set("q", submittedKeyword);
    qs.set("sortType", String(sortType));
    const sortSpec = CATALOG_SORT_OPTIONS.find((s) => s.id === sortType);
    if (sortSpec?.defaultAggregation !== undefined) {
      qs.set("sortAggregation", String(sortSpec.defaultAggregation));
    }
    if (effectiveMinPrice !== null) qs.set("minPrice", String(effectiveMinPrice));
    if (effectiveMaxPrice !== null) qs.set("maxPrice", String(effectiveMaxPrice));
    if (limitedOnly) qs.set("salesTypeFilter", "2");
    if (includeOffSale) qs.set("includeNotForSale", "true");
    if (creatorFilter?.name) {
      qs.set("creatorName", creatorFilter.name);
      if (creatorFilter.type) qs.set("creatorType", creatorFilter.type);
    }
    qs.set("limit", "60");
    return qs.toString();
  }, [
    activeParent,
    activeSubFilter,
    creatorFilter,
    effectiveMaxPrice,
    effectiveMinPrice,
    includeOffSale,
    limitedOnly,
    sortType,
    submittedKeyword,
  ]);

  const runSearch = useCallback(
    async (opts: { cursor?: string | null; append?: boolean; bypassCache?: boolean } = {}) => {
      const append = Boolean(opts.append && opts.cursor);
      const cacheKey = `${authNonce}|${queryParamsString}|cursor=${opts.cursor || ""}`;
      const seq = ++reqSeqRef.current;

      if (!append && !opts.bypassCache) {
        const cached = getCachedCatalogSearch(cacheKey);
        if (cached) {
          setItems(cached.items);
          setNextCursor(cached.nextCursor);
          setErrorMsg(null);
          setRateLimitWait(0);
          setLoading(false);
          setLoadingMore(false);
          return;
        }
      }

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setErrorMsg(null);
      }

      try {
        const qs = new URLSearchParams(queryParamsString);
        if (append && opts.cursor) qs.set("cursor", opts.cursor);

        const res = await fetch(`/api/catalog/search?${qs.toString()}`);
        const data = (await res.json().catch(() => ({}))) as Partial<CatalogSearchResponse> & {
          error?: string;
          retryAfterSeconds?: number;
        };

        if (reqSeqRef.current !== seq) return;

        if (!res.ok || !Array.isArray(data.items)) {
          if (res.status === 429) {
            setRateLimitWait(data.retryAfterSeconds || 10);
          }
          throw new Error(data.error || `Catalog search failed (HTTP ${res.status})`);
        }

        const responsePayload: CatalogSearchResponse = {
          items: data.items,
          nextCursor: data.nextCursor ?? null,
        };

        if (!append) {
          setCachedCatalogSearch(cacheKey, responsePayload);
          setItems(responsePayload.items);
        } else {
          setItems((prev) => {
            const seen = new Set(prev.map((p) => p.key));
            const merged = [...prev];
            for (const it of responsePayload.items) {
              if (!seen.has(it.key)) {
                seen.add(it.key);
                merged.push(it);
              }
            }
            return merged;
          });
        }
        setNextCursor(responsePayload.nextCursor);
        setRateLimitWait(0);
        setErrorMsg(null);
      } catch (err) {
        if (reqSeqRef.current !== seq) return;
        setErrorMsg(err instanceof Error ? err.message : "Failed to load Roblox Catalog");
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [authNonce, queryParamsString]
  );

  // Run search cleanly when query parameters change (hits client cache first!)
  useEffect(() => {
    void runSearch();
  }, [runSearch]);

  const handleKeywordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittedKeyword(keywordDraft.trim());
  };

  const handleClearKeyword = () => {
    setKeywordDraft("");
    setSubmittedKeyword("");
  };

  const handleSelectParent = (nextId: string) => {
    setParentId(nextId);
    const nextParent = parents.find((p) => p.id === nextId);
    setSubFilterId(nextParent?.subfilters[0]?.id || "");
  };

  const handleDirectLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCatalogInput(directInput);
    if (!parsed) {
      pushToast("Paste a numeric Asset/Bundle ID or Roblox catalog/bundle URL.", "error");
      return;
    }

    setDirectLoading(true);
    try {
      const apiType = parsed.kind === "bundle" ? "Bundle" : "Asset";
      const res = await fetch(`/api/catalog/assets/${parsed.id}?type=${apiType}`);
      const data = (await res.json().catch(() => ({}))) as Partial<CatalogItemSummaryResponse> & {
        error?: string;
      };
      if (!res.ok || !data.id) {
        throw new Error(data.error || `Item #${parsed.id} not found`);
      }
      onInspectItem({
        id: data.id,
        itemType: data.itemType || apiType,
        initialData: data,
      });
      setDirectInput("");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Could not resolve Roblox item", "error");
    } finally {
      setDirectLoading(false);
    }
  };

  const handleCardTry = (item: CatalogSearchItem) => {
    if (item.itemType === "Bundle") {
      onInspectItem({
        id: item.id,
        itemType: "Bundle",
        initialData: {
          name: item.name,
          assetType: item.assetType,
          bundleTypeId: item.bundleTypeId,
          description: item.description,
          creatorName: item.creatorName,
          creatorType: item.creatorType,
          creatorHasVerifiedBadge: item.creatorHasVerifiedBadge,
          price: item.price,
          isOffSale: item.isOffSale,
          isLimited: item.isLimited,
          lowestResalePrice: item.lowestResalePrice,
          favoriteCount: item.favoriteCount,
          thumbnailUrl: item.thumbnailUrl,
          catalogUrl: item.catalogUrl,
          bundleItems: item.bundledItems,
        },
      });
      return;
    }

    onTryAsset({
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
  };

  const priceFilterActive = !freeOnly && (minPrice !== null || maxPrice !== null);

  return (
    <div className="creator-catalog-shell">
      {/* Row 1: Search + Sort + Quick Filters */}
      <div className="creator-catalog-controls">
        <form className="creator-catalog-search" onSubmit={handleKeywordSubmit}>
          <Search size={14} className="oc-search-icon" />
          <input
            type="text"
            value={keywordDraft}
            onChange={(e) => setKeywordDraft(e.target.value)}
            placeholder="Search Roblox Catalog (press Enter)…"
            aria-label="Search Roblox Catalog by keyword"
          />
          {keywordDraft && (
            <button
              type="button"
              className="oc-search-clear"
              title="Clear search"
              onClick={handleClearKeyword}
            >
              <X size={13} />
            </button>
          )}
          <button type="submit" className="chip-btn" style={{ flexShrink: 0 }}>
            Search
          </button>
        </form>

        <div className="creator-catalog-filters">
          <select
            className="creator-catalog-sort"
            value={sortType}
            aria-label="Sort catalog results"
            onChange={(e) => setSortType(Number(e.target.value))}
          >
            {CATALOG_SORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`chip-btn ${freeOnly ? "active" : ""}`}
            onClick={() => setFreeOnly((v) => !v)}
          >
            Free
          </button>

          <button
            type="button"
            className={`chip-btn ${limitedOnly ? "active" : ""}`}
            onClick={() => setLimitedOnly((v) => !v)}
          >
            Limited
          </button>

          <button
            type="button"
            className={`chip-btn ${includeOffSale ? "active" : ""}`}
            onClick={() => setIncludeOffSale((v) => !v)}
            title="Include off-sale catalog items"
          >
            Off-Sale
          </button>

          <div ref={priceAnchorRef} className="creator-price-anchor">
            <button
              type="button"
              className={`chip-btn ${priceFilterActive ? "active" : ""}`}
              disabled={freeOnly}
              onClick={() => setPricePopoverOpen((v) => !v)}
            >
              <SlidersHorizontal size={11} />
              <span>
                {priceFilterActive
                  ? `R$ ${minPrice ?? 0}–${maxPrice ?? "∞"}`
                  : "Price"}
              </span>
              <ChevronDown size={11} />
            </button>

            {pricePopoverOpen && (
              <form
                className="creator-price-popover"
                onSubmit={(e) => {
                  e.preventDefault();
                  const mn = minPriceDraft.trim() !== "" ? Number(minPriceDraft) : null;
                  const mx = maxPriceDraft.trim() !== "" ? Number(maxPriceDraft) : null;
                  setMinPrice(mn !== null && Number.isFinite(mn) && mn >= 0 ? mn : null);
                  setMaxPrice(mx !== null && Number.isFinite(mx) && mx >= 0 ? mx : null);
                  setPricePopoverOpen(false);
                }}
              >
                <div className="creator-price-inputs">
                  <input
                    type="number"
                    min={0}
                    placeholder="Min R$"
                    value={minPriceDraft}
                    onChange={(e) => setMinPriceDraft(e.target.value)}
                  />
                  <span>–</span>
                  <input
                    type="number"
                    min={0}
                    placeholder="Max R$"
                    value={maxPriceDraft}
                    onChange={(e) => setMaxPriceDraft(e.target.value)}
                  />
                </div>
                <div className="creator-price-actions">
                  <button
                    type="button"
                    className="chip-btn"
                    onClick={() => {
                      setMinPriceDraft("");
                      setMaxPriceDraft("");
                      setMinPrice(null);
                      setMaxPrice(null);
                      setPricePopoverOpen(false);
                    }}
                  >
                    Clear
                  </button>
                  <button type="submit" className="chip-btn active">
                    Apply
                  </button>
                </div>
              </form>
            )}
          </div>

          {creatorFilter && (
            <span className="creator-filter-chip">
              <span>Creator: {creatorFilter.name}</span>
              <button
                type="button"
                title="Clear creator filter"
                onClick={onClearCreatorFilter}
              >
                <X size={11} />
              </button>
            </span>
          )}
        </div>
      </div>

      {/* Row 2: General Parent Tabs */}
      <div className="creator-catalog-parents" role="tablist" aria-label="Catalog categories">
        {parents.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={p.id === activeParent.id}
            className={`creator-parent-pill ${p.id === activeParent.id ? "active" : ""}`}
            onClick={() => handleSelectParent(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Row 3: Contextual Sub-Filters */}
      {activeParent.subfilters.length > 0 && (
        <div className="creator-catalog-subs" role="tablist" aria-label={`${activeParent.label} filters`}>
          {activeParent.subfilters.map((sub) => {
            const active = activeSubFilter?.id === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`creator-sub-pill ${active ? "active" : ""}`}
                onClick={() => {
                  setSubFilterId(sub.id);
                  if (sub.id === MOTION_ASSETS_FILTER_ID) setIncludeOffSale(true);
                }}
              >
                {sub.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Non-destructive Rate-Limit / Error Banner */}
      {errorMsg && (
        <div className="creator-catalog-banner" role="alert">
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <AlertTriangle size={14} style={{ flexShrink: 0 }} />
            <span>
              {rateLimitWait > 0
                ? `Roblox catalog rate limit reached — retry in ${rateLimitWait}s`
                : errorMsg}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {!isAuthed && rateLimitWait > 0 && (
              <button type="button" className="chip-btn" onClick={onRequireAuth}>
                Connect Roblox
              </button>
            )}
            <button
              type="button"
              className="chip-btn"
              onClick={() => void runSearch({ bypassCache: true })}
            >
              <RefreshCw size={11} />
              <span>Retry</span>
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Results Grid */}
      <div className="creator-catalog-body">
        {loading && items.length === 0 ? (
          <div className="creator-catalog-empty">
            <Loader2 size={20} className="spin" />
            <span>Loading Roblox Catalog…</span>
          </div>
        ) : items.length === 0 ? (
          <div className="creator-catalog-empty">
            <p>
              {submittedKeyword
                ? `No items matched "${submittedKeyword}" in ${activeSubFilter?.label || activeParent.label}.`
                : "No catalog items found matching these filters."}
            </p>
            {(submittedKeyword || creatorFilter || freeOnly || limitedOnly) && (
              <button
                type="button"
                className="pill-btn"
                onClick={() => {
                  handleClearKeyword();
                  setFreeOnly(false);
                  setLimitedOnly(false);
                  setIncludeOffSale(false);
                  setMinPrice(null);
                  setMaxPrice(null);
                  setMinPriceDraft("");
                  setMaxPriceDraft("");
                  onClearCreatorFilter();
                }}
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="creator-catalog-grid">
              {items.map((item) => {
                const isBundle = item.itemType === "Bundle";
                const wearing = !isBundle && equippedAssetIds.has(item.id);
                const isAnimation = !isBundle && isAnimationAsset(item);
                const saved = wardrobeMap.has(item.key);
                const priceLabel = formatCatalogPriceLabel({
                  price: item.price,
                  isOffSale: item.isOffSale,
                  isLimited: item.isLimited,
                  lowestResalePrice: item.lowestResalePrice,
                });

                return (
                  <article
                    key={item.key}
                    className={`creator-item-card ${wearing ? "wearing" : ""}`}
                  >
                    <button
                      type="button"
                      className="creator-item-hit"
                      title={`View details for ${item.name}`}
                      onClick={() =>
                        onInspectItem({
                          id: item.id,
                          itemType: item.itemType,
                          initialData: {
                            name: item.name,
                            assetType: item.assetType,
                            assetTypeId: item.assetTypeId,
                            bundleTypeId: item.bundleTypeId,
                            description: item.description,
                            creatorName: item.creatorName,
                            creatorType: item.creatorType,
                            creatorHasVerifiedBadge: item.creatorHasVerifiedBadge,
                            price: item.price,
                            isOffSale: item.isOffSale,
                            isLimited: item.isLimited,
                            lowestResalePrice: item.lowestResalePrice,
                            favoriteCount: item.favoriteCount,
                            thumbnailUrl: item.thumbnailUrl,
                            catalogUrl: item.catalogUrl,
                            bundleItems: item.bundledItems,
                          },
                        })
                      }
                    >
                      <div className="creator-item-thumb">
                        {item.thumbnailUrl ? (
                          <img src={item.thumbnailUrl} alt={item.name} loading="lazy" />
                        ) : (
                          <span>{item.assetType}</span>
                        )}

                        {wearing && (
                          <span
                            className="oc-acc-wearing-badge"
                            title={isAnimation ? "Currently equipped" : "Currently worn"}
                          >
                            <Check size={11} />
                          </span>
                        )}
                        {!wearing && isBundle && (
                          <span className="oc-acc-bundle-pill" title="Bundle">
                            <Package size={10} />
                          </span>
                        )}
                        {item.isLimited && (
                          <span className="creator-card-limited-pill">LTD</span>
                        )}
                      </div>

                      <div className="creator-item-meta">
                        <div className="creator-item-name" title={item.name}>
                          {item.name}
                        </div>
                        <div className="creator-item-sub">
                          <span className={priceLabel === "Off-Sale" ? "offsale" : "price"}>
                            {priceLabel}
                          </span>
                          {item.creatorName && (
                            <span className="creator-item-creator" title={item.creatorName}>
                              · {item.creatorName}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      className={`oc-acc-save-btn ${saved ? "active" : ""}`}
                      title={saved ? "Remove from Saved Items" : "Save item"}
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
                        size={12}
                        color={saved ? "var(--bookmark)" : "currentColor"}
                        fill={saved ? "var(--bookmark)" : "none"}
                      />
                    </button>

                    <div className="creator-item-footer">
                      <button
                        type="button"
                        className="chip-btn"
                        title="View item details, 3D preview & recommendations"
                        onClick={() =>
                          onInspectItem({
                            id: item.id,
                            itemType: item.itemType,
                            initialData: {
                              name: item.name,
                              assetType: item.assetType,
                              assetTypeId: item.assetTypeId,
                              bundleTypeId: item.bundleTypeId,
                              description: item.description,
                              creatorName: item.creatorName,
                              creatorType: item.creatorType,
                              creatorHasVerifiedBadge: item.creatorHasVerifiedBadge,
                              price: item.price,
                              isOffSale: item.isOffSale,
                              isLimited: item.isLimited,
                              lowestResalePrice: item.lowestResalePrice,
                              favoriteCount: item.favoriteCount,
                              thumbnailUrl: item.thumbnailUrl,
                              catalogUrl: item.catalogUrl,
                              bundleItems: item.bundledItems,
                            },
                          })
                        }
                      >
                        <Eye size={11} />
                        <span>View</span>
                      </button>

                      <button
                        type="button"
                        className={`chip-btn ${wearing ? "active" : ""}`}
                        style={{ flex: 1, justifyContent: "center" }}
                        onClick={() => handleCardTry(item)}
                      >
                        {isBundle ? (
                          <>
                            <Package size={11} />
                            <span>View Parts</span>
                          </>
                        ) : wearing ? (
                          <>
                            <Check size={11} />
                            <span>{isAnimation ? "Equipped" : "Wearing"}</span>
                          </>
                        ) : (
                          <>
                            <Sparkles size={11} />
                            <span>{isAnimation ? "Equip" : "Try"}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
        {nextCursor && !loading && (
          <div className="creator-catalog-more">
            <button
              type="button"
              className="pill-btn"
              disabled={loadingMore}
              onClick={() => void runSearch({ cursor: nextCursor, append: true })}
            >
              {loadingMore ? (
                <>
                  <Loader2 size={13} className="spin" />
                  <span>Loading more…</span>
                </>
              ) : (
                <span>Load More Items</span>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Dedicated Direct Item ID / URL Lookup Bar (zero catalog search traffic!) */}
      <form className="creator-catalog-direct-bar" onSubmit={handleDirectLookup}>
        <Link2 size={14} color="var(--muted)" style={{ flexShrink: 0 }} />
        <input
          type="text"
          value={directInput}
          onChange={(e) => setDirectInput(e.target.value)}
          placeholder="Paste Roblox Catalog URL or Asset/Bundle ID (inspects directly without rate-limited search)…"
          aria-label="Enter Roblox Catalog item URL or ID"
        />
        <button
          type="submit"
          className="pill-btn primary"
          disabled={directLoading || !directInput.trim()}
          style={{ height: 30, padding: "0 12px", fontSize: "0.75rem", flexShrink: 0 }}
        >
          {directLoading ? <Loader2 size={12} className="spin" /> : "Inspect"}
        </button>
      </form>
    </div>
  );
}
