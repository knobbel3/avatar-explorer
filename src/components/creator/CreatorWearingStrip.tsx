"use client";

import { Eye, EyeOff, Shirt, SlidersHorizontal, Trash2, X } from "lucide-react";
import { computeRecipeCostSummary, isWearableAsset } from "@/lib/outfit-utils";
import type { OutfitRecipe } from "@/lib/types";

interface CreatorWearingStripProps {
  recipe: OutfitRecipe;
  hiddenAssetIds: ReadonlySet<number>;
  selectedAssetId: number | null;
  onSelectWearable: (assetId: number) => void;
  onRemoveAsset: (assetId: number) => void;
  onInspectAsset: (assetId: number) => void;
  onClearWearables: () => void;
  onOpenWearingTab: () => void;
}

export function CreatorWearingStrip({
  recipe,
  hiddenAssetIds,
  selectedAssetId,
  onSelectWearable,
  onRemoveAsset,
  onInspectAsset,
  onClearWearables,
  onOpenWearingTab,
}: CreatorWearingStripProps) {
  const wearables = recipe.items.filter(isWearableAsset);
  const cost = computeRecipeCostSummary(recipe);

  return (
    <section className="creator-wearing-strip" aria-label="Currently wearing items">
      <div className="creator-wearing-strip-head">
        <button
          type="button"
          className="creator-wearing-strip-title"
          title="Open full Wearing & Shopping List tab"
          onClick={onOpenWearingTab}
        >
          <Shirt size={13} />
          <span>Wearing ({wearables.length})</span>
          <span className="creator-wearing-strip-cost">
            R$ {cost.totalRobux.toLocaleString()}
          </span>
        </button>

        <div className="creator-wearing-strip-actions">
          {wearables.length > 0 && (
            <button
              type="button"
              className="chip-btn"
              title="Remove all wearable accessories & clothing (Undoable)"
              onClick={onClearWearables}
            >
              <Trash2 size={11} />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            className="chip-btn"
            onClick={onOpenWearingTab}
            title="Manage worn items, transforms & prices"
          >
            <span>Manage →</span>
          </button>
        </div>
      </div>

      {wearables.length === 0 ? (
        <div className="creator-wearing-strip-empty">
          No wearables equipped yet — browse Catalog or Saved Items on the right.
        </div>
      ) : (
        <div className="creator-wearing-rail" role="list">
          {wearables.map((entry) => {
            const name = entry.cached?.name || `Asset ${entry.assetId}`;
            const thumb = entry.cached?.thumbnailUrl || null;
            const hidden = hiddenAssetIds.has(entry.assetId);
            const adjusted = Boolean(
              entry.meta?.position || entry.meta?.rotation || entry.meta?.scale
            );
            const selected = selectedAssetId === entry.assetId;

            return (
              <div
                key={entry.assetId}
                role="listitem"
                className={`creator-wearing-chip ${selected ? "selected" : ""} ${
                  hidden ? "is-hidden" : ""
                }`}
              >
                <button
                  type="button"
                  className="creator-wearing-chip-hit"
                  title={`${name} (${entry.assetType}) — click to adjust`}
                  onClick={() => onSelectWearable(entry.assetId)}
                >
                  {thumb ? (
                    <img src={thumb} alt={name} loading="lazy" />
                  ) : (
                    <Shirt size={16} color="var(--muted)" />
                  )}
                  {(hidden || adjusted) && (
                    <span
                      className={`creator-wearing-chip-dot ${hidden ? "hidden" : "adjusted"}`}
                      title={hidden ? "Hidden on preview" : "Transform adjusted"}
                    >
                      {hidden ? <EyeOff size={9} /> : <SlidersHorizontal size={9} />}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  className="creator-wearing-chip-remove"
                  title={`Remove ${name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveAsset(entry.assetId);
                  }}
                >
                  <X size={10} />
                </button>

                <button
                  type="button"
                  className="creator-wearing-chip-view"
                  title={`Inspect ${name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onInspectAsset(entry.assetId);
                  }}
                >
                  <Eye size={10} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
