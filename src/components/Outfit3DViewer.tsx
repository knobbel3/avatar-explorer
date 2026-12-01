"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { Roblox3DLightingMode } from "@/lib/roblox-3d/types";
import type { Avatar3DManifestResponse, OutfitRecipe, OutfitRender3DResponse } from "@/lib/types";
import { Roblox3DViewport } from "./Roblox3DViewport";

export interface Outfit3DViewerProps {
  outfitId: string;
  recipe: OutfitRecipe;
  authNonce?: number;
  refreshNonce?: number;
  lightingMode?: Roblox3DLightingMode;
  defaultAutoRotate?: boolean;
  interactive?: boolean;
  showControls?: boolean;
  showHint?: boolean;
  className?: string;
  style?: CSSProperties;
  onRequireAuth?: () => void;
  onFallback2D?: () => void;
}

const MANIFEST_CACHE_TTL_MS = 10 * 60 * 1000;
const outfitManifestCache = new Map<
  string,
  { manifest: Avatar3DManifestResponse; fetchedAt: number }
>();

function buildRecipeCacheKey(outfitId: string, recipe: OutfitRecipe): string {
  const itemsSig = recipe.items
    .map((i) => `${i.assetId}:${i.meta ? JSON.stringify(i.meta) : ""}`)
    .join(",");
  const colorsSig = Object.values(recipe.bodyColors).join(",");
  const scalesSig = Object.values(recipe.scales).join(",");
  return `${outfitId}|${recipe.rigType}|${colorsSig}|${scalesSig}|${itemsSig}`;
}

function getFreshOutfitManifest(cacheKey: string): Avatar3DManifestResponse | null {
  const entry = outfitManifestCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > MANIFEST_CACHE_TTL_MS) {
    outfitManifestCache.delete(cacheKey);
    return null;
  }
  return entry.manifest;
}

/**
 * Interactive 3D viewer for any saved OutfitRecipe, powered by Roblox's read-only
 * /api/outfits/render (mode="3d") and our shared Roblox3DViewport WebGL engine.
 */
export function Outfit3DViewer({
  outfitId,
  recipe,
  authNonce = 0,
  refreshNonce = 0,
  lightingMode = "static",
  defaultAutoRotate = true,
  interactive = true,
  showControls = true,
  showHint = true,
  className,
  style,
  onRequireAuth,
  onFallback2D,
}: Outfit3DViewerProps) {
  const cacheKey = useMemo(() => buildRecipeCacheKey(outfitId, recipe), [outfitId, recipe]);

  const [manifest, setManifest] = useState<Avatar3DManifestResponse | null>(() =>
    getFreshOutfitManifest(cacheKey)
  );
  const [fetching, setFetching] = useState<boolean>(() => !getFreshOutfitManifest(cacheKey));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsCookie, setNeedsCookie] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const cached = refreshNonce === 0 ? getFreshOutfitManifest(cacheKey) : null;
    if (cached) {
      setManifest(cached);
      setFetching(false);
      setErrorMsg(null);
      setNeedsCookie(false);
      return;
    }

    setManifest(null);
    setFetching(true);
    setErrorMsg(null);
    setNeedsCookie(false);

    (async () => {
      try {
        const res = await fetch("/api/outfits/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "3d",
            recipe,
            forceRefresh: refreshNonce > 0,
          }),
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => ({}))) as Partial<OutfitRender3DResponse> & {
          error?: string;
          code?: string;
        };

        if (cancelled) return;

        if (!res.ok || !data.manifest?.objUrl) {
          if (data.code === "MISSING_COOKIE" || data.code === "INVALID_COOKIE" || res.status === 401) {
            setNeedsCookie(true);
          }
          throw new Error(data.error || `Failed to render 3D outfit (HTTP ${res.status})`);
        }

        outfitManifestCache.set(cacheKey, {
          manifest: data.manifest,
          fetchedAt: Date.now(),
        });
        setManifest(data.manifest);
        setFetching(false);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        setFetching(false);
        setErrorMsg(err instanceof Error ? err.message : "Unable to render 3D outfit");
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [cacheKey, recipe, authNonce, refreshNonce]);

  return (
    <Roblox3DViewport
      scene={manifest}
      loading={fetching}
      error={errorMsg}
      loadingLabel="Rendering 3D outfit..."
      lightingMode={lightingMode}
      defaultAutoRotate={defaultAutoRotate}
      interactive={interactive}
      showControls={showControls}
      showHint={showHint}
      className={className}
      style={style}
      renderError={(message) => (
        <div className="viewer-3d-overlay error">
          <p>{message}</p>
          {(needsCookie && onRequireAuth) || onFallback2D ? (
            <div style={{ display: "flex", gap: 8 }}>
              {needsCookie && onRequireAuth && (
                <button type="button" className="pill-btn primary" onClick={onRequireAuth}>
                  Connect Roblox
                </button>
              )}
              {onFallback2D && (
                <button type="button" className="pill-btn" onClick={onFallback2D}>
                  Back to 2D
                </button>
              )}
            </div>
          ) : null}
        </div>
      )}
    />
  );
}
