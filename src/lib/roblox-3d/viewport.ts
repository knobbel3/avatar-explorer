import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { attachRobloxLighting, type RobloxLightingRig } from "./lighting";
import { parseRobloxMtl, type RobloxMaterialLibrary } from "./mtl-loader";
import { parseRobloxObj } from "./obj-loader";
import { RobloxEmissionComposer } from "./shaders";
import type {
  Roblox3DLightingMode,
  Roblox3DSceneSource,
  Roblox3DViewportController,
  Roblox3DViewportOptions,
} from "./types";
import { resolveRobloxCdnUrl } from "./url";

const TEXTURE_LOAD_TIMEOUT_MS = 10_000;

async function fetchText(url: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch 3D asset (HTTP ${res.status})`);
  }
  return res.text();
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
}

/**
 * Mounts a standalone, Roblox-accurate Three.js 3D viewport into any container element.
 *
 * Completely decoupled from React, Next.js API routes, and any modal/viewer chrome:
 * accepts any Roblox3DSceneSource (user avatar, outfit, bundle, catalog asset, or inline OBJ/MTL).
 */
export async function createRoblox3DViewport(
  container: HTMLElement,
  source: Roblox3DSceneSource,
  options: Roblox3DViewportOptions = {}
): Promise<Roblox3DViewportController> {
  const {
    lightingMode: initialLightingMode = "static",
    autoRotate: initialAutoRotate = true,
    autoRotateSpeed = 2,
    interactive: initialInteractive = true,
    enableZoom = true,
    enablePan = false,
    enableDamping = true,
    dampingFactor = 0.08,
    maxPixelRatio = 2,
    resolveAssetUrl = resolveRobloxCdnUrl,
    signal,
  } = options;

  throwIfAborted(signal);

  let sceneObject: THREE.Object3D;
  let sceneHasEmissive = Boolean(source.hasEmissive);
  let disposeParsedModel: (() => void) | null = null;

  if (source.object) {
    sceneObject = source.object;
  } else {
    // 1. Fetch OBJ and MTL text (in parallel when both are URLs)
    const objPromise =
      source.objText !== undefined
        ? Promise.resolve(source.objText)
        : source.objUrl
          ? fetchText(resolveAssetUrl(source.objUrl), signal)
          : Promise.reject(new Error("3D scene source is missing objUrl/objText/object"));

    const mtlPromise =
      source.mtlText !== undefined
        ? Promise.resolve(source.mtlText)
        : source.mtlUrl
          ? fetchText(resolveAssetUrl(source.mtlUrl), signal).catch(() => null)
          : Promise.resolve(null);

    const [objText, mtlText] = await Promise.all([objPromise, mtlPromise]);
    throwIfAborted(signal);

    // 2. Parse MTL & OBJ while tracking texture loads through a LoadingManager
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
      // Allow scene to render cleanly even if one auxiliary texture fails
    };

    const doubleSidedFallback =
      source.doubleSidedMaterials && source.doubleSidedMaterials.length > 0
        ? new Set(source.doubleSidedMaterials)
        : undefined;

    let materialLibrary: RobloxMaterialLibrary | null = null;
    if (mtlText && mtlText.trim()) {
      materialLibrary = parseRobloxMtl(mtlText, {
        resolveAssetUrl,
        doubleSidedFallback,
        manager,
      });
      materialLibrary.preload();
    }

    const parsedModel = parseRobloxObj(objText, materialLibrary);
    sceneObject = parsedModel.object;
    sceneHasEmissive = parsedModel.hasEmissive;
    disposeParsedModel = () => parsedModel.dispose();

    // Wait for queued textures so the avatar appears textured on its first frame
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
        const timer = setTimeout(done, TEXTURE_LOAD_TIMEOUT_MS);
        signal?.addEventListener("abort", onAbort, { once: true });
        texturesReady.then(done);
      });
    }

    if (signal?.aborted) {
      disposeParsedModel();
      throw new DOMException("Aborted", "AbortError");
    }
  }

  // 3. Configure WebGLRenderer to match Roblox's r137 gamma-space pipeline
  //    without mutating global THREE.ColorManagement.enabled.
  const initialWidth = Math.max(1, container.clientWidth || 400);
  const initialHeight = Math.max(1, container.clientHeight || 400);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
  renderer.setSize(initialWidth, initialHeight);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();

  // 4. Compute Roblox camera framing from manifest AABB & camera spec
  const aabbMin = new THREE.Vector3(source.aabb.min.x, source.aabb.min.y, source.aabb.min.z);
  const aabbMax = new THREE.Vector3(source.aabb.max.x, source.aabb.max.y, source.aabb.max.z);
  const target = aabbMin.clone().add(aabbMax).multiplyScalar(0.5);
  const aabbSize = aabbMax.clone().sub(aabbMin);
  const boundingRadius = Math.max(0.5, aabbSize.length() * 0.5);
  const farPlane = Math.max(4 * aabbMax.length(), 1000);

  const camera = new THREE.PerspectiveCamera(
    source.camera.fov ?? 70,
    initialWidth / initialHeight,
    0.1,
    farPlane
  );

  const initialPos = new THREE.Vector3(
    source.camera.position.x,
    source.camera.position.y,
    source.camera.position.z
  );
  camera.position.copy(initialPos);
  camera.lookAt(target);

  scene.add(camera);
  scene.add(sceneObject);

  let lightingRig: RobloxLightingRig = attachRobloxLighting(scene, camera, initialLightingMode);
  const emissionComposer = sceneHasEmissive ? new RobloxEmissionComposer() : null;

  // 5. OrbitControls
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(target);
  controls.enabled = initialInteractive;
  controls.enableDamping = enableDamping;
  controls.dampingFactor = dampingFactor;
  controls.enablePan = enablePan;
  controls.enableZoom = enableZoom;
  controls.rotateSpeed = 1.25;
  controls.zoomSpeed = 1.25;
  controls.minDistance = Math.max(0.4, boundingRadius * 0.35);
  controls.maxDistance = Math.max(30, boundingRadius * 8);
  controls.autoRotate = initialAutoRotate;
  controls.autoRotateSpeed = autoRotateSpeed;
  controls.update();

  // Mount canvas cleanly
  container.replaceChildren(renderer.domElement);

  let disposed = false;
  let rafId = 0;

  const resize = () => {
    if (disposed) return;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w <= 0 || h <= 0) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    cancelAnimationFrame(rafId);
  };
  renderer.domElement.addEventListener("webglcontextlost", handleContextLost, false);

  const renderLoop = () => {
    if (disposed) return;
    controls.update();
    if (emissionComposer) {
      emissionComposer.render(renderer, scene, camera);
    } else {
      renderer.render(scene, camera);
    }
    rafId = requestAnimationFrame(renderLoop);
  };
  renderLoop();

  return {
    canvas: renderer.domElement,
    hasEmissive: sceneHasEmissive,

    resetCamera() {
      if (disposed) return;
      camera.position.copy(initialPos);
      controls.target.copy(target);
      controls.update();
    },

    setAutoRotate(enabled: boolean) {
      if (disposed) return;
      controls.autoRotate = enabled;
    },

    setLightingMode(mode: Roblox3DLightingMode) {
      if (disposed || lightingRig.mode === mode) return;
      lightingRig.dispose();
      lightingRig = attachRobloxLighting(scene, camera, mode);
    },

    setInteractive(enabled: boolean) {
      if (disposed) return;
      controls.enabled = enabled;
    },

    resize,

    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", handleContextLost, false);
      controls.dispose();
      lightingRig.dispose();
      emissionComposer?.dispose();
      disposeParsedModel?.();
      scene.clear();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
