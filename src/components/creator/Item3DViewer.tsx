"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Roblox3DSceneSource } from "@/lib/roblox-3d/types";
import type { ComposedAvatarResult } from "@/lib/roblox-3d/composer/types";
import { createDefaultOutfitRecipe } from "@/lib/outfit-utils";
import type {
  Avatar3DManifestResponse,
  CatalogBundleAssetItem,
  OutfitAssetEntry,
  OutfitRecipe,
} from "@/lib/types";
import { Roblox3DViewport } from "@/components/Roblox3DViewport";
import { useStudio } from "@/components/StudioProvider";

interface Item3DViewerProps {
  id: number;
  itemType: "Asset" | "Bundle";
  assetType: string;
  assetTypeId?: number;
  bundleOutfitId?: number | null;
  bundleItems?: CatalogBundleAssetItem[];
  authNonce?: number;
  onRequireAuth?: () => void;
  onFallback2D?: () => void;
}

const MANIFEST_TTL_MS = 10 * 60 * 1000;
const itemManifestCache = new Map<
  string,
  { manifest: Avatar3DManifestResponse; fetchedAt: number }
>();

function getFreshManifest(key: string): Avatar3DManifestResponse | null {
  const hit = itemManifestCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.fetchedAt > MANIFEST_TTL_MS) {
    itemManifestCache.delete(key);
    return null;
  }
  return hit.manifest;
}

export function Item3DViewer({
  id,
  itemType,
  assetType,
  assetTypeId,
  bundleOutfitId,
  bundleItems,
  authNonce = 0,
  onRequireAuth,
  onFallback2D,
}: Item3DViewerProps) {
  const { authSession } = useStudio();
  const isAuthed = authSession.status === "authenticated";
  const cacheKey = `${itemType}:${id}:${bundleOutfitId ?? ""}`;
  const [engine, setEngine] = useState<"roblox" | "local">(() =>
    isAuthed ? "roblox" : "local"
  );
  const [scene, setScene] = useState<Roblox3DSceneSource | null>(() =>
    isAuthed ? getFreshManifest(cacheKey) : null
  );
  const [fetching, setFetching] = useState<boolean>(() =>
    isAuthed ? !getFreshManifest(cacheKey) : true
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const composedRef = useRef<ComposedAvatarResult | null>(null);

  const fallbackRecipe: OutfitRecipe = useMemo(() => {
    const base = createDefaultOutfitRecipe("R15");
    if (itemType === "Bundle" && bundleItems && bundleItems.length > 0) {
      base.items = bundleItems.map(
        (b): OutfitAssetEntry => ({
          assetId: b.id,
          assetType: b.assetType || "Accessory",
          ...(typeof b.assetTypeId === "number" ? { assetTypeId: b.assetTypeId } : {}),
        })
      );
      return base;
    }
    base.items = [
      {
        assetId: id,
        assetType: assetType || "Accessory",
        ...(typeof assetTypeId === "number" ? { assetTypeId } : {}),
      },
    ];
    return base;
  }, [assetType, assetTypeId, bundleItems, id, itemType]);

  // Pick default engine cleanly whenever item or auth changes
  useEffect(() => {
    setEngine(isAuthed ? "roblox" : "local");
    setNeedsAuth(false);
    setErrorMsg(null);
  }, [cacheKey, isAuthed]);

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

      (async () => {
        try {
          const { composeOutfitAvatar } = await import("@/lib/roblox-3d/composer");
          if (cancelled || controller.signal.aborted) return;

          const composed = await composeOutfitAvatar(fallbackRecipe, {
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
          setErrorMsg(err instanceof Error ? err.message : "Unable to load local 3D preview");
        }
      })();

      return () => {
        cancelled = true;
        controller.abort();
        cleanupComposed();
      };
    }

    cleanupComposed();
    const cached = getFreshManifest(cacheKey);
    if (cached) {
      setScene(cached);
      setFetching(false);
      setErrorMsg(null);
      return;
    }

    setScene(null);
    setFetching(true);
    setErrorMsg(null);

    (async () => {
      try {
        const qs = new URLSearchParams({ type: itemType });
        if (bundleOutfitId && bundleOutfitId > 0) {
          qs.set("outfitId", String(bundleOutfitId));
        }
        const res = await fetch(`/api/catalog/assets/${id}/3d?${qs.toString()}`, {
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => ({}))) as Partial<Avatar3DManifestResponse> & {
          error?: string;
          code?: string;
        };

        if (cancelled) return;

        if (!res.ok || !data.objUrl) {
          if (res.status === 401 || data.code === "AUTH_REQUIRED") {
            setNeedsAuth(true);
            setEngine("local");
            return;
          }
          // Fall back seamlessly to local preview when Roblox 3D thumb is unavailable
          setEngine("local");
          return;
        }

        const manifest = data as Avatar3DManifestResponse;
        itemManifestCache.set(cacheKey, { manifest, fetchedAt: Date.now() });
        setScene(manifest);
        setFetching(false);
      } catch {
        if (cancelled || controller.signal.aborted) return;
        setEngine("local");
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      cleanupComposed();
    };
  }, [authNonce, bundleOutfitId, cacheKey, engine, fallbackRecipe, id, itemType]);

  return (
    <Roblox3DViewport
      scene={scene}
      loading={fetching}
      error={errorMsg}
      warnings={warnings}
      loadingLabel={engine === "local" ? "Composing 3D preview..." : "Loading 3D preview..."}
      lightingMode="static"
      defaultAutoRotate
      interactive
      showControls
      showHint
      className="item-detail-3d-viewport"
      renderOverlay={() => (
        <div className="stage-engine-toggle" role="tablist" aria-label="Item 3D engine">
          <button
            type="button"
            role="tab"
            aria-selected={engine === "roblox"}
            className={engine === "roblox" ? "active" : ""}
            title="Roblox official 3D thumbnail"
            onClick={() => setEngine("roblox")}
          >
            Roblox
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={engine === "local"}
            className={engine === "local" ? "active" : ""}
            title="Client-side local 3D preview"
            onClick={() => setEngine("local")}
          >
            Local
          </button>
        </div>
      )}
      renderError={(message) => (
        <div className="viewer-3d-overlay error">
          <p>{message}</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
            {needsAuth && onRequireAuth && (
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
        </div>
      )}
    />
  );
}
