import * as THREE from "three";
import type { OutfitAssetEntry, OutfitRecipe } from "@/lib/types";
import {
  BodyAnimationParseError,
  bodyPoseKey,
  isAnimationCurveClass,
  parseBodyAnimation,
  referenceBodyPose,
  type BodyAnimation,
  type BodyAnimationFailureReason,
  type BodyAnimationLoadResult,
  type BodyMotion,
} from "./body-animation";
import { cacheSuccessfulLoad } from "./cached-load";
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
  getPropString,
  getPropVec3,
  identityCFrame,
  type AnimatableComposedAvatarResult,
  type RbxCFrame,
  type RbxColor3,
  type RbxInstance,
  type RbxVec3,
} from "./types";

// ---------------------------------------------------------------------------
// Shared Client-Side Fetch & Parse Caches
// ---------------------------------------------------------------------------

export type AssetModelFormat = "avatar_meshpart_head" | "avatar_meshpart_accessory";

type AssetLoadResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      reason: BodyAnimationFailureReason;
      message: string;
      failedAssetId: number;
    };

type ResolvedBodyAnimation = Extract<BodyAnimationLoadResult, { status: "ready" | "partial" }> & {
  thumbnailKeyframe?: number;
};

const assetBytesCache = new Map<string, Promise<AssetLoadResult<Uint8Array>>>();
const assetModelCache = new Map<string, Promise<AssetLoadResult<RbxInstance[]>>>();
const meshGeomCache = new Map<string, Promise<THREE.BufferGeometry | null>>();
const bodyAnimationCache = new Map<string, ResolvedBodyAnimation>();

function cacheSuccessfulResult<K, V>(
  cache: Map<K, Promise<AssetLoadResult<V>>>,
  key: K,
  load: () => Promise<AssetLoadResult<V>>
): Promise<AssetLoadResult<V>> {
  const cached = cache.get(key);
  if (cached) return cached;
  const entry = Promise.resolve().then(load).then(
    (result) => {
      if (!result.ok && cache.get(key) === entry) cache.delete(key);
      return result;
    },
    (error: unknown) => {
      if (cache.get(key) === entry) cache.delete(key);
      throw error;
    }
  );
  cache.set(key, entry);
  return entry;
}

function fetchAssetBytesResult(
  assetId: number,
  format?: AssetModelFormat,
  cacheScope = "default"
): Promise<AssetLoadResult<Uint8Array>> {
  const assetLabel = `${assetId}:${format || "source"}`;
  const key = `${cacheScope}:${assetLabel}`;
  return cacheSuccessfulResult(assetBytesCache, key, async () => {
    try {
      const url = format
        ? `/api/roblox-asset/${assetId}?format=${encodeURIComponent(format)}`
        : `/api/roblox-asset/${assetId}`;
      const res = await fetch(url);
      if (!res.ok) {
        const reason: BodyAnimationFailureReason =
          res.status === 401 || res.status === 403 ? "denied"
            : res.status === 404 || res.status === 410 ? "missing"
              : res.status === 413 ? "limit"
                : "unavailable";
        return {
          ok: false,
          reason,
          message: `Asset ${assetId} ${reason === "denied" ? "access was denied" : "could not be loaded"} (HTTP ${res.status}).`,
          failedAssetId: assetId,
        };
      }
      return { ok: true, value: new Uint8Array(await res.arrayBuffer()) };
    } catch {
      return {
        ok: false,
        reason: "unavailable",
        message: `Asset ${assetId} could not be loaded due to a network error.`,
        failedAssetId: assetId,
      };
    }
  });
}

async function fetchAssetBytes(
  assetId: number,
  format?: AssetModelFormat,
  cacheScope = "default"
): Promise<Uint8Array | null> {
  const result = await fetchAssetBytesResult(assetId, format, cacheScope);
  if (result.ok) return result.value;
  console.warn(`[Local 3D] ${result.message}`);
  return null;
}

function fetchAssetModelResult(
  assetId: number,
  format?: AssetModelFormat,
  cacheScope = "default"
): Promise<AssetLoadResult<RbxInstance[]>> {
  const assetLabel = `${assetId}:${format || "source"}`;
  const key = `${cacheScope}:${assetLabel}`;
  return cacheSuccessfulResult(assetModelCache, key, async () => {
    const bytes = await fetchAssetBytesResult(assetId, format, cacheScope);
    if (!bytes.ok) return bytes;
    try {
      const parsed = parseRobloxModel(bytes.value);
      if (parsed.length > 0) return { ok: true, value: parsed };
      assetBytesCache.delete(key);
      return {
        ok: false,
        reason: "malformed",
        message: `Asset ${assetId} contains no model instances.`,
        failedAssetId: assetId,
      };
    } catch (error) {
      assetBytesCache.delete(key);
      const unsupported = error instanceof Error && /unrecognized roblox model format/i.test(error.message);
      return {
        ok: false,
        reason: unsupported ? "unsupported" : "malformed",
        message: unsupported
          ? `Asset ${assetId} has an unsupported model format.`
          : `Asset ${assetId} contains a malformed Roblox model.`,
        failedAssetId: assetId,
      };
    }
  });
}

async function fetchAssetModel(
  assetId: number,
  format?: AssetModelFormat,
  cacheScope = "default"
): Promise<RbxInstance[] | null> {
  const result = await fetchAssetModelResult(assetId, format, cacheScope);
  if (result.ok) return result.value;
  console.warn(`[Local 3D] ${result.message}`);
  return null;
}

function waitForAsset<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  throwIfAborted(signal);
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

async function fetchMeshGeometryClone(
  meshId: number,
  cacheScope = "default"
): Promise<THREE.BufferGeometry | null> {
  const master = await cacheSuccessfulLoad(meshGeomCache, `${cacheScope}:${meshId}`, async () => {
    const bytes = await fetchAssetBytes(meshId, undefined, cacheScope);
    if (!bytes) return null;
    try {
      const parsed = await parseRobloxMesh(bytes);
      return parsed.geometry;
    } catch (error) {
      assetBytesCache.delete(`${cacheScope}:${meshId}:source`);
      console.warn(`[Local 3D] Unable to parse mesh ${meshId}`, error);
      return null;
    }
  });
  return master ? master.clone() : null;
}

async function loadTextureInstance(assetId: number, cacheScope = "default"): Promise<THREE.Texture | null> {
  const img = await loadAssetImage(assetId, cacheScope);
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

function isIdleEntry(entry: OutfitAssetEntry): boolean {
  return entry.assetTypeId === 51 || compactType(entry.assetType) === "idleanimation";
}

function isGearEntry(entry: OutfitAssetEntry): boolean {
  return entry.assetTypeId === 19 || compactType(entry.assetType) === "gear";
}

function isMakeupEntry(entry: OutfitAssetEntry): boolean {
  return (
    (typeof entry.assetTypeId === "number" && [88, 89, 90].includes(entry.assetTypeId)) ||
    ["facemakeup", "lipmakeup", "eyemakeup"].includes(compactType(entry.assetType))
  );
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

function animationThumbnailKeyframe(animation: RbxInstance | null): number | undefined {
  const value = animation ? findChildByName(animation, "ThumbnailKeyframe") : null;
  return value ? getPropNumber(value, 0, "Value") : undefined;
}

export interface LoadBodyAnimationOptions {
  motion?: BodyMotion;
  cacheScope?: string;
  signal?: AbortSignal;
}

const MAX_ANIMATION_REFERENCES = 16;
const MAX_ANIMATION_MODEL_NODES = 50_000;
const MOTION_NAMES = new Set(["idle", "walk", "run", "jump", "fall", "climb", "swim", "emote", "pose"]);

class AnimationResolutionError extends Error {
  constructor(public readonly reason: BodyAnimationFailureReason, message: string) {
    super(message);
  }
}

function animationModelNodes(roots: RbxInstance[]): {
  nodes: RbxInstance[];
  parents: Map<RbxInstance, RbxInstance | null>;
} {
  const nodes: RbxInstance[] = [];
  const parents = new Map<RbxInstance, RbxInstance | null>();
  const stack = roots.slice().reverse().map((node) => ({ node, parent: null as RbxInstance | null }));
  while (stack.length) {
    const { node, parent } = stack.pop()!;
    if (parents.has(node)) {
      throw new AnimationResolutionError("cycle", "Animation model has a cyclic or shared instance hierarchy.");
    }
    parents.set(node, parent);
    nodes.push(node);
    if (nodes.length > MAX_ANIMATION_MODEL_NODES) {
      throw new AnimationResolutionError("limit", "Animation model exceeds the instance limit.");
    }
    for (let i = node.children.length - 1; i >= 0; i--) {
      stack.push({ node: node.children[i], parent: node });
    }
  }
  return { nodes, parents };
}

function topLevelSelection(
  nodes: RbxInstance[],
  parents: Map<RbxInstance, RbxInstance | null>
): RbxInstance[] {
  const selected = new Set(nodes);
  return nodes.filter((node) => {
    let parent = parents.get(node);
    while (parent) {
      if (selected.has(parent)) return false;
      parent = parents.get(parent);
    }
    return true;
  });
}

function rigFolderName(node: RbxInstance): "R6" | "R15" | null {
  if (node.className !== "Folder") return null;
  const name = compactType(node.name);
  if (name === "r6" || name === "r6anim") return "R6";
  if (name === "r15" || name === "r15anim") return "R15";
  return null;
}

function motionFolderName(node: RbxInstance): string | null {
  if (!["Folder", "StringValue", "Model", "Configuration"].includes(node.className)) return null;
  const name = compactType(node.name).replace(/animation$/, "");
  return MOTION_NAMES.has(name) ? name : null;
}

type AnimationCandidate =
  | { kind: "sequence" | "wrapper" | "curve"; node: RbxInstance };

function animationCandidates(roots: RbxInstance[]): AnimationCandidate[] {
  const candidates: AnimationCandidate[] = [];
  const stack = roots.slice().reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if (node.className === "KeyframeSequence") {
      candidates.push({ kind: "sequence", node });
      continue;
    }
    if (isAnimationCurveClass(node.className)) {
      candidates.push({ kind: "curve", node });
      continue;
    }
    if (
      node.className === "Animation" ||
      "AnimationId" in node.properties ||
      (compactType(node.name) === "animationid" && "Value" in node.properties)
    ) {
      candidates.push({ kind: "wrapper", node });
      continue;
    }
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
  }
  return candidates;
}

function selectAnimationCandidate(
  roots: RbxInstance[],
  rigType: "R6" | "R15",
  motion: BodyMotion | undefined,
  purpose: "reference" | "playback"
): { candidate: AnimationCandidate; extraCurves: boolean; variants: boolean } {
  const model = animationModelNodes(roots);
  const rigFolders = model.nodes.filter((node) => rigFolderName(node) !== null);
  let selectedRoots = roots;
  if (rigFolders.length) {
    const matching = rigFolders.filter((node) => rigFolderName(node) === rigType);
    if (!matching.length) {
      throw new AnimationResolutionError("incompatible", `Animation does not contain a ${rigType} rig folder.`);
    }
    selectedRoots = topLevelSelection(matching, model.parents);
  }

  const rigNodes = animationModelNodes(selectedRoots);
  const motionFolders = rigNodes.nodes.filter((node) => motionFolderName(node) !== null);
  const desired = purpose === "reference" && motionFolders.some((node) => motionFolderName(node) === "pose")
    ? "pose"
    : motion;
  if (desired) {
    const matching = motionFolders.filter((node) => motionFolderName(node) === desired);
    if (matching.length) {
      selectedRoots = topLevelSelection(matching, rigNodes.parents);
    } else if (motionFolders.length) {
      throw new AnimationResolutionError(
        "incompatible",
        `Animation does not contain the selected ${desired} motion for ${rigType}.`
      );
    }
  } else {
    const names = new Set(motionFolders.map(motionFolderName));
    if (names.size > 1) {
      throw new AnimationResolutionError("unsupported", "Animation contains multiple motions; select a specific motion.");
    }
    if (motionFolders.length) selectedRoots = topLevelSelection(motionFolders, rigNodes.parents);
  }

  const candidates = animationCandidates(selectedRoots);
  const supported = candidates.filter((candidate) => candidate.kind !== "curve");
  if (!supported.length) {
    throw new AnimationResolutionError(
      "unsupported",
      candidates.length
        ? "Curve-based animation is unsupported."
        : "Animation does not contain a KeyframeSequence or AnimationId wrapper."
    );
  }
  if (supported.length === 1) {
    return { candidate: supported[0], extraCurves: candidates.length > 1, variants: false };
  }
  if ((desired === "idle" || desired === "pose") && supported.every((candidate) => candidate.kind === "wrapper")) {
    const best = supported.reduce((current, candidate) => {
      const currentWeight = findChildByName(current.node, "Weight");
      const candidateWeight = findChildByName(candidate.node, "Weight");
      const a = currentWeight ? getPropNumber(currentWeight, 1, "Value") : 1;
      const b = candidateWeight ? getPropNumber(candidateWeight, 1, "Value") : 1;
      return b > a ? candidate : current;
    });
    return { candidate: best, extraCurves: candidates.length > supported.length, variants: true };
  }
  throw new AnimationResolutionError("unsupported", "Animation contains multiple ambiguous clips; no clip was substituted.");
}

function animationClipWarnings(animation: BodyAnimation, assetId: number, inPlace: boolean): string[] {
  const warnings: string[] = [];
  if (animation.unsupported.facial) {
    warnings.push(`Facial NumberPose tracks are unsupported; only body poses are previewed (animation ${assetId}).`);
  }
  if (animation.unsupported.easing || animation.unsupported.weights) {
    const reasons = [
      animation.unsupported.easing ? "non-linear easing" : "",
      animation.unsupported.weights ? "pose weights" : "",
    ].filter(Boolean).join(" and ");
    warnings.push(`Animation ${assetId} uses unsupported ${reasons}; affected body tracks are omitted.`);
  }
  if (animation.unsupported.curves) {
    warnings.push(`Animation ${assetId} contains unsupported curve tracks; only supported body tracks are previewed.`);
  }
  if (animation.unsupported.poses) {
    warnings.push(`Animation ${assetId} contains poses incompatible with the ${animation.rigType} rig; those poses are omitted.`);
  }
  const rootName = animation.rigType === "R15" ? "LowerTorso" : "Torso";
  const rootTrack = animation.tracks.get(bodyPoseKey("HumanoidRootPart", rootName));
  if (inPlace && rootTrack?.some(({ transform }) =>
    Math.abs(transform.position.x) > 1e-8 || Math.abs(transform.position.z) > 1e-8
  )) {
    warnings.push(`Animation ${assetId} has horizontal root motion, which is held in place for preview.`);
  }
  return warnings;
}

async function resolveBodyAnimation(
  assetId: number,
  rigType: "R6" | "R15",
  options: LoadBodyAnimationOptions & { purpose: "reference" | "playback"; inPlace: boolean }
): Promise<BodyAnimationLoadResult & { thumbnailKeyframe?: number }> {
  const { signal, motion, purpose, inPlace } = options;
  const cacheScope = options.cacheScope ?? "default";
  throwIfAborted(signal);
  const consulted = new Map<number, Promise<AssetLoadResult<RbxInstance[]>>>();
  const failure = (
    reason: BodyAnimationFailureReason,
    message: string,
    failedAssetId?: number
  ): BodyAnimationLoadResult => {
    for (const [id, request] of consulted) {
      const key = `${cacheScope}:${id}:source`;
      if (assetModelCache.get(key) === request) {
        assetModelCache.delete(key);
        assetBytesCache.delete(key);
      }
    }
    return { status: "error", assetId, reason, message, failedAssetId };
  };
  if (!Number.isSafeInteger(assetId) || assetId <= 0) {
    return failure("malformed", "Animation asset ID must be a positive safe integer.");
  }
  if (rigType !== "R6" && rigType !== "R15") {
    return failure("incompatible", "Animation rig must be R6 or R15.");
  }
  const cacheKey = `${cacheScope}:${assetId}:${rigType}:${motion ?? ""}:${purpose}:${inPlace}`;
  const cached = bodyAnimationCache.get(cacheKey);
  if (cached) return { ...cached, warnings: [...cached.warnings] };

  const visited = new Set<number>();
  let currentAssetId = assetId;
  let thumbnailKeyframe: number | undefined;
  let extraCurves = false;
  let hasVariants = false;
  for (let depth = 0; depth < MAX_ANIMATION_REFERENCES; depth++) {
    throwIfAborted(signal);
    if (visited.has(currentAssetId)) {
      return failure("cycle", `Animation ${assetId} contains an AnimationId reference cycle at ${currentAssetId}.`, currentAssetId);
    }
    visited.add(currentAssetId);
    const request = fetchAssetModelResult(currentAssetId, undefined, cacheScope);
    consulted.set(currentAssetId, request);
    const model = await waitForAsset(request, signal);
    throwIfAborted(signal);
    if (!model.ok) {
      return failure(model.reason, `Animation ${assetId}: ${model.message}`, model.failedAssetId);
    }

    try {
      const selected = selectAnimationCandidate(model.value, rigType, motion, purpose);
      extraCurves ||= selected.extraCurves;
      hasVariants ||= selected.variants;
      if (selected.candidate.kind === "sequence") {
        const animation = parseBodyAnimation(selected.candidate.node, rigType);
        animation.unsupported.curves ||= extraCurves;
        const warnings = animationClipWarnings(animation, assetId, inPlace);
        if (hasVariants) {
          warnings.push(`Animation ${assetId} has multiple idle variants; the highest-weight variant is previewed.`);
        }
        if (purpose === "playback" && (animation.duration <= 0 || animation.tracks.size === 0)) {
          return failure(
            "unsupported",
            warnings.length
              ? `Animation ${assetId} has no playable body tracks. ${warnings.join(" ")}`
              : `Animation ${assetId} has no playable duration or body tracks.`,
            currentAssetId
          );
        }
        const result: ResolvedBodyAnimation = {
          status: warnings.length ? "partial" : "ready",
          assetId,
          resolvedAssetId: currentAssetId,
          animation,
          warnings,
          thumbnailKeyframe,
        };
        throwIfAborted(signal);
        bodyAnimationCache.set(cacheKey, result);
        return { ...result, warnings: [...warnings] };
      }

      const wrapper = selected.candidate.node;
      thumbnailKeyframe ??= animationThumbnailKeyframe(wrapper);
      const childId = findChildByName(wrapper, "AnimationId");
      const referenceId =
        getPropAssetId(wrapper, "AnimationId", "Animation", "Value") ??
        (childId ? getPropAssetId(childId, "Value") : null);
      if (!referenceId || !Number.isSafeInteger(referenceId)) {
        const raw = getPropString(wrapper, "AnimationId", "Animation", "Value") ||
          (childId ? getPropString(childId, "Value") : "");
        return failure(
          raw ? "unsupported" : "malformed",
          raw
            ? `Animation ${assetId} has an unsupported AnimationId reference.`
            : `Animation ${assetId} has an empty or invalid AnimationId wrapper.`,
          currentAssetId
        );
      }
      if (visited.has(referenceId)) {
        return failure("cycle", `Animation ${assetId} contains an AnimationId reference cycle at ${referenceId}.`, referenceId);
      }
      currentAssetId = referenceId;
    } catch (error) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (error instanceof AnimationResolutionError || error instanceof BodyAnimationParseError) {
        return failure(error.reason, `Animation ${assetId}: ${error.message}`, currentAssetId);
      }
      return failure("malformed", `Animation ${assetId} contains a malformed clip.`, currentAssetId);
    }
  }
  return failure("limit", `Animation ${assetId} exceeds the AnimationId reference limit.`, currentAssetId);
}

export function loadBodyAnimation(
  assetId: number,
  rigType: "R6" | "R15",
  options: LoadBodyAnimationOptions = {}
): Promise<BodyAnimationLoadResult> {
  return resolveBodyAnimation(assetId, rigType, { ...options, purpose: "playback", inPlace: true });
}

async function resolveBodyAnimations(
  rigType: "R6" | "R15",
  idle: OutfitAssetEntry | null,
  cacheScope: string,
  signal?: AbortSignal
): Promise<{
  reference: BodyAnimation | null;
  referenceKeyframe: number | undefined;
  playback: BodyAnimation | null;
  warnings: string[];
}> {
  const defaultReferenceId = rigType === "R15" ? 10921261056 : 180435571;
  const defaultPlaybackId = rigType === "R15" ? 507766388 : 180435571;
  const warnings: string[] = [];
  const load = (id: number, purpose: "reference" | "playback", motion?: BodyMotion) =>
    resolveBodyAnimation(id, rigType, { cacheScope, signal, purpose, motion, inPlace: false });
  let [referenceResult, playbackResult] = await Promise.all([
    load(idle?.assetId ?? defaultReferenceId, "reference", idle ? "idle" : undefined),
    load(idle?.assetId ?? defaultPlaybackId, "playback", idle ? "idle" : undefined),
  ]);
  if (referenceResult.status === "error" && idle) {
    warnings.push(`Could not load the equipped reference pose. ${referenceResult.message} Using the default reference pose.`);
    referenceResult = await load(defaultReferenceId, "reference");
  }
  if (playbackResult.status === "error" && idle) {
    warnings.push(`Could not load the equipped idle clip. ${playbackResult.message} Using the default idle clip.`);
    playbackResult = await load(defaultPlaybackId, "playback");
  }
  let reference: BodyAnimation | null = null;
  let playback: BodyAnimation | null = null;
  let referenceKeyframe: number | undefined = 1;
  if (referenceResult.status === "error") {
    warnings.push("Reference pose could not be loaded; the unposed rig is shown.");
  } else {
    reference = referenceResult.animation;
    referenceKeyframe = referenceResult.thumbnailKeyframe ?? 1;
    warnings.push(...referenceResult.warnings);
  }
  if (playbackResult.status === "error") {
    warnings.push("Idle animation could not be loaded.");
  } else {
    playback = playbackResult.animation;
    warnings.push(...playbackResult.warnings);
    if (playback.unsupportedInterpolation) {
      warnings.push("Idle animation uses unsupported easing or weights; default playback is unavailable.");
    }
  }
  return { reference, referenceKeyframe, playback, warnings };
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
    alphaModeToken === 3
      ? "opaque"
      : alphaModeToken === 2
        ? "tintmask"
        : alphaModeToken === 1
          ? "transparent"
          : "overlay";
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
  options?: { signal?: AbortSignal; cacheScope?: string }
): Promise<AnimatableComposedAvatarResult> {
  const signal = options?.signal;
  const cacheScope = options?.cacheScope ?? "default";
  throwIfAborted(signal);

  const disposables = new Set<{ dispose(): void }>();
  const tracked = new WeakSet<{ dispose(): void }>();
  let disposed = false;
  const dispose = (res: { dispose(): void }) => {
    try {
      res.dispose();
    } catch (error) {
      console.warn("[Local 3D] Unable to dispose a resource", error);
    }
  };
  const track = (res: { dispose(): void }) => {
    if (tracked.has(res)) return;
    tracked.add(res);
    if (disposed) dispose(res);
    else disposables.add(res);
  };
  const disposeAll = () => {
    if (disposed) return;
    disposed = true;
    for (const resource of disposables) dispose(resource);
    disposables.clear();
  };

  try {
    // 1. Bucket recipe items by role
    let shirtItem: OutfitAssetEntry | null = null;
    let pantsItem: OutfitAssetEntry | null = null;
    let tshirtItem: OutfitAssetEntry | null = null;
    let faceItem: OutfitAssetEntry | null = null;
    const bodyPartItems: OutfitAssetEntry[] = [];
    const accessoryItems: OutfitAssetEntry[] = [];
    const skippedAnimations: OutfitAssetEntry[] = [];
    const skippedMakeup: OutfitAssetEntry[] = [];

    for (const entry of recipe.items) {
      if (isAnimationEntry(entry)) {
        skippedAnimations.push(entry);
        continue;
      }
      if (isMakeupEntry(entry)) {
        skippedMakeup.push(entry);
        continue;
      }
      const t = compactType(entry.assetType);
      if (t === "shirt") shirtItem = entry;
      else if (t === "pants") pantsItem = entry;
      else if (t === "tshirt" || t === "t-shirt" || t === "shirtgraphic") tshirtItem = entry;
      else if (t === "face") faceItem = entry;
      else if (BODY_PART_TYPES.has(t)) bodyPartItems.push(entry);
      else accessoryItems.push(entry);
    }

    // 2. Fetch models in parallel for clothing, face, body parts, and accessories
    const templateWarnings: string[] = [];
    const resolveTemplateId = async (
      entry: OutfitAssetEntry | null,
      propNames: string[]
    ): Promise<number | null> => {
      if (!entry) return null;
      const model = await fetchAssetModel(entry.assetId, undefined, cacheScope);
      if (model) {
        for (const rootInst of model) {
          const id = getPropAssetId(rootInst, ...propNames);
          if (id) return id;
        }
        const anyDecal = findDescendantsByClass(model, "Decal")[0] || model[0];
        const id = getPropAssetId(anyDecal, ...propNames);
        if (id) return id;
      }
      templateWarnings.push(`Could not load ${entry.cached?.name || `${entry.assetType} ${entry.assetId}`}.`);
      return null;
    };

    const [
      shirtTextureId,
      pantsTextureId,
      tshirtTextureId,
      faceTextureId,
      loadedBodyModels,
      loadedAccessoryModels,
      bodyAnimations,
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
            const formatted = await fetchAssetModel(e.assetId, "avatar_meshpart_head", cacheScope);
            const model = formatted ?? await fetchAssetModel(e.assetId, undefined, cacheScope);
            return { entry: e, model, usedSourceFallback: !formatted && Boolean(model) };
          }
          return {
            entry: e,
            model: await fetchAssetModel(e.assetId, undefined, cacheScope),
            usedSourceFallback: false,
          };
        })
      ),
      Promise.all(
        accessoryItems.map(async (e) => {
          const fmt: AssetModelFormat | undefined = isGearEntry(e)
            ? undefined
            : "avatar_meshpart_accessory";
          const formatted = fmt ? await fetchAssetModel(e.assetId, fmt, cacheScope) : null;
          const model = formatted ?? await fetchAssetModel(e.assetId, undefined, cacheScope);
          return { entry: e, model, usedSourceFallback: Boolean(fmt && !formatted && model) };
        })
      ),
      resolveBodyAnimations(
        recipe.rigType,
        [...skippedAnimations].reverse().find(isIdleEntry) ?? null,
        cacheScope,
        signal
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
    const warn = (message: string) => {
      if (!character.warnings.includes(message)) character.warnings.push(message);
    };
    templateWarnings.forEach(warn);
    bodyAnimations.warnings.forEach(warn);
    if (shirtTextureId || pantsTextureId || tshirtTextureId) {
      warn("Classic clothing projection is approximate in Local 3D; use Roblox 3D for an exact render.");
    }
    if (skippedAnimations.some((entry) => !isIdleEntry(entry))) {
      warn("Facial moods and non-idle animations are not applied automatically in Local 3D; select a motion to preview it.");
    }
    if (skippedMakeup.length) {
      warn("Makeup is not supported in Local 3D; use Roblox 3D for its projection.");
    }

    // Apply custom body part bundles, DynamicHeads, and R6 CharacterMeshes
    const customBodyParts = new Map<string, RbxInstance>();
    const customCharacterMeshes = new Map<number, RbxInstance>();
    let headOverrideInst: RbxInstance | null = null;
    let hasDynamicHead = false;

    for (const { entry, model, usedSourceFallback } of loadedBodyModels) {
      if (!model) {
        warn(`Could not load ${entry.cached?.name || `${entry.assetType} ${entry.assetId}`}.`);
        continue;
      }
      if (usedSourceFallback) {
        warn(`Formatted head ${entry.assetId} was unavailable; using its source model.`);
      }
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
    if (hasDynamicHead) {
      warn("Dynamic heads are shown without facial expressions in Local 3D.");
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
              part.meshId = getPropAssetId(headCustom, "MeshId", "MeshContent");
              part.fallbackMeshId = null;
              part.initialSize = getPropVec3(headCustom, "InitialSize");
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
          part.meshId = getPropAssetId(customInst, "MeshId", "MeshContent") ?? part.meshId;
          part.fallbackMeshId = null;
          part.initialSize = getPropVec3(customInst, "InitialSize");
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

    for (const { entry, model, usedSourceFallback } of loadedAccessoryModels) {
      if (!model) {
        warn(`Could not load ${entry.cached?.name || `${entry.assetType} ${entry.assetId}`}.`);
        continue;
      }
      if (usedSourceFallback) {
        warn(`Formatted accessory ${entry.assetId} was unavailable; using its source model.`);
      }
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
    if (bodyAnimations.reference) {
      character.applyPose(
        referenceBodyPose(bodyAnimations.reference, bodyAnimations.referenceKeyframe)
      );
    }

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
        includeClothingOverlays:
          recipe.rigType === "R15" &&
          partGeomEntries.some((part) =>
            Boolean(part.surfaceAppearance?.colorMapId || part.specialMesh?.textureId || part.textureId)
          ),
        cacheScope,
        onImageLoadFailure: (id) => warn(`Could not load texture ${id}.`),
      }).then((textures) => {
        track(textures);
        return textures;
      }),
      Promise.all(
        partGeomEntries.map(async (part) => {
          let geom = part.meshId ? await fetchMeshGeometryClone(part.meshId, cacheScope) : null;
          if (!geom && part.fallbackMeshId) {
            geom = await fetchMeshGeometryClone(part.fallbackMeshId, cacheScope);
          }
          if (geom) track(geom);
          return {
            name: part.name,
            isCustom: part.isCustomAsset,
            meshId: part.meshId,
            geom,
          };
        })
      ),
      Promise.all(
        character.accessories.map(async (acc, idx) => {
          const geom = acc.meshId ? await fetchMeshGeometryClone(acc.meshId, cacheScope) : null;
          if (geom) track(geom);
          return { idx, geom };
        })
      ),
    ]);

    throwIfAborted(signal);

    const partGeometries = new Map<string, THREE.BufferGeometry>();
    let missingDefaultBodyMesh = false;
    for (const item of partGeomList) {
      if (item.geom) {
        partGeometries.set(item.name, item.geom);
        if (item.isCustom) loadedItems += 1;
      } else if (item.meshId) {
        if (item.isCustom) warn(`Could not load ${item.name} mesh ${item.meshId}.`);
        else missingDefaultBodyMesh = true;
      }
    }
    if (missingDefaultBodyMesh) {
      warn("Some default body meshes could not be loaded; approximate shapes are shown.");
    }

    const accessoryGeometries = new Map<number, THREE.BufferGeometry>();
    for (const item of accGeomList) {
      if (item.geom) {
        accessoryGeometries.set(item.idx, item.geom);
        loadedItems += 1;
      } else {
        const accessory = character.accessories[item.idx];
        if (accessory.meshId) {
          warn(`Could not load ${accessory.name} mesh ${accessory.meshId}.`);
        }
      }
    }

    // 6. Sync VirtualCharacterModel -> Three.js scene
    return await syncCharacterToThree({
      character,
      partGeometries,
      accessoryGeometries,
      compositeTextures: compositeTex,
      loadTexture: async (id) => {
        const texture = await loadTextureInstance(id, cacheScope);
        if (texture) track(texture);
        else warn(`Could not load texture ${id}.`);
        return texture;
      },
      loadedItems,
      bodyAnimation: bodyAnimations.playback,
      loadBodyAnimation: (assetId, loadOptions) =>
        loadBodyAnimation(assetId, recipe.rigType, { ...loadOptions, cacheScope }),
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
  options?: { signal?: AbortSignal; cacheScope?: string }
): Promise<{
  root: THREE.Group;
  aabb: { min: RbxVec3; max: RbxVec3 };
  camera: { position: RbxVec3; direction: RbxVec3; fov: number };
  dispose(): void;
} | null> {
  const signal = options?.signal;
  const cacheScope = options?.cacheScope ?? "default";
  throwIfAborted(signal);

  const model = await fetchAssetModel(assetId, undefined, cacheScope);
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
      const geom = await fetchMeshGeometryClone(meshId, cacheScope);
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
        loadTexture: (id) => loadTextureInstance(id, cacheScope),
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
      const geom = await fetchMeshGeometryClone(sm.meshId, cacheScope);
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
        loadTexture: (id) => loadTextureInstance(id, cacheScope),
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
