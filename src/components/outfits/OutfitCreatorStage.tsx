"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  AlertTriangle,
  Camera,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Sun,
} from "lucide-react";
import { attachRobloxLighting, type RobloxLightingRig } from "@/lib/roblox-3d/lighting";
import { parseRobloxMtl } from "@/lib/roblox-3d/mtl-loader";
import { parseRobloxObj } from "@/lib/roblox-3d/obj-loader";
import { RobloxEmissionComposer } from "@/lib/roblox-3d/shaders";
import type { Roblox3DLightingMode } from "@/lib/roblox-3d/types";
import { resolveProxyCdnUrl } from "@/lib/roblox-3d/url";
import { composeOutfitAvatar } from "@/lib/roblox-3d/composer";
import type { ComposedAvatarResult } from "@/lib/roblox-3d/composer/types";
import type {
  Avatar3DManifestResponse,
  OutfitRecipe,
  OutfitRender3DResponse,
} from "@/lib/types";

export type CameraPresetKey = "full" | "front" | "back" | "head";
export type StageRenderEngine = "local" | "roblox";

export interface OutfitCreatorStageHandle {
  captureThumbnail(mode: "front-auto" | "custom-angle"): string | null;
  setCameraPreset(preset: CameraPresetKey): void;
  resetCamera(): void;
}

interface OutfitCreatorStageProps {
  recipe: OutfitRecipe;
  hiddenAssetIds?: ReadonlySet<number>;
  selectedAssetId?: number | null;
  expanded?: boolean;
  hasCustomAngleLock?: boolean;
  authNonce?: number;
  onToggleExpand?: () => void;
  onRequireAuth?: () => void;
  onCaptureCustomAngle?: (dataUrl: string) => void;
  onClearCustomAngle?: () => void;
}

interface ActiveStageModel {
  root: THREE.Object3D;
  aabb: ComposedAvatarResult["aabb"];
  hasEmissive: boolean;
  loadedItems: number;
  warnings: string[];
  dispose(): void;
}

interface RuntimeEngine {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  lightingRig: RobloxLightingRig;
  emissionComposer: RobloxEmissionComposer | null;
  activeModel: ActiveStageModel | null;
  disposeRenderer(): void;
}

const MANIFEST_CACHE_TTL_MS = 10 * 60 * 1000;
const roblox3dManifestCache = new Map<
  string,
  { manifest: Avatar3DManifestResponse; fetchedAt: number }
>();

function buildRecipeSignature(recipe: OutfitRecipe): string {
  const itemsSig = recipe.items
    .map((i) => `${i.assetId}:${i.meta ? JSON.stringify(i.meta) : ""}`)
    .join(",");
  const colorsSig = Object.values(recipe.bodyColors).join(",");
  const scalesSig = Object.values(recipe.scales).join(",");
  return `${recipe.rigType}|${colorsSig}|${scalesSig}|${Boolean(recipe.defaultShirtApplied)}|${Boolean(recipe.defaultPantsApplied)}|${itemsSig}`;
}

function getFreshManifest(key: string): Avatar3DManifestResponse | null {
  const entry = roblox3dManifestCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > MANIFEST_CACHE_TTL_MS) {
    roblox3dManifestCache.delete(key);
    return null;
  }
  return entry.manifest;
}

async function loadRobloxManifestModel(
  manifest: Avatar3DManifestResponse,
  signal?: AbortSignal
): Promise<ActiveStageModel> {
  const objRes = await fetch(resolveProxyCdnUrl(manifest.objUrl), { signal });
  if (!objRes.ok) {
    throw new Error(`Failed to fetch Roblox 3D mesh (HTTP ${objRes.status})`);
  }
  const objText = await objRes.text();
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  let pendingTextures = 0;
  let resolveTextures!: () => void;
  const texturesReady = new Promise<void>((resolve) => {
    resolveTextures = resolve;
  });

  const manager = new THREE.LoadingManager();
  manager.onStart = (_url, _loaded, total) => {
    pendingTextures = Math.max(pendingTextures, total);
  };
  manager.onLoad = () => resolveTextures();
  manager.onError = () => {
    // Allow scene to render even if one texture fails
  };

  const doubleSidedFallback =
    manifest.doubleSidedMaterials && manifest.doubleSidedMaterials.length > 0
      ? new Set(manifest.doubleSidedMaterials)
      : undefined;

  const materialLibrary =
    manifest.mtlText && manifest.mtlText.trim()
      ? parseRobloxMtl(manifest.mtlText, {
          resolveAssetUrl: resolveProxyCdnUrl,
          doubleSidedFallback,
          manager,
        })
      : null;
  materialLibrary?.preload();

  const parsedModel = parseRobloxObj(objText, materialLibrary);

  if (pendingTextures > 0) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      const onAbort = () => done();
      const timer = setTimeout(done, 10_000);
      signal?.addEventListener("abort", onAbort, { once: true });
      texturesReady.then(done);
    });
  }

  if (signal?.aborted) {
    parsedModel.dispose();
    throw new DOMException("Aborted", "AbortError");
  }

  // Ground min.y = 0 and center XZ at 0 so framing & presets match the local composer
  parsedModel.object.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(parsedModel.object);
  const root = new THREE.Group();
  root.name = "Roblox3DAvatar";
  if (!rawBox.isEmpty()) {
    const rawCenter = rawBox.getCenter(new THREE.Vector3());
    parsedModel.object.position.set(-rawCenter.x, -rawBox.min.y, -rawCenter.z);
  }
  root.add(parsedModel.object);
  root.updateMatrixWorld(true);

  const normBox = new THREE.Box3().setFromObject(root);
  let meshCount = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) meshCount += 1;
  });

  return {
    root,
    aabb: {
      min: { x: normBox.min.x, y: normBox.min.y, z: normBox.min.z },
      max: { x: normBox.max.x, y: normBox.max.y, z: normBox.max.z },
    },
    hasEmissive: parsedModel.hasEmissive,
    loadedItems: meshCount,
    warnings: [],
    dispose() {
      parsedModel.dispose();
    },
  };
}

function meshHasEmissive(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((obj) => {
    if (found) return;
    const mat = (obj as THREE.Mesh).material;
    if (!mat) return;
    const list = Array.isArray(mat) ? mat : [mat];
    for (const m of list) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.emissiveMap && std.emissive && Math.max(std.emissive.r, std.emissive.g, std.emissive.b) > 0) {
        found = true;
        return;
      }
    }
  });
  return found;
}

function computePresetFraming(
  aabb: ComposedAvatarResult["aabb"],
  preset: CameraPresetKey
): { pos: THREE.Vector3; target: THREE.Vector3; fov: number } {
  const min = new THREE.Vector3(aabb.min.x, aabb.min.y, aabb.min.z);
  const max = new THREE.Vector3(aabb.max.x, aabb.max.y, aabb.max.z);
  const center = min.clone().add(max).multiplyScalar(0.5);
  const size = max.clone().sub(min);

  const fov = preset === "head" ? 42 : 48;
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(fov * 0.5));
  const halfExtent = Math.max(1.4, size.x * 0.5, size.y * 0.5);
  const baseDist = (halfExtent * 1.18) / tanHalf + size.z * 0.35;

  if (preset === "front") {
    return {
      target: center,
      pos: new THREE.Vector3(center.x, center.y + size.y * 0.03, center.z - baseDist),
      fov,
    };
  }
  if (preset === "back") {
    return {
      target: center,
      pos: new THREE.Vector3(
        center.x + baseDist * 0.22,
        center.y + baseDist * 0.10,
        center.z + baseDist * 0.96
      ),
      fov,
    };
  }
  if (preset === "head") {
    const headTarget = new THREE.Vector3(
      center.x,
      min.y + Math.max(size.y * 0.78, size.y - 1.05),
      center.z
    );
    const headDist = Math.max(2.3, size.y * 0.42);
    return {
      target: headTarget,
      pos: new THREE.Vector3(
        headTarget.x - headDist * 0.16,
        headTarget.y + headDist * 0.06,
        headTarget.z - headDist * 0.98
      ),
      fov,
    };
  }
  // "full" (default 3/4 studio view matching Roblox framing)
  return {
    target: center,
    pos: new THREE.Vector3(
      center.x - baseDist * 0.28,
      center.y + baseDist * 0.14,
      center.z - baseDist * 0.95
    ),
    fov,
  };
}

export const OutfitCreatorStage = forwardRef<OutfitCreatorStageHandle, OutfitCreatorStageProps>(
  function OutfitCreatorStage(
    {
      recipe,
      hiddenAssetIds,
      selectedAssetId: _selectedAssetId,
      expanded = false,
      hasCustomAngleLock = false,
      authNonce = 0,
      onToggleExpand,
      onRequireAuth,
      onCaptureCustomAngle,
      onClearCustomAngle,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const runtimeRef = useRef<RuntimeEngine | null>(null);

    const [engine, setEngine] = useState<StageRenderEngine>("local");
    const [lightingMode, setLightingMode] = useState<Roblox3DLightingMode>("static");
    const [autoRotate, setAutoRotate] = useState(false);
    const [initialLoading, setInitialLoading] = useState(true);
    const [updating, setUpdating] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [needsAuth, setNeedsAuth] = useState(false);
    const [warnings, setWarnings] = useState<string[]>([]);
    const [loadedCount, setLoadedCount] = useState(0);

    const autoRotateRef = useRef(autoRotate);
    autoRotateRef.current = autoRotate;
    const lightingModeRef = useRef(lightingMode);
    lightingModeRef.current = lightingMode;
    const hasFramedOnceRef = useRef(false);

    const visibleRecipe = useMemo<OutfitRecipe>(() => {
      if (!hiddenAssetIds || hiddenAssetIds.size === 0) return recipe;
      return {
        ...recipe,
        items: recipe.items.filter((i) => !hiddenAssetIds.has(i.assetId)),
      };
    }, [hiddenAssetIds, recipe]);

    const applyFraming = useCallback((preset: CameraPresetKey) => {
      const rt = runtimeRef.current;
      if (!rt || !rt.activeModel) return;
      const { pos, target, fov } = computePresetFraming(rt.activeModel.aabb, preset);
      rt.camera.fov = fov;
      rt.camera.updateProjectionMatrix();
      rt.camera.position.copy(pos);
      rt.controls.target.copy(target);
      rt.controls.update();
    }, []);

    const captureThumbnail = useCallback(
      (mode: "front-auto" | "custom-angle"): string | null => {
        const rt = runtimeRef.current;
        if (!rt || !rt.activeModel) return null;

        const { renderer, scene, camera, emissionComposer, activeModel } = rt;
        const savedSize = new THREE.Vector2();
        renderer.getSize(savedSize);
        const savedPixelRatio = renderer.getPixelRatio();
        const savedAspect = camera.aspect;
        const savedFov = camera.fov;

        try {
          renderer.setPixelRatio(1);
          renderer.setSize(512, 512, false);

          let captureCam: THREE.PerspectiveCamera;
          if (mode === "custom-angle") {
            captureCam = camera;
            captureCam.aspect = 1;
            captureCam.updateProjectionMatrix();
          } else {
            const framing = computePresetFraming(activeModel.aabb, "full");
            captureCam = new THREE.PerspectiveCamera(44, 1, 0.1, 1000);
            captureCam.position.copy(framing.pos);
            captureCam.lookAt(framing.target);
            captureCam.updateMatrixWorld(true);
            // Attach temporary camera to scene if dynamic lighting uses camera lights
            scene.add(captureCam);
          }

          if (emissionComposer) {
            emissionComposer.render(renderer, scene, captureCam);
          } else {
            renderer.render(scene, captureCam);
          }

          if (mode !== "custom-angle") {
            scene.remove(captureCam);
          }

          const webp = renderer.domElement.toDataURL("image/webp", 0.9);
          return webp.startsWith("data:image/webp")
            ? webp
            : renderer.domElement.toDataURL("image/png");
        } catch {
          return null;
        } finally {
          camera.aspect = savedAspect;
          camera.fov = savedFov;
          camera.updateProjectionMatrix();
          renderer.setPixelRatio(savedPixelRatio);
          renderer.setSize(Math.max(1, savedSize.x), Math.max(1, savedSize.y), false);
          if (emissionComposer) {
            emissionComposer.render(renderer, scene, camera);
          } else {
            renderer.render(scene, camera);
          }
        }
      },
      []
    );

    useImperativeHandle(
      ref,
      () => ({
        captureThumbnail,
        setCameraPreset: applyFraming,
        resetCamera: () => applyFraming("full"),
      }),
      [applyFraming, captureThumbnail]
    );

    // Mount single persistent WebGLRenderer + OrbitControls + lighting rig
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const initW = Math.max(1, container.clientWidth || 440);
      const initH = Math.max(1, container.clientHeight || 480);

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(initW, initH);
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      renderer.toneMapping = THREE.NoToneMapping;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(48, initW / initH, 0.1, 1000);
      camera.position.set(-1.6, 3.2, -5.6);
      scene.add(camera);

      const lightingRig = attachRobloxLighting(scene, camera, lightingModeRef.current);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 2.5, 0);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.enablePan = false;
      controls.rotateSpeed = 1.25;
      controls.zoomSpeed = 1.25;
      controls.minDistance = 1.2;
      controls.maxDistance = 30;
      controls.autoRotate = autoRotateRef.current;
      controls.autoRotateSpeed = 2;
      controls.update();

      container.replaceChildren(renderer.domElement);

      const rt: RuntimeEngine = {
        renderer,
        scene,
        camera,
        controls,
        lightingRig,
        emissionComposer: null,
        activeModel: null,
        disposeRenderer() {
          rt.activeModel?.dispose();
          rt.activeModel = null;
          rt.emissionComposer?.dispose();
          rt.emissionComposer = null;
          rt.lightingRig.dispose();
          controls.dispose();
          scene.clear();
          renderer.dispose();
        },
      };
      runtimeRef.current = rt;

      let disposed = false;
      let rafId = 0;

      let rafResizeId = 0;
      const resize = () => {
        if (disposed) return;
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w <= 0 || h <= 0) return;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };

      const scheduleResize = () => {
        cancelAnimationFrame(rafResizeId);
        rafResizeId = requestAnimationFrame(resize);
      };

      const resizeObserver = new ResizeObserver(scheduleResize);
      resizeObserver.observe(container);

      const renderLoop = () => {
        if (disposed) return;
        controls.update();
        if (rt.emissionComposer) {
          rt.emissionComposer.render(renderer, scene, camera);
        } else {
          renderer.render(scene, camera);
        }
        rafId = requestAnimationFrame(renderLoop);
      };
      renderLoop();

      return () => {
        disposed = true;
        hasFramedOnceRef.current = false;
        cancelAnimationFrame(rafId);
        cancelAnimationFrame(rafResizeId);
        resizeObserver.disconnect();
        rt.disposeRenderer();
        runtimeRef.current = null;
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      };
    }, []);

    // Sync OrbitControls autoRotate
    useEffect(() => {
      if (runtimeRef.current) {
        runtimeRef.current.controls.autoRotate = autoRotate;
      }
    }, [autoRotate]);

    // Sync lighting preset dynamically
    useEffect(() => {
      const rt = runtimeRef.current;
      if (!rt || rt.lightingRig.mode === lightingMode) return;
      rt.lightingRig.dispose();
      rt.lightingRig = attachRobloxLighting(rt.scene, rt.camera, lightingMode);
    }, [lightingMode]);

    // Re-compose avatar seamlessly inside the persistent WebGL scene whenever visibleRecipe or engine changes
    useEffect(() => {
      const controller = new AbortController();
      let cancelled = false;
      let spinnerTimer: ReturnType<typeof setTimeout> | null = null;
      const delayMs = engine === "roblox" ? 350 : 50;

      const debounceTimer = setTimeout(() => {
        if (!runtimeRef.current) return;
        setErrorMsg(null);
        setNeedsAuth(false);
        if (!hasFramedOnceRef.current) {
          setInitialLoading(true);
        } else {
          spinnerTimer = setTimeout(() => {
            if (!cancelled) setUpdating(true);
          }, engine === "roblox" ? 0 : 120);
        }

        (async () => {
          try {
            let nextModel: ActiveStageModel;

            if (engine === "local") {
              const composed = await composeOutfitAvatar(visibleRecipe, {
                signal: controller.signal,
              });
              nextModel = {
                root: composed.root,
                aabb: composed.aabb,
                hasEmissive: meshHasEmissive(composed.root),
                loadedItems: composed.loadedItems,
                warnings: composed.warnings,
                dispose: () => composed.dispose(),
              };
            } else {
              const cacheKey = buildRecipeSignature(visibleRecipe);
              let manifest = getFreshManifest(cacheKey);
              if (!manifest) {
                const res = await fetch("/api/outfits/render", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    mode: "3d",
                    recipe: visibleRecipe,
                  }),
                  signal: controller.signal,
                });
                const data = (await res.json().catch(() => ({}))) as Partial<
                  OutfitRender3DResponse
                > & {
                  error?: string;
                  code?: string;
                };
                if (
                  res.status === 401 ||
                  data.code === "MISSING_COOKIE" ||
                  data.code === "INVALID_COOKIE"
                ) {
                  if (!cancelled && !controller.signal.aborted) {
                    setNeedsAuth(true);
                    setErrorMsg("Connect your Roblox account to preview with Roblox 3D.");
                  }
                  return;
                }
                if (!res.ok || !data.manifest?.objUrl) {
                  throw new Error(
                    data.error || `Failed to render Roblox 3D preview (HTTP ${res.status})`
                  );
                }
                manifest = data.manifest;
                roblox3dManifestCache.set(cacheKey, {
                  manifest,
                  fetchedAt: Date.now(),
                });
              }

              nextModel = await loadRobloxManifestModel(manifest, controller.signal);
            }

            if (cancelled || controller.signal.aborted) {
              nextModel.dispose();
              return;
            }
            const rt = runtimeRef.current;
            if (!rt) {
              nextModel.dispose();
              return;
            }

            const prev = rt.activeModel;
            if (prev) {
              rt.scene.remove(prev.root);
              prev.dispose();
            }

            rt.activeModel = nextModel;
            rt.scene.add(nextModel.root);

            if (nextModel.hasEmissive && !rt.emissionComposer) {
              rt.emissionComposer = new RobloxEmissionComposer();
            } else if (!nextModel.hasEmissive && rt.emissionComposer) {
              rt.emissionComposer.dispose();
              rt.emissionComposer = null;
            }

            if (!hasFramedOnceRef.current) {
              hasFramedOnceRef.current = true;
              const framing = computePresetFraming(nextModel.aabb, "full");
              rt.camera.fov = framing.fov;
              rt.camera.updateProjectionMatrix();
              rt.camera.position.copy(framing.pos);
              rt.controls.target.copy(framing.target);
              rt.controls.update();
            }

            setLoadedCount(nextModel.loadedItems);
            setWarnings(nextModel.warnings);
          } catch (err) {
            if (cancelled || controller.signal.aborted) return;
            setErrorMsg(err instanceof Error ? err.message : "Failed to compose 3D avatar");
          } finally {
            if (spinnerTimer) clearTimeout(spinnerTimer);
            if (!cancelled) {
              setInitialLoading(false);
              setUpdating(false);
            }
          }
        })();
      }, delayMs);

      return () => {
        cancelled = true;
        clearTimeout(debounceTimer);
        if (spinnerTimer) clearTimeout(spinnerTimer);
        controller.abort();
      };
    }, [visibleRecipe, engine, authNonce]);

    return (
      <div className="oc-stage-wrap">
        <div ref={containerRef} className="oc-stage-canvas" />

        {/* Top Overlay Bar: Camera presets + Lighting / Snap / Expand */}
        <div className="oc-stage-top-bar">
          <div className="oc-stage-top-left">
            <div className="oc-preset-group" role="group" aria-label="Camera Presets">
              {(
                [
                  ["full", "Full"],
                  ["front", "Front"],
                  ["back", "Back"],
                  ["head", "Head"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className="oc-stage-pill"
                  onClick={() => applyFraming(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="oc-stage-top-right">
            <button
              type="button"
              className={`oc-stage-pill ${lightingMode === "dynamic" ? "active" : ""}`}
              title={`Lighting: ${lightingMode === "static" ? "Studio Static" : "Dynamic 3-Point"}`}
              onClick={() =>
                setLightingMode((m) => (m === "static" ? "dynamic" : "static"))
              }
            >
              <Sun size={12} />
              <span>{lightingMode === "static" ? "Static" : "Dynamic"}</span>
            </button>

            {onCaptureCustomAngle && (
              <button
                type="button"
                className={`oc-stage-pill ${hasCustomAngleLock ? "active" : ""}`}
                title="Use the current camera angle as the saved outfit thumbnail"
                onClick={() => {
                  const url = captureThumbnail("custom-angle");
                  if (url) onCaptureCustomAngle(url);
                }}
              >
                <Camera size={12} />
                <span>{hasCustomAngleLock ? "Angle Locked" : "Snap Angle"}</span>
              </button>
            )}

            {hasCustomAngleLock && onClearCustomAngle && (
              <button
                type="button"
                className="oc-stage-pill"
                title="Reset thumbnail capture back to automatic front studio view"
                onClick={onClearCustomAngle}
              >
                Auto Front
              </button>
            )}

            {onToggleExpand && (
              <button
                type="button"
                className={`oc-stage-pill ${expanded ? "active" : ""}`}
                title={expanded ? "Restore browse split" : "Expand 3D stage (Focus mode)"}
                onClick={onToggleExpand}
              >
                {expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                <span>{expanded ? "Shrink" : "Expand"}</span>
              </button>
            )}
          </div>
        </div>

        {/* Bottom Overlay Bar: Turntable, Reset & Hint + Status, Warning & Engine switcher */}
        <div className="oc-stage-bottom-bar">
          <div className="oc-stage-bottom-left">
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
              onClick={() => applyFraming("full")}
            >
              <RotateCcw size={12} />
            </button>
            <span className="viewer-3d-hint">
              Drag to orbit · Scroll to zoom
              {loadedCount > 0 ? ` · ${loadedCount} mesh${loadedCount === 1 ? "" : "es"}` : ""}
            </span>
          </div>

          <div className="oc-stage-bottom-right">
            {updating && (
              <span className="oc-stage-status">
                <Loader2 size={12} className="spin" />
                <span>{engine === "roblox" ? "Rendering Roblox 3D…" : "Updating…"}</span>
              </span>
            )}
            {warnings.length > 0 && !updating && engine === "local" && (
              <button
                type="button"
                className="oc-stage-warning clickable"
                title={`${warnings.join("\n")}\nClick to switch to Roblox 3D`}
                onClick={() => setEngine("roblox")}
              >
                <AlertTriangle size={12} />
                <span>{warnings[0]}</span>
              </button>
            )}
            <div className="oc-preset-group oc-stage-engine-toggle" role="tablist" aria-label="3D renderer engine">
              <button
                type="button"
                role="tab"
                aria-selected={engine === "roblox"}
                className={`oc-stage-pill ${engine === "roblox" ? "active" : ""}`}
                title="Roblox official 3D render (supports Layered Clothing cages)"
                onClick={() => setEngine("roblox")}
              >
                Roblox
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={engine === "local"}
                className={`oc-stage-pill ${engine === "local" ? "active" : ""}`}
                title="Instant local 3D composer"
                onClick={() => setEngine("local")}
              >
                Local
              </button>
            </div>
          </div>
        </div>

        {initialLoading && (
          <div className="viewer-3d-overlay">
            <Loader2 size={22} className="spin" />
            <span>Building 3D avatar…</span>
          </div>
        )}

        {errorMsg && (
          <div className="viewer-3d-overlay error">
            <p>{errorMsg}</p>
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
              {needsAuth && onRequireAuth && (
                <button type="button" className="pill-btn" onClick={onRequireAuth}>
                  Connect Roblox
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }
);
