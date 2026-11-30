"use client";

import { useEffect, useState, type CSSProperties } from "react";
import type { Roblox3DLightingMode } from "@/lib/roblox-3d/types";
import type { Avatar3DManifestResponse } from "@/lib/types";
import { Roblox3DViewport } from "./Roblox3DViewport";

export interface Avatar3DViewerProps {
  userId: number;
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

const MANIFEST_CACHE_TTL_MS = 5 * 60 * 1000;
const manifestCache = new Map<number, { manifest: Avatar3DManifestResponse; fetchedAt: number }>();

export function clearAvatar3DCache(userId?: number): void {
  if (typeof userId === "number") manifestCache.delete(userId);
  else manifestCache.clear();
}

function getFreshManifest(userId: number): Avatar3DManifestResponse | null {
  const entry = manifestCache.get(userId);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > MANIFEST_CACHE_TTL_MS) {
    manifestCache.delete(userId);
    return null;
  }
  return entry.manifest;
}

/**
 * Reusable user-avatar 3D viewer: handles fetching & caching a Roblox user's
 * 3D avatar manifest and delegates all WebGL rendering to Roblox3DViewport.
 */
export function Avatar3DViewer({
  userId,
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
}: Avatar3DViewerProps) {
  const [manifest, setManifest] = useState<Avatar3DManifestResponse | null>(() =>
    getFreshManifest(userId)
  );
  const [fetching, setFetching] = useState<boolean>(() => !getFreshManifest(userId));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsCookie, setNeedsCookie] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const cached = refreshNonce === 0 ? getFreshManifest(userId) : null;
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
        const res = await fetch(`/api/users/${userId}/avatar-3d`, {
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => ({}))) as Partial<Avatar3DManifestResponse> & {
          error?: string;
          code?: string;
        };

        if (cancelled) return;

        if (!res.ok || !data.objUrl) {
          if (data.code === "MISSING_COOKIE" || res.status === 401 || res.status === 403) {
            setNeedsCookie(true);
          }
          throw new Error(data.error || `Failed to load 3D avatar (HTTP ${res.status})`);
        }

        const resolved = data as Avatar3DManifestResponse;
        manifestCache.set(userId, { manifest: resolved, fetchedAt: Date.now() });
        setManifest(resolved);
        setFetching(false);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        setFetching(false);
        setErrorMsg(err instanceof Error ? err.message : "Unable to load 3D avatar");
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [userId, authNonce, refreshNonce]);

  return (
    <Roblox3DViewport
      scene={manifest}
      loading={fetching}
      error={errorMsg}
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
