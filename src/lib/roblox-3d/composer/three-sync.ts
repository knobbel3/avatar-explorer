import * as THREE from "three";
import { patchRobloxStandardMaterial } from "../shaders";
import {
  bodyPoseKey,
  sampleBodyAnimation,
  type BodyAnimation,
  type BodyAnimationLoadResult,
  type BodyMotion,
} from "./body-animation";
import type {
  VirtualBodyPart,
  VirtualCharacterModel,
  VirtualHumanoidDescription,
  VirtualSurfaceAppearance,
} from "./character-datamodel";
import {
  createBeveledR6PartGeometry,
  createClassicHeadGeometry,
  createMappedBoxGeometry,
  type CompositeAvatarTextures,
} from "./clothing-compositor";
import { CANONICAL_R15_PARTS } from "./canonical-rigs";
import {
  applyMatrix4ToObject,
  cframeToMatrix4,
  type AnimatableComposedAvatarResult,
  type BodyAnimationPlayer,
  type CompositeSlot,
  type RbxVec3,
} from "./types";

const FALLBACK_LAYOUT_BY_PART = new Map(
  CANONICAL_R15_PARTS.map((p) => [p.name, p.fallbackBoxLayout] as const)
);

function getSlotCompositeTexture(
  slot: CompositeSlot,
  textures: CompositeAvatarTextures
): THREE.Texture {
  if (slot === "torso") return textures.torsoTexture;
  if (slot === "leftArm") return textures.leftArmTexture;
  if (slot === "rightArm") return textures.rightArmTexture;
  if (slot === "leftLeg") return textures.leftLegTexture;
  if (slot === "rightLeg") return textures.rightLegTexture;
  return textures.headTexture;
}

/**
 * Parses a #rrggbb hex string into a raw gamma-space THREE.Color (matching lighting.ts
 * and mtl-loader.ts so colors match CanvasTextures under LinearSRGBColorSpace output).
 */
export function rawColorFromHex(hex: string | null | undefined, fallbackHex = 0xffffff): THREE.Color {
  if (typeof hex === "string") {
    const cleaned = hex.trim().replace(/^#/, "");
    const expanded =
      cleaned.length === 3
        ? cleaned.replace(/(.)/g, "$1$1")
        : cleaned.length === 6
          ? cleaned
          : "";
    if (expanded && /^[0-9a-fA-F]{6}$/.test(expanded)) {
      return new THREE.Color().setHex(Number.parseInt(expanded, 16), THREE.LinearSRGBColorSpace);
    }
  }
  return new THREE.Color().setHex(fallbackHex, THREE.LinearSRGBColorSpace);
}

function multiplyHexColorsSrgb(aHex: string, bHex: string): string {
  const a = rawColorFromHex(aHex);
  const b = rawColorFromHex(bHex);
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const r = toByte(a.r * b.r).toString(16).padStart(2, "0");
  const g = toByte(a.g * b.g).toString(16).padStart(2, "0");
  const bl = toByte(a.b * b.b).toString(16).padStart(2, "0");
  return `#${r}${g}${bl}`;
}

export function resolveMaterialTintOptions(params: {
  baseColorHex: string;
  textureId: number | null;
  sa: VirtualSurfaceAppearance | null;
  vertexColorHex?: string | null;
}): { effectiveBaseHex: string; rbxColor: string | null } {
  const { baseColorHex, textureId, sa, vertexColorHex } = params;
  const nonWhiteVertexHex =
    vertexColorHex && vertexColorHex.toLowerCase() !== "#ffffff" ? vertexColorHex : null;

  if (!textureId && nonWhiteVertexHex) {
    return {
      effectiveBaseHex: multiplyHexColorsSrgb(baseColorHex, nonWhiteVertexHex),
      rbxColor: null,
    };
  }

  const rbxColor =
    sa?.colorHex ??
    (sa?.alphaMode === "tintmask" ? baseColorHex : null) ??
    (textureId && nonWhiteVertexHex ? nonWhiteVertexHex : null);

  return { effectiveBaseHex: baseColorHex, rbxColor };
}

/**
 * Scales a MeshPart's raw .mesh BufferGeometry to targetSize relative to its native
 * InitialSize (or raw geometry bounding box if InitialSize is missing).
 */
export function scaleGeometryToTarget(
  geom: THREE.BufferGeometry,
  targetSize: RbxVec3,
  initialSize: RbxVec3 | null
): void {
  geom.computeBoundingBox();
  const bb = geom.boundingBox;
  const nativeSize =
    initialSize && initialSize.x > 0.001 && initialSize.y > 0.001 && initialSize.z > 0.001
      ? initialSize
      : bb
        ? {
            x: Math.max(0.001, bb.max.x - bb.min.x),
            y: Math.max(0.001, bb.max.y - bb.min.y),
            z: Math.max(0.001, bb.max.z - bb.min.z),
          }
        : targetSize;

  const sx = targetSize.x / nativeSize.x;
  const sy = targetSize.y / nativeSize.y;
  const sz = targetSize.z / nativeSize.z;

  if (Math.abs(sx - 1) > 0.0005 || Math.abs(sy - 1) > 0.0005 || Math.abs(sz - 1) > 0.0005) {
    geom.scale(sx, sy, sz);
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
  }
}

export async function createSurfaceMaterial(params: {
  baseColorHex?: string;
  textureId?: number | null;
  normalMapId?: number | null;
  roughnessMapId?: number | null;
  metalnessMapId?: number | null;
  doubleSided?: boolean;
  transparency?: number;
  alphaMode?: VirtualSurfaceAppearance["alphaMode"];
  rbxColor?: string | null;
  overrideTexture?: THREE.Texture | null;
  clothingTexture?: THREE.Texture | null;
  loadTexture: (assetId: number) => Promise<THREE.Texture | null>;
  trackDisposable: (res: { dispose(): void }) => void;
}): Promise<THREE.MeshStandardMaterial> {
  const [albedoTex, normalTex, roughnessTex, metalnessTex] = await Promise.all([
    params.overrideTexture
      ? Promise.resolve(params.overrideTexture)
      : params.textureId
        ? params.loadTexture(params.textureId)
        : Promise.resolve(null),
    params.normalMapId ? params.loadTexture(params.normalMapId) : Promise.resolve(null),
    params.roughnessMapId ? params.loadTexture(params.roughnessMapId) : Promise.resolve(null),
    params.metalnessMapId ? params.loadTexture(params.metalnessMapId) : Promise.resolve(null),
  ]);

  if (albedoTex && !params.overrideTexture) params.trackDisposable(albedoTex);
  if (normalTex) params.trackDisposable(normalTex);
  if (roughnessTex) params.trackDisposable(roughnessTex);
  if (metalnessTex) params.trackDisposable(metalnessTex);

  const transparency = params.transparency ?? 0;
  const isTextureTransparent = params.alphaMode === "transparent";
  const isTransparent = transparency > 0 || isTextureTransparent;
  const mat = new THREE.MeshStandardMaterial({
    color: rawColorFromHex(params.baseColorHex, 0xffffff),
    map: albedoTex || null,
    normalMap: normalTex || null,
    roughnessMap: roughnessTex || null,
    metalnessMap: metalnessTex || null,
    roughness: 1.0,
    metalness: 0.0,
    side: params.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    transparent: isTransparent,
    alphaTest: isTextureTransparent ? 0.000001 : 0,
    opacity: Math.max(0, Math.min(1, 1 - transparency)),
  });

  if (params.rbxColor || params.alphaMode === "opaque") {
    mat.userData.rbx_color = rawColorFromHex(params.rbxColor, 0xffffff);
  }
  mat.userData.rbx_alphamode = params.alphaMode || "overlay";

  patchRobloxStandardMaterial(mat, {
    isTransparentOrVertexAlpha: isTextureTransparent,
    applyTextureAlpha: isTextureTransparent,
    clothingTexture: albedoTex ? params.clothingTexture : null,
  });

  params.trackDisposable(mat);
  return mat;
}

function slotHasClassicClothing(
  slot: CompositeSlot,
  description: VirtualHumanoidDescription
): boolean {
  if (slot === "torso") {
    return Boolean(
      description.shirtTextureId || description.pantsTextureId || description.tshirtTextureId
    );
  }
  if (slot === "leftArm" || slot === "rightArm") {
    return Boolean(description.shirtTextureId);
  }
  if (slot === "leftLeg" || slot === "rightLeg") {
    return Boolean(description.pantsTextureId);
  }
  return false;
}

async function buildBodyPartMaterial(params: {
  part: VirtualBodyPart;
  rigType: "R6" | "R15";
  description: VirtualHumanoidDescription;
  compositeTextures: CompositeAvatarTextures;
  loadTexture: (assetId: number) => Promise<THREE.Texture | null>;
  trackDisposable: (res: { dispose(): void }) => void;
}): Promise<THREE.MeshStandardMaterial> {
  const { part, rigType, description, compositeTextures, loadTexture, trackDisposable } = params;
  const sa: VirtualSurfaceAppearance | null = part.surfaceAppearance;
  const hasExplicitSaMaps = Boolean(
    sa && (sa.colorMapId || sa.normalMapId || sa.roughnessMapId || sa.metalnessMapId)
  );
  const directTexId =
    sa?.colorMapId ?? part.specialMesh?.textureId ?? part.textureId ?? null;
  const classicClothingCoversSlot =
    rigType === "R15" && slotHasClassicClothing(part.slot, description);

  // 1. Custom textured parts keep their own maps beneath classic R15 clothing.
  if ((directTexId || hasExplicitSaMaps) && (!classicClothingCoversSlot || directTexId)) {
    const { effectiveBaseHex, rbxColor } = resolveMaterialTintOptions({
      baseColorHex: part.colorHex,
      textureId: directTexId,
      sa,
      vertexColorHex: part.specialMesh?.vertexColorHex ?? null,
    });
    const material = await createSurfaceMaterial({
      baseColorHex: effectiveBaseHex,
      textureId: directTexId,
      normalMapId: sa?.normalMapId ?? null,
      roughnessMapId: sa?.roughnessMapId ?? null,
      metalnessMapId: sa?.metalnessMapId ?? null,
      doubleSided: part.doubleSided,
      transparency: part.transparency,
      alphaMode: sa?.alphaMode ?? "overlay",
      rbxColor,
      clothingTexture:
        part.slot !== "head" && classicClothingCoversSlot
          ? compositeTextures.clothingOverlays[part.slot]
          : null,
      loadTexture,
      trackDisposable,
    });
    if (material.map || !classicClothingCoversSlot) return material;
  }

  // 2. Head marked with "NoFace" and no explicit texture renders plain skin color
  if (part.name === "Head" && part.noFace) {
    return createSurfaceMaterial({
      baseColorHex: part.colorHex,
      doubleSided: part.doubleSided,
      transparency: part.transparency,
      loadTexture,
      trackDisposable,
    });
  }

  // 3. R6 non-Head parts share the 1024x512 6-layer Full Atlas
  if (rigType === "R6" && part.slot !== "head" && compositeTextures.r6FullAtlasTexture) {
    return createSurfaceMaterial({
      baseColorHex: "#ffffff",
      overrideTexture: compositeTextures.r6FullAtlasTexture,
      doubleSided: part.doubleSided,
      transparency: part.transparency,
      loadTexture,
      trackDisposable,
    });
  }

  // 4. R15 slot composite or R6 Head composite
  return createSurfaceMaterial({
    baseColorHex: "#ffffff",
    overrideTexture: getSlotCompositeTexture(part.slot, compositeTextures),
    normalMapId: sa?.normalMapId ?? null,
    roughnessMapId: sa?.roughnessMapId ?? null,
    metalnessMapId: sa?.metalnessMapId ?? null,
    doubleSided: part.doubleSided,
    transparency: part.transparency,
    loadTexture,
    trackDisposable,
  });
}

function buildFallbackPrimitiveGeometry(size: RbxVec3, meshType?: number): THREE.BufferGeometry {
  if (meshType === 0) {
    return createClassicHeadGeometry(size.x, size.y, size.z);
  }
  if (meshType === 3) {
    const geom = new THREE.SphereGeometry(0.5, 24, 16);
    geom.scale(size.x, size.y, size.z);
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return geom;
  }
  if (meshType === 4) {
    const geom = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
    geom.scale(size.x, size.y, size.z);
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return geom;
  }
  const geom = new THREE.BoxGeometry(size.x, size.y, size.z);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Synchronizes a VirtualCharacterModel (body parts, scales, attachment-solved CFrames,
 * and accessories) into a ready-to-render Three.js scene graph with Roblox framing.
 */
export async function syncCharacterToThree(params: {
  character: VirtualCharacterModel;
  partGeometries: Map<string, THREE.BufferGeometry>;
  accessoryGeometries: Map<number, THREE.BufferGeometry>;
  compositeTextures: CompositeAvatarTextures;
  loadTexture: (assetId: number) => Promise<THREE.Texture | null>;
  loadedItems: number;
  bodyAnimation?: BodyAnimation | null;
  loadBodyAnimation?: (
    assetId: number,
    options?: { motion?: BodyMotion; signal?: AbortSignal }
  ) => Promise<BodyAnimationLoadResult>;
  trackDisposable: (res: { dispose(): void }) => void;
  disposeAll: () => void;
  signal?: AbortSignal;
}): Promise<AnimatableComposedAvatarResult> {
  const {
    character,
    partGeometries,
    accessoryGeometries,
    compositeTextures,
    loadTexture,
    loadedItems,
    bodyAnimation,
    loadBodyAnimation,
    trackDisposable,
    disposeAll,
    signal,
  } = params;

  const root = new THREE.Group();
  root.name = "ComposedAvatar";
  const bodyGroup = new THREE.Group();
  bodyGroup.name = "Body";
  const accessoriesGroup = new THREE.Group();
  accessoriesGroup.name = "Accessories";
  root.add(bodyGroup);
  root.add(accessoriesGroup);

  const partEntries = Array.from(character.parts.values());

  // Build materials & geometries for all body parts in parallel
  const builtParts = await Promise.all(
    partEntries.map(async (part) => {
      const mat = await buildBodyPartMaterial({
        part,
        rigType: character.rigType,
        description: character.humanoidDescription,
        compositeTextures,
        loadTexture,
        trackDisposable,
      });

      const rawGeom = partGeometries.get(part.name) ?? null;
      let geom: THREE.BufferGeometry;

      if (rawGeom) {
        geom = rawGeom;
        if (part.characterMesh) {
          // Custom R6 CharacterMesh geometries are already authored in final world scale
        } else if (part.specialMesh && part.specialMesh.meshId) {
          const smScale = part.specialMesh.scale;
          geom.computeBoundingBox();
          const bb = geom.boundingBox;
          const rawMaxDim = bb
            ? Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z)
            : 0;
          const targetMaxDim = Math.max(part.size.x, part.size.y, part.size.z);
          const isUnitScale =
            Math.abs(smScale.x - 1) < 0.01 &&
            Math.abs(smScale.y - 1) < 0.01 &&
            Math.abs(smScale.z - 1) < 0.01;

          if (part.slot === "head" && isUnitScale && rawMaxDim > targetMaxDim * 1.5) {
            scaleGeometryToTarget(geom, part.size, null);
          } else {
            const totalScale: RbxVec3 = {
              x: smScale.x * part.appliedScale.x,
              y: smScale.y * part.appliedScale.y,
              z: smScale.z * part.appliedScale.z,
            };
            geom.scale(totalScale.x, totalScale.y, totalScale.z);
            if (
              part.specialMesh.offset.x !== 0 ||
              part.specialMesh.offset.y !== 0 ||
              part.specialMesh.offset.z !== 0
            ) {
              geom.translate(
                part.specialMesh.offset.x * part.appliedScale.x,
                part.specialMesh.offset.y * part.appliedScale.y,
                part.specialMesh.offset.z * part.appliedScale.z
              );
            }
            geom.computeBoundingBox();
            geom.computeBoundingSphere();
          }
        } else {
          scaleGeometryToTarget(geom, part.size, part.initialSize);
        }
      } else if (character.rigType === "R6" && part.slot !== "head") {
        geom = createBeveledR6PartGeometry(part.slot);
      } else if (part.slot === "head") {
        geom = createClassicHeadGeometry(part.size.x, part.size.y, part.size.z);
      } else {
        const layout = FALLBACK_LAYOUT_BY_PART.get(part.name) ?? "limb-upper";
        geom = createMappedBoxGeometry(part.size.x, part.size.y, part.size.z, layout);
      }

      trackDisposable(geom);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = part.name;
      applyMatrix4ToObject(mesh, cframeToMatrix4(part.worldCFrame));
      return mesh;
    })
  );

  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  for (const mesh of builtParts) {
    bodyGroup.add(mesh);
  }

  // Ground the assembled body cleanly at Y = 0 and mirror the shift in the DataModel
  bodyGroup.updateMatrixWorld(true);
  const bodyBox = new THREE.Box3().setFromObject(bodyGroup);
  const groundOffsetY = Number.isFinite(bodyBox.min.y) ? -bodyBox.min.y : 0;
  if (Math.abs(groundOffsetY) > 1e-6) {
    character.applyGroundOffsetY(groundOffsetY);
    for (const obj of bodyGroup.children) {
      obj.position.y += groundOffsetY;
    }
    bodyGroup.updateMatrixWorld(true);
  }

  // Build accessories in parallel and attach at solved DataModel worldCFrames
  const builtAccessories = await Promise.all(
    character.accessories.map(async (acc, idx) => {
      const sa = acc.surfaceAppearance;
      const textureId = sa?.colorMapId ?? acc.specialMesh?.textureId ?? acc.textureId ?? null;
      const { effectiveBaseHex, rbxColor } = resolveMaterialTintOptions({
        baseColorHex: acc.colorHex,
        textureId,
        sa,
        vertexColorHex: acc.specialMesh?.vertexColorHex ?? null,
      });
      const mat = await createSurfaceMaterial({
        baseColorHex: effectiveBaseHex,
        textureId,
        normalMapId: sa?.normalMapId ?? null,
        roughnessMapId: sa?.roughnessMapId ?? null,
        metalnessMapId: sa?.metalnessMapId ?? null,
        doubleSided: acc.doubleSided || Boolean(acc.specialMesh),
        transparency: acc.transparency,
        alphaMode: sa?.alphaMode ?? "overlay",
        rbxColor,
        loadTexture,
        trackDisposable,
      });

      let geom = accessoryGeometries.get(idx) ?? null;
      if (geom) {
        if (acc.specialMesh && acc.specialMesh.meshId) {
          const totalScale: RbxVec3 = {
            x: acc.specialMesh.scale.x * acc.worldScale.x,
            y: acc.specialMesh.scale.y * acc.worldScale.y,
            z: acc.specialMesh.scale.z * acc.worldScale.z,
          };
          geom.scale(totalScale.x, totalScale.y, totalScale.z);
          if (
            acc.specialMesh.offset.x !== 0 ||
            acc.specialMesh.offset.y !== 0 ||
            acc.specialMesh.offset.z !== 0
          ) {
            geom.translate(
              acc.specialMesh.offset.x * acc.worldScale.x,
              acc.specialMesh.offset.y * acc.worldScale.y,
              acc.specialMesh.offset.z * acc.worldScale.z
            );
          }
          geom.computeBoundingBox();
          geom.computeBoundingSphere();
        } else {
          scaleGeometryToTarget(geom, acc.size, acc.initialSize);
        }
      } else {
        geom = buildFallbackPrimitiveGeometry(acc.size, acc.specialMesh?.meshType);
      }

      trackDisposable(geom);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = acc.name || `Accessory_${acc.assetId}`;
      applyMatrix4ToObject(mesh, cframeToMatrix4(acc.worldCFrame));
      mesh.userData.assetId = acc.assetId;
      mesh.userData.accessoryKind = acc.accessoryKind;
      return mesh;
    })
  );

  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  for (const mesh of builtAccessories) {
    accessoriesGroup.add(mesh);
  }

  root.updateMatrixWorld(true);

  const fullBox = new THREE.Box3().setFromObject(root);
  const min = fullBox.min;
  const max = fullBox.max;
  const center = fullBox.getCenter(new THREE.Vector3());
  const size = fullBox.getSize(new THREE.Vector3());

  // Frame cleanly using CameraUtility distance scaling with balanced 3/4 view
  const fov = 50;
  const halfExtent = Math.max(1.4, size.x * 0.5, size.y * 0.5);
  const distance =
    (halfExtent * 1.18) / Math.tan(THREE.MathUtils.degToRad(fov * 0.5)) + size.z * 0.35;

  let disposed = false;
  const disposalController = new AbortController();
  const makePlayer = (clip: BodyAnimation, inPlace: boolean): BodyAnimationPlayer => {
    if (disposed) throw new Error("Cannot animate a disposed avatar");
    if (clip.rigType !== character.rigType) {
      throw new Error(`Animation is incompatible with the ${character.rigType} rig`);
    }
    if (clip.duration <= 0 || clip.tracks.size === 0) {
      throw new Error("Animation has no playable duration or body tracks");
    }
    let elapsed = 0;
    let finished = false;
    return {
      duration: clip.duration,
      loop: clip.loop,
      advance(deltaSeconds: number): boolean {
        if (disposed) throw new Error("Cannot animate a disposed avatar");
        if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
          throw new Error("Animation delta must be a non-negative finite number");
        }
        if (finished) {
          elapsed = 0;
          finished = false;
        }
        elapsed += deltaSeconds;
        const pose = sampleBodyAnimation(clip, elapsed, { allowPartial: true });
        if (inPlace) {
          const rootName = character.rigType === "R15" ? "LowerTorso" : "Torso";
          const rootKey = bodyPoseKey("HumanoidRootPart", rootName);
          const rootPose = pose.get(rootKey);
          if (rootPose) {
            pose.set(rootKey, {
              ...rootPose,
              position: { ...rootPose.position, x: 0, z: 0 },
            });
          }
        }
        character.applyPose(pose);
        for (const mesh of builtParts) {
          const part = character.parts.get(mesh.name);
          if (part) applyMatrix4ToObject(mesh, cframeToMatrix4(part.worldCFrame));
        }
        builtAccessories.forEach((mesh, index) => {
          applyMatrix4ToObject(mesh, cframeToMatrix4(character.accessories[index].worldCFrame));
        });
        if (!clip.loop && elapsed >= clip.duration) finished = true;
        return !finished;
      },
    };
  };
  const animation =
    bodyAnimation && !bodyAnimation.unsupportedInterpolation &&
      bodyAnimation.duration > 0 && bodyAnimation.tracks.size > 0
      ? makePlayer(bodyAnimation, false)
      : null;

  return {
    character,
    root,
    bodyGroup,
    accessoriesGroup,
    aabb: {
      min: { x: min.x, y: min.y, z: min.z },
      max: { x: max.x, y: max.y, z: max.z },
    },
    camera: {
      position: {
        x: center.x - distance * 0.28,
        y: center.y + distance * 0.14,
        z: center.z - distance * 0.95,
      },
      direction: { x: 0.28, y: -0.14, z: 0.95 },
      fov,
    },
    loadedItems,
    warnings: [...character.warnings],
    animation,
    createAnimationPlayer(clip) {
      return makePlayer(clip, true);
    },
    async loadAnimation(assetId, options) {
      if (disposed) throw new Error("Cannot animate a disposed avatar");
      if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (!loadBodyAnimation) {
        return {
          status: "error",
          assetId,
          reason: "unavailable",
          message: "Animation loading is unavailable for this avatar.",
        };
      }

      const controller = new AbortController();
      const onAbort = () => controller.abort();
      options?.signal?.addEventListener("abort", onAbort, { once: true });
      disposalController.signal.addEventListener("abort", onAbort, { once: true });
      try {
        const result = await loadBodyAnimation(assetId, {
          motion: options?.motion,
          signal: controller.signal,
        });
        if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
        if (result.status === "error") return result;
        const warnings = [...result.warnings];
        const gearShoulder = character.rigType === "R15"
          ? bodyPoseKey("UpperTorso", "RightUpperArm")
          : bodyPoseKey("Torso", "Right Arm");
        if (
          character.accessories.some((accessory) => accessory.accessoryKind === "gear") &&
          result.animation.tracks.has(gearShoulder)
        ) {
          warnings.push("The right shoulder remains in its gear-holding pose; the body preview is partial.");
        }
        return {
          status: warnings.length ? "partial" : result.status,
          assetId: result.assetId,
          resolvedAssetId: result.resolvedAssetId,
          player: makePlayer(result.animation, true),
          warnings,
        };
      } finally {
        options?.signal?.removeEventListener("abort", onAbort);
        disposalController.signal.removeEventListener("abort", onAbort);
      }
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        disposalController.abort();
        disposeAll();
      }
    },
  };
}
