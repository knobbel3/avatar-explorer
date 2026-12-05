import type {
  OutfitAssetEntry,
  OutfitBodyColors,
  OutfitDraft,
  OutfitEmoteEntry,
  OutfitItemAdjustment,
  OutfitRecipe,
  OutfitScales,
} from "./types";

export const ANIMATION_TYPE_IDS = new Set([24, 48, 49, 50, 51, 52, 53, 54, 55, 56, 61, 78]);

// Roblox documents up to eight equipped emotes, in wheel order:
// https://create.roblox.com/docs/characters/emotes#add-and-remove-emotes
// https://create.roblox.com/docs/reference/engine/classes/HumanoidDescription#SetEquippedEmotes
export const MAX_EMOTE_SLOTS = 8;

const ANIMATION_SLOT_BY_TYPE_ID: Readonly<Record<number, string>> = {
  48: "ClimbAnimation",
  49: "DeathAnimation",
  50: "FallAnimation",
  51: "IdleAnimation",
  52: "JumpAnimation",
  53: "RunAnimation",
  54: "SwimAnimation",
  55: "WalkAnimation",
  56: "PoseAnimation",
  78: "MoodAnimation",
};

export function compactAssetType(raw: string): string {
  return (raw || "").toLowerCase().replace(/[\s_-]+/g, "");
}

export function isEmoteAsset(
  item: Pick<OutfitAssetEntry, "assetType" | "assetTypeId">
): boolean {
  const type = compactAssetType(item.assetType);
  return item.assetTypeId === 61 || type === "emote" || type === "emoteanimation";
}

export function getAnimationAssetType(
  item: Pick<OutfitAssetEntry, "assetType" | "assetTypeId">
): string {
  if (isEmoteAsset(item)) return "EmoteAnimation";
  if (typeof item.assetTypeId === "number") {
    return ANIMATION_SLOT_BY_TYPE_ID[item.assetTypeId] || item.assetType;
  }
  return item.assetType;
}

export function isAnimationAsset(
  item: Pick<OutfitAssetEntry, "assetType" | "assetTypeId">
): boolean {
  if (typeof item.assetTypeId === "number" && ANIMATION_TYPE_IDS.has(item.assetTypeId)) {
    return true;
  }
  return /(?:Animation|Emote)$/i.test(item.assetType || "");
}

export function isWearableAsset(
  item: Pick<OutfitAssetEntry, "assetType" | "assetTypeId">
): boolean {
  return !isAnimationAsset(item);
}

/**
 * Slots where equipping a new item replaces an existing item of the same slot
 * rather than stacking (classic clothing, faces, heads, body parts, animations).
 */
export const SINGLE_SLOT_TYPES = new Set([
  "shirt",
  "pants",
  "tshirt",
  "shirtgraphic",
  "face",
  "head",
  "dynamichead",
  "torso",
  "leftarm",
  "rightarm",
  "leftleg",
  "rightleg",
  "idleanimation",
  "walkanimation",
  "runanimation",
  "jumpanimation",
  "fallanimation",
  "climbanimation",
  "deathanimation",
  "swimanimation",
  "poseanimation",
  "moodanimation",
]);

function normalizeSingleSlotKey(
  entry: Pick<OutfitAssetEntry, "assetType" | "assetTypeId">
): string | null {
  if (typeof entry.assetTypeId === "number" && ANIMATION_SLOT_BY_TYPE_ID[entry.assetTypeId]) {
    return compactAssetType(ANIMATION_SLOT_BY_TYPE_ID[entry.assetTypeId]);
  }
  const c = compactAssetType(entry.assetType);
  if (c === "tshirt" || c === "shirtgraphic") return "tshirt";
  if (c === "head" || c === "dynamichead") return "head";
  return SINGLE_SLOT_TYPES.has(c) ? c : null;
}

export const DEFAULT_BODY_COLORS: OutfitBodyColors = {
  head: "#f2c9a0",
  torso: "#4b6584",
  leftArm: "#f2c9a0",
  rightArm: "#f2c9a0",
  leftLeg: "#2f3640",
  rightLeg: "#2f3640",
};

export const DEFAULT_OUTFIT_SCALES: OutfitScales = {
  height: 1,
  width: 1,
  head: 1,
  depth: 1,
  proportion: 0,
  bodyType: 0,
};

export function createDefaultOutfitRecipe(rigType: "R6" | "R15" = "R15"): OutfitRecipe {
  return {
    rigType,
    bodyColors: { ...DEFAULT_BODY_COLORS },
    scales: { ...DEFAULT_OUTFIT_SCALES },
    items: [],
  };
}

export function createDefaultOutfitDraft(rigType: "R6" | "R15" = "R15"): OutfitDraft {
  return {
    name: "Untitled Outfit",
    linkedOutfitId: null,
    dirty: false,
    updatedAt: Date.now(),
    recipe: createDefaultOutfitRecipe(rigType),
  };
}

export function cloneOutfitRecipe(recipe: OutfitRecipe): OutfitRecipe {
  return {
    rigType: recipe.rigType === "R6" ? "R6" : "R15",
    bodyColors: {
      head: recipe.bodyColors?.head || DEFAULT_BODY_COLORS.head,
      torso: recipe.bodyColors?.torso || DEFAULT_BODY_COLORS.torso,
      leftArm: recipe.bodyColors?.leftArm || DEFAULT_BODY_COLORS.leftArm,
      rightArm: recipe.bodyColors?.rightArm || DEFAULT_BODY_COLORS.rightArm,
      leftLeg: recipe.bodyColors?.leftLeg || DEFAULT_BODY_COLORS.leftLeg,
      rightLeg: recipe.bodyColors?.rightLeg || DEFAULT_BODY_COLORS.rightLeg,
    },
    scales: {
      height: recipe.scales?.height ?? 1,
      width: recipe.scales?.width ?? 1,
      head: recipe.scales?.head ?? 1,
      depth: recipe.scales?.depth ?? 1,
      proportion: recipe.scales?.proportion ?? 0,
      bodyType: recipe.scales?.bodyType ?? 0,
    },
    items: (recipe.items || []).map((item) => ({
      ...item,
      meta: item.meta
        ? {
            ...item.meta,
            position: item.meta.position ? { ...item.meta.position } : undefined,
            rotation: item.meta.rotation ? { ...item.meta.rotation } : undefined,
            scale: item.meta.scale ? { ...item.meta.scale } : undefined,
          }
        : undefined,
      cached: item.cached
        ? {
            ...item.cached,
            ...(item.cached.bundle !== undefined
              ? { bundle: item.cached.bundle ? { ...item.cached.bundle } : null }
              : {}),
          }
        : undefined,
    })),
    ...(recipe.emotes
      ? {
          emotes: recipe.emotes.map((e) => ({
            ...e,
            ...(e.cached
              ? {
                  cached: {
                    ...e.cached,
                    ...(e.cached.bundle !== undefined
                      ? { bundle: e.cached.bundle ? { ...e.cached.bundle } : null }
                      : {}),
                  },
                }
              : {}),
          })),
        }
      : {}),
    ...(recipe.defaultShirtApplied !== undefined
      ? { defaultShirtApplied: recipe.defaultShirtApplied }
      : {}),
    ...(recipe.defaultPantsApplied !== undefined
      ? { defaultPantsApplied: recipe.defaultPantsApplied }
      : {}),
  };
}

export function areRecipesEqual(a: OutfitRecipe, b: OutfitRecipe): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export const ROBLOX_SKIN_SWATCHES: ReadonlyArray<{ name: string; hex: string }> = [
  { name: "Light Yellow (Noob)", hex: "#f5cd30" },
  { name: "Pale", hex: "#f8f1e5" },
  { name: "Light Orange", hex: "#eab892" },
  { name: "Nougat", hex: "#cc8e69" },
  { name: "Pastel Brown", hex: "#ffcc99" },
  { name: "Peach", hex: "#f2c9a0" },
  { name: "Warm Tan", hex: "#d5a27a" },
  { name: "Caramel", hex: "#b77e57" },
  { name: "Medium Brown", hex: "#966444" },
  { name: "Cocoa", hex: "#7c5c46" },
  { name: "Deep Brown", hex: "#5a3d2b" },
  { name: "Dark Espresso", hex: "#3f271a" },
  { name: "Institutional White", hex: "#f8f8f8" },
  { name: "Cool Gray", hex: "#c4c8ce" },
  { name: "Slate Gray", hex: "#635f62" },
  { name: "Really Black", hex: "#1b2a35" },
];

export const ROBLOX_CLASSIC_SWATCHES: ReadonlyArray<{ name: string; hex: string }> = [
  { name: "Bright Red", hex: "#c4281c" },
  { name: "Crimson", hex: "#970000" },
  { name: "Deep Orange", hex: "#da8541" },
  { name: "Bright Yellow", hex: "#f5cd30" },
  { name: "Lime Green", hex: "#00ff00" },
  { name: "Bright Green", hex: "#4b974b" },
  { name: "Dark Green", hex: "#287f47" },
  { name: "Teal", hex: "#008f9c" },
  { name: "Cyan", hex: "#0989cf" },
  { name: "Bright Blue", hex: "#0d69ac" },
  { name: "Navy Blue", hex: "#002060" },
  { name: "Indigo", hex: "#3d1585" },
  { name: "Bright Violet", hex: "#6b327c" },
  { name: "Lavender", hex: "#aa55ff" },
  { name: "Hot Pink", hex: "#ff00bf" },
  { name: "Carnation Pink", hex: "#ff98dc" },
  { name: "Medium Stone Grey", hex: "#a3a2a5" },
  { name: "Dark Stone Grey", hex: "#635f62" },
  { name: "Smoky Grey", hex: "#5b5d69" },
  { name: "Black", hex: "#111111" },
];

export function getEquippedAssetIds(recipe: OutfitRecipe): Set<number> {
  return new Set([
    ...recipe.items.map((item) => item.assetId),
    ...(recipe.emotes || []).map((emote) => emote.assetId),
  ]);
}

function firstVacantEmotePosition(emotes: readonly OutfitEmoteEntry[]): number | null {
  const occupied = new Set(emotes.map((emote) => emote.position));
  for (let position = 1; position <= MAX_EMOTE_SLOTS; position++) {
    if (!occupied.has(position)) return position;
  }
  return null;
}

export function getEmoteReplacementPosition(recipe: OutfitRecipe, index: number): number | null {
  const emotes = recipe.emotes || [];
  if (!Number.isInteger(index) || index < 0 || index >= emotes.length) return null;
  const position = emotes[index].position;
  if (Number.isInteger(position) && position >= 1 && position <= MAX_EMOTE_SLOTS) {
    return position;
  }
  return firstVacantEmotePosition(emotes);
}

export type EquipEmoteResult = {
  recipe: OutfitRecipe;
  status: "equipped" | "already-equipped" | "full" | "invalid-replacement";
};

export function equipEmoteOnRecipe(
  recipe: OutfitRecipe,
  entry: OutfitAssetEntry,
  replaceIndex?: number
): EquipEmoteResult {
  const emotes = recipe.emotes || [];
  if (
    emotes.some((emote) => emote.assetId === entry.assetId) ||
    recipe.items.some((item) => item.assetId === entry.assetId)
  ) {
    return { recipe, status: "already-equipped" };
  }

  const position =
    replaceIndex === undefined
      ? emotes.length < MAX_EMOTE_SLOTS
        ? firstVacantEmotePosition(emotes)
        : null
      : getEmoteReplacementPosition(recipe, replaceIndex);

  if (position === null) {
    return {
      recipe,
      status: replaceIndex === undefined ? "full" : "invalid-replacement",
    };
  }

  const cloned = cloneOutfitRecipe(recipe);
  const emote: OutfitEmoteEntry = {
    assetId: entry.assetId,
    ...(entry.cached?.name ? { assetName: entry.cached.name } : {}),
    position,
    ...(entry.cached
      ? {
          cached: {
            ...entry.cached,
            ...(entry.cached.bundle !== undefined
              ? { bundle: entry.cached.bundle ? { ...entry.cached.bundle } : null }
              : {}),
          },
        }
      : {}),
  };
  if (!cloned.emotes) cloned.emotes = [];
  if (replaceIndex === undefined) cloned.emotes.push(emote);
  else cloned.emotes[replaceIndex] = emote;
  return { recipe: cloned, status: "equipped" };
}

export function removeEmoteAtIndex(recipe: OutfitRecipe, index: number): OutfitRecipe {
  if (!Number.isInteger(index) || index < 0 || index >= (recipe.emotes?.length || 0)) {
    throw new RangeError("Emote index is out of range.");
  }
  const cloned = cloneOutfitRecipe(recipe);
  cloned.emotes!.splice(index, 1);
  return cloned;
}

export function removeAssetAtIndex(recipe: OutfitRecipe, index: number): OutfitRecipe {
  if (!Number.isInteger(index) || index < 0 || index >= recipe.items.length) {
    throw new RangeError("Asset index is out of range.");
  }
  const cloned = cloneOutfitRecipe(recipe);
  cloned.items.splice(index, 1);
  return cloned;
}

export function equipAssetOnRecipe(recipe: OutfitRecipe, entry: OutfitAssetEntry): OutfitRecipe {
  if (isEmoteAsset(entry)) {
    const result = equipEmoteOnRecipe(recipe, entry);
    if (result.status === "full") {
      throw new Error("Emote slots are full; choose a replacement before equipping.");
    }
    return result.recipe;
  }
  const cloned = cloneOutfitRecipe(recipe);
  const existingIdx = cloned.items.findIndex((i) => i.assetId === entry.assetId);
  const slotKey = normalizeSingleSlotKey(entry);
  if (existingIdx >= 0) {
    // Refresh cached metadata if improved, keep adjustment meta unless caller supplied newer meta
    const prev = cloned.items[existingIdx];
    cloned.items[existingIdx] = {
      ...prev,
      ...entry,
      meta: entry.meta ?? prev.meta,
      cached: entry.cached ?? prev.cached,
    };
    if (slotKey) {
      cloned.items = cloned.items.filter(
        (item, index) => index === existingIdx || normalizeSingleSlotKey(item) !== slotKey
      );
    }
    return cloned;
  }

  if (slotKey) {
    cloned.items = cloned.items.filter((item) => normalizeSingleSlotKey(item) !== slotKey);
  }
  cloned.items.push({ ...entry });
  return cloned;
}

export type EquipAssetsResult =
  | { status: "complete"; recipe: OutfitRecipe }
  | {
      status: "needs-emote-replacement";
      recipe: OutfitRecipe;
      entry: OutfitAssetEntry;
      remaining: OutfitAssetEntry[];
    };

export function equipAssetsOnRecipe(
  recipe: OutfitRecipe,
  entries: readonly OutfitAssetEntry[]
): EquipAssetsResult {
  let next = recipe;
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (isEmoteAsset(entry)) {
      const result = equipEmoteOnRecipe(next, entry);
      if (result.status === "full") {
        return {
          status: "needs-emote-replacement",
          recipe: next,
          entry,
          remaining: entries.slice(index + 1),
        };
      }
      next = result.recipe;
    } else {
      next = equipAssetOnRecipe(next, entry);
    }
  }
  return { status: "complete", recipe: next };
}

export function toggleAssetOnRecipe(
  recipe: OutfitRecipe,
  entry: OutfitAssetEntry
): { recipe: OutfitRecipe; equipped: boolean; needsEmoteReplacement?: boolean } {
  if (isEmoteAsset(entry)) {
    const emoteIndex = (recipe.emotes || []).findIndex((emote) => emote.assetId === entry.assetId);
    if (emoteIndex >= 0) {
      const next = removeEmoteAtIndex(recipe, emoteIndex);
      return { recipe: next, equipped: getEquippedAssetIds(next).has(entry.assetId) };
    }
    const legacyIndex = recipe.items.findIndex((item) => item.assetId === entry.assetId);
    if (legacyIndex >= 0) {
      const next = removeAssetAtIndex(recipe, legacyIndex);
      return { recipe: next, equipped: getEquippedAssetIds(next).has(entry.assetId) };
    }
    const result = equipEmoteOnRecipe(recipe, entry);
    return {
      recipe: result.recipe,
      equipped: result.status === "equipped",
      ...(result.status === "full" ? { needsEmoteReplacement: true } : {}),
    };
  }
  const existingIndex = recipe.items.findIndex((item) => item.assetId === entry.assetId);
  if (existingIndex >= 0) {
    const next = isAnimationAsset(entry)
      ? removeAssetAtIndex(recipe, existingIndex)
      : removeAssetFromRecipe(recipe, entry.assetId);
    return {
      recipe: next,
      equipped: getEquippedAssetIds(next).has(entry.assetId),
    };
  }
  return { recipe: equipAssetOnRecipe(recipe, entry), equipped: true };
}

export function removeAssetFromRecipe(recipe: OutfitRecipe, assetId: number): OutfitRecipe {
  const cloned = cloneOutfitRecipe(recipe);
  cloned.items = cloned.items.filter((i) => i.assetId !== assetId);
  return cloned;
}

export function sanitizeAdjustment(
  meta: OutfitItemAdjustment | undefined
): OutfitItemAdjustment | undefined {
  if (!meta) return undefined;
  const out: OutfitItemAdjustment = {};

  if (
    meta.position &&
    (Math.abs(meta.position.x) > 1e-4 ||
      Math.abs(meta.position.y) > 1e-4 ||
      Math.abs(meta.position.z) > 1e-4)
  ) {
    out.position = {
      x: Number(meta.position.x.toFixed(3)),
      y: Number(meta.position.y.toFixed(3)),
      z: Number(meta.position.z.toFixed(3)),
    };
  }
  if (
    meta.rotation &&
    (Math.abs(meta.rotation.x) > 1e-3 ||
      Math.abs(meta.rotation.y) > 1e-3 ||
      Math.abs(meta.rotation.z) > 1e-3)
  ) {
    out.rotation = {
      x: Number(meta.rotation.x.toFixed(2)),
      y: Number(meta.rotation.y.toFixed(2)),
      z: Number(meta.rotation.z.toFixed(2)),
    };
  }
  if (
    meta.scale &&
    (Math.abs(meta.scale.x - 1) > 1e-4 ||
      Math.abs(meta.scale.y - 1) > 1e-4 ||
      Math.abs(meta.scale.z - 1) > 1e-4)
  ) {
    out.scale = {
      x: Number(meta.scale.x.toFixed(3)),
      y: Number(meta.scale.y.toFixed(3)),
      z: Number(meta.scale.z.toFixed(3)),
    };
  }
  if (typeof meta.order === "number" && Number.isFinite(meta.order)) {
    out.order = meta.order;
  }
  if (typeof meta.puffiness === "number" && Number.isFinite(meta.puffiness)) {
    out.puffiness = meta.puffiness;
  }
  if (typeof meta.version === "number" && Number.isFinite(meta.version)) {
    out.version = meta.version;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function updateAssetMetaOnRecipe(
  recipe: OutfitRecipe,
  assetId: number,
  meta: OutfitItemAdjustment | undefined
): OutfitRecipe {
  const cloned = cloneOutfitRecipe(recipe);
  const clean = sanitizeAdjustment(meta);
  cloned.items = cloned.items.map((item) => {
    if (item.assetId !== assetId) return item;
    if (clean) return { ...item, meta: clean };
    const { meta: _removed, ...rest } = item;
    void _removed;
    return rest;
  });
  return cloned;
}

export interface RecipeBundleCostEntry {
  id: number;
  name: string;
  price: number | null;
  isOffSale: boolean | null;
  itemCount: number;
}

export function computeRecipeCostSummary(recipe: OutfitRecipe): {
  totalRobux: number;
  pricedCount: number;
  offSaleCount: number;
  wearableCount: number;
  bundles: RecipeBundleCostEntry[];
} {
  let totalRobux = 0;
  let pricedCount = 0;
  let offSaleCount = 0;
  let wearableCount = 0;
  const bundleMap = new Map<number, RecipeBundleCostEntry>();

  for (const item of recipe.items) {
    if (!isWearableAsset(item)) continue;
    wearableCount += 1;

    const c = item.cached;
    const bundle = (c?.isOffSale || c?.price == null) ? c?.bundle : null;
    if (bundle) {
      const existing = bundleMap.get(bundle.id);
      if (existing) {
        existing.itemCount += 1;
      } else {
        bundleMap.set(bundle.id, {
          id: bundle.id,
          name: bundle.name,
          price: bundle.price,
          isOffSale: bundle.isOffSale,
          itemCount: 1,
        });
      }
      continue;
    }

    if (c?.isOffSale) {
      offSaleCount += 1;
    } else if (typeof c?.price === "number") {
      totalRobux += c.price;
      pricedCount += 1;
    }
  }

  const bundles = [...bundleMap.values()];
  for (const b of bundles) {
    if (b.isOffSale) {
      offSaleCount += 1;
    } else if (typeof b.price === "number") {
      totalRobux += b.price;
      pricedCount += 1;
    }
  }

  return { totalRobux, pricedCount, offSaleCount, wearableCount, bundles };
}

// ---------------------------------------------------------------------------
// Direct Asset / Bundle URL & ID Parsing
// ---------------------------------------------------------------------------

export function parseCatalogInput(
  raw: string
): { kind: "asset" | "bundle"; id: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const bundleMatch = trimmed.match(/roblox\.com\/bundles\/(\d+)/i);
  if (bundleMatch) {
    const id = Number(bundleMatch[1]);
    if (Number.isInteger(id) && id > 0) return { kind: "bundle", id };
  }

  const assetMatch = trimmed.match(/roblox\.com\/(?:catalog|library)\/(\d+)/i);
  if (assetMatch) {
    const id = Number(assetMatch[1]);
    if (Number.isInteger(id) && id > 0) return { kind: "asset", id };
  }

  if (/^\d{4,18}$/.test(trimmed)) {
    const id = Number(trimmed);
    if (Number.isInteger(id) && id > 0) return { kind: "asset", id };
  }

  return null;
}

export function parseAssetIdsInput(raw: string): number[] {
  const out: number[] = [];
  const seen = new Set<number>();

  // Match explicit URLs first, then standalone digit tokens
  const urlRe = /roblox\.com\/(?:catalog|library)\/(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(raw)) !== null) {
    const id = Number(m[1]);
    if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }

  const strippedUrls = raw.replace(/https?:\/\/\S+/gi, " ");
  for (const tok of strippedUrls.split(/[\s,;]+/)) {
    if (/^\d+$/.test(tok.trim())) {
      const id = Number(tok.trim());
      if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }

  return out;
}
