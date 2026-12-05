import assert from "node:assert/strict";
import test from "node:test";
import {
  cloneOutfitRecipe,
  computeRecipeCostSummary,
  createDefaultOutfitRecipe,
  equipAssetOnRecipe,
  equipAssetsOnRecipe,
  equipEmoteOnRecipe,
  getAnimationAssetType,
  getEmoteReplacementPosition,
  getEquippedAssetIds,
  isAnimationAsset,
  MAX_EMOTE_SLOTS,
  removeAssetAtIndex,
  removeEmoteAtIndex,
  toggleAssetOnRecipe,
} from "./outfit-utils";
import type { OutfitAssetEntry, OutfitEmoteEntry, OutfitRecipe } from "./types";

function asset(id: number, type: string, typeId?: number): OutfitAssetEntry {
  return {
    assetId: id,
    assetType: type,
    ...(typeId === undefined ? {} : { assetTypeId: typeId }),
    cached: {
      name: `Synthetic ${id}`,
      creatorName: null,
      price: 25,
      isOffSale: false,
      thumbnailUrl: null,
      priceCheckedAt: 1,
    },
  };
}

function recipeWithEmotes(emotes: OutfitEmoteEntry[]): OutfitRecipe {
  return { ...createDefaultOutfitRecipe(), emotes };
}

test("a pack replaces only matching animation slots, including numeric-only types", () => {
  const original: OutfitRecipe = {
    ...createDefaultOutfitRecipe(),
    items: [
      asset(1, "Hat"),
      asset(2, "Asset", 51),
      asset(3, "Unrecognized", 55),
      asset(4, "Animation", 24),
    ],
    emotes: [{ assetId: 5, assetName: "Imported", position: 7 }],
  };
  const before = structuredClone(original);
  const pack = [asset(11, "Asset", 51), asset(12, "Asset", 55), asset(13, "JumpAnimation", 52)];

  const result = equipAssetsOnRecipe(original, pack);
  assert.equal(result.status, "complete");
  assert.deepEqual(result.recipe.items.map((item) => item.assetId), [1, 4, 11, 12, 13]);
  assert.deepEqual(result.recipe.emotes, before.emotes);
  assert.deepEqual(original, before);
  assert.equal(getAnimationAssetType(pack[0]), "IdleAnimation");
  assert.equal(isAnimationAsset(pack[0]), true);

  const withDuplicateSlot = {
    ...before,
    items: [...before.items, asset(99, "Asset", 51)],
  };
  const refreshed = equipAssetOnRecipe(withDuplicateSlot, asset(2, "IdleAnimation"));
  assert.deepEqual(refreshed.items.map((item) => item.assetId), [1, 2, 3, 4]);
  const formattedReplacement = equipAssetOnRecipe(before, asset(14, "Idle Animation"));
  assert.deepEqual(formattedReplacement.items.map((item) => item.assetId), [1, 3, 4, 14]);
  assert.deepEqual(removeAssetAtIndex(result.recipe, 3).items.map((item) => item.assetId), [1, 4, 11, 13]);
});

test("type-61 emotes fill the first free one-based slot without normalizing imports", () => {
  const imported = [
    { assetId: 1, assetName: "Later", position: 5 },
    { assetId: 2, assetName: "First", position: 1 },
    { assetId: 3, assetName: "Duplicate", position: 1 },
    { assetId: 4, assetName: "Out of range", position: 12 },
  ];
  const original = recipeWithEmotes(imported);
  const entry = asset(20, "Asset", 61);
  const result = equipEmoteOnRecipe(original, entry);
  assert.equal(result.status, "equipped");
  assert.deepEqual(result.recipe.emotes?.slice(0, 4), imported);
  assert.deepEqual(result.recipe.emotes?.[4], {
    assetId: 20,
    assetName: "Synthetic 20",
    position: 2,
    cached: entry.cached,
  });
  assert.deepEqual(original.emotes, imported);
  assert.deepEqual(result.recipe.items, []);
  assert.equal(getAnimationAssetType(entry), "EmoteAnimation");
  assert.equal(getEquippedAssetIds(result.recipe).has(20), true);
  assert.deepEqual(equipAssetOnRecipe(createDefaultOutfitRecipe(), entry).emotes?.map((e) => e.position), [1]);
});

test("full emote slots require an explicit choice and cancellation changes nothing", () => {
  const positions = [4, 1, 7, 2, 8, 3, 6, 5];
  const emotes = positions.map((position, index) => ({
    assetId: 100 + index,
    assetName: `Emote ${index}`,
    position,
  }));
  const original = recipeWithEmotes(emotes);
  const before = cloneOutfitRecipe(original);
  const incoming = asset(200, "EmoteAnimation", 61);
  const staged = equipAssetsOnRecipe(original, [asset(300, "WalkAnimation", 55), incoming, asset(400, "Hat")]);
  assert.equal(staged.status, "needs-emote-replacement");
  if (staged.status !== "needs-emote-replacement") throw new Error("Expected replacement chooser");
  assert.equal(staged.entry.assetId, 200);
  assert.deepEqual(original, before);
  assert.equal(toggleAssetOnRecipe(original, incoming).needsEmoteReplacement, true);
  assert.throws(() => equipAssetOnRecipe(original, incoming), /choose a replacement/i);

  const replaced = equipEmoteOnRecipe(staged.recipe, incoming, 3);
  assert.equal(replaced.status, "equipped");
  assert.equal(replaced.recipe.emotes?.[3].position, 2);
  assert.equal(replaced.recipe.emotes?.[3].assetId, 200);
  assert.deepEqual(
    replaced.recipe.emotes?.filter((_, index) => index !== 3),
    emotes.filter((_, index) => index !== 3)
  );
  const completed = equipAssetsOnRecipe(replaced.recipe, staged.remaining);
  assert.equal(completed.status, "complete");
  assert.deepEqual(completed.recipe.items.map((item) => item.assetId), [300, 400]);
  assert.deepEqual(original, before);
});

test("anomalous imported entries are removed or replaced individually", () => {
  const imported = [
    { assetId: 1, assetName: "Duplicate A", position: 1 },
    { assetId: 1, assetName: "Duplicate B", position: 1 },
    { assetId: 2, position: 0 },
    ...Array.from({ length: 5 }, (_, index) => ({ assetId: 3 + index, position: index + 2 })),
  ];
  const original = recipeWithEmotes(imported);
  assert.equal(imported.length, MAX_EMOTE_SLOTS);
  const removed = removeEmoteAtIndex(original, 1);
  assert.deepEqual(removed.emotes, [imported[0], ...imported.slice(2)]);
  assert.equal(getEquippedAssetIds(removed).has(1), true);
  assert.equal(toggleAssetOnRecipe(original, asset(1, "EmoteAnimation", 61)).equipped, true);
  assert.equal(getEmoteReplacementPosition(original, 2), 7);
  const replacement = equipEmoteOnRecipe(original, asset(30, "EmoteAnimation", 61), 2);
  assert.equal(replacement.recipe.emotes?.[2].position, 7);
  assert.deepEqual(replacement.recipe.emotes?.slice(0, 2), imported.slice(0, 2));
  assert.deepEqual(replacement.recipe.emotes?.slice(3), imported.slice(3));

  const extra = recipeWithEmotes([
    ...Array.from({ length: 8 }, (_, index) => ({ assetId: index + 1, position: index + 1 })),
    { assetId: 99, position: 99 },
  ]);
  assert.equal(getEmoteReplacementPosition(extra, 8), null);
  const invalid = equipEmoteOnRecipe(extra, asset(31, "EmoteAnimation", 61), 8);
  assert.equal(invalid.status, "invalid-replacement");
  assert.equal(invalid.recipe, extra);
  assert.deepEqual(original.emotes, imported);
  assert.throws(() => removeEmoteAtIndex(original, 99), /out of range/i);
  assert.throws(() => removeAssetAtIndex(original, 99), /out of range/i);
});

test("cloning and saved JSON retain emote positions and detach cached metadata", () => {
  const entry = asset(20, "EmoteAnimation", 61);
  entry.cached!.bundle = { id: 8, name: "Synthetic pack", price: 50, isOffSale: false };
  const equipped = equipEmoteOnRecipe(recipeWithEmotes([{ assetId: 2, position: 8 }]), entry).recipe;
  const snapshot = cloneOutfitRecipe(equipped);
  const savedAndReloaded = cloneOutfitRecipe(JSON.parse(JSON.stringify(snapshot)) as OutfitRecipe);
  assert.deepEqual(savedAndReloaded, equipped);
  equipped.emotes![1].cached!.name = "Changed";
  equipped.emotes![1].cached!.bundle!.name = "Changed pack";
  assert.equal(snapshot.emotes![1].cached!.name, "Synthetic 20");
  assert.equal(snapshot.emotes![1].cached!.bundle!.name, "Synthetic pack");
  assert.deepEqual(savedAndReloaded.emotes?.map((emote) => emote.position), [8, 1]);
});

test("wearable cost excludes animation assets and equipped emotes", () => {
  const hat = asset(1, "Hat");
  const motion = asset(2, "Asset", 51);
  const emote = asset(3, "Asset", 61);
  const result = equipAssetsOnRecipe(createDefaultOutfitRecipe(), [hat, motion, emote]);
  assert.equal(result.status, "complete");
  const cost = computeRecipeCostSummary(result.recipe);
  assert.equal(cost.wearableCount, 1);
  assert.equal(cost.pricedCount, 1);
  assert.equal(cost.totalRobux, 25);
});
