"use client";

import { useEffect, useState } from "react";
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  Play,
  RefreshCw,
  RotateCcw,
  Shirt,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useStudio } from "@/components/StudioProvider";
import { formatCatalogPriceLabel } from "@/lib/catalog-taxonomy";
import {
  computeRecipeCostSummary,
  DEFAULT_OUTFIT_SCALES,
  getAnimationAssetType,
  isAnimationAsset,
  isEmoteAsset,
  isWearableAsset,
  MAX_EMOTE_SLOTS,
  ROBLOX_CLASSIC_SWATCHES,
  ROBLOX_SKIN_SWATCHES,
} from "@/lib/outfit-utils";
import type {
  OutfitAssetEntry,
  OutfitBodyColors,
  OutfitItemAdjustment,
  OutfitRecipe,
  OutfitScales,
} from "@/lib/types";

export type InspectorPaneTab = "wearing" | "body";
type BodyColorTarget = "all" | keyof OutfitBodyColors;

const BODY_TARGET_OPTIONS: Array<{ key: BodyColorTarget; label: string }> = [
  { key: "all", label: "All Body" },
  { key: "head", label: "Head" },
  { key: "torso", label: "Torso" },
  { key: "leftArm", label: "L Arm" },
  { key: "rightArm", label: "R Arm" },
  { key: "leftLeg", label: "L Leg" },
  { key: "rightLeg", label: "R Leg" },
];

const SCALE_SLIDERS: Array<{
  key: keyof OutfitScales;
  label: string;
  min: number;
  max: number;
  step: number;
}> = [
  { key: "height", label: "Height", min: 0.9, max: 1.05, step: 0.01 },
  { key: "width", label: "Width", min: 0.7, max: 1.0, step: 0.01 },
  { key: "depth", label: "Depth", min: 0.7, max: 1.0, step: 0.01 },
  { key: "head", label: "Head", min: 0.95, max: 1.0, step: 0.01 },
  { key: "proportion", label: "Proportion", min: 0.0, max: 1.0, step: 0.01 },
  { key: "bodyType", label: "Body Type", min: 0.0, max: 1.0, step: 0.01 },
];

function animationPriceLabel(cached: OutfitAssetEntry["cached"]): string {
  const bundle = (cached?.isOffSale || cached?.price == null) ? cached?.bundle : null;
  const price = formatCatalogPriceLabel({
    price: bundle ? bundle.price : cached?.price ?? null,
    isOffSale: bundle ? bundle.isOffSale : cached?.isOffSale ?? null,
  });
  return bundle ? `Pack · ${price}` : `Price · ${price}`;
}

interface OutfitInspectorPaneProps {
  mode: InspectorPaneTab;
  recipe: OutfitRecipe;
  hiddenAssetIds: ReadonlySet<number>;
  selectedAssetId?: number | null;
  refreshingPrices?: boolean;
  onSelectAsset?: (assetId: number | null) => void;
  onInspectItem?: (target: { id: number; itemType: "Asset" | "Bundle" }) => void;
  onRefreshPrices?: () => void;
  onToggleHideAsset: (assetId: number) => void;
  onRemoveAsset: (assetId: number) => void;
  onRemoveAnimation: (index: number) => void;
  onRemoveEmote: (index: number) => void;
  onPreviewAnimation?: (assetId: number, label: string, assetType: string) => void;
  onClearWearables: () => void;
  onUpdateAssetMeta: (assetId: number, meta: OutfitItemAdjustment | undefined) => void;
  onChangeRigType: (rigType: "R6" | "R15") => void;
  onChangeBodyColors: (patch: Partial<OutfitBodyColors>) => void;
  onChangeScales: (patch: Partial<OutfitScales>) => void;
}

export function OutfitInspectorPane({
  mode,
  recipe,
  hiddenAssetIds,
  selectedAssetId = null,
  refreshingPrices = false,
  onSelectAsset,
  onInspectItem,
  onRefreshPrices,
  onToggleHideAsset,
  onRemoveAsset,
  onRemoveAnimation,
  onRemoveEmote,
  onPreviewAnimation,
  onClearWearables,
  onUpdateAssetMeta,
  onChangeRigType,
  onChangeBodyColors,
  onChangeScales,
}: OutfitInspectorPaneProps) {
  const { wardrobeMap, toggleWardrobeItem } = useStudio();

  const [expandedOffsetId, setExpandedOffsetId] = useState<number | null>(selectedAssetId);
  const [animationsOpen, setAnimationsOpen] = useState(false);
  const [colorTarget, setColorTarget] = useState<BodyColorTarget>("all");
  const [hexDraft, setHexDraft] = useState("");

  useEffect(() => {
    if (selectedAssetId !== null) {
      setExpandedOffsetId(selectedAssetId);
    }
  }, [selectedAssetId]);

  const wearables = recipe.items.filter(isWearableAsset);
  const animations = recipe.items.flatMap((entry, index) =>
    isAnimationAsset(entry) ? [{ entry, index }] : []
  );
  const emotes = recipe.emotes || [];
  const cost = computeRecipeCostSummary(recipe);

  const activeColorHex =
    colorTarget === "all" ? recipe.bodyColors.head : recipe.bodyColors[colorTarget];

  const applyColorHex = (hex: string) => {
    const clean = hex.trim().startsWith("#") ? hex.trim().toLowerCase() : `#${hex.trim().toLowerCase()}`;
    if (!/^#[0-9a-f]{6}$/.test(clean)) return;
    if (colorTarget === "all") {
      onChangeBodyColors({
        head: clean,
        torso: clean,
        leftArm: clean,
        rightArm: clean,
        leftLeg: clean,
        rightLeg: clean,
      });
    } else {
      onChangeBodyColors({ [colorTarget]: clean });
    }
  };

  return (
    <div className="creator-inspector-body" aria-label={mode === "wearing" ? "Wearing & Shopping List" : "Body & Proportions"}>
      <div className="creator-inspector-inner">
        {mode === "wearing" && (
          <div className="oc-section-col">
            <div className="oc-wearing-summary">
              <div
                className="oc-cost-summary"
                title="Known wearable prices only; animation packs, emotes, and unavailable prices are excluded."
              >
                <span>Wearables priced total</span>
                <strong>
                  {cost.pricedCount > 0 ? `R$ ${cost.totalRobux.toLocaleString()}` : "—"}
                </strong>
                {cost.bundles.length > 0 && (
                  <span>
                    · {cost.bundles.length} {cost.bundles.length === 1 ? "bundle" : "bundles"}
                  </span>
                )}
                {cost.offSaleCount > 0 && <span>· {cost.offSaleCount} off-sale</span>}
              </div>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                {wearables.length > 0 && onRefreshPrices && (
                  <button
                    type="button"
                    className="chip-btn"
                    disabled={refreshingPrices}
                    title="Refresh live catalog prices & bundle metadata for worn items"
                    onClick={onRefreshPrices}
                  >
                    <RefreshCw size={11} className={refreshingPrices ? "spin" : ""} />
                    <span>Prices</span>
                  </button>
                )}
                {wearables.length > 0 && (
                  <button
                    type="button"
                    className="chip-btn"
                    title="Remove all wearable accessories & clothing"
                    onClick={onClearWearables}
                  >
                    <Trash2 size={11} />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            </div>

            {cost.bundles.length > 0 && (
              <div className="oc-bundle-note" title="Bundles are counted once even across multiple body parts">
                {cost.bundles
                  .map((b) => {
                    const priceStr = b.isOffSale
                      ? "Off-Sale"
                      : b.price === 0
                        ? "Free"
                        : typeof b.price === "number"
                          ? `R$ ${b.price.toLocaleString()}`
                          : "Bundle";
                    return b.itemCount > 1
                      ? `${b.name} (${priceStr} · ${b.itemCount} parts)`
                      : `${b.name} (${priceStr})`;
                  })
                  .join(" · ")}
              </div>
            )}

            {wearables.length === 0 ? (
              <div className="oc-empty-hint">
                <p>No accessories or clothing equipped yet. Pick items from the left pane.</p>
              </div>
            ) : (
              <div className="oc-wearing-list">
                {wearables.map((entry) => {
                  const hidden = hiddenAssetIds.has(entry.assetId);
                  const expanded = expandedOffsetId === entry.assetId;
                  const inWardrobe = wardrobeMap.has(`Asset:${entry.assetId}`);
                  const c = entry.cached;
                  const pos = entry.meta?.position ?? { x: 0, y: 0, z: 0 };
                  const rot = entry.meta?.rotation ?? { x: 0, y: 0, z: 0 };
                  const scl = entry.meta?.scale ?? { x: 1, y: 1, z: 1 };
                  const hasCustomTransform = Boolean(
                    entry.meta?.position || entry.meta?.rotation || entry.meta?.scale
                  );

                  const bundle = (c?.isOffSale || c?.price == null) ? c?.bundle : null;
                  const priceText = bundle
                    ? bundle.isOffSale
                      ? "Bundle Off-Sale"
                      : bundle.price === 0
                        ? "Bundle · Free"
                        : typeof bundle.price === "number"
                          ? `Bundle · R$ ${bundle.price.toLocaleString()}`
                          : "Bundle"
                    : c?.isOffSale
                      ? "Off-Sale"
                      : c?.price === 0
                        ? "Free"
                        : c?.price != null
                          ? `R$ ${c.price.toLocaleString()}`
                          : null;

                  const isSelected = selectedAssetId === entry.assetId;
                  return (
                    <div
                      key={entry.assetId}
                      data-asset-id={entry.assetId}
                      className={`oc-wearing-item ${hidden ? "is-hidden" : ""} ${isSelected ? "selected" : ""}`}
                    >
                      <div className="oc-wearing-row">
                        <div className="oc-wearing-thumb">
                          {c?.thumbnailUrl ? (
                            <img src={c.thumbnailUrl} alt={c.name} />
                          ) : (
                            <Shirt size={14} color="var(--muted)" />
                          )}
                        </div>

                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="oc-wearing-name" title={c?.name || `Asset ${entry.assetId}`}>
                            {c?.name || `Asset ${entry.assetId}`}
                          </div>
                          <div className="oc-wearing-sub">
                            <span title={bundle ? `Part of bundle: ${bundle.name}` : undefined}>
                              {entry.assetType}
                              {c?.creatorName ? ` · ${c.creatorName}` : ""}
                              {priceText ? ` · ${priceText}` : ""}
                            </span>
                          </div>
                        </div>

                        <div className="oc-wearing-actions">
                          {onInspectItem && (
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 26, height: 26 }}
                              title="View item details & recommendations"
                              onClick={() => onInspectItem({ id: entry.assetId, itemType: "Asset" })}
                            >
                              <Info size={12} />
                            </button>
                          )}

                          <a
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            href={`https://www.roblox.com/catalog/${entry.assetId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open on Roblox Catalog"
                          >
                            <ExternalLink size={12} />
                          </a>

                          <button
                            type="button"
                            className={`icon-btn ${hidden ? "active" : ""}`}
                            style={{ width: 26, height: 26 }}
                            title={hidden ? "Show on avatar" : "Temporarily hide from preview"}
                            onClick={() => onToggleHideAsset(entry.assetId)}
                          >
                            {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                          </button>

                          <button
                            type="button"
                            className={`icon-btn ${expanded || hasCustomTransform ? "active" : ""}`}
                            style={{ width: 26, height: 26, position: "relative" }}
                            title="Adjust Position / Rotation / Scale"
                            onClick={() => {
                              const nextId = expanded ? null : entry.assetId;
                              setExpandedOffsetId(nextId);
                              onSelectAsset?.(nextId);
                            }}
                          >
                            <SlidersHorizontal size={12} />
                            {hasCustomTransform && (
                              <span className="oc-adj-dot" aria-hidden="true" />
                            )}
                          </button>

                          <button
                            type="button"
                            className={`icon-btn ${inWardrobe ? "active" : ""}`}
                            style={{ width: 26, height: 26 }}
                            title={
                              inWardrobe ? "Saved in Accessories" : "Save to Accessories"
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
                              })
                            }
                          >
                            <Bookmark
                              size={12}
                              color={inWardrobe ? "var(--bookmark)" : "currentColor"}
                              fill={inWardrobe ? "var(--bookmark)" : "none"}
                            />
                          </button>

                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            title="Remove from outfit"
                            onClick={() => onRemoveAsset(entry.assetId)}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </div>

                      {expanded && (
                        <div className="oc-offset-panel">
                          <div className="oc-offset-header">
                            <div className="oc-offset-title">
                              <span>Transform Offsets</span>
                              {hasCustomTransform && (
                                <span className="oc-adj-badge">Adjusted</span>
                              )}
                            </div>
                            <button
                              type="button"
                              className="oc-text-link"
                              onClick={() => onUpdateAssetMeta(entry.assetId, undefined)}
                            >
                              Reset
                            </button>
                          </div>

                          <div className="oc-offset-group">
                            <span className="oc-offset-label">Position (studs)</span>
                            {(["x", "y", "z"] as const).map((axis) => (
                              <label key={`pos-${axis}`} className="oc-slider-row">
                                <span className="oc-axis">{axis.toUpperCase()}</span>
                                <input
                                  type="range"
                                  min={-1}
                                  max={1}
                                  step={0.02}
                                  value={pos[axis]}
                                  onChange={(e) =>
                                    onUpdateAssetMeta(entry.assetId, {
                                      ...entry.meta,
                                      position: { ...pos, [axis]: Number(e.target.value) },
                                    })
                                  }
                                />
                                <span className="oc-val">{pos[axis].toFixed(2)}</span>
                              </label>
                            ))}
                          </div>

                          <div className="oc-offset-group">
                            <span className="oc-offset-label">Rotation (deg)</span>
                            {(["x", "y", "z"] as const).map((axis) => (
                              <label key={`rot-${axis}`} className="oc-slider-row">
                                <span className="oc-axis">{axis.toUpperCase()}</span>
                                <input
                                  type="range"
                                  min={-180}
                                  max={180}
                                  step={1}
                                  value={rot[axis]}
                                  onChange={(e) =>
                                    onUpdateAssetMeta(entry.assetId, {
                                      ...entry.meta,
                                      rotation: { ...rot, [axis]: Number(e.target.value) },
                                    })
                                  }
                                />
                                <span className="oc-val">{Math.round(rot[axis])}°</span>
                              </label>
                            ))}
                          </div>

                          <div className="oc-offset-group">
                            <span className="oc-offset-label">Scale (×)</span>
                            {(["x", "y", "z"] as const).map((axis) => (
                              <label key={`scl-${axis}`} className="oc-slider-row">
                                <span className="oc-axis">{axis.toUpperCase()}</span>
                                <input
                                  type="range"
                                  min={0.5}
                                  max={1.5}
                                  step={0.02}
                                  value={scl[axis]}
                                  onChange={(e) =>
                                    onUpdateAssetMeta(entry.assetId, {
                                      ...entry.meta,
                                      scale: { ...scl, [axis]: Number(e.target.value) },
                                    })
                                  }
                                />
                                <span className="oc-val">{scl[axis].toFixed(2)}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {(animations.length > 0 || emotes.length > 0) && (
              <div className="oc-anims-wrap">
                <button
                  type="button"
                  className="worn-accordion-btn"
                  aria-expanded={animationsOpen}
                  onClick={() => setAnimationsOpen((v) => !v)}
                >
                  <span>
                    Animations &amp; Emotes ({animations.length} animations · {emotes.length} emotes)
                  </span>
                  {animationsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>

                {animationsOpen && (
                  <div className="oc-wearing-list">
                    {animations.map(({ entry, index }) => {
                      const name = entry.cached?.name || `Asset ${entry.assetId}`;
                      const type = getAnimationAssetType(entry);
                      return (
                        <div key={`${index}-${entry.assetId}`} className="oc-wearing-row">
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="oc-wearing-name" title={name}>{name}</div>
                            <div className="oc-wearing-sub">
                              {type}
                              {isEmoteAsset(entry) ? " · Unassigned legacy emote" : ""}
                              {" · "}{animationPriceLabel(entry.cached)}
                            </div>
                          </div>
                          {onPreviewAnimation && (
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              aria-label={`Preview ${name}, ${type}`}
                              title="Preview animation"
                              onClick={() => onPreviewAnimation(entry.assetId, name, type)}
                            >
                              <Play size={11} />
                            </button>
                          )}
                          {onInspectItem && (
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              aria-label={`View details for ${name}`}
                              title="View item details"
                              onClick={() => onInspectItem({ id: entry.assetId, itemType: "Asset" })}
                            >
                              <Info size={11} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 24, height: 24 }}
                            aria-label={`Remove animation ${name}`}
                            title="Remove animation"
                            onClick={() => onRemoveAnimation(index)}
                          >
                            <X size={11} />
                          </button>
                        </div>
                      );
                    })}
                    {emotes.map((emote, index) => {
                      const name = emote.assetName || emote.cached?.name || `Emote ${emote.assetId}`;
                      const inRange =
                        Number.isInteger(emote.position) &&
                        emote.position >= 1 &&
                        emote.position <= MAX_EMOTE_SLOTS;
                      return (
                        <div key={`${index}-${emote.assetId}-${emote.position}`} className="oc-wearing-row">
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="oc-wearing-name" title={name}>{name}</div>
                            <div className="oc-wearing-sub">
                              {inRange ? `Emote · Slot ${emote.position}` : `Emote · Imported slot ${emote.position}`}
                              {" · "}{animationPriceLabel(emote.cached)}
                            </div>
                          </div>
                          {onPreviewAnimation && (
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              aria-label={`Preview emote ${name}, slot ${emote.position}`}
                              title="Preview emote"
                              onClick={() => onPreviewAnimation(emote.assetId, name, "EmoteAnimation")}
                            >
                              <Play size={11} />
                            </button>
                          )}
                          {onInspectItem && (
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 24, height: 24 }}
                              aria-label={`View details for ${name}`}
                              title="View item details"
                              onClick={() => onInspectItem({ id: emote.assetId, itemType: "Asset" })}
                            >
                              <Info size={11} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 24, height: 24 }}
                            aria-label={`Remove emote ${name}, slot ${emote.position}`}
                            title="Remove emote"
                            onClick={() => onRemoveEmote(index)}
                          >
                            <X size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {mode === "body" && (
          <div className="oc-section-col">
            {/* Rig Type */}
            <div className="oc-body-block">
              <div className="oc-group-label">Rig Type</div>
              <div className="oc-rig-toggle" role="group" aria-label="Rig Type">
                {(["R6", "R15"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`oc-rig-btn ${recipe.rigType === r ? "active" : ""}`}
                    onClick={() => onChangeRigType(r)}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            {/* Body Colors */}
            <div className="oc-body-block">
              <div className="oc-group-label">Body Colors</div>

              <div className="oc-color-targets">
                {BODY_TARGET_OPTIONS.map(({ key, label }) => {
                  const dotHex =
                    key === "all" ? recipe.bodyColors.head : recipe.bodyColors[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`chip-btn ${colorTarget === key ? "active" : ""}`}
                      onClick={() => {
                        setColorTarget(key);
                        setHexDraft("");
                      }}
                    >
                      <span className="oc-color-dot" style={{ background: dotHex }} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="oc-custom-color-row">
                <input
                  type="color"
                  className="oc-color-picker"
                  aria-label="Custom body color picker"
                  value={activeColorHex}
                  onChange={(e) => applyColorHex(e.target.value)}
                />
                <input
                  type="text"
                  className="oc-hex-input"
                  value={hexDraft || activeColorHex}
                  aria-label="Hex body color"
                  onChange={(e) => {
                    const v = e.target.value;
                    setHexDraft(v);
                    if (/^#?[0-9a-fA-F]{6}$/.test(v.trim())) {
                      applyColorHex(v);
                    }
                  }}
                  onBlur={() => setHexDraft("")}
                />
              </div>

              <div className="oc-subgroup-label">Skin Tones</div>
              <div className="oc-swatch-grid">
                {ROBLOX_SKIN_SWATCHES.map((sw) => (
                  <button
                    key={`skin-${sw.hex}`}
                    type="button"
                    className={`oc-swatch-btn ${activeColorHex.toLowerCase() === sw.hex ? "active" : ""}`}
                    style={{ background: sw.hex }}
                    title={`${sw.name} (${sw.hex})`}
                    onClick={() => applyColorHex(sw.hex)}
                  />
                ))}
              </div>

              <div className="oc-subgroup-label">Classic Colors</div>
              <div className="oc-swatch-grid">
                {ROBLOX_CLASSIC_SWATCHES.map((sw) => (
                  <button
                    key={`classic-${sw.hex}`}
                    type="button"
                    className={`oc-swatch-btn ${activeColorHex.toLowerCase() === sw.hex ? "active" : ""}`}
                    style={{ background: sw.hex }}
                    title={`${sw.name} (${sw.hex})`}
                    onClick={() => applyColorHex(sw.hex)}
                  />
                ))}
              </div>
            </div>

            {/* R15 Scales */}
            <div className="oc-body-block">
              <div className="oc-offset-header">
                <span className="oc-group-label">R15 Scales</span>
                {recipe.rigType === "R15" && (
                  <button
                    type="button"
                    className="oc-text-link"
                    onClick={() => onChangeScales({ ...DEFAULT_OUTFIT_SCALES })}
                  >
                    <RotateCcw size={10} /> Reset
                  </button>
                )}
              </div>

              {recipe.rigType === "R6" ? (
                <p className="oc-scale-note">
                  Body scaling applies in <strong>R15</strong> mode. Switch Rig Type to R15 above
                  to adjust height, width, head, and proportions.
                </p>
              ) : (
                <div className="oc-scale-list">
                  {SCALE_SLIDERS.map((s) => {
                    const val = recipe.scales[s.key];
                    return (
                      <label key={s.key} className="oc-slider-row">
                        <span className="oc-scale-name">{s.label}</span>
                        <input
                          type="range"
                          min={s.min}
                          max={s.max}
                          step={s.step}
                          value={val}
                          onChange={(e) =>
                            onChangeScales({ [s.key]: Number(e.target.value) })
                          }
                        />
                        <span className="oc-val">{val.toFixed(2)}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
