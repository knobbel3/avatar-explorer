import assert from "node:assert/strict";
import test from "node:test";
import {
  ANIMATION_PACKS_TAXONOMY,
  ANIMATIONS_TAXONOMY,
  CATALOG_MOTION_ASSET_TYPE_IDS,
  DEFAULT_CATALOG_PARENTS,
  EMOTES_TAXONOMY,
  MOTION_ASSETS_FILTER_ID,
  catalogTypeFilterParams,
  mergeLiveTaxonomyWithDefaults,
} from "./catalog-taxonomy";
import type { CatalogTaxonomyCategory } from "./types";

test("fallback navigation exposes animation packs, emotes, and typed motion assets", () => {
  const animations = DEFAULT_CATALOG_PARENTS.find((parent) => parent.id === "animations");
  assert.ok(animations);
  assert.equal(animations.taxonomy, ANIMATIONS_TAXONOMY);
  const packs = animations.subfilters.find((filter) => filter.id === "animationbundles");
  const emotes = animations.subfilters.find((filter) => filter.id === "emoteanimations");
  const motions = animations.subfilters.find((filter) => filter.id === MOTION_ASSETS_FILTER_ID);
  assert.ok(packs && emotes && motions);
  assert.equal(catalogTypeFilterParams(animations, packs).get("taxonomy"), ANIMATION_PACKS_TAXONOMY);
  assert.equal(catalogTypeFilterParams(animations, emotes).get("taxonomy"), EMOTES_TAXONOMY);
  assert.deepEqual(
    catalogTypeFilterParams(animations, motions).getAll("assetTypeIds").map(Number),
    CATALOG_MOTION_ASSET_TYPE_IDS
  );
  assert.equal(catalogTypeFilterParams(animations, motions).has("taxonomy"), false);
});

test("live animation filters retain their types, and partial menus keep fallback navigation", () => {
  const animation: CatalogTaxonomyCategory = {
    id: "avataranimations",
    label: "Animations",
    taxonomy: "live-parent",
    assetTypeIds: [61],
    bundleTypeIds: [2],
    subcategories: [
      { id: "packs", label: "Packs", taxonomy: "live-packs", bundleTypeIds: [2] },
      { id: "emotes", label: "Emotes", taxonomy: "live-emotes", assetTypeIds: [61] },
      { id: "run", label: "Run", assetTypeIds: [53] },
    ],
  };
  const backgrounds: CatalogTaxonomyCategory = {
    id: "backgrounds",
    label: "Backgrounds",
    taxonomy: "live-backgrounds",
    assetTypeIds: [92],
    bundleTypeIds: [],
    subcategories: [],
  };
  const merged = mergeLiveTaxonomyWithDefaults({ categories: [animation, backgrounds] });
  assert.deepEqual(merged.map((category) => category.id), ["animations"]);
  const parent = merged[0];
  const packs = parent.subfilters.find((filter) => filter.id === "packs");
  const run = parent.subfilters.find((filter) => filter.id === "run");
  assert.ok(packs && run);
  assert.deepEqual(packs.bundleTypeIds, [2]);
  assert.equal(catalogTypeFilterParams(parent, packs).get("taxonomy"), "live-packs");
  assert.deepEqual(catalogTypeFilterParams(parent, run).getAll("assetTypeIds"), ["53"]);
  assert.ok(parent.subfilters.some((filter) => filter.id === MOTION_ASSETS_FILTER_ID));

  const partial = mergeLiveTaxonomyWithDefaults({
    categories: [{
      id: "body",
      label: "Body",
      taxonomy: "live-body",
      assetTypeIds: [],
      bundleTypeIds: [1],
      subcategories: [],
    }],
  });
  assert.ok(partial.some((category) => category.id === "animations"));
  assert.ok(mergeLiveTaxonomyWithDefaults({ categories: [backgrounds] }).some((category) => category.id === "all"));
});
