import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET as getAssetRoute } from "../app/api/roblox-asset/[assetId]/route";
import {
  getAvatarDetails,
  getAvatarSpec,
  getCatalogItemSummary,
  getCatalogRecommendations,
  getCatalogTaxonomy,
  getRobloxAssetBinary,
  getRobloxOutfitSpec,
  RobloxApiError,
  searchCatalogItems,
} from "./roblox";
import { MOTION_ASSETS_FILTER_ID } from "./catalog-taxonomy";

function thumbnails(init?: RequestInit): Response {
  const requests = JSON.parse(String(init?.body)) as Array<{ targetId: number; type: string }>;
  return Response.json({
    data: requests.map(({ targetId, type }) => ({
      targetId,
      state: "Completed",
      imageUrl: `https://example.test/${type}-${targetId}.png`,
    })),
  });
}

function clearTaxonomyCache(): void {
  (globalThis as typeof globalThis & { __robloxCache?: Map<string, unknown> })
    .__robloxCache?.delete("catalog-taxonomy-v2");
}

test("asset locations are isolated by authentication session", async () => {
  const originalFetch = globalThis.fetch;
  const deliveryRequests: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://assetdelivery.roblox.com/")) {
      const cookie = new Headers(init?.headers).get("cookie");
      const scope = cookie?.includes("session-a")
        ? "a"
        : cookie?.includes("session-b")
          ? "b"
          : "anonymous";
      deliveryRequests.push(scope);
      return Response.json({
        locations: [{ location: `https://t0.rbxcdn.com/${scope}` }],
        assetTypeId: 1,
      });
    }
    return new Response(url.split("/").pop());
  };
  try {
    const first = await getRobloxAssetBinary(830120, "session-a");
    const second = await getRobloxAssetBinary(830120, "session-b");
    const anonymous = await getRobloxAssetBinary(830120);
    const secondAgain = await getRobloxAssetBinary(830120, "session-b");
    const decoder = new TextDecoder();
    assert.equal(decoder.decode(first.bytes), "a");
    assert.equal(decoder.decode(second.bytes), "b");
    assert.equal(decoder.decode(anonymous.bytes), "anonymous");
    assert.equal(decoder.decode(secondAgain.bytes), "b");
    assert.deepEqual(deliveryRequests, ["a", "b", "anonymous"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("asset-delivery errors carried by HTTP 200 become non-cacheable failures", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({
    errors: [{ code: 401, message: "Authentication required to access Asset." }],
  });
  try {
    await assert.rejects(
      getRobloxAssetBinary(830121),
      (error: unknown) => error instanceof RobloxApiError && error.status === 401
    );
    const response = await getAssetRoute(
      new NextRequest("http://127.0.0.1/api/roblox-asset/830121"),
      { params: Promise.resolve({ assetId: "830121" }) }
    );
    assert.equal(response.status, 401);
    assert.match(response.headers.get("cache-control") || "", /no-store/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("successful asset responses are not stored across authentication changes", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) =>
    String(input).startsWith("https://assetdelivery.roblox.com/")
      ? Response.json({ locations: [{ location: "https://t0.rbxcdn.com/test" }] })
      : new Response("asset");
  try {
    const response = await getAssetRoute(
      new NextRequest("http://127.0.0.1/api/roblox-asset/830122"),
      { params: Promise.resolve({ assetId: "830122" }) }
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") || "", /no-store/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("catalog search keeps animation types and cursors while excluding backgrounds", async () => {
  const originalFetch = globalThis.fetch;
  const requests: URL[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "thumbnails.roblox.com") return thumbnails(init);
    if (url.pathname === "/v2/search/items/details") {
      requests.push(url);
      if (url.searchParams.get("Cursor")) {
        return Response.json({
          data: [{ id: 880106, itemType: "Asset", assetType: 55, name: "Synthetic walk" }],
          nextPageCursor: null,
        });
      }
      return Response.json({
        data: [
          {
            id: 880101,
            itemType: "Bundle",
            bundleType: 2,
            name: "Synthetic animation pack",
            price: 99,
            bundledItems: [
              { id: 880102, type: "Asset", name: "Idle", assetType: 51 },
              { id: 880103, type: "Asset", name: "Walk", assetType: 55 },
              { id: 880104, type: "Asset", name: "Background", assetType: 92 },
            ],
          },
          { id: 880105, itemType: "Asset", name: "Emote", assetType: 61 },
          { id: 880107, itemType: "Asset", name: "Idle", assetType: 51 },
          { id: 880108, itemType: "Asset", name: "Hat", assetType: 8, price: 10 },
          { id: 880109, itemType: "Asset", name: "Background", assetType: 92 },
          {
            id: 880110,
            itemType: "Asset",
            name: "Background with missing type",
            taxonomy: [{ taxonomyName: "Background" }],
          },
        ],
        nextPageCursor: "synthetic-page-two",
      });
    }
    throw new Error(`Unexpected synthetic search request: ${url}`);
  };
  try {
    const params = {
      assetTypeIds: [51, 55, 61],
      bundleTypeIds: [2],
      keyword: "synthetic-animation-search",
      includeNotForSale: true,
    };
    const first = await searchCatalogItems(params);
    assert.deepEqual(first.items.map((item) => item.id), [880101, 880105, 880107, 880108]);
    assert.equal(first.nextCursor, "synthetic-page-two");
    const pack = first.items[0];
    assert.equal(pack.assetType, "Animation Pack");
    assert.equal(pack.bundleTypeId, 2);
    assert.deepEqual(
      pack.bundledItems?.map(({ id, assetType, assetTypeId }) => ({ id, assetType, assetTypeId })),
      [
        { id: 880102, assetType: "IdleAnimation", assetTypeId: 51 },
        { id: 880103, assetType: "WalkAnimation", assetTypeId: 55 },
      ]
    );
    assert.equal(first.items[1].assetType, "EmoteAnimation");
    assert.equal(first.items[1].assetTypeId, 61);
    assert.equal(first.items[1].price, null);
    assert.equal(first.items[1].isOffSale, null);
    assert.equal(first.items[2].assetType, "IdleAnimation");
    assert.match(first.items[3].thumbnailUrl || "", /Asset-880108/);

    const second = await searchCatalogItems({ ...params, cursor: first.nextCursor! });
    assert.deepEqual(second.items.map((item) => item.id), [880106]);
    assert.equal(second.nextCursor, null);
    assert.deepEqual(requests[0].searchParams.getAll("AssetTypeIds"), ["51", "55", "61"]);
    assert.deepEqual(requests[0].searchParams.getAll("BundleTypeIds"), ["2"]);
    assert.equal(requests[0].searchParams.get("IncludeNotForSale"), "true");
    assert.equal(requests[0].searchParams.has("Taxonomy"), false);
    assert.equal(requests[1].searchParams.get("Cursor"), "synthetic-page-two");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("live and fallback taxonomy include animation navigation but not backgrounds", async () => {
  const originalFetch = globalThis.fetch;
  clearTaxonomyCache();
  globalThis.fetch = async () => Response.json({
    categories: [
      {
        category: "AvatarAnimations",
        name: "Animations",
        taxonomy: "synthetic-animations",
        assetTypeIds: [61],
        bundleTypeIds: [2],
        subcategories: [
          { subcategory: "AnimationBundles", name: "Packs", taxonomy: "synthetic-packs", bundleTypeIds: [2] },
          { subcategory: "EmoteAnimations", name: "Emotes", taxonomy: "synthetic-emotes", assetTypeIds: [61] },
          { subcategory: "Run", name: "Run", assetTypeIds: [53] },
        ],
      },
      { name: "Backgrounds", taxonomy: "synthetic-backgrounds", assetTypeIds: [92] },
    ],
  });
  try {
    const live = await getCatalogTaxonomy();
    assert.deepEqual(live.categories.map((category) => category.id), ["animations"]);
    const animation = live.categories[0];
    assert.deepEqual(animation.assetTypeIds, [61]);
    assert.deepEqual(animation.bundleTypeIds, [2]);
    assert.deepEqual(animation.subcategories.find((sub) => sub.id === "run")?.assetTypeIds, [53]);
    assert.ok(animation.subcategories.some((sub) => sub.id === MOTION_ASSETS_FILTER_ID));

    clearTaxonomyCache();
    globalThis.fetch = async () => new Response(null, { status: 503 });
    const fallback = await getCatalogTaxonomy();
    const fallbackAnimations = fallback.categories.find((category) => category.id === "animations");
    assert.ok(fallbackAnimations);
    assert.deepEqual(fallbackAnimations.bundleTypeIds, [2]);
    assert.deepEqual(fallbackAnimations.assetTypeIds, [61]);
    assert.ok(fallbackAnimations.subcategories.some((sub) => sub.assetTypeIds?.includes(55)));
    assert.ok(fallback.categories.find((category) => category.id === "all")?.bundleTypeIds.includes(2));
    assert.ok(!fallback.categories.some((category) => category.id.includes("background")));
  } finally {
    clearTaxonomyCache();
    globalThis.fetch = originalFetch;
  }
});

test("animation bundle details keep typed parts from details, batch, and economy", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "thumbnails.roblox.com") return thumbnails(init);
    if (url.pathname === "/v1/bundles/881001/details") {
      return Response.json({
        id: 881001,
        name: "Synthetic pack",
        bundleType: "AvatarAnimations",
        product: { isForSale: true, priceInRobux: null },
        items: [
          { id: 881002, name: "Idle", type: "Asset", assetType: 51 },
          { id: 881003, name: "Walk", type: "Asset", assetType: 55 },
          { id: 881004, name: "Run", type: "Asset" },
          { id: 881005, name: "Jump", type: "Asset" },
          { id: 881006, name: "Unknown", type: "Asset" },
          { id: 881007, name: "Background", type: "Asset", assetType: 92 },
          { id: 881008, name: "Outfit", type: "UserOutfit" },
        ],
      });
    }
    if (url.pathname === "/v1/catalog/items/details") {
      return Response.json({
        data: [{
          id: 881001,
          itemType: "Bundle",
          bundleType: 2,
          bundledItems: [{ id: 881004, type: "Asset", assetType: 53 }],
        }],
      });
    }
    if (url.pathname === "/v2/assets/881005/details") {
      return Response.json({ AssetId: 881005, Name: "Jump", AssetTypeId: 52, IsForSale: false });
    }
    if (url.pathname === "/v2/assets/881006/details") return new Response(null, { status: 404 });
    throw new Error(`Unexpected synthetic bundle request: ${url}`);
  };
  try {
    const summary = await getCatalogItemSummary(881001, "Bundle");
    assert.equal(summary.assetType, "Animation Pack");
    assert.equal(summary.bundleTypeId, 2);
    assert.equal(summary.bundleOutfitId, 881008);
    assert.equal(summary.price, null);
    assert.equal(summary.isOffSale, false);
    assert.deepEqual(
      summary.bundleItems?.map(({ id, assetType, assetTypeId }) => ({ id, assetType, assetTypeId })),
      [
        { id: 881002, assetType: "IdleAnimation", assetTypeId: 51 },
        { id: 881003, assetType: "WalkAnimation", assetTypeId: 55 },
        { id: 881004, assetType: "RunAnimation", assetTypeId: 53 },
        { id: 881005, assetType: "JumpAnimation", assetTypeId: 52 },
        { id: 881006, assetType: "Asset", assetTypeId: undefined },
      ]
    );
    assert.match(summary.bundleItems?.[0].thumbnailUrl || "", /Asset-881002/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ordinary body bundles retain wearable-only contents", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "thumbnails.roblox.com") return thumbnails(init);
    if (url.pathname === "/v2/search/items/details") {
      return Response.json({
        data: [{
          id: 883001,
          itemType: "Bundle",
          bundleType: 1,
          bundledItems: [
            { id: 883002, type: "Asset", name: "Head", assetType: 17 },
            { id: 883003, type: "Asset", name: "Walk", assetType: 55 },
          ],
        }],
      });
    }
    if (url.pathname === "/v1/bundles/883001/details") {
      return Response.json({
        id: 883001,
        bundleType: 1,
        items: [
          { id: 883002, type: "Asset", name: "Head", assetType: 17 },
          { id: 883003, type: "Asset", name: "Walk", assetType: 55 },
          { id: 883004, type: "Asset", name: "Unknown Animation" },
        ],
      });
    }
    if (url.pathname === "/v1/catalog/items/details") return Response.json({ data: [] });
    if (url.pathname === "/v2/assets/883004/details") return new Response(null, { status: 404 });
    throw new Error(`Unexpected synthetic body bundle request: ${url}`);
  };
  try {
    const search = await searchCatalogItems({ keyword: "synthetic-body-bundle-regression" });
    assert.deepEqual(search.items[0].bundledItems?.map((item) => item.id), [883002]);
    const summary = await getCatalogItemSummary(883001, "Bundle");
    assert.deepEqual(summary.bundleItems?.map((item) => item.id), [883002]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("emote summaries and recommendations retain types and do not imply an unknown price is free", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "thumbnails.roblox.com") return thumbnails(init);
    if (url.pathname === "/v2/assets/882001/details") {
      return Response.json({ AssetId: 882001, Name: "Synthetic emote", AssetTypeId: 61, IsForSale: true });
    }
    if (url.pathname === "/v2/assets/882004/details") {
      return Response.json({ AssetId: 882004, Name: "Synthetic background", AssetTypeId: 92 });
    }
    if (url.pathname === "/v1/assets/882001/bundles") return Response.json({ data: [] });
    if (url.pathname === "/v2/recommendations/assets") {
      return Response.json({ data: [882002, 882003, 882004] });
    }
    if (url.pathname === "/v1/catalog/items/details") {
      const request = JSON.parse(String(init?.body)) as { items: Array<{ id: number }> };
      return Response.json({
        data: request.items.map(({ id }) => ({
          id,
          itemType: "Asset",
          assetType: id === 882001 || id === 882002 ? 61 : id === 882003 ? 55 : 92,
          name: `Synthetic ${id}`,
        })),
      });
    }
    throw new Error(`Unexpected synthetic emote request: ${url}`);
  };
  try {
    const emote = await getCatalogItemSummary(882001);
    assert.equal(emote.assetType, "EmoteAnimation");
    assert.equal(emote.assetTypeId, 61);
    assert.equal(emote.price, null);
    assert.equal(emote.isOffSale, false);
    const recs = await getCatalogRecommendations(882001, "Asset", 61);
    assert.deepEqual(recs.items.map((item) => item.assetType), ["EmoteAnimation", "WalkAnimation"]);
    await assert.rejects(
      getCatalogItemSummary(882004),
      (error: unknown) => error instanceof RobloxApiError && error.status === 400
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("avatar detail wearables continue to exclude animations and emotes", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "thumbnails.roblox.com") return thumbnails(init);
    if (url.hostname === "users.roblox.com") {
      return Response.json({ id: 883001, name: "SyntheticUser", displayName: "Synthetic User" });
    }
    if (url.pathname === "/v1/users/883001/avatar") {
      return Response.json({
        playerAvatarType: "R15",
        assets: [
          { id: 883002, name: "Hat", assetType: { id: 8, name: "Hat" } },
          { id: 883003, name: "Idle", assetType: { id: 51, name: "IdleAnimation" } },
          { id: 883004, name: "Emote", assetType: { id: 61, name: "EmoteAnimation" } },
        ],
      });
    }
    if (url.pathname === "/v1/users/883001/outfits") return Response.json({ data: [] });
    if (url.pathname === "/v1/catalog/items/details") {
      const request = JSON.parse(String(init?.body)) as { items: Array<{ id: number }> };
      assert.deepEqual(request.items.map((item) => item.id), [883002]);
      return Response.json({ data: [{ id: 883002, name: "Hat", price: 5, isOffSale: false }] });
    }
    throw new Error(`Unexpected synthetic avatar request: ${url}`);
  };
  try {
    const avatar = await getAvatarDetails(883001);
    assert.deepEqual(avatar.wornItems.map((item) => item.id), [883002]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("avatar and v4 outfit imports preserve motion assets and unusual emote positions", async () => {
  const originalFetch = globalThis.fetch;
  const emotes = [
    { assetId: 883102, assetName: "First", position: 0 },
    { assetId: 883103, assetName: "Second", position: 12 },
    { assetId: 883104, assetName: "Third", position: 12 },
  ];
  const assets = [{ id: 883101, name: "Walk", assetType: { id: 55, name: "WalkAnimation" } }];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/users/outfits") return Response.json({ data: [] });
    if (url.hostname === "thumbnails.roblox.com") return thumbnails(init);
    if (url.hostname === "users.roblox.com") {
      return Response.json({ id: 883100, name: "SyntheticUser", displayName: "Synthetic User" });
    }
    if (url.pathname === "/v2/avatar/users/883100/avatar") {
      return Response.json({ playerAvatarType: "R15", assets, emotes });
    }
    if (url.pathname === "/v1/users/883100/outfits") return Response.json({ data: [] });
    if (url.pathname === "/v3/outfits/883110/details") return new Response(null, { status: 404 });
    if (url.pathname === "/v4/outfits/883110/details") {
      return Response.json({ outfitModel: { id: 883110, name: "Synthetic", assets, emotes } });
    }
    if (url.pathname === "/v1/catalog/items/details") {
      return Response.json({ data: [{ id: 883101, name: "Walk", price: null, isOffSale: false }] });
    }
    throw new Error(`Unexpected synthetic import request: ${url}`);
  };
  try {
    for (const result of [await getAvatarSpec(883100), await getRobloxOutfitSpec(883110)]) {
      assert.equal(result.recipe.items[0].assetTypeId, 55);
      assert.equal(result.recipe.items[0].assetType, "WalkAnimation");
      assert.deepEqual(result.recipe.emotes, emotes);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
