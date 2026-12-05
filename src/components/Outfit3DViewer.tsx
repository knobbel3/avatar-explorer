"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Roblox3DLightingMode, Roblox3DSceneSource } from "@/lib/roblox-3d/types";
import type { ComposedAvatarResult } from "@/lib/roblox-3d/composer/types";
import type { Avatar3DManifestResponse, OutfitRecipe, OutfitRender3DResponse } from "@/lib/types";
import { Roblox3DViewport } from "./Roblox3DViewport";

export type Outfit3DEngine = "roblox" | "local";

export interface Outfit3DViewerProps {
  outfitId: string;
  recipe: OutfitRecipe;
  authNonce?: number;
  refreshNonce?: number;
  defaultEngine?: Outfit3DEngine;
  lightingMode?: Roblox3DLightingMode;
  defaultAutoRotate?: boolean;
  interactive?: boolean;
  showControls?: boolean;
  showHint?: boolean;
  showEngineToggle?: boolean;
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
 * Interactive 3D viewer for any saved OutfitRecipe, supporting both:
 * - "roblox": Read-only /api/outfits/render (3D OBJ/MTL with exact Layered Clothing cages)
 * - "local": Client-side Three.js .rbxm/.mesh composer engine (works without auth)
 */
export function Outfit3DViewer({
  outfitId,
  recipe,
  authNonce = 0,
  refreshNonce = 0,
  defaultEngine = "roblox",
  lightingMode = "static",
  defaultAutoRotate = true,
  interactive = true,
  showControls = true,
  showHint = true,
  showEngineToggle = true,
  className,
  style,
  onRequireAuth,
  onFallback2D,
}: Outfit3DViewerProps) {
  const cacheKey = useMemo(() => buildRecipeCacheKey(outfitId, recipe), [outfitId, recipe]);

  const [engine, setEngine] = useState<Outfit3DEngine>(defaultEngine);
  const [scene, setScene] = useState<Roblox3DSceneSource | null>(() =>
    defaultEngine === "roblox" ? getFreshOutfitManifest(cacheKey) : null
  );
  const [fetching, setFetching] = useState<boolean>(() =>
    defaultEngine === "roblox" ? !getFreshOutfitManifest(cacheKey) : true
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsCookie, setNeedsCookie] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);

  const composedRef = useRef<ComposedAvatarResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const cleanupComposed = () => {
      if (composedRef.current) {
        composedRef.current.dispose();
        composedRef.current = null;
      }
    };

    setWarnings([]);
    if (engine === "local") {
      cleanupComposed();
      setScene(null);
      setFetching(true);
      setErrorMsg(null);
      setNeedsCookie(false);

      (async () => {
        try {
          const { composeOutfitAvatar } = await import("@/lib/roblox-3d/composer");
          if (cancelled || controller.signal.aborted) return;

          const composed = await composeOutfitAvatar(recipe, {
            signal: controller.signal,
            cacheScope: String(authNonce),
          });
          if (cancelled || controller.signal.aborted) {
            composed.dispose();
            return;
          }

          composedRef.current = composed;
          setWarnings(composed.warnings);
          setScene({
            object: composed.root,
            aabb: composed.aabb,
            camera: composed.camera,
          });
          setFetching(false);
        } catch (err) {
          if (cancelled || controller.signal.aborted) return;
          setFetching(false);
          setErrorMsg(err instanceof Error ? err.message : "Unable to compose local 3D outfit");
        }
      })();

      return () => {
        cancelled = true;
        controller.abort();
        cleanupComposed();
      };
    }

    // Engine === "roblox"
    cleanupComposed();
    const cached = refreshNonce === 0 ? getFreshOutfitManifest(cacheKey) : null;
    if (cached) {
      setScene(cached);
      setFetching(false);
      setErrorMsg(null);
      setNeedsCookie(false);
      return;
    }

    setScene(null);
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
            // Automatically fall back to client-side local composer when unauthenticated
            setEngine("local");
            return;
          }
          throw new Error(data.error || `Failed to render 3D outfit (HTTP ${res.status})`);
        }

        outfitManifestCache.set(cacheKey, {
          manifest: data.manifest,
          fetchedAt: Date.now(),
        });
        setScene(data.manifest);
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
      cleanupComposed();
    };
  }, [engine, cacheKey, recipe, authNonce, refreshNonce]);

  return (
    <Roblox3DViewport
      scene={scene}
      loading={fetching}
      error={errorMsg}
      warnings={warnings}
      loadingLabel={engine === "local" ? "Composing local 3D rig..." : "Rendering 3D outfit..."}
      lightingMode={lightingMode}
      defaultAutoRotate={defaultAutoRotate}
      interactive={interactive}
      showControls={showControls}
      showHint={showHint}
      className={className}
      style={style}
      renderOverlay={() =>
        showEngineToggle ? (
          <div className="stage-engine-toggle" role="tablist" aria-label="3D renderer engine">
            <button
              type="button"
              role="tab"
              aria-selected={engine === "roblox"}
              className={engine === "roblox" ? "active" : ""}
              title="Roblox official server render"
              onClick={() => setEngine("roblox")}
            >
              Roblox
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={engine === "local"}
              className={engine === "local" ? "active" : ""}
              title="Client-side .rbxm / .mesh composer"
              onClick={() => setEngine("local")}
            >
              Local
            </button>
          </div>
        ) : null
      }
      renderError={(message) => (
        <div className="viewer-3d-overlay error">
          <p>{message}</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
            {engine === "roblox" && (
              <button
                type="button"
                className="pill-btn primary"
                onClick={() => setEngine("local")}
              >
                Use Local 3D
              </button>
            )}
            {needsCookie && onRequireAuth && (
              <button type="button" className="pill-btn" onClick={onRequireAuth}>
                Connect Roblox
              </button>
            )}
            {onFallback2D && (
              <button type="button" className="pill-btn" onClick={onFallback2D}>
                Back to 2D
              </button>
            )}
          </div>
        </div>
      )}
    />
  );
}
