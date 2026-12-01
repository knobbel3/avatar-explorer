import type { Object3D } from "three";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Roblox3DCameraSpec {
  position: Vec3;
  direction?: Vec3;
  fov?: number;
}

export interface Roblox3DAabb {
  min: Vec3;
  max: Vec3;
}

/**
 * Generic Roblox 3D scene source (compatible with avatar-3d, asset-3d, outfit-3d,
 * bundle-3d, inline OBJ/MTL strings, or pre-composed client-side Three.js Object3D).
 */
export interface Roblox3DSceneSource {
  camera: Roblox3DCameraSpec;
  aabb: Roblox3DAabb;
  objUrl?: string;
  objText?: string;
  mtlUrl?: string | null;
  mtlText?: string | null;
  /** Pre-composed Three.js root object (from client-side .rbxm/.mesh composer). */
  object?: Object3D;
  hasEmissive?: boolean;
  /** Optional fallback list of double-sided material names (legacy manifests). */
  doubleSidedMaterials?: string[];
}

/**
 * Matches Roblox's Thumbnails3d.js lighting modes:
 * - "static": Default used by Roblox profile & Avatar Editor (useDynamicLighting=false)
 * - "dynamic": Camera-attached 3-point rig (useDynamicLighting=true)
 */
export type Roblox3DLightingMode = "static" | "dynamic";

export type AssetUrlResolver = (hashOrUrl: string) => string;

export interface Roblox3DViewportOptions {
  lightingMode?: Roblox3DLightingMode;
  autoRotate?: boolean;
  autoRotateSpeed?: number;
  interactive?: boolean;
  enableZoom?: boolean;
  enablePan?: boolean;
  enableDamping?: boolean;
  dampingFactor?: number;
  maxPixelRatio?: number;
  resolveAssetUrl?: AssetUrlResolver;
  signal?: AbortSignal;
}

export interface Roblox3DViewportController {
  readonly canvas: HTMLCanvasElement;
  readonly hasEmissive: boolean;
  resetCamera(): void;
  setAutoRotate(enabled: boolean): void;
  setLightingMode(mode: Roblox3DLightingMode): void;
  setInteractive(enabled: boolean): void;
  resize(): void;
  dispose(): void;
}
