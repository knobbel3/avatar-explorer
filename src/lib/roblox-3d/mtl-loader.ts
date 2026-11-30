import * as THREE from "three";
import { patchRobloxStandardMaterial, type RobloxMaterialUserData } from "./shaders";
import type { AssetUrlResolver } from "./types";
import { resolveRobloxCdnUrl } from "./url";

interface ParsedMaterialInfo {
  name: string;
  [directive: string]: string | number[] | undefined;
}

interface TextureDirectiveParams {
  scale: THREE.Vector2;
  offset: THREE.Vector2;
  url: string;
}

function parseTextureParams(
  rawValue: string,
  materialParams: THREE.MeshStandardMaterialParameters
): TextureDirectiveParams {
  const result: TextureDirectiveParams = {
    scale: new THREE.Vector2(1, 1),
    offset: new THREE.Vector2(0, 0),
    url: "",
  };

  const tokens = rawValue.split(/\s+/);

  const bmIdx = tokens.indexOf("-bm");
  if (bmIdx >= 0 && bmIdx + 1 < tokens.length) {
    const bumpScale = parseFloat(tokens[bmIdx + 1]);
    if (Number.isFinite(bumpScale)) materialParams.bumpScale = bumpScale;
    tokens.splice(bmIdx, 2);
  }

  const sIdx = tokens.indexOf("-s");
  if (sIdx >= 0 && sIdx + 2 < tokens.length) {
    const sx = parseFloat(tokens[sIdx + 1]);
    const sy = parseFloat(tokens[sIdx + 2]);
    if (Number.isFinite(sx) && Number.isFinite(sy)) result.scale.set(sx, sy);
    tokens.splice(sIdx, Math.min(4, tokens.length - sIdx));
  }

  const oIdx = tokens.indexOf("-o");
  if (oIdx >= 0 && oIdx + 2 < tokens.length) {
    const ox = parseFloat(tokens[oIdx + 1]);
    const oy = parseFloat(tokens[oIdx + 2]);
    if (Number.isFinite(ox) && Number.isFinite(oy)) result.offset.set(ox, oy);
    tokens.splice(oIdx, Math.min(4, tokens.length - oIdx));
  }

  result.url = tokens.join(" ").trim();
  return result;
}

export interface RobloxMaterialLibraryOptions {
  resolveAssetUrl?: AssetUrlResolver;
  doubleSidedFallback?: ReadonlySet<string>;
  crossOrigin?: string;
  wrap?: THREE.Wrapping;
  side?: THREE.Side;
  invertTrProperty?: boolean;
  manager?: THREE.LoadingManager;
}

/**
 * Faithful port of Roblox's Thumbnails3d.js MTLLoader (sd) + MaterialCreator (sh).
 * Creates matte MeshStandardMaterials (metalness=0, roughness=1) with raw gamma-space
 * colors and textures, preserving rbx_alphamode, rbx_doublesided, rbx_color,
 * map_Ks/map_Ns roughness maps, normal maps (norm/map_bump/bump), and emissive maps.
 */
export class RobloxMaterialLibrary {
  private readonly materialsInfo: Record<string, ParsedMaterialInfo>;
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly ownedTextures = new Set<THREE.Texture>();
  private readonly resolveAssetUrl: AssetUrlResolver;
  private readonly doubleSidedFallback?: ReadonlySet<string>;
  private readonly crossOrigin: string;
  private readonly wrap: THREE.Wrapping;
  private readonly side: THREE.Side;
  private readonly invertTrProperty: boolean;
  private readonly textureLoader: THREE.TextureLoader;

  constructor(
    materialsInfo: Record<string, ParsedMaterialInfo>,
    options: RobloxMaterialLibraryOptions = {}
  ) {
    this.materialsInfo = materialsInfo;
    this.resolveAssetUrl = options.resolveAssetUrl ?? resolveRobloxCdnUrl;
    this.doubleSidedFallback = options.doubleSidedFallback;
    this.crossOrigin = options.crossOrigin ?? "anonymous";
    this.wrap = options.wrap ?? THREE.RepeatWrapping;
    this.side = options.side ?? THREE.FrontSide;
    this.invertTrProperty = Boolean(options.invertTrProperty);
    this.textureLoader = new THREE.TextureLoader(options.manager);
    this.textureLoader.setCrossOrigin(this.crossOrigin);
  }

  preload(): void {
    for (const name of Object.keys(this.materialsInfo)) {
      this.create(name);
    }
  }

  create(materialName: string): THREE.MeshStandardMaterial {
    const existing = this.materials.get(materialName);
    if (existing) return existing;

    const info = this.materialsInfo[materialName];
    const params: THREE.MeshStandardMaterialParameters = {
      name: materialName,
      side: this.doubleSidedFallback?.has(materialName) ? THREE.DoubleSide : this.side,
      metalness: 0,
      roughness: 1,
    };
    const userData: RobloxMaterialUserData = {};

    const loadTex = (rawValue: string): THREE.Texture | null => {
      const texParams = parseTextureParams(rawValue, params);
      if (!texParams.url) return null;
      const resolvedUrl = this.resolveAssetUrl(texParams.url);
      const tex = this.textureLoader.load(resolvedUrl);
      tex.repeat.copy(texParams.scale);
      tex.offset.copy(texParams.offset);
      tex.wrapS = this.wrap;
      tex.wrapT = this.wrap;
      // Match Roblox r137: keep texture data raw (gamma-space) without GPU sRGB decode
      tex.colorSpace = THREE.NoColorSpace;
      this.ownedTextures.add(tex);
      return tex;
    };

    const setMap = (
      slot: "map" | "specularMap" | "emissiveMap" | "normalMap",
      rawValue: string
    ) => {
      if (slot === "specularMap") {
        if (params.roughnessMap || params.metalnessMap) return;
        const tex = loadTex(rawValue);
        if (!tex) return;
        params.metalnessMap = tex;
        params.roughnessMap = tex;
        return;
      }

      if (params[slot]) return;
      const tex = loadTex(rawValue);
      if (!tex) return;
      params[slot] = tex;
    };

    if (info) {
      for (const prop of Object.keys(info)) {
        const value = info[prop];
        if (value === undefined || value === "") continue;

        switch (prop.toLowerCase()) {
          case "kd":
            if (Array.isArray(value) && value.length >= 3) {
              // Raw gamma-space RGB (no sRGB->linear conversion), matching r137 fromArray
              params.color = new THREE.Color().fromArray(value);
            }
            break;

          case "ka":
          case "ks":
          case "map_ka":
          case "map_d":
          case "ns":
            break;

          case "ke":
            if (Array.isArray(value) && value.length >= 3) {
              params.emissive = new THREE.Color().fromArray(value);
            }
            break;

          case "map_kd":
            if (typeof value === "string") setMap("map", value);
            break;

          case "map_ks":
          case "map_ns":
            if (typeof value === "string") setMap("specularMap", value);
            break;

          case "map_ke":
            if (typeof value === "string") setMap("emissiveMap", value);
            break;

          case "norm":
          case "map_bump":
          case "bump":
            if (typeof value === "string") setMap("normalMap", value);
            break;

          case "d":
            if (typeof value === "string") {
              const alpha = parseFloat(value);
              if (Number.isFinite(alpha) && alpha < 1) {
                params.opacity = alpha;
                params.transparent = true;
              }
            }
            break;

          case "tr":
            if (typeof value === "string") {
              let tr = parseFloat(value);
              if (Number.isFinite(tr)) {
                if (this.invertTrProperty) tr = 1 - tr;
                if (tr > 0) {
                  params.opacity = 1 - tr;
                  params.transparent = true;
                }
              }
            }
            break;

          case "rbx_alphamode":
            if (typeof value === "string") {
              userData.rbx_alphamode = value.trim().toLowerCase();
            }
            break;

          case "rbx_doublesided":
            if (typeof value === "string" && value.trim() === "1") {
              params.side = THREE.DoubleSide;
              userData.rbx_doublesided = true;
            }
            break;

          case "rbx_color":
            if (typeof value === "string") {
              const rgb = value.trim().split(/\s+/).map(parseFloat);
              if (rgb.length === 3 && rgb.every((n) => Number.isFinite(n))) {
                userData.rbx_color = new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2]);
              }
            }
            break;

          default:
            break;
        }
      }
    }

    const material = new THREE.MeshStandardMaterial(params);
    material.userData = { ...material.userData, ...userData };
    patchRobloxStandardMaterial(material);

    this.materials.set(materialName, material);
    return material;
  }

  registerTexture(texture: THREE.Texture): void {
    this.ownedTextures.add(texture);
  }

  dispose(): void {
    this.materials.forEach((m) => m.dispose());
    this.materials.clear();
    this.ownedTextures.forEach((t) => t.dispose());
    this.ownedTextures.clear();
  }
}

/**
 * Parses a Roblox MTL string into a RobloxMaterialLibrary.
 */
export function parseRobloxMtl(
  mtlText: string,
  options: RobloxMaterialLibraryOptions = {}
): RobloxMaterialLibrary {
  const materialsInfo: Record<string, ParsedMaterialInfo> = {};
  let currentInfo: ParsedMaterialInfo = { name: "" };

  for (const rawLine of mtlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.charAt(0) === "#") continue;

    const pos = line.search(/\s/);
    const key = (pos >= 0 ? line.substring(0, pos) : line).toLowerCase();
    const value = (pos >= 0 ? line.substring(pos + 1) : "").trim();

    if (key === "newmtl") {
      currentInfo = { name: value };
      materialsInfo[value] = currentInfo;
    } else if (key === "ka" || key === "kd" || key === "ks" || key === "ke") {
      const parts = value.split(/\s+/, 3);
      const r = parseFloat(parts[0]);
      const g = parseFloat(parts[1]);
      const b = parseFloat(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        currentInfo[key] = [r, g, b];
      }
    } else {
      currentInfo[key] = value;
    }
  }

  return new RobloxMaterialLibrary(materialsInfo, options);
}
