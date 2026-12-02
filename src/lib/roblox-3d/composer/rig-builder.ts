import * as THREE from "three";
import type { OutfitAssetEntry, OutfitRecipe } from "@/lib/types";
import {
  collectPartAttachments,
  slotBodyColor,
  VirtualCharacterModel,
  type VirtualAccessory,
  type VirtualAttachment,
  type VirtualSpecialMesh,
  type VirtualSurfaceAppearance,
} from "./character-datamodel";
import { buildCompositeAvatarTextures, loadAssetImage } from "./clothing-compositor";
import { parseRobloxModel } from "./model-parser";
import { getAvatarPartScaleTypeFromInstance } from "./proportion-tables";
import { parseRobloxMesh } from "./roblox-mesh-parser";
import {
  createSurfaceMaterial,
  resolveMaterialTintOptions,
  scaleGeometryToTarget,
  syncCharacterToThree,
} from "./three-sync";
import {
  applyMatrix4ToObject,
  cframeToMatrix4,
  findChildByName,
  findDescendantsByClass,
  findFirstDescendantByClass,
  getPropAssetId,
  getPropBool,
  getPropCFrame,
  getPropColor3,
  getPropNumber,
  getPropVec3,
  identityCFrame,
  type ComposedAvatarResult,
  type RbxCFrame,
  type RbxColor3,
  type RbxInstance,
  type RbxVec3,
} from "./types";

// ---------------------------------------------------------------------------
// Shared Client-Side Fetch & Parse Caches
// ---------------------------------------------------------------------------

export type AssetModelFormat = "avatar_meshpart_head" | "avatar_meshpart_accessory";

const assetBytesCache = new Map<string, Promise<Uint8Array | null>>();
const assetModelCache = new Map<string, Promise<RbxInstance[] | null>>();
const meshGeomCache = new Map<number, Promise<THREE.BufferGeometry | null>>();

function fetchAssetBytes(
  assetId: number,
  format?: AssetModelFormat
): Promise<Uint8Array | null> {
  const key = `${assetId}:${format || "source"}`;
  const cached = assetBytesCache.get(key);
  if (cached) return cached;

  const p = (async () => {
    try {
      const url = format
        ? `/api/roblox-asset/${assetId}?format=${encodeURIComponent(format)}`
        : `/api/roblox-asset/${assetId}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      return new Uint8Array(await res.arrayBuffer());
    } catch {
      return null;
    }
  })();

  assetBytesCache.set(key, p);
  return p;
}

function fetchAssetModel(
  assetId: number,
  format?: AssetModelFormat
): Promise<RbxInstance[] | null> {
  const key = `${assetId}:${format || "source"}`;
  const cached = assetModelCache.get(key);
  if (cached) return cached;

  const p = (async () => {
    const bytes = await fetchAssetBytes(assetId, format);
    if (bytes) {
      try {
        const parsed = parseRobloxModel(bytes);
        if (parsed.length > 0) return parsed;
      } catch {
        // Fall through to default source format if formatted payload could not be parsed
      }
    }
    if (format) {
      return fetchAssetModel(assetId);
    }
    return null;
  })();

  assetModelCache.set(key, p);
  return p;
}

async function fetchMeshGeometryClone(meshId: number): Promise<THREE.BufferGeometry | null> {
  let cached = meshGeomCache.get(meshId);
  if (!cached) {
    cached = (async () => {
      const bytes = await fetchAssetBytes(meshId);
      if (!bytes) return null;
      try {
        const parsed = await parseRobloxMesh(bytes);
        return parsed.geometry;
      } catch {
        return null;
      }
    })();
    meshGeomCache.set(meshId, cached);
  }
  const master = await cached;
  return master ? master.clone() : null;
}

async function loadTextureInstance(assetId: number): Promise<THREE.Texture | null> {
  const img = await loadAssetImage(assetId);
  if (!img) return null;
  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
}

// ---------------------------------------------------------------------------
// Asset Type & Instance Extractors (Studio-Parity Priority & *Content Support)
// ---------------------------------------------------------------------------

const BODY_PART_TYPES = new Set([
  "torso",
  "leftarm",
  "rightarm",
  "leftleg",
  "rightleg",
  "head",
  "dynamichead",
]);
const ANIMATION_TYPE_IDS = new Set([24, 48, 49, 50, 51, 52, 53, 54, 55, 56, 61, 78]);

function compactType(raw: string): string {
  return (raw || "").toLowerCase().replace(/[\s_-]+/g, "");
}

function isAnimationEntry(entry: OutfitAssetEntry): boolean {
  if (typeof entry.assetTypeId === "number" && ANIMATION_TYPE_IDS.has(entry.assetTypeId)) {
    return true;
  }
  return /(?:Animation|Emote)$/i.test(entry.assetType);
}

function isGearEntry(entry: OutfitAssetEntry): boolean {
  return entry.assetTypeId === 19 || compactType(entry.assetType) === "gear";
}

function color3ToHex(c: RbxColor3): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round((Number.isFinite(v) ? v : 0) * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${toByte(c.r)}${toByte(c.g)}${toByte(c.b)}`;
}

function extractToolGrip(tool: RbxInstance | null | undefined): RbxCFrame {
  if (!tool) return identityCFrame();
  const grip = getPropCFrame(tool, "Grip");
  if (grip) return grip;

  const pos = getPropVec3(tool, "GripPos");
  const right = getPropVec3(tool, "GripRight");
  const up = getPropVec3(tool, "GripUp");
  const fwd = getPropVec3(tool, "GripForward");
  if (pos || right || up || fwd) {
    const rx = right ?? { x: 1, y: 0, z: 0 };
    const ry = up ?? { x: 0, y: 1, z: 0 };
    const f = fwd ?? { x: 0, y: 0, z: -1 };
    return {
      position: pos ? { ...pos } : { x: 0, y: 0, z: 0 },
      rotation: [rx.x, ry.x, -f.x, rx.y, ry.y, -f.y, rx.z, ry.z, -f.z],
    };
  }
  return identityCFrame();
}

function findFolderNamed(nodes: RbxInstance[], name: string): RbxInstance | null {
  const target = name.toLowerCase();
  for (const n of nodes) {
    if (n.name.toLowerCase() === target) return n;
    const deep = findFolderNamed(n.children, name);
    if (deep) return deep;
  }
  return null;
}

/**
 * Extracts body part MeshParts / Parts / SpecialMeshes honoring official Studio priority:
 * - For R15: R15ArtistIntent -> R15 -> R15Fixed -> non-R6 fallback
 * - For R6: R6 -> non-R15 fallback
 */
function extractBodyPartInstances(
  roots: RbxInstance[],
  rigType: "R6" | "R15"
): { parts: Map<string, RbxInstance>; characterMeshes: Map<number, RbxInstance> } {
  const parts = new Map<string, RbxInstance>();
  const characterMeshes = new Map<number, RbxInstance>();

  const preferredFolders =
    rigType === "R15" ? ["R15ArtistIntent", "R15", "R15Fixed"] : ["R6"];

  let sourceList: RbxInstance[] = roots;
  for (const fname of preferredFolders) {
    const folder = findFolderNamed(roots, fname);
    if (folder && folder.children.length > 0) {
      sourceList = folder.children;
      break;
    }
  }

  const ignoredFolderNames =
    rigType === "R15"
      ? new Set(["r6"])
      : new Set(["r15artistintent", "r15", "r15fixed"]);

  const visit = (list: RbxInstance[], allowFallbackSpecialMeshHead: boolean) => {
    for (const item of list) {
      const lowerName = item.name.toLowerCase();
      if (item.className === "Folder" && ignoredFolderNames.has(lowerName)) {
        continue;
      }
      if (item.className === "CharacterMesh") {
        const bpEnum = getPropNumber(item, -1, "BodyPart");
        if (bpEnum >= 0 && !characterMeshes.has(bpEnum)) {
          characterMeshes.set(bpEnum, item);
        }
      } else if (item.className === "MeshPart" || item.className === "Part") {
        if (!parts.has(item.name)) parts.set(item.name, item);
      } else if (
        allowFallbackSpecialMeshHead &&
        (item.className === "SpecialMesh" || item.className === "FileMesh")
      ) {
        if (!parts.has("Head")) parts.set("Head", item);
      } else if (item.children.length > 0) {
        visit(item.children, allowFallbackSpecialMeshHead);
      }
    }
  };

  visit(sourceList, true);

  // If R6 asset carried CharacterMeshes outside the R6 folder, scan whole model for CharacterMesh
  if (rigType === "R6" && characterMeshes.size === 0) {
    for (const cm of findDescendantsByClass(roots, "CharacterMesh")) {
      const bpEnum = getPropNumber(cm, -1, "BodyPart");
      if (bpEnum >= 0 && !characterMeshes.has(bpEnum)) {
        characterMeshes.set(bpEnum, cm);
      }
    }
  }

  return { parts, characterMeshes };
}

function extractSurfaceAppearance(inst: RbxInstance): VirtualSurfaceAppearance | null {
  const sa = findFirstDescendantByClass(inst.children, "SurfaceAppearance");
  if (!sa) return null;

  const colorMapId = getPropAssetId(sa, "ColorMap", "ColorMapContent");
  const normalMapId = getPropAssetId(sa, "NormalMap", "NormalMapContent");
  const roughnessMapId = getPropAssetId(sa, "RoughnessMap", "RoughnessMapContent");
  const metalnessMapId = getPropAssetId(sa, "MetalnessMap", "MetalnessMapContent");
  const alphaModeToken = getPropNumber(sa, 0, "AlphaMode");
  const alphaMode: VirtualSurfaceAppearance["alphaMode"] =
    alphaModeToken === 2 ? "tintmask" : alphaModeToken === 1 ? "transparent" : "overlay";
  const color3 = getPropColor3(sa, "Color");

  return {
    colorMapId,
    normalMapId,
    roughnessMapId,
    metalnessMapId,
    alphaMode,
    colorHex: color3 ? color3ToHex(color3) : null,
  };
}

function extractSpecialMesh(inst: RbxInstance): VirtualSpecialMesh | null {
  const sm =
    inst.className === "SpecialMesh" || inst.className === "FileMesh"
      ? inst
      : findFirstDescendantByClass(inst.children, "SpecialMesh") ||
        findFirstDescendantByClass(inst.children, "FileMesh");
  if (!sm) return null;

  const vertexColor = getPropVec3(sm, "VertexColor");
  return {
    meshType: getPropNumber(sm, 5, "MeshType"),
    meshId: getPropAssetId(sm, "MeshId", "MeshContent"),
    textureId: getPropAssetId(sm, "TextureId", "TextureID", "TextureContent"),
    scale: getPropVec3(sm, "Scale") || { x: 1, y: 1, z: 1 },
    offset: getPropVec3(sm, "Offset") || { x: 0, y: 0, z: 0 },
    vertexColorHex: vertexColor
      ? color3ToHex({ r: vertexColor.x, g: vertexColor.y, b: vertexColor.z })
      : null,
  };
}

function readOriginalSize(inst: RbxInstance, fallback: RbxVec3): RbxVec3 {
  const origNode = inst.children.find(
    (c) => c.name === "OriginalSize" && c.className === "Vector3Value"
  );
  const origVal = origNode ? getPropVec3(origNode, "Value") : null;
  if (origVal && origVal.x > 0.001 && origVal.y > 0.001 && origVal.z > 0.001) {
    return origVal;
  }
  return getPropVec3(inst, "size", "Size") || fallback;
}

// ---------------------------------------------------------------------------
// Public Composition Entry Points
// ---------------------------------------------------------------------------

export async function composeOutfitAvatar(
  recipe: OutfitRecipe,
  options?: { signal?: AbortSignal }
): Promise<ComposedAvatarResult> {
  const signal = options?.signal;
  throwIfAborted(signal);

  const disposables: Array<{ dispose(): void }> = [];
  const track = (res: { dispose(): void }) => disposables.push(res);

  const disposeAll = () => {
    for (const d of disposables) {
      try {
        d.dispose();
      } catch {
        // ignore
      }
    }
  };

  try {
    // 1. Bucket recipe items by role
    let shirtItem: OutfitAssetEntry | null = null;
    let pantsItem: OutfitAssetEntry | null = null;
    let tshirtItem: OutfitAssetEntry | null = null;
    let faceItem: OutfitAssetEntry | null = null;
    const bodyPartItems: OutfitAssetEntry[] = [];
    const accessoryItems: OutfitAssetEntry[] = [];

    for (const entry of recipe.items) {
      if (isAnimationEntry(entry)) continue;
      const t = compactType(entry.assetType);
      if (t === "shirt") shirtItem = entry;
      else if (t === "pants") pantsItem = entry;
      else if (t === "tshirt" || t === "t-shirt" || t === "shirtgraphic") tshirtItem = entry;
      else if (t === "face") faceItem = entry;
      else if (BODY_PART_TYPES.has(t)) bodyPartItems.push(entry);
      else accessoryItems.push(entry);
    }

    // 2. Fetch models in parallel for clothing, face, body parts, and accessories
    const resolveTemplateId = async (
      entry: OutfitAssetEntry | null,
      propNames: string[]
    ): Promise<number | null> => {
      if (!entry) return null;
      const model = await fetchAssetModel(entry.assetId);
      if (!model) return null;
      for (const rootInst of model) {
        const id = getPropAssetId(rootInst, ...propNames);
        if (id) return id;
      }
      const anyDecal = findDescendantsByClass(model, "Decal")[0] || model[0];
      return getPropAssetId(anyDecal, ...propNames);
    };

    const [
      shirtTextureId,
      pantsTextureId,
      tshirtTextureId,
      faceTextureId,
      loadedBodyModels,
      loadedAccessoryModels,
    ] = await Promise.all([
      resolveTemplateId(shirtItem, ["ShirtTemplate", "ShirtTemplateContent"]),
      resolveTemplateId(pantsItem, ["PantsTemplate", "PantsTemplateContent"]),
      resolveTemplateId(tshirtItem, ["Graphic", "GraphicContent"]),
      resolveTemplateId(faceItem, ["Texture", "TextureID", "TextureContent"]),
      Promise.all(
        bodyPartItems.map(async (e) => {
          const t = compactType(e.assetType);
          const isHead = t === "head" || t === "dynamichead";
          if (isHead) {
            const [model, sourceModel] = await Promise.all([
              fetchAssetModel(e.assetId, "avatar_meshpart_head"),
              fetchAssetModel(e.assetId),
            ]);
            return { entry: e, model, sourceModel };
          }
          return { entry: e, model: await fetchAssetModel(e.assetId), sourceModel: null };
        })
      ),
      Promise.all(
        accessoryItems.map(async (e) => {
          const fmt: AssetModelFormat | undefined = isGearEntry(e)
            ? undefined
            : "avatar_meshpart_accessory";
          return { entry: e, model: await fetchAssetModel(e.assetId, fmt) };
        })
      ),
    ]);

    throwIfAborted(signal);

    // 3. Construct Studio-parity VirtualCharacterModel
    const character = new VirtualCharacterModel({
      rigType: recipe.rigType,
      scales: recipe.scales,
      bodyColors: recipe.bodyColors,
      shirtTextureId,
      pantsTextureId,
      tshirtTextureId,
      faceTextureId,
      defaultShirtApplied: Boolean(recipe.defaultShirtApplied),
      defaultPantsApplied: Boolean(recipe.defaultPantsApplied),
    });

    // Apply custom body part bundles, DynamicHeads, and R6 CharacterMeshes
    const customBodyParts = new Map<string, RbxInstance>();
    const customCharacterMeshes = new Map<number, RbxInstance>();
    let headOverrideInst: RbxInstance | null = null;
    let headBakedMeshId: number | null = null;
    let hasDynamicHead = false;

    for (const { entry, model, sourceModel } of loadedBodyModels) {
      if (!model) continue;
      const { parts, characterMeshes } = extractBodyPartInstances(model, recipe.rigType);
      const t = compactType(entry.assetType);

      if (t === "dynamichead" || t === "head") {
        const headInst = parts.get("Head") || Array.from(parts.values())[0];
        if (headInst) {
          headOverrideInst = headInst;
          if (
            t === "dynamichead" ||
            extractSurfaceAppearance(headInst) ||
            getPropAssetId(headInst, "TextureID", "TextureId", "TextureContent")
          ) {
            hasDynamicHead = true;
          }
          if (sourceModel) {
            const bakedSm =
              findFirstDescendantByClass(sourceModel, "SpecialMesh") ||
              findFirstDescendantByClass(sourceModel, "FileMesh");
            const bakedId = bakedSm ? getPropAssetId(bakedSm, "MeshId", "MeshContent") : null;
            if (bakedId) headBakedMeshId = bakedId;
          }
          customBodyParts.set("Head", headInst);
        }
        continue;
      }

      for (const [k, inst] of parts) {
        if (!customBodyParts.has(k)) customBodyParts.set(k, inst);
      }
      for (const [bpEnum, cm] of characterMeshes) {
        if (!customCharacterMeshes.has(bpEnum)) customCharacterMeshes.set(bpEnum, cm);
      }
    }

    let loadedItems = 0;

    // Populate body part specs on VirtualCharacterModel
    const baseTexIds: number[] = [];
    const overlayTexIds: number[] = [];

    if (recipe.rigType === "R6") {
      for (const part of character.parts.values()) {
        const specEnum =
          part.name === "Torso"
            ? 1
            : part.name === "Left Arm"
              ? 2
              : part.name === "Right Arm"
                ? 3
                : part.name === "Left Leg"
                  ? 4
                  : part.name === "Right Leg"
                    ? 5
                    : 0;

        const cm = specEnum !== 0 ? customCharacterMeshes.get(specEnum) : undefined;
        if (cm) {
          const meshId = getPropAssetId(cm, "MeshId", "MeshContent");
          const baseTex = getPropAssetId(cm, "BaseTextureId", "BaseTextureContent");
          const overlayTex = getPropAssetId(cm, "OverlayTextureId", "OverlayTextureContent");
          part.characterMesh = {
            bodyPartEnum: specEnum,
            meshId,
            baseTextureId: baseTex,
            overlayTextureId: overlayTex,
          };
          part.meshId = meshId;
          part.isCustomAsset = true;
          if (baseTex) baseTexIds.push(baseTex);
          if (overlayTex) overlayTexIds.push(overlayTex);
        }

        if (part.name === "Head") {
          const headCustom = headOverrideInst || customBodyParts.get("Head");
          if (headCustom) {
            part.isCustomAsset = true;
            part.noFace = findChildByName(headCustom, "NoFace") !== null;
            part.scaleType = getAvatarPartScaleTypeFromInstance(headCustom);
            part.doubleSided = getPropBool(headCustom, false, "DoubleSided");
            part.transparency = getPropNumber(headCustom, 0, "Transparency");

            if (headCustom.className === "MeshPart") {
              part.className = "MeshPart";
              const fmtMeshId = getPropAssetId(headCustom, "MeshId", "MeshContent");
              if (headBakedMeshId && fmtMeshId && headBakedMeshId !== fmtMeshId) {
                part.meshId = headBakedMeshId;
                part.fallbackMeshId = fmtMeshId;
                part.initialSize = null;
              } else {
                part.meshId = fmtMeshId;
                part.fallbackMeshId = null;
                part.initialSize = getPropVec3(headCustom, "InitialSize");
              }
              part.originalSize = readOriginalSize(headCustom, part.originalSize);
              part.surfaceAppearance = extractSurfaceAppearance(headCustom);
              part.textureId = getPropAssetId(
                headCustom,
                "TextureID",
                "TextureId",
                "TextureContent"
              );
              const customAtts = collectPartAttachments(headCustom);
              for (const [k, v] of customAtts) part.attachments.set(k, v);
            } else {
              const sm = extractSpecialMesh(headCustom);
              part.specialMesh = sm;
              part.meshId = sm?.meshId ?? null;
              const customAtts = collectPartAttachments(headCustom);
              for (const [k, v] of customAtts) part.attachments.set(k, v);
            }
          }
        }
      }
    } else {
      for (const part of character.parts.values()) {
        const customInst =
          part.name === "Head"
            ? headOverrideInst || customBodyParts.get("Head")
            : customBodyParts.get(part.name);

        if (!customInst) continue;

        part.isCustomAsset = true;
        part.scaleType = getAvatarPartScaleTypeFromInstance(customInst);
        part.noFace = part.name === "Head" && findChildByName(customInst, "NoFace") !== null;
        part.doubleSided = getPropBool(customInst, false, "DoubleSided");
        part.transparency = getPropNumber(customInst, 0, "Transparency");

        if (customInst.className === "MeshPart") {
          part.className = "MeshPart";
          const fmtMeshId = getPropAssetId(customInst, "MeshId", "MeshContent") ?? part.meshId;
          if (part.name === "Head" && headBakedMeshId && fmtMeshId && headBakedMeshId !== fmtMeshId) {
            part.meshId = headBakedMeshId;
            part.fallbackMeshId = fmtMeshId;
            part.initialSize = null;
          } else {
            part.meshId = fmtMeshId;
            part.fallbackMeshId = null;
            part.initialSize = getPropVec3(customInst, "InitialSize");
          }
          part.originalSize = readOriginalSize(customInst, part.originalSize);
          part.surfaceAppearance = extractSurfaceAppearance(customInst);
          part.textureId = getPropAssetId(customInst, "TextureID", "TextureId", "TextureContent");
          const wrapTarget = findFirstDescendantByClass(customInst.children, "WrapTarget");
          if (wrapTarget) {
            part.cageMeshId =
              getPropAssetId(wrapTarget, "CageMeshId", "CageMeshContent") ?? part.cageMeshId;
          }
          const customAtts = collectPartAttachments(customInst);
          for (const [k, v] of customAtts) {
            part.attachments.set(k, v);
          }
        } else {
          const sm = extractSpecialMesh(customInst);
          part.specialMesh = sm;
          part.meshId = sm?.meshId ?? null;
          const customAtts = collectPartAttachments(customInst);
          for (const [k, v] of customAtts) {
            part.attachments.set(k, v);
          }
        }
      }
    }

    // Parse equipped Accessories into VirtualCharacterModel
    const bodyAttNames = new Set<string>();
    for (const part of character.parts.values()) {
      for (const attName of part.attachments.keys()) {
        bodyAttNames.add(attName);
      }
    }

    let hasLayeredClothing = false;
    let equippedGearCount = 0;

    for (const { entry, model } of loadedAccessoryModels) {
      if (!model) continue;
      const toolRoot = findFirstDescendantByClass(model, "Tool");
      const accessoryRoot =
        findFirstDescendantByClass(model, "Accessory") || toolRoot || model[0];
      if (!accessoryRoot) continue;

      const isGear = isGearEntry(entry) || Boolean(toolRoot);
      if (isGear) {
        if (equippedGearCount > 0) continue;
        equippedGearCount += 1;
      }

      const handle =
        findChildByName(accessoryRoot, "Handle") ||
        findFirstDescendantByClass(model, "MeshPart") ||
        findFirstDescendantByClass(model, "Part");

      if (!handle) {
        character.warnings.push(`Skipped ${entry.cached?.name || entry.assetId}: no Handle found`);
        continue;
      }

      let matchedAttName: string | null = null;
      let handleAtt: VirtualAttachment | null = null;

      if (isGear) {
        matchedAttName = bodyAttNames.has("RightGripAttachment")
          ? "RightGripAttachment"
          : bodyAttNames.has("LeftGripAttachment")
            ? "LeftGripAttachment"
            : null;
        const gripCf = extractToolGrip(toolRoot || accessoryRoot);
        handleAtt = {
          name: matchedAttName || "Grip",
          originalPosition: { ...gripCf.position },
          originalRotation: [...gripCf.rotation],
          cframe: gripCf,
        };
      } else {
        const handleAtts = collectPartAttachments(handle);
        for (const [attName, attVal] of handleAtts) {
          if (bodyAttNames.has(attName)) {
            matchedAttName = attName;
            handleAtt = attVal;
            break;
          }
        }

        if (!matchedAttName) {
          const legacyPt = getPropCFrame(accessoryRoot, "AttachmentPoint") || identityCFrame();
          matchedAttName = bodyAttNames.has("HatAttachment")
            ? "HatAttachment"
            : bodyAttNames.has("BodyBackAttachment")
              ? "BodyBackAttachment"
              : null;
          handleAtt = {
            name: matchedAttName || "AttachmentPoint",
            originalPosition: { ...legacyPt.position },
            originalRotation: [...legacyPt.rotation],
            cframe: legacyPt,
          };
        }
      }

      const wrapLayerNode = isGear ? null : findFirstDescendantByClass(handle.children, "WrapLayer");
      const isLayered = Boolean(wrapLayerNode);
      if (isLayered) hasLayeredClothing = true;

      const sm = handle.className === "MeshPart" ? null : extractSpecialMesh(handle);
      const meshId =
        handle.className === "MeshPart"
          ? getPropAssetId(handle, "MeshId", "MeshContent")
          : (sm?.meshId ?? null);

      const handleColor3 = getPropColor3(handle, "Color3uint8", "Color");
      const acc: VirtualAccessory = {
        assetId: entry.assetId,
        name: entry.cached?.name || accessoryRoot.name || `Accessory_${entry.assetId}`,
        assetType: entry.assetType,
        accessoryKind: isGear ? "gear" : isLayered ? "layered" : "rigid",
        handleClassName: handle.className,
        meshId,
        initialSize: handle.className === "MeshPart" ? getPropVec3(handle, "InitialSize") : null,
        originalSize: readOriginalSize(handle, { x: 1, y: 1, z: 1 }),
        size: { x: 1, y: 1, z: 1 },
        scaleType: getAvatarPartScaleTypeFromInstance(handle),
        specialMesh: sm,
        textureId:
          handle.className === "MeshPart"
            ? getPropAssetId(handle, "TextureID", "TextureId", "TextureContent")
            : (sm?.textureId ?? null),
        surfaceAppearance: handle.className === "MeshPart" ? extractSurfaceAppearance(handle) : null,
        doubleSided: getPropBool(handle, false, "DoubleSided"),
        transparency: getPropNumber(handle, 0, "Transparency"),
        colorHex: handleColor3 ? color3ToHex(handleColor3) : "#a3a2a5",
        attachedBodyPartName: null,
        attachmentName: matchedAttName,
        handleAttachment: handleAtt,
        autoScale: { x: 1, y: 1, z: 1 },
        adjustment: entry.meta ?? null,
        worldCFrame: identityCFrame(),
        worldScale: { x: 1, y: 1, z: 1 },
        wrapLayer: wrapLayerNode
          ? {
              order: entry.meta?.order ?? getPropNumber(wrapLayerNode, 1, "Order"),
              puffiness: entry.meta?.puffiness ?? getPropNumber(wrapLayerNode, 1, "Puffiness"),
              referenceMeshId: getPropAssetId(
                wrapLayerNode,
                "ReferenceMeshId",
                "ReferenceMeshContent"
              ),
              cageMeshId: getPropAssetId(wrapLayerNode, "CageMeshId", "CageMeshContent"),
            }
          : null,
      };

      character.accessories.push(acc);
    }

    if (hasLayeredClothing) {
      character.warnings.push(
        "Layered clothing shown in best-fit preview — switch to Roblox 3D for exact cage fitting."
      );
    }

    // 4. Solve exact Studio proportions, RigAttachments, Motor6Ds, and accessory scales
    character.applyScales(recipe.scales);

    // 5. Fetch composite clothing textures + all body/accessory .mesh geometries in parallel
    const headPart = character.parts.get("Head");
    const skipDefaultFace = Boolean(
      !faceTextureId &&
        (hasDynamicHead ||
          headPart?.noFace ||
          headPart?.textureId ||
          headPart?.surfaceAppearance?.colorMapId)
    );

    const partGeomEntries = Array.from(character.parts.values());
    const [compositeTex, partGeomList, accGeomList] = await Promise.all([
      buildCompositeAvatarTextures({
        bodyColors: recipe.bodyColors,
        rigType: recipe.rigType,
        shirtTextureId,
        pantsTextureId,
        tshirtTextureId,
        faceTextureId,
        skipDefaultFace,
        characterMeshBaseTextureIds: baseTexIds,
        characterMeshOverlayTextureIds: overlayTexIds,
      }),
      Promise.all(
        partGeomEntries.map(async (part) => {
          let geom = part.meshId ? await fetchMeshGeometryClone(part.meshId) : null;
          if (!geom && part.fallbackMeshId) {
            geom = await fetchMeshGeometryClone(part.fallbackMeshId);
          }
          return {
            name: part.name,
            isCustom: part.isCustomAsset,
            geom,
          };
        })
      ),
      Promise.all(
        character.accessories.map(async (acc, idx) => ({
          idx,
          geom: acc.meshId ? await fetchMeshGeometryClone(acc.meshId) : null,
        }))
      ),
    ]);

    track(compositeTex);
    throwIfAborted(signal);

    const partGeometries = new Map<string, THREE.BufferGeometry>();
    for (const item of partGeomList) {
      if (item.geom) {
        partGeometries.set(item.name, item.geom);
        if (item.isCustom) loadedItems += 1;
      }
    }

    const accessoryGeometries = new Map<number, THREE.BufferGeometry>();
    for (const item of accGeomList) {
      if (item.geom) {
        accessoryGeometries.set(item.idx, item.geom);
        loadedItems += 1;
      }
    }

    // 6. Sync VirtualCharacterModel -> Three.js scene
    return await syncCharacterToThree({
      character,
      partGeometries,
      accessoryGeometries,
      compositeTextures: compositeTex,
      loadTexture: loadTextureInstance,
      loadedItems,
      trackDisposable: track,
      disposeAll,
      signal,
    });
  } catch (err) {
    disposeAll();
    throw err;
  }
}

/**
 * Loads and builds a standalone 3D Three.js Object for a single Roblox catalog asset
 * (accessory, bundle part, hat, hair, gear) — ready for Model Exporter & item previews.
 */
export async function composeSingleAsset(
  assetId: number,
  options?: { signal?: AbortSignal }
): Promise<{
  root: THREE.Group;
  aabb: { min: RbxVec3; max: RbxVec3 };
  camera: { position: RbxVec3; direction: RbxVec3; fov: number };
  dispose(): void;
} | null> {
  const signal = options?.signal;
  throwIfAborted(signal);

  const model = await fetchAssetModel(assetId);
  throwIfAborted(signal);
  if (!model || model.length === 0) return null;

  const disposables: Array<{ dispose(): void }> = [];
  const track = (res: { dispose(): void }) => disposables.push(res);

  const root = new THREE.Group();
  root.name = `Asset_${assetId}`;

  const parts = [
    ...findDescendantsByClass(model, "MeshPart"),
    ...findDescendantsByClass(model, "Part"),
  ];
  const targets = parts.length > 0 ? parts : model;

  for (const part of targets) {
    if (part.className === "MeshPart") {
      const meshId = getPropAssetId(part, "MeshId", "MeshContent");
      if (!meshId) continue;
      const geom = await fetchMeshGeometryClone(meshId);
      if (!geom) continue;
      scaleGeometryToTarget(
        geom,
        getPropVec3(part, "size", "Size") || { x: 1, y: 1, z: 1 },
        getPropVec3(part, "InitialSize")
      );
      track(geom);

      const sa = extractSurfaceAppearance(part);
      const color3 = getPropColor3(part, "Color3uint8", "Color");
      const colorHex = color3 ? color3ToHex(color3) : "#ffffff";
      const mat = await createSurfaceMaterial({
        baseColorHex: colorHex,
        textureId:
          sa?.colorMapId ?? getPropAssetId(part, "TextureID", "TextureId", "TextureContent"),
        normalMapId: sa?.normalMapId ?? null,
        roughnessMapId: sa?.roughnessMapId ?? null,
        metalnessMapId: sa?.metalnessMapId ?? null,
        doubleSided: getPropBool(part, false, "DoubleSided"),
        transparency: getPropNumber(part, 0, "Transparency"),
        alphaMode: sa?.alphaMode ?? "overlay",
        rbxColor:
          sa?.colorHex ?? (sa?.alphaMode === "tintmask" ? colorHex : null),
        loadTexture: loadTextureInstance,
        trackDisposable: track,
      });

      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = part.name || `Part_${assetId}`;
      const cf = getPropCFrame(part, "CFrame");
      if (cf) applyMatrix4ToObject(mesh, cframeToMatrix4(cf));
      root.add(mesh);
    } else {
      const sm = extractSpecialMesh(part);
      if (!sm || !sm.meshId) continue;
      const geom = await fetchMeshGeometryClone(sm.meshId);
      if (!geom) continue;
      geom.scale(sm.scale.x, sm.scale.y, sm.scale.z);
      if (sm.offset.x !== 0 || sm.offset.y !== 0 || sm.offset.z !== 0) {
        geom.translate(sm.offset.x, sm.offset.y, sm.offset.z);
      }
      geom.computeBoundingBox();
      geom.computeBoundingSphere();
      track(geom);

      const partColor = getPropColor3(part, "Color3uint8", "Color");
      const { effectiveBaseHex, rbxColor } = resolveMaterialTintOptions({
        baseColorHex: partColor ? color3ToHex(partColor) : "#a3a2a5",
        textureId: sm.textureId,
        sa: null,
        vertexColorHex: sm.vertexColorHex,
      });
      const mat = await createSurfaceMaterial({
        baseColorHex: effectiveBaseHex,
        textureId: sm.textureId,
        doubleSided: true,
        transparency: getPropNumber(part, 0, "Transparency"),
        rbxColor,
        alphaMode: "overlay",
        loadTexture: loadTextureInstance,
        trackDisposable: track,
      });

      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = part.name || `Part_${assetId}`;
      root.add(mesh);
    }
  }

  if (root.children.length === 0) {
    for (const d of disposables) d.dispose();
    return null;
  }

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(0.8, size.length() * 0.5);

  return {
    root,
    aabb: {
      min: { x: box.min.x, y: box.min.y, z: box.min.z },
      max: { x: box.max.x, y: box.max.y, z: box.max.z },
    },
    camera: {
      position: {
        x: center.x - radius * 0.7,
        y: center.y + radius * 0.45,
        z: center.z - radius * 1.9,
      },
      direction: { x: 0.3, y: -0.2, z: 0.93 },
      fov: 50,
    },
    dispose() {
      for (const d of disposables) {
        try {
          d.dispose();
        } catch {
          // ignore
        }
      }
    },
  };
}
