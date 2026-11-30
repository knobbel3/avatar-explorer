"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Pause, Play, RotateCcw } from "lucide-react";
import type { Avatar3DManifestResponse } from "@/lib/types";

interface Avatar3DViewerProps {
  userId: number;
  authNonce: number;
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

export function Avatar3DViewer({
  userId,
  authNonce,
  onRequireAuth,
  onFallback2D,
}: Avatar3DViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const autoRotateRef = useRef(true);
  const resetCameraRef = useRef<(() => void) | null>(null);

  const [autoRotate, setAutoRotate] = useState(true);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [needsCookie, setNeedsCookie] = useState(false);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let resizeObserver: ResizeObserver | null = null;
    let cleanupWebGL: (() => void) | null = null;

    setLoading(true);
    setErrorMsg("");
    setNeedsCookie(false);

    async function init() {
      try {
        let manifest = getFreshManifest(userId);
        if (!manifest) {
          const res = await fetch(`/api/users/${userId}/avatar-3d`);
          const data = (await res.json().catch(() => ({}))) as Partial<Avatar3DManifestResponse> & {
            error?: string;
            code?: string;
          };
          if (!res.ok || !data.objUrl) {
            if (data.code === "MISSING_COOKIE" || res.status === 401 || res.status === 403) {
              setNeedsCookie(true);
            }
            throw new Error(data.error || `Failed to load 3D avatar (HTTP ${res.status})`);
          }
          manifest = data as Avatar3DManifestResponse;
          manifestCache.set(userId, { manifest, fetchedAt: Date.now() });
        }

        if (disposed || !container) return;

        // Dynamically load Three.js + loaders only when 3D view is active
        const [THREE, { MTLLoader }, { OBJLoader }, { OrbitControls }] = await Promise.all([
          import("three"),
          import("three/examples/jsm/loaders/MTLLoader.js"),
          import("three/examples/jsm/loaders/OBJLoader.js"),
          import("three/examples/jsm/controls/OrbitControls.js"),
        ]);

        if (disposed || !container) return;

        const width = container.clientWidth || 460;
        const height = container.clientHeight || 390;

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.NoToneMapping;
        container.innerHTML = "";
        container.appendChild(renderer.domElement);

        const scene = new THREE.Scene();

        const aabbMin = new THREE.Vector3(manifest.aabb.min.x, manifest.aabb.min.y, manifest.aabb.min.z);
        const aabbMax = new THREE.Vector3(manifest.aabb.max.x, manifest.aabb.max.y, manifest.aabb.max.z);
        const target = aabbMin.clone().add(aabbMax).multiplyScalar(0.5);
        const farPlane = Math.max(4 * aabbMax.length(), 1000);

        const camera = new THREE.PerspectiveCamera(
          manifest.camera.fov || 70,
          width / height,
          0.1,
          farPlane
        );

        const initialPos = new THREE.Vector3(
          manifest.camera.position.x,
          manifest.camera.position.y,
          manifest.camera.position.z
        );
        camera.position.copy(initialPos);
        camera.lookAt(target);

        // Lighting rig derived from Roblox's Thumbnails3d.js (sF)
        const ambient = new THREE.AmbientLight(0xffffff, 1.45);
        scene.add(ambient);

        const hemi = new THREE.HemisphereLight(0xf8fafc, 0x475569, 0.55);
        scene.add(hemi);

        const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
        keyLight.position.set(-0.671597898, 0.671597898, 0.312909544).normalize();
        scene.add(keyLight);

        const fillLight = new THREE.DirectionalLight(0xd4d4d8, 0.65);
        fillLight.position.copy(keyLight.position).negate().normalize();
        scene.add(fillLight);

        const objLoader = new OBJLoader();
        const doubleSidedSet = new Set(manifest.doubleSidedMaterials || []);

        if (manifest.mtlText) {
          const mtlLoader = new MTLLoader();
          const materials = mtlLoader.parse(manifest.mtlText, "");
          materials.preload();
          objLoader.setMaterials(materials);
        }

        const model = await objLoader.loadAsync(manifest.objUrl);
        if (disposed) {
          renderer.dispose();
          return;
        }

        // Convert MTL materials to matte PBR matching Roblox's Thumbnails3d.js (metalness 0, roughness 1)
        const texturesToDispose = new Set<{ dispose: () => void }>();
        model.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return;
          const convertMat = (mat: import("three").Material) => {
            const m = mat as import("three").MeshPhongMaterial;
            if (m.map) {
              m.map.colorSpace = THREE.SRGBColorSpace;
              m.map.needsUpdate = true;
              texturesToDispose.add(m.map);
            }
            if (m.normalMap) texturesToDispose.add(m.normalMap);
            if (m.emissiveMap) {
              m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
              texturesToDispose.add(m.emissiveMap);
            }

            const std = new THREE.MeshStandardMaterial({
              name: m.name,
              color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
              map: m.map || null,
              normalMap: m.normalMap || null,
              emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0x000000),
              emissiveMap: m.emissiveMap || null,
              opacity: m.opacity ?? 1,
              transparent: Boolean(m.transparent || (m.opacity !== undefined && m.opacity < 1)),
              side: doubleSidedSet.has(m.name) ? THREE.DoubleSide : THREE.FrontSide,
              metalness: 0,
              roughness: 0.9,
            });
            m.dispose();
            return std;
          };

          if (Array.isArray(child.material)) {
            child.material = child.material.map(convertMat);
          } else if (child.material) {
            child.material = convertMat(child.material);
          }
        });

        scene.add(model);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.target.copy(target);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.enablePan = false;
        controls.rotateSpeed = 1.15;
        controls.zoomSpeed = 1.15;
        controls.autoRotate = autoRotateRef.current;
        controls.autoRotateSpeed = 2.4;
        controls.update();

        resetCameraRef.current = () => {
          camera.position.copy(initialPos);
          controls.target.copy(target);
          controls.update();
        };

        resizeObserver = new ResizeObserver(() => {
          if (!container || disposed) return;
          const w = container.clientWidth || 460;
          const h = container.clientHeight || 390;
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        });
        resizeObserver.observe(container);

        const animate = () => {
          if (disposed) return;
          controls.autoRotate = autoRotateRef.current;
          controls.update();
          renderer.render(scene, camera);
          rafId = requestAnimationFrame(animate);
        };
        animate();

        cleanupWebGL = () => {
          cancelAnimationFrame(rafId);
          resizeObserver?.disconnect();
          controls.dispose();
          model.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.geometry?.dispose();
              if (Array.isArray(child.material)) {
                child.material.forEach((m) => m.dispose());
              } else {
                child.material?.dispose();
              }
            }
          });
          texturesToDispose.forEach((t) => t.dispose());
          scene.clear();
          renderer.dispose();
          if (renderer.domElement.parentNode === container) {
            container.removeChild(renderer.domElement);
          }
        };

        setLoading(false);
      } catch (err) {
        if (disposed) return;
        setLoading(false);
        setErrorMsg(err instanceof Error ? err.message : "Unable to load 3D avatar");
      }
    }

    init();

    return () => {
      disposed = true;
      resetCameraRef.current = null;
      cleanupWebGL?.();
    };
  }, [userId, authNonce]);

  return (
    <div className="viewer-3d-root">
      <div ref={containerRef} className="viewer-3d-canvas" />

      {loading && (
        <div className="viewer-3d-overlay">
          <Loader2 size={22} className="spin" />
          <span>Loading 3D mesh...</span>
        </div>
      )}

      {!loading && errorMsg && (
        <div className="viewer-3d-overlay error">
          <p>{errorMsg}</p>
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
        </div>
      )}

      {!loading && !errorMsg && (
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
            onClick={() => resetCameraRef.current?.()}
          >
            <RotateCcw size={12} />
          </button>
          <span className="viewer-3d-hint">Drag to orbit · Scroll to zoom</span>
        </div>
      )}
    </div>
  );
}
