"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { AlertTriangle, Loader2, Pause, Play, RotateCcw } from "lucide-react";
import type {
  AssetUrlResolver,
  Roblox3DLightingMode,
  Roblox3DSceneSource,
  Roblox3DViewportController,
} from "@/lib/roblox-3d/types";
import { resolveProxyCdnUrl } from "@/lib/roblox-3d/url";

export interface Roblox3DViewportHandle {
  resetCamera(): void;
  setAutoRotate(enabled: boolean): void;
  setLightingMode(mode: Roblox3DLightingMode): void;
  resize(): void;
  getController(): Roblox3DViewportController | null;
}

export interface Roblox3DViewportProps {
  /** Roblox 3D scene source (avatar, outfit, asset, or inline OBJ/MTL). */
  scene: Roblox3DSceneSource | null;
  /** External loading state (e.g. while fetching a manifest). */
  loading?: boolean;
  /** External error state to display instead of rendering. */
  error?: string | null;
  /** Non-fatal warnings for a displayed scene. */
  warnings?: string[];
  /** Lighting rig preset matching Roblox Thumbnails3d.js ("static" default, or "dynamic"). */
  lightingMode?: Roblox3DLightingMode;
  /** Initial turntable rotation state. */
  defaultAutoRotate?: boolean;
  /** OrbitControls auto-rotate speed. */
  autoRotateSpeed?: number;
  /** Enable pointer/wheel orbit interaction. */
  interactive?: boolean;
  /** Enable scroll/pinch zoom when interactive. */
  enableZoom?: boolean;
  /** Enable right-click/three-finger pan when interactive. */
  enablePan?: boolean;
  /** Show built-in pause/play and camera reset buttons. */
  showControls?: boolean;
  /** Show interaction hint beside controls. */
  showHint?: boolean;
  /** Custom asset URL resolver (defaults to local CORS proxy /api/roblox-cdn). */
  resolveAssetUrl?: AssetUrlResolver;
  /** Text displayed under the loading spinner when renderLoading is omitted. */
  loadingLabel?: string;
  className?: string;
  style?: CSSProperties;
  renderLoading?: () => ReactNode;
  renderError?: (errorMessage: string) => ReactNode;
  renderOverlay?: (controller: Roblox3DViewportController | null) => ReactNode;
  onReady?: (controller: Roblox3DViewportController) => void;
  onError?: (error: Error) => void;
}

/**
 * Reusable, standalone React viewport for any Roblox 3D scene (avatars, outfits,
 * catalog items, bundles, or raw OBJ/MTL). Lazily imports Three.js only when mounted.
 */
export const Roblox3DViewport = forwardRef<Roblox3DViewportHandle, Roblox3DViewportProps>(
  function Roblox3DViewport(
    {
      scene,
      loading = false,
      error = null,
      warnings = [],
      lightingMode = "static",
      defaultAutoRotate = true,
      autoRotateSpeed = 2,
      interactive = true,
      enableZoom = true,
      enablePan = false,
      showControls = true,
      showHint = true,
      resolveAssetUrl = resolveProxyCdnUrl,
      loadingLabel = "Loading 3D mesh...",
      className,
      style,
      renderLoading,
      renderError,
      renderOverlay,
      onReady,
      onError,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const controllerRef = useRef<Roblox3DViewportController | null>(null);
    const [controller, setController] = useState<Roblox3DViewportController | null>(null);
    const [autoRotate, setAutoRotate] = useState(defaultAutoRotate);
    const [sceneLoading, setSceneLoading] = useState(false);
    const [sceneError, setSceneError] = useState<string | null>(null);

    const autoRotateRef = useRef(autoRotate);
    const lightingModeRef = useRef(lightingMode);
    const interactiveRef = useRef(interactive);
    const onReadyRef = useRef(onReady);
    const onErrorRef = useRef(onError);
    const resolveAssetUrlRef = useRef(resolveAssetUrl);

    autoRotateRef.current = autoRotate;
    lightingModeRef.current = lightingMode;
    interactiveRef.current = interactive;
    onReadyRef.current = onReady;
    onErrorRef.current = onError;
    resolveAssetUrlRef.current = resolveAssetUrl;

    useImperativeHandle(
      ref,
      () => ({
        resetCamera() {
          controllerRef.current?.resetCamera();
        },
        setAutoRotate(enabled: boolean) {
          setAutoRotate(enabled);
          controllerRef.current?.setAutoRotate(enabled);
        },
        setLightingMode(mode: Roblox3DLightingMode) {
          controllerRef.current?.setLightingMode(mode);
        },
        resize() {
          controllerRef.current?.resize();
        },
        getController() {
          return controllerRef.current;
        },
      }),
      []
    );

    useEffect(() => {
      controllerRef.current?.setAutoRotate(autoRotate);
    }, [autoRotate]);

    useEffect(() => {
      controllerRef.current?.setLightingMode(lightingMode);
    }, [lightingMode]);

    useEffect(() => {
      controllerRef.current?.setInteractive(interactive);
    }, [interactive]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container || !scene) {
        controllerRef.current?.dispose();
        controllerRef.current = null;
        setController(null);
        setSceneLoading(false);
        setSceneError(null);
        return;
      }

      const abortController = new AbortController();
      let disposed = false;

      setSceneLoading(true);
      setSceneError(null);

      (async () => {
        try {
          const { createRoblox3DViewport } = await import("@/lib/roblox-3d");
          if (disposed || abortController.signal.aborted) return;

          const instance = await createRoblox3DViewport(container, scene, {
            lightingMode: lightingModeRef.current,
            autoRotate: autoRotateRef.current,
            autoRotateSpeed,
            interactive: interactiveRef.current,
            enableZoom,
            enablePan,
            resolveAssetUrl: resolveAssetUrlRef.current,
            signal: abortController.signal,
          });

          if (disposed || abortController.signal.aborted) {
            instance.dispose();
            return;
          }

          controllerRef.current = instance;
          setController(instance);
          setSceneLoading(false);
          onReadyRef.current?.(instance);
        } catch (err) {
          if (disposed || abortController.signal.aborted) return;
          const errorObj = err instanceof Error ? err : new Error("Unable to load 3D scene");
          setSceneLoading(false);
          setSceneError(errorObj.message);
          onErrorRef.current?.(errorObj);
        }
      })();

      return () => {
        disposed = true;
        abortController.abort();
        controllerRef.current?.dispose();
        controllerRef.current = null;
        setController(null);
      };
    }, [scene, autoRotateSpeed, enableZoom, enablePan]);

    const activeError = error || sceneError;
    const isLoading = !activeError && (loading || sceneLoading || !scene);
    const isReady = !isLoading && !activeError && Boolean(controller);

    return (
      <div className={className ? `viewer-3d-root ${className}` : "viewer-3d-root"} style={style}>
        <div
          ref={containerRef}
          className={interactive ? "viewer-3d-canvas" : "viewer-3d-canvas non-interactive"}
        />

        {isLoading &&
          (renderLoading ? (
            renderLoading()
          ) : (
            <div className="viewer-3d-overlay">
              <Loader2 size={22} className="spin" />
              <span>{loadingLabel}</span>
            </div>
          ))}

        {activeError &&
          (renderError ? (
            renderError(activeError)
          ) : (
            <div className="viewer-3d-overlay error">
              <p>{activeError}</p>
            </div>
          ))}

        {isReady && warnings.length > 0 && (
          <details className="viewer-3d-warning">
            <summary>
              <AlertTriangle size={12} />
              <span>{warnings[0]}</span>
              {warnings.length > 1 && <span>+{warnings.length - 1}</span>}
            </summary>
            <ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </details>
        )}

        {isReady && showControls && (
          <div className="viewer-3d-controls">
            <button
              type="button"
              className="stage-mini-btn"
              title={autoRotate ? "Pause rotation" : "Resume rotation"}
              onClick={() => setAutoRotate((v) => !v)}
            >
              {autoRotate ? <Pause size={12} /> : <Play size={12} />}
            </button>
            <button
              type="button"
              className="stage-mini-btn"
              title="Reset camera angle"
              onClick={() => controllerRef.current?.resetCamera()}
            >
              <RotateCcw size={12} />
            </button>
            {showHint && interactive && (
              <span className="viewer-3d-hint">Drag to orbit · Scroll to zoom</span>
            )}
          </div>
        )}

        {renderOverlay?.(controller)}
      </div>
    );
  }
);
