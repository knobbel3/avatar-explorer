import type {
  CatalogItemSummaryResponse,
  CatalogRecommendationResponse,
  CatalogSearchResponse,
  CatalogTaxonomyResponse,
} from "@/lib/types";

export interface CatalogSubFilterSpec {
  id: string;
  label: string;
  taxonomy?: string | null;
  assetTypeIds?: number[];
  bundleTypeIds?: number[];
}

export interface CatalogParentCategorySpec {
  id: string;
  label: string;
  taxonomy: string;
  subfilters: CatalogSubFilterSpec[];
}

export const ANIMATIONS_TAXONOMY = "9fPpW3SJ6UkieQU5jJ4dgP";
export const ANIMATION_PACKS_TAXONOMY = "whf6kUVBwk2xdwKUmRYN6G";
export const EMOTES_TAXONOMY = "ioNxAT977DFP2hMnAJbsbF";
export const MOTION_ASSETS_FILTER_ID = "animation-motion-assets";
export const CATALOG_MOTION_ASSET_TYPE_IDS = [24, 48, 49, 50, 51, 52, 53, 54, 55, 56, 78];

export function isCatalogAnimationPack(assetType: string): boolean {
  const type = assetType.toLowerCase().replace(/[\s_-]+/g, "");
  return ["avataranimations", "animations", "animationbundle", "animationpack"].includes(type);
}

export function catalogTypeFilterParams(
  parent: CatalogParentCategorySpec,
  subfilter: CatalogSubFilterSpec | null
): URLSearchParams {
  const params = new URLSearchParams();
  if (subfilter?.taxonomy) {
    params.set("taxonomy", subfilter.taxonomy);
  } else if (subfilter?.assetTypeIds?.length || subfilter?.bundleTypeIds?.length) {
    for (const id of subfilter.assetTypeIds || []) params.append("assetTypeIds", String(id));
    for (const id of subfilter.bundleTypeIds || []) params.append("bundleTypeIds", String(id));
  } else {
    params.set("taxonomy", parent.taxonomy);
  }
  return params;
}

export const CATALOG_SORT_OPTIONS: ReadonlyArray<{
  id: number;
  label: string;
  defaultAggregation?: number;
}> = [
  { id: 0, label: "Relevance" },
  { id: 1, label: "Most Favorited", defaultAggregation: 5 },
  { id: 2, label: "Bestselling", defaultAggregation: 5 },
  { id: 3, label: "Recently Published" },
  { id: 4, label: "Price: Low → High" },
  { id: 5, label: "Price: High → Low" },
];

export const DEFAULT_CATALOG_PARENTS: ReadonlyArray<CatalogParentCategorySpec> = [
  {
    id: "all",
    label: "All",
    taxonomy: "tZsUsd2BqGViQrJ9Vs3Wah",
    subfilters: [],
  },
  {
    id: "accessories",
    label: "Accessories",
    taxonomy: "wNYJso48d1XnhMyFWT3oX3",
    subfilters: [
      { id: "all-accessories", label: "All Accessories", taxonomy: "wNYJso48d1XnhMyFWT3oX3" },
      { id: "head-acc", label: "Head", taxonomy: "thukPQUFe5EHxRrtsgq43u" },
      { id: "face-acc", label: "Face", taxonomy: "b5rkQhGSfwhfTK177y6ERa" },
      { id: "neck-acc", label: "Neck", taxonomy: "tvckLAbtDAGwF9Y2sph2Ce" },
      { id: "shoulder-acc", label: "Shoulder", taxonomy: "8i1sggNTrxoN799hpRrR1S" },
      { id: "front-acc", label: "Front", taxonomy: "kj535RzJxHTCnXPBLo5KaE" },
      { id: "back-acc", label: "Back", taxonomy: "7yGywzp5JeDsNjhXWJqSw3" },
      { id: "waist-acc", label: "Waist", taxonomy: "6jYQPDtkVwQZcKtvVpyYAN" },
      { id: "gear", label: "Gear", taxonomy: "gUtxkR951g3VPgRkb5ay8u" },
    ],
  },
  {
    id: "clothing",
    label: "Clothing",
    taxonomy: "5G3bZScC9Hxp2D2EUtGSNm",
    subfilters: [
      { id: "all-clothing", label: "All Clothing", taxonomy: "5G3bZScC9Hxp2D2EUtGSNm" },
      {
        id: "all-classic-clothing",
        label: "All Classic Clothing",
        assetTypeIds: [11, 12, 2],
      },
      {
        id: "all-layered-clothing",
        label: "All Layered Clothing",
        assetTypeIds: [64, 65, 66, 67, 68, 69, 72],
        bundleTypeIds: [3],
      },
      { id: "classic-shirts", label: "Classic Shirts", taxonomy: "2a2rf9qyeTd8W5iegK2Prc" },
      { id: "classic-pants", label: "Classic Pants", taxonomy: "49cFNAJWuwiJJVUSADG6DR" },
      { id: "classic-tshirts", label: "Classic T-Shirts", taxonomy: "43H35nJKHzCQM63q3wPaJG" },
      { id: "shirts", label: "Shirts (3D)", taxonomy: "pJ71PxerdfEuarTNRtSZYs" },
      { id: "tshirts", label: "T-Shirts (3D)", taxonomy: "fLRqNzGqjX7MzcqeMro9hc" },
      { id: "sweaters", label: "Sweaters", taxonomy: "31M6WgEMmyq9TTfk3pUUpZ" },
      { id: "jackets", label: "Jackets", taxonomy: "kPZpEVNdProGcqMbj1jDKJ" },
      { id: "pants", label: "Pants (3D)", taxonomy: "1MvRtnnsy2FJWmkErSBxBa" },
      { id: "shorts", label: "Shorts", taxonomy: "etAPg889P243JyjdbZCXhw" },
      { id: "dresses", label: "Dresses & Skirts", taxonomy: "oSSCBSqkQPZu6HataAUAxB" },
      { id: "bodysuits", label: "Bodysuits", taxonomy: "u5jaNLyf2ZhvR95GS37ui5" },
      { id: "shoes", label: "Shoes", taxonomy: "uLRgNoJ1awZkhpVw9WyvKo" },
    ],
  },
  {
    id: "body",
    label: "Body",
    taxonomy: "mwkR3QvDBVzYk4o9RAVVa2",
    subfilters: [
      { id: "all-body", label: "All Body", taxonomy: "mwkR3QvDBVzYk4o9RAVVa2" },
      { id: "full-bodies", label: "Full Bodies", taxonomy: "kfHzJwaNYM8s2CWRqYUhRa" },
      { id: "hair", label: "Hair", taxonomy: "d6a7M7r9MMrpf7z7VxW9ZS" },
      { id: "heads", label: "Heads", taxonomy: "s5NLP7BS9PRLKvUVca4XKg" },
    ],
  },
  {
    id: "makeup",
    label: "Makeup",
    taxonomy: "dBM565GC3YYTdi9UKvr87Z",
    subfilters: [
      { id: "all-makeup", label: "All Makeup", taxonomy: "dBM565GC3YYTdi9UKvr87Z" },
      { id: "eyes", label: "Eyes", taxonomy: "1e7vNivWk2To6BdYJt5RGF" },
      { id: "lips", label: "Lips", taxonomy: "c3PEmGVddwsc6bKqtuR7rC" },
      { id: "face-makeup", label: "Face", taxonomy: "tm9VSS61JdHJGtKvbjKa4D" },
      { id: "eyelashes", label: "Eyelashes", taxonomy: "4zqsNnG4Tp7xZThAEpv2dN" },
      { id: "eyebrows", label: "Eyebrows", taxonomy: "1cMbsG373EMD4ncRqGhtyZ" },
    ],
  },
  {
    id: "animations",
    label: "Animations",
    taxonomy: ANIMATIONS_TAXONOMY,
    subfilters: [
      {
        id: "all-animations",
        label: "All Animations",
        taxonomy: ANIMATIONS_TAXONOMY,
        assetTypeIds: [61],
        bundleTypeIds: [2],
      },
      {
        id: "animationbundles",
        label: "Animation Packs",
        taxonomy: ANIMATION_PACKS_TAXONOMY,
        bundleTypeIds: [2],
      },
      {
        id: "emoteanimations",
        label: "Emotes",
        taxonomy: EMOTES_TAXONOMY,
        assetTypeIds: [61],
      },
      {
        id: MOTION_ASSETS_FILTER_ID,
        label: "Motion Assets",
        assetTypeIds: [...CATALOG_MOTION_ASSET_TYPE_IDS],
      },
    ],
  },
];

export function mergeLiveTaxonomyWithDefaults(
  live: CatalogTaxonomyResponse | null | undefined
): CatalogParentCategorySpec[] {
  if (!live || !Array.isArray(live.categories) || live.categories.length === 0) {
    return [...DEFAULT_CATALOG_PARENTS];
  }

  const defaultsById = new Map(DEFAULT_CATALOG_PARENTS.map((p) => [p.id, p]));
  const result: CatalogParentCategorySpec[] = [];

  for (const raw of live.categories) {
    const rawId = raw.id.toLowerCase();
    const compactId = rawId.replace(/[\s_-]+/g, "");
    if (/^(?:avatar)?backgrounds?$/.test(compactId) || /^backgrounds?$/i.test(raw.label.trim())) {
      continue;
    }
    const id = compactId === "avataranimations" ? "animations" : rawId;
    if (result.some((category) => category.id === id)) continue;
    const fallback = defaultsById.get(id);
    if (!raw.taxonomy) continue;

    if (id === "all") {
      result.push({
        id: "all",
        label: raw.label || "All",
        taxonomy: raw.taxonomy,
        subfilters: [],
      });
      continue;
    }

    const subfilters: CatalogSubFilterSpec[] = [
      {
        id: `all-${id}`,
        label: `All ${raw.label || fallback?.label || id}`,
        taxonomy: raw.taxonomy,
        assetTypeIds: raw.assetTypeIds,
        bundleTypeIds: raw.bundleTypeIds,
      },
    ];

    if (id === "clothing") {
      subfilters.push(
        { id: "all-classic-clothing", label: "All Classic Clothing", assetTypeIds: [11, 12, 2] },
        {
          id: "all-layered-clothing",
          label: "All Layered Clothing",
          assetTypeIds: [64, 65, 66, 67, 68, 69, 72],
          bundleTypeIds: [3],
        }
      );
    }

    const seenTax = new Set<string>([raw.taxonomy]);
    for (const s of raw.subcategories || []) {
      if (!s.taxonomy && !s.assetTypeIds?.length && !s.bundleTypeIds?.length) continue;
      if (s.taxonomy && seenTax.has(s.taxonomy)) continue;
      if (s.taxonomy) seenTax.add(s.taxonomy);
      subfilters.push({
        id: s.id,
        label: s.label,
        taxonomy: s.taxonomy,
        assetTypeIds: s.assetTypeIds,
        bundleTypeIds: s.bundleTypeIds,
      });
    }

    if (id === "animations" && fallback) {
      for (const sub of fallback.subfilters.slice(1)) {
        const alreadyPresent = subfilters.slice(1).some(
          (existing) =>
            existing.id === sub.id ||
            (sub.taxonomy && existing.taxonomy === sub.taxonomy) ||
            (sub.id === "animationbundles" &&
              existing.bundleTypeIds?.includes(2) &&
              !existing.assetTypeIds?.length) ||
            (sub.id === "emoteanimations" &&
              existing.assetTypeIds?.includes(61) &&
              !existing.bundleTypeIds?.length)
        );
        if (!alreadyPresent) subfilters.push(sub);
      }
    }

    if (fallback && subfilters.length <= 1) {
      result.push(fallback);
    } else {
      result.push({
        id,
        label: raw.label || fallback?.label || id,
        taxonomy: raw.taxonomy,
        subfilters,
      });
    }
  }

  if (result.length === 0) return [...DEFAULT_CATALOG_PARENTS];

  if (!result.some((category) => category.id === "animations")) {
    const animations = defaultsById.get("animations");
    if (animations) result.push(animations);
  }

  return result;
}

// ---------------------------------------------------------------------------
// Client-side 5-minute TTL LRU caches (avoids redundant calls & 429s)
// ---------------------------------------------------------------------------

const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
const CLIENT_CACHE_MAX = 60;

interface ClientCacheEntry<T> {
  value: T;
  expiresAt: number;
}

const searchCache = new Map<string, ClientCacheEntry<CatalogSearchResponse>>();
const summaryCache = new Map<string, ClientCacheEntry<CatalogItemSummaryResponse>>();
const recsCache = new Map<string, ClientCacheEntry<CatalogRecommendationResponse>>();

function readTtlMap<T>(map: Map<string, ClientCacheEntry<T>>, key: string): T | null {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return null;
  }
  // LRU bump
  map.delete(key);
  map.set(key, hit);
  return hit.value;
}

function writeTtlMap<T>(map: Map<string, ClientCacheEntry<T>>, key: string, value: T): void {
  if (map.has(key)) map.delete(key);
  while (map.size >= CLIENT_CACHE_MAX) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, { value, expiresAt: Date.now() + CLIENT_CACHE_TTL_MS });
}

export function getCachedCatalogSearch(key: string): CatalogSearchResponse | null {
  return readTtlMap(searchCache, key);
}

export function setCachedCatalogSearch(key: string, value: CatalogSearchResponse): void {
  writeTtlMap(searchCache, key, value);
}

export function getCachedItemSummary(key: string): CatalogItemSummaryResponse | null {
  return readTtlMap(summaryCache, key);
}

export function setCachedItemSummary(key: string, value: CatalogItemSummaryResponse): void {
  writeTtlMap(summaryCache, key, value);
}

export function getCachedRecommendations(key: string): CatalogRecommendationResponse | null {
  return readTtlMap(recsCache, key);
}

export function setCachedRecommendations(key: string, value: CatalogRecommendationResponse): void {
  writeTtlMap(recsCache, key, value);
}

export function formatCatalogPriceLabel(opts: {
  price: number | null;
  isOffSale: boolean | null;
  isLimited?: boolean;
  lowestResalePrice?: number | null;
}): string {
  if (opts.isLimited && typeof opts.lowestResalePrice === "number" && opts.lowestResalePrice > 0) {
    return `R$ ${opts.lowestResalePrice.toLocaleString()}`;
  }
  if (opts.isOffSale) return "Off-Sale";
  if (opts.price === 0) return "Free";
  if (typeof opts.price === "number") return `R$ ${opts.price.toLocaleString()}`;
  return "Unknown";
}
