"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  Eye,
  Heart,
  Loader2,
  Package,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useStudio } from "@/components/StudioProvider";
import {
  formatCatalogPriceLabel,
  getCachedItemSummary,
  getCachedRecommendations,
  isCatalogAnimationPack,
  setCachedItemSummary,
  setCachedRecommendations,
} from "@/lib/catalog-taxonomy";
import { isAnimationAsset } from "@/lib/outfit-utils";
import type {
  CatalogBundleAssetItem,
  CatalogItemSummaryResponse,
  CatalogRecommendationResponse,
  CatalogSearchItem,
  OutfitAssetEntry,
} from "@/lib/types";
import { Item3DViewer } from "./Item3DViewer";

export interface ItemDetailTarget {
  id: number;
  itemType: "Asset" | "Bundle";
  initialData?: Partial<CatalogItemSummaryResponse>;
  requireAssetType?: boolean;
}

interface ItemDetailModalProps {
  target: ItemDetailTarget | null;
  equippedAssetIds: ReadonlySet<number>;
  authNonce: number;
  onClose: () => void;
  onTryAsset: (entry: OutfitAssetEntry) => void;
  onTryBundleAll: (entries: OutfitAssetEntry[]) => void;
  onMoreFromCreator: (creatorName: string, creatorType?: "User" | "Group" | null) => void;
  onRequireAuth: () => void;
}

function buildEntryFromSummary(
  id: number,
  name: string,
  assetType: string,
  assetTypeId: number | undefined,
  summary: CatalogItemSummaryResponse | null,
  thumbnailUrl?: string | null
): OutfitAssetEntry {
  return {
    assetId: id,
    assetType: assetType || "Accessory",
    ...(typeof assetTypeId === "number" ? { assetTypeId } : {}),
    cached: {
      name,
      creatorName: summary?.creatorName ?? null,
      price: summary?.price ?? null,
      isOffSale: summary?.isOffSale ?? null,
      thumbnailUrl: thumbnailUrl ?? summary?.thumbnailUrl ?? null,
      priceCheckedAt: Date.now(),
      ...(summary?.bundle ? { bundle: summary.bundle } : {}),
    },
  };
}

function hasKnownPartType(part: CatalogBundleAssetItem): boolean {
  return (
    (Number.isInteger(part.assetTypeId) && (part.assetTypeId ?? 0) > 0) ||
    (Boolean(part.assetType) && part.assetType !== "Asset" && part.assetType !== "Accessory")
  );
}

export function ItemDetailModal({
  target,
  equippedAssetIds,
  authNonce,
  onClose,
  onTryAsset,
  onTryBundleAll,
  onMoreFromCreator,
  onRequireAuth,
}: ItemDetailModalProps) {
  const { wardrobeMap, toggleWardrobeItem, copyText } = useStudio();

  const [stack, setStack] = useState<ItemDetailTarget[]>([]);
  const [previewMode, setPreviewMode] = useState<"2d" | "3d">("2d");
  const [summary, setSummary] = useState<CatalogItemSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [recs, setRecs] = useState<CatalogSearchItem[]>([]);
  const [recsLoading, setRecsLoading] = useState(false);

  useEffect(() => {
    if (!target) {
      setStack([]);
      return;
    }
    setStack([target]);
  }, [target]);

  const current = stack.length > 0 ? stack[stack.length - 1] : null;
  const currentKey = current ? `${current.itemType}:${current.id}` : null;

  useEffect(() => {
    setPreviewMode("2d");
  }, [currentKey]);

  // Escape key closes modal
  useEffect(() => {
    if (!current) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [current, onClose]);

  // Load summary + recommendations
  useEffect(() => {
    if (!current || !currentKey) return;
    const controller = new AbortController();
    let cancelled = false;

    const cachedSum = getCachedItemSummary(currentKey);
    const seedSummary: CatalogItemSummaryResponse | null =
      cachedSum ||
      (current.initialData?.name
        ? {
            key: currentKey,
            id: current.id,
            itemType: current.itemType,
            name: current.initialData.name,
            assetType:
              current.initialData.assetType ||
              (current.itemType === "Bundle" ? "Bundle" : "Accessory"),
            ...(typeof current.initialData.assetTypeId === "number"
              ? { assetTypeId: current.initialData.assetTypeId }
              : {}),
            ...(typeof current.initialData.bundleTypeId === "number"
              ? { bundleTypeId: current.initialData.bundleTypeId }
              : {}),
            description: current.initialData.description ?? null,
            creatorName: current.initialData.creatorName ?? null,
            creatorType: current.initialData.creatorType ?? null,
            creatorTargetId: current.initialData.creatorTargetId ?? null,
            creatorHasVerifiedBadge: current.initialData.creatorHasVerifiedBadge,
            price: current.initialData.price ?? null,
            isOffSale: current.initialData.isOffSale ?? null,
            isLimited: current.initialData.isLimited,
            lowestResalePrice: current.initialData.lowestResalePrice ?? null,
            favoriteCount: current.initialData.favoriteCount ?? null,
            thumbnailUrl: current.initialData.thumbnailUrl ?? null,
            catalogUrl:
              current.initialData.catalogUrl ||
              (current.itemType === "Bundle"
                ? `https://www.roblox.com/bundles/${current.id}`
                : `https://www.roblox.com/catalog/${current.id}`),
            ...(current.initialData.bundleItems
              ? { bundleItems: current.initialData.bundleItems }
              : {}),
            ...(current.initialData.bundle ? { bundle: current.initialData.bundle } : {}),
          }
        : null);

    setSummary(seedSummary);
    setError(null);
    setLoading(!cachedSum);

    const recsCacheKey = `${currentKey}`;
    const cachedRecs = getCachedRecommendations(recsCacheKey);
    setRecs(cachedRecs?.items || []);
    setRecsLoading(!cachedRecs);

    const loadDetails = async () => {
      let resolved: CatalogItemSummaryResponse | null = cachedSum;
      if (!resolved) {
        try {
          const res = await fetch(
            `/api/catalog/assets/${current.id}?type=${current.itemType}`,
            { signal: controller.signal }
          );
          const data = (await res.json().catch(() => ({}))) as Partial<CatalogItemSummaryResponse> & {
            error?: string;
          };
          if (cancelled) return;
          if (!res.ok || !data.id) {
            throw new Error(data.error || `Failed to load item details (HTTP ${res.status})`);
          }
          resolved = data as CatalogItemSummaryResponse;
          setCachedItemSummary(currentKey, resolved);
          setSummary(resolved);
        } catch (err) {
          if (cancelled || controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : "Unable to load item details");
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      if (!cachedRecs && !cancelled) {
        try {
          const qs = new URLSearchParams({
            id: String(current.id),
            type: current.itemType,
          });
          const typeId = resolved?.assetTypeId ?? current.initialData?.assetTypeId;
          if (typeof typeId === "number" && typeId > 0) {
            qs.set("assetTypeId", String(typeId));
          }
          const recRes = await fetch(`/api/catalog/recommendations?${qs.toString()}`, {
            signal: controller.signal,
          });
          if (recRes.ok) {
            const recData = (await recRes.json().catch(() => ({}))) as CatalogRecommendationResponse;
            if (!cancelled && Array.isArray(recData.items)) {
              setCachedRecommendations(recsCacheKey, recData);
              setRecs(recData.items);
            }
          }
        } catch {
          // recommendations are optional
        } finally {
          if (!cancelled) setRecsLoading(false);
        }
      }
    };

    void loadDetails();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [current, currentKey]);

  const pushTarget = useCallback((next: ItemDetailTarget) => {
    setStack((prev) => [...prev, next]);
  }, []);

  const popTarget = useCallback(() => {
    setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }, []);

  const bundleItems: CatalogBundleAssetItem[] = useMemo(
    () => summary?.bundleItems || [],
    [summary?.bundleItems]
  );
  const animationPack =
    current?.itemType === "Bundle" &&
    ((summary?.bundleTypeId ?? current.initialData?.bundleTypeId) === 2 ||
      isCatalogAnimationPack(summary?.assetType || current.initialData?.assetType || ""));
  const tryableBundleItems = useMemo(
    () => (animationPack ? bundleItems.filter(hasKnownPartType) : bundleItems),
    [animationPack, bundleItems]
  );
  const hasUntypedPackItems = animationPack && tryableBundleItems.length < bundleItems.length;
  const hasIncompletePack = animationPack && (hasUntypedPackItems || Boolean(error));

  const isWearingAsset = current?.itemType === "Asset" && equippedAssetIds.has(current.id);
  const allBundlePartsEquipped =
    current?.itemType === "Bundle" &&
    tryableBundleItems.length > 0 &&
    tryableBundleItems.every((b) => equippedAssetIds.has(b.id));

  if (!current) return null;

  const displayName = summary?.name || current.initialData?.name || `${current.itemType} #${current.id}`;
  const displayType = summary?.assetType || current.initialData?.assetType || current.itemType;
  const animationAsset =
    current.itemType === "Asset" &&
    isAnimationAsset({
      assetType: displayType,
      assetTypeId: summary?.assetTypeId ?? current.initialData?.assetTypeId,
    });
  const assetTypeUnavailable =
    current.itemType === "Asset" &&
    current.requireAssetType === true &&
    !hasKnownPartType({
      id: current.id,
      name: displayName,
      assetType: displayType,
      assetTypeId: summary?.assetTypeId ?? current.initialData?.assetTypeId,
    });
  const displayThumb = summary?.thumbnailUrl ?? current.initialData?.thumbnailUrl ?? null;
  const displayCreator = summary?.creatorName ?? current.initialData?.creatorName ?? null;
  const displayCreatorType = summary?.creatorType ?? current.initialData?.creatorType ?? null;
  const displayVerified = Boolean(
    summary?.creatorHasVerifiedBadge ?? current.initialData?.creatorHasVerifiedBadge
  );
  const catalogUrl =
    summary?.catalogUrl ||
    (current.itemType === "Bundle"
      ? `https://www.roblox.com/bundles/${current.id}`
      : `https://www.roblox.com/catalog/${current.id}`);

  const priceText = formatCatalogPriceLabel({
    price: summary?.price ?? current.initialData?.price ?? null,
    isOffSale: summary?.isOffSale ?? current.initialData?.isOffSale ?? null,
    isLimited: summary?.isLimited ?? current.initialData?.isLimited,
    lowestResalePrice: summary?.lowestResalePrice ?? current.initialData?.lowestResalePrice ?? null,
  });

  const savedInWardrobe = wardrobeMap.has(currentKey!);

  const handlePrimaryTry = () => {
    if (current.itemType === "Asset") {
      onTryAsset(
        buildEntryFromSummary(
          current.id,
          displayName,
          displayType,
          summary?.assetTypeId ?? current.initialData?.assetTypeId,
          summary,
          displayThumb
        )
      );
      return;
    }

    if (tryableBundleItems.length === 0) return;
    const bundleMeta = summary?.bundle || {
      id: current.id,
      name: displayName,
      price: summary?.price ?? current.initialData?.price ?? null,
      isOffSale: summary?.isOffSale ?? current.initialData?.isOffSale ?? null,
    };
    const now = Date.now();
    onTryBundleAll(
      tryableBundleItems.map((w) => ({
        assetId: w.id,
        assetType: w.assetType || "Accessory",
        ...(typeof w.assetTypeId === "number" ? { assetTypeId: w.assetTypeId } : {}),
        cached: {
          name: w.name,
          creatorName: displayCreator,
          price: null,
          isOffSale: animationPack ? null : true,
          thumbnailUrl: w.thumbnailUrl ?? displayThumb,
          priceCheckedAt: now,
          bundle: bundleMeta,
        },
      }))
    );
  };

  return (
    <div
      className="item-detail-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="item-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-label={displayName}
      >
        {/* Header */}
        <header className="item-detail-header">
          <div className="item-detail-header-left">
            {stack.length > 1 && (
              <button
                type="button"
                className="pill-btn"
                onClick={popTarget}
                title="Go back to previous item"
              >
                <ArrowLeft size={13} />
                <span>Back</span>
              </button>
            )}
            <span className="item-detail-crumb">
              {current.itemType} #{current.id}
            </span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 26, height: 26 }}
              title="Copy ID"
              onClick={() => void copyText(String(current.id), "item ID")}
            >
              <Copy size={12} />
            </button>
          </div>

          <div className="item-detail-header-right">
            <a
              className="pill-btn"
              href={catalogUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open on Roblox Catalog"
            >
              <ExternalLink size={12} />
              <span>Roblox</span>
            </a>
            <button
              type="button"
              className="icon-btn"
              aria-label="Close item details"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="item-detail-scroll">
          <div className="item-detail-top">
            {/* Left: 2D / 3D Preview */}
            <div className="item-detail-media">
              <div className="item-detail-preview-box">
                {previewMode === "3d" ? (
                  <Item3DViewer
                    id={current.id}
                    itemType={current.itemType}
                    assetType={displayType}
                    assetTypeId={summary?.assetTypeId ?? current.initialData?.assetTypeId}
                    bundleOutfitId={summary?.bundleOutfitId}
                    bundleItems={tryableBundleItems}
                    authNonce={authNonce}
                    onRequireAuth={onRequireAuth}
                    onFallback2D={() => setPreviewMode("2d")}
                  />
                ) : displayThumb ? (
                  <img src={displayThumb} alt={displayName} />
                ) : (
                  <div className="wall-placeholder">{displayType}</div>
                )}
              </div>

              <div className="item-detail-media-tabs" role="tablist" aria-label="Item preview mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === "2d"}
                  className={`pill-btn ${previewMode === "2d" ? "active" : ""}`}
                  onClick={() => setPreviewMode("2d")}
                >
                  2D Image
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === "3d"}
                  className={`pill-btn ${previewMode === "3d" ? "active" : ""}`}
                  onClick={() => setPreviewMode("3d")}
                >
                  3D View
                </button>
              </div>
            </div>

            {/* Right: Metadata & Actions */}
            <div className="item-detail-info">
              <div className="item-detail-badges">
                <span className="lib-mini-badge">{displayType}</span>
                {(summary?.isLimited ?? current.initialData?.isLimited) && (
                  <span className="item-limited-badge">Limited</span>
                )}
                {summary?.bundle && (
                  <span className="item-bundle-badge">
                    <Package size={11} />
                    <span>Part of {summary.bundle.name}</span>
                  </span>
                )}
              </div>

              <h2 className="item-detail-title">{displayName}</h2>

              {displayCreator && (
                <div className="item-detail-creator-row">
                  <span className="item-detail-creator-label">
                    by <strong>{displayCreator}</strong>
                    {displayVerified && (
                      <BadgeCheck
                        size={13}
                        color="var(--accent-hover)"
                        aria-label="Verified creator"
                      />
                    )}
                  </span>
                  <button
                    type="button"
                    className="chip-btn"
                    title={`Browse more catalog items from ${displayCreator}`}
                    onClick={() => {
                      onMoreFromCreator(displayCreator, displayCreatorType);
                      onClose();
                    }}
                  >
                    <Search size={11} />
                    <span>More from Creator</span>
                  </button>
                </div>
              )}

              <div className="item-detail-stats">
                <span
                  className={`item-detail-price ${
                    priceText === "Off-Sale" ? "offsale" : ""
                  }`}
                >
                  {priceText}
                </span>
                {typeof summary?.favoriteCount === "number" && (
                  <span className="item-detail-stat-pill">
                    <Heart size={12} />
                    <span>{summary.favoriteCount.toLocaleString()}</span>
                  </span>
                )}
                {summary?.createdAt && (
                  <span className="item-detail-stat-pill">
                    Created {new Date(summary.createdAt).toLocaleDateString()}
                  </span>
                )}
              </div>

              {/* Action Row */}
              <div className="item-detail-actions">
                {current.itemType === "Asset" ? (
                  <button
                    type="button"
                    className={`pill-btn ${isWearingAsset ? "active" : "primary"}`}
                    disabled={assetTypeUnavailable}
                    onClick={handlePrimaryTry}
                  >
                    {isWearingAsset ? <Check size={14} /> : <Sparkles size={14} />}
                    <span>
                      {isWearingAsset
                        ? animationAsset ? "Equipped" : "Wearing"
                        : animationAsset ? "Equip" : "Try On"}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`pill-btn ${allBundlePartsEquipped ? "active" : "primary"}`}
                    disabled={tryableBundleItems.length === 0 || (animationPack && loading)}
                    onClick={handlePrimaryTry}
                  >
                    {allBundlePartsEquipped ? <Check size={14} /> : <Package size={14} />}
                    <span>
                      {animationPack
                        ? allBundlePartsEquipped
                          ? hasIncompletePack ? "Remove Available Motions" : "Remove Animation Pack"
                          : hasIncompletePack ? "Equip Available Motions" : "Equip Animation Pack"
                        : allBundlePartsEquipped ? "Remove Bundle" : "Wear Full Bundle"}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className={`pill-btn ${savedInWardrobe ? "active" : ""}`}
                  onClick={() =>
                    toggleWardrobeItem({
                      id: current.id,
                      itemType: current.itemType,
                      name: displayName,
                      assetType: displayType,
                      creatorName: displayCreator,
                      price: summary?.price ?? current.initialData?.price ?? null,
                      isOffSale: summary?.isOffSale ?? current.initialData?.isOffSale ?? null,
                      thumbnailUrl: displayThumb,
                      catalogUrl,
                    })
                  }
                >
                  <Bookmark
                    size={14}
                    color={savedInWardrobe ? "var(--bookmark)" : "currentColor"}
                    fill={savedInWardrobe ? "var(--bookmark)" : "none"}
                  />
                  <span>{savedInWardrobe ? "Saved" : "Save Item"}</span>
                </button>
              </div>

              {loading && (
                <div className="item-detail-loading-row">
                  <Loader2 size={13} className="spin" />
                  <span>Loading full catalog metadata…</span>
                </div>
              )}

              {error && (
                <div className="oc-inline-error" role="alert">
                  {error}
                </div>
              )}
              {assetTypeUnavailable && (
                <p className="oc-scale-note">This motion cannot be equipped until its asset type is available.</p>
              )}

              <div className="item-detail-desc-wrap">
                <div className="oc-group-label" style={{ marginBottom: 4 }}>
                  Description
                </div>
                <p className="item-detail-desc">
                  {summary?.description?.trim()
                    ? summary.description
                    : loading
                      ? "Loading description…"
                      : "No description provided."}
                </p>
              </div>
            </div>
          </div>

          {/* Bundle Contents Section */}
          {current.itemType === "Bundle" && (
            <section className="item-detail-section">
              <div className="item-detail-section-head">
                <h3>Included Items ({bundleItems.length})</h3>
                <span className="oc-scale-note">
                  {animationPack
                    ? "Equip individual motions without applying the whole pack."
                    : "Try individual pieces without wearing the whole bundle."}
                </span>
              </div>

              {hasUntypedPackItems && (
                <p className="oc-scale-note">
                  Some motions cannot be equipped because Roblox did not provide their asset types.
                </p>
              )}
              {animationPack && error && bundleItems.length > 0 && (
                <p className="oc-scale-note">
                  Full pack details are unavailable; only the listed typed items can be equipped.
                </p>
              )}
              {loading && bundleItems.length === 0 ? (
                <div className="item-detail-loading-row">
                  <Loader2 size={13} className="spin" />
                  <span>Loading bundle pieces…</span>
                </div>
              ) : bundleItems.length === 0 ? (
                <p className="oc-scale-note">No supported items found inside this bundle.</p>
              ) : (
                <div className="item-detail-bundle-list">
                  {bundleItems.map((part) => {
                    const wearingPart = equippedAssetIds.has(part.id);
                    const animationPart = isAnimationAsset(part);
                    const partTypeUnavailable = animationPack && !hasKnownPartType(part);
                    const partKey = `Asset:${part.id}`;
                    const partSaved = wardrobeMap.has(partKey);
                    const bundleMeta = summary?.bundle || {
                      id: current.id,
                      name: displayName,
                      price: summary?.price ?? current.initialData?.price ?? null,
                      isOffSale: summary?.isOffSale ?? current.initialData?.isOffSale ?? null,
                    };

                    return (
                      <div key={part.id} className="item-detail-part-row">
                        <button
                          type="button"
                          className="item-detail-part-hit"
                          onClick={() =>
                            pushTarget({
                              id: part.id,
                              itemType: "Asset",
                              requireAssetType: animationPack,
                              initialData: {
                                name: part.name,
                                assetType: part.assetType,
                                assetTypeId: part.assetTypeId,
                                creatorName: displayCreator,
                                thumbnailUrl: part.thumbnailUrl ?? displayThumb,
                                bundle: bundleMeta,
                              },
                            })
                          }
                        >
                          <div className="item-detail-part-thumb">
                            {part.thumbnailUrl ? (
                              <img src={part.thumbnailUrl} alt={part.name} />
                            ) : (
                              <Package size={14} color="var(--muted)" />
                            )}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="item-detail-part-name">{part.name}</div>
                            <div className="item-detail-part-sub">{part.assetType}</div>
                          </div>
                        </button>

                        <div className="item-detail-part-actions">
                          <button
                            type="button"
                            className={`chip-btn ${wearingPart ? "active" : ""}`}
                            disabled={partTypeUnavailable}
                            title={partTypeUnavailable ? "Asset type unavailable" : undefined}
                            onClick={() =>
                              onTryAsset({
                                assetId: part.id,
                                assetType: part.assetType || "Accessory",
                                ...(typeof part.assetTypeId === "number"
                                  ? { assetTypeId: part.assetTypeId }
                                  : {}),
                                cached: {
                                  name: part.name,
                                  creatorName: displayCreator,
                                  price: null,
                                  isOffSale: animationPack ? null : true,
                                  thumbnailUrl: part.thumbnailUrl ?? displayThumb,
                                  priceCheckedAt: Date.now(),
                                  bundle: bundleMeta,
                                },
                              })
                            }
                          >
                            {wearingPart ? <Check size={11} /> : <Sparkles size={11} />}
                            <span>
                              {wearingPart
                                ? animationPart ? "Equipped" : "Wearing"
                                : animationPart ? "Equip" : "Try"}
                            </span>
                          </button>

                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            title="Inspect part details"
                            onClick={() =>
                              pushTarget({
                                id: part.id,
                                itemType: "Asset",
                                requireAssetType: animationPack,
                                initialData: {
                                  name: part.name,
                                  assetType: part.assetType,
                                  assetTypeId: part.assetTypeId,
                                  creatorName: displayCreator,
                                  thumbnailUrl: part.thumbnailUrl ?? displayThumb,
                                  bundle: bundleMeta,
                                },
                              })
                            }
                          >
                            <Eye size={12} />
                          </button>

                          <button
                            type="button"
                            className={`icon-btn ${partSaved ? "active" : ""}`}
                            style={{ width: 26, height: 26 }}
                            title={partSaved ? "Saved in Saved Items" : "Save part"}
                            onClick={() =>
                              toggleWardrobeItem({
                                id: part.id,
                                itemType: "Asset",
                                name: part.name,
                                assetType: part.assetType,
                                creatorName: displayCreator,
                                price: null,
                                isOffSale: animationPack ? null : true,
                                thumbnailUrl: part.thumbnailUrl ?? displayThumb,
                                catalogUrl: `https://www.roblox.com/catalog/${part.id}`,
                              })
                            }
                          >
                            <Bookmark
                              size={12}
                              color={partSaved ? "var(--bookmark)" : "currentColor"}
                              fill={partSaved ? "var(--bookmark)" : "none"}
                            />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Recommended Items Section */}
          <section className="item-detail-section">
            <div className="item-detail-section-head">
              <h3>Recommended Items</h3>
              {recsLoading && <Loader2 size={13} className="spin" />}
            </div>

            {!recsLoading && recs.length === 0 ? (
              <p className="oc-scale-note">No recommendations available for this item.</p>
            ) : (
              <div className="item-detail-recs-grid">
                {recs.map((rec) => {
                  const recWearing =
                    rec.itemType === "Asset" && equippedAssetIds.has(rec.id);
                  const recAnimation = rec.itemType === "Asset" && isAnimationAsset(rec);
                  const recPrice = formatCatalogPriceLabel({
                    price: rec.price,
                    isOffSale: rec.isOffSale,
                    isLimited: rec.isLimited,
                    lowestResalePrice: rec.lowestResalePrice,
                  });

                  return (
                    <div key={rec.key} className="item-detail-rec-card">
                      <button
                        type="button"
                        className="item-detail-rec-hit"
                        onClick={() =>
                          pushTarget({
                            id: rec.id,
                            itemType: rec.itemType,
                            initialData: {
                              name: rec.name,
                              assetType: rec.assetType,
                              assetTypeId: rec.assetTypeId,
                              bundleTypeId: rec.bundleTypeId,
                              description: rec.description,
                              creatorName: rec.creatorName,
                              creatorType: rec.creatorType,
                              creatorHasVerifiedBadge: rec.creatorHasVerifiedBadge,
                              price: rec.price,
                              isOffSale: rec.isOffSale,
                              isLimited: rec.isLimited,
                              lowestResalePrice: rec.lowestResalePrice,
                              favoriteCount: rec.favoriteCount,
                              thumbnailUrl: rec.thumbnailUrl,
                              catalogUrl: rec.catalogUrl,
                            },
                          })
                        }
                      >
                        <div className="item-detail-rec-thumb">
                          {rec.thumbnailUrl ? (
                            <img src={rec.thumbnailUrl} alt={rec.name} loading="lazy" />
                          ) : (
                            <span>{rec.assetType}</span>
                          )}
                        </div>
                        <div className="item-detail-rec-name" title={rec.name}>
                          {rec.name}
                        </div>
                        <div className="item-detail-rec-price">{recPrice}</div>
                      </button>

                      {rec.itemType === "Asset" && (
                        <button
                          type="button"
                          className={`chip-btn item-detail-rec-try ${recWearing ? "active" : ""}`}
                          onClick={() =>
                            onTryAsset({
                              assetId: rec.id,
                              assetType: rec.assetType,
                              ...(typeof rec.assetTypeId === "number"
                                ? { assetTypeId: rec.assetTypeId }
                                : {}),
                              cached: {
                                name: rec.name,
                                creatorName: rec.creatorName,
                                price: rec.price,
                                isOffSale: rec.isOffSale,
                                thumbnailUrl: rec.thumbnailUrl,
                                priceCheckedAt: Date.now(),
                              },
                            })
                          }
                        >
                          {recWearing ? <Check size={10} /> : <Sparkles size={10} />}
                          <span>
                            {recWearing
                              ? recAnimation ? "Equipped" : "Wearing"
                              : recAnimation ? "Equip" : "Try"}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
