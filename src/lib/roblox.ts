import crypto from "node:crypto";
import { gunzipSync } from "node:zlib";
import {
  ANIMATION_PACKS_TAXONOMY,
  ANIMATIONS_TAXONOMY,
  CATALOG_MOTION_ASSET_TYPE_IDS,
  EMOTES_TAXONOMY,
  isCatalogAnimationPack,
  MOTION_ASSETS_FILTER_ID,
} from "./catalog-taxonomy";
import type {
  AuthenticatedRobloxUser,
  Avatar3DManifestResponse,
  AvatarDetailsResponse,
  AvatarSize,
  AvatarSpecResponse,
  AvatarUser,
  CachedBundleInfo,
  CatalogBundleAssetItem,
  CatalogItemSummaryResponse,
  CatalogRecommendationResponse,
  CatalogSearchItem,
  CatalogSearchResponse,
  CatalogTaxonomyCategory,
  CatalogTaxonomyResponse,
  CatalogTaxonomySubcategory,
  FriendsMode,
  FriendsPageResponse,
  OutfitAssetEntry,
  OutfitBodyColors,
  OutfitEmoteEntry,
  OutfitItemAdjustment,
  OutfitRecipe,
  OutfitRenderResponse,
  OutfitScales,
  OutfitSummary,
  RobloxOutfitSpecResponse,
  SearchUsersResponse,
  ThumbnailType,
  Vec3,
  WornItem,
} from "./types";

export const SESSION_COOKIE_NAME = "rbx_session";

const CACHE_TTL_MS = 5 * 60 * 1000;
const THUMB_CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_CACHE_ENTRIES = 2000;
const ALLOWED_SIZES = new Set<AvatarSize>(["100x100", "150x150", "352x352", "420x420", "720x720"]);
const BACKGROUND_ASSET_TYPE_ID = 92;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const globalForCache = globalThis as unknown as {
  __robloxCache?: Map<string, CacheEntry<unknown>>;
  __robloxCatalogInflight?: Map<string, Promise<CatalogSearchResponse>>;
};
const cache = globalForCache.__robloxCache ?? new Map<string, CacheEntry<unknown>>();
globalForCache.__robloxCache = cache;
const catalogSearchInflight =
  globalForCache.__robloxCatalogInflight ?? new Map<string, Promise<CatalogSearchResponse>>();
globalForCache.__robloxCatalogInflight = catalogSearchInflight;

export class RobloxApiError extends Error {
  status: number;
  code?: string;
  retryAfterSeconds?: number;

  constructor(message: string, status = 500, code?: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "RobloxApiError";
    this.status = status;
    this.code = code;
    if (typeof retryAfterSeconds === "number" && Number.isFinite(retryAfterSeconds)) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

export function normalizeAvatarSize(size: string | null | undefined, fallback: AvatarSize = "420x420"): AvatarSize {
  if (size && ALLOWED_SIZES.has(size as AvatarSize)) {
    return size as AvatarSize;
  }
  return fallback;
}

export function cleanRobloxCookie(raw: string | null | undefined): string {
  return (raw || "").trim().replace(/^\.ROBLOSECURITY=/i, "");
}

export function getEnvCookie(): string {
  return cleanRobloxCookie(process.env.ROBLOSECURITY);
}

export function resolveRequestCookie(
  httpOnlyCookieValue: string | undefined,
  headerValue?: string | null
): string {
  const fromCookie = cleanRobloxCookie(httpOnlyCookieValue);
  if (fromCookie) return fromCookie;
  const fromHeader = cleanRobloxCookie(headerValue);
  if (fromHeader) return fromHeader;
  return getEnvCookie();
}

interface RobloxAuthUserPayload {
  id?: number;
  name?: string;
  displayName?: string;
}

export async function verifyRobloxSession(cookie: string): Promise<AuthenticatedRobloxUser | null> {
  const cleaned = cleanRobloxCookie(cookie);
  if (!cleaned) return null;

  const digest = crypto.createHash("sha256").update(cleaned).digest("hex").slice(0, 24);
  const cacheKey = `auth-user:${digest}`;
  const cached = getCached<AuthenticatedRobloxUser>(cacheKey);
  if (cached) return cached;

  const res = await robloxFetch<RobloxAuthUserPayload>(
    "https://users.roblox.com/v1/users/authenticated",
    { cookie: cleaned }
  );
  if (!res.ok || !res.data?.id) {
    return null;
  }

  const id = res.data.id;
  const headshotMap = await batchFetchThumbnails([id], {
    type: "AvatarHeadShot",
    size: "150x150",
    maxRetries: 2,
  });

  const user: AuthenticatedRobloxUser = {
    id,
    username: res.data.name || "",
    displayName: res.data.displayName || res.data.name || `User ${id}`,
    avatarUrl: headshotMap.get(id)?.imageUrl || null,
  };

  setCached(cacheKey, user, 60 * 1000);
  return user;
}

function getCached<T>(key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCached<T>(key: string, value: T, ttlMs = CACHE_TTL_MS): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

interface FetchResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  headers?: Headers;
}

async function robloxFetch<T>(
  url: string,
  options: {
    method?: "GET" | "POST";
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
  } = {}
): Promise<FetchResult<T>> {
  const { method = "GET", body = null, cookie = "", headers: extraHeaders, timeoutMs = 12000 } =
    options;
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    ...extraHeaders,
  };
  if (body !== null) {
    headers["Content-Type"] = "application/json";
  }
  if (cookie) {
    headers.Cookie = `.ROBLOSECURITY=${cookie}`;
    headers.Origin = "https://www.roblox.com";
    headers.Referer = "https://www.roblox.com/";
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await res.text();
    let data: T | null = null;
    try {
      data = text ? (JSON.parse(text) as T) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data, headers: res.headers };
  } finally {
    clearTimeout(timer);
  }
}

interface ThumbnailItem {
  requestId?: string | null;
  targetId: number;
  state: string;
  imageUrl?: string | null;
}

function extractAvatarHash(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = url.match(/30DAY-[^-]+-([A-Fa-f0-9]+)-/);
  return match ? match[1].toUpperCase() : null;
}

export function invalidateUserRenderCaches(userIds: number[]): void {
  const sizes: AvatarSize[] = ["100x100", "150x150", "352x352", "420x420", "720x720"];
  const types: ThumbnailType[] = ["Avatar", "AvatarHeadShot"];
  for (const id of userIds) {
    if (!Number.isFinite(id) || id <= 0) continue;
    for (const t of types) {
      for (const s of sizes) {
        cache.delete(`thumb:${t}:${s}:${id}`);
      }
    }
    cache.delete(`avatar-hash:${id}`);
    cache.delete(`avatar-3d:${id}`);
    cache.delete(`avatar-details:${id}`);
  }
}

export async function batchFetchThumbnails(
  userIds: number[],
  options: { type?: ThumbnailType; size?: AvatarSize; maxRetries?: number; forceRefresh?: boolean } = {}
): Promise<Map<number, ThumbnailItem>> {
  const { type = "Avatar", size = "420x420", maxRetries = 4, forceRefresh = false } = options;
  const resultMap = new Map<number, ThumbnailItem>();
  let pendingIds = [...new Set(userIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  if (!pendingIds.length) return resultMap;

  if (forceRefresh) {
    invalidateUserRenderCaches(pendingIds);
  } else {
    const uncached: number[] = [];
    for (const id of pendingIds) {
      const cachedUrl = getCached<string>(`thumb:${type}:${size}:${id}`);
      const latestHash = getCached<string>(`avatar-hash:${id}`);
      const cachedHash = extractAvatarHash(cachedUrl);
      if (cachedUrl && (!latestHash || !cachedHash || cachedHash === latestHash)) {
        resultMap.set(id, { targetId: id, state: "Completed", imageUrl: cachedUrl });
      } else {
        uncached.push(id);
      }
    }
    pendingIds = uncached;
  }

  for (let attempt = 0; attempt <= maxRetries && pendingIds.length > 0; attempt++) {
    if (attempt > 0) {
      await sleep(Math.min(700 * attempt, 2500));
    }
    const batches = chunkArray(pendingIds, 100);
    const responses = await Promise.all(
      batches.map((ids) =>
        robloxFetch<{ data?: ThumbnailItem[] }>("https://thumbnails.roblox.com/v1/batch", {
          method: "POST",
          body: ids.map((id) => ({
            requestId: `${id}:${type}:${size}`,
            type,
            targetId: id,
            format: "webp",
            size,
          })),
        })
      )
    );

    const nextPending: number[] = [];
    for (const resp of responses) {
      if (!resp.ok || !resp.data?.data) continue;
      for (const item of resp.data.data) {
        if (item.state === "Completed" && item.imageUrl) {
          resultMap.set(item.targetId, item);
          const newHash = extractAvatarHash(item.imageUrl);
          const prevHash = getCached<string>(`avatar-hash:${item.targetId}`);
          if (newHash && prevHash && newHash !== prevHash) {
            // Player changed outfit since an earlier resolution was cached — evict stale sizes/3D
            invalidateUserRenderCaches([item.targetId]);
          }
          if (newHash) {
            setCached(`avatar-hash:${item.targetId}`, newHash, 30 * 60 * 1000);
          }
          setCached(`thumb:${type}:${size}:${item.targetId}`, item.imageUrl, THUMB_CACHE_TTL_MS);
        } else if (item.state === "Pending" || item.state === "InReview") {
          nextPending.push(item.targetId);
          resultMap.set(item.targetId, item);
        } else {
          resultMap.set(item.targetId, item);
        }
      }
    }
    pendingIds = nextPending;
  }

  return resultMap;
}

async function batchFetchBundleThumbnails(
  bundleIds: number[],
  size: "150x150" | "420x420" = "150x150"
): Promise<Map<number, string>> {
  const uniqueIds = [...new Set(bundleIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  const map = new Map<number, string>();
  if (!uniqueIds.length) return map;

  const responses = await Promise.all(
    chunkArray(uniqueIds, 100).map((ids) =>
      robloxFetch<{ data?: ThumbnailItem[] }>("https://thumbnails.roblox.com/v1/batch", {
        method: "POST",
        body: ids.map((id) => ({
          requestId: `${id}:BundleThumbnail:${size}`,
          type: "BundleThumbnail",
          targetId: id,
          format: "webp",
          size,
        })),
      })
    )
  );

  for (const resp of responses) {
    if (!resp.ok || !resp.data?.data) continue;
    for (const item of resp.data.data) {
      if (item.imageUrl) map.set(item.targetId, item.imageUrl);
    }
  }
  return map;
}

async function batchFetchAssetThumbnails(assetIds: number[], size = "150x150"): Promise<Map<number, string>> {
  const uniqueIds = [...new Set(assetIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  const map = new Map<number, string>();
  if (!uniqueIds.length) return map;

  const responses = await Promise.all(
    chunkArray(uniqueIds, 100).map((ids) =>
      robloxFetch<{ data?: ThumbnailItem[] }>("https://thumbnails.roblox.com/v1/batch", {
        method: "POST",
        body: ids.map((id) => ({
          requestId: `${id}:Asset:${size}`,
          type: "Asset",
          targetId: id,
          format: "webp",
          size,
        })),
      })
    )
  );

  for (const resp of responses) {
    if (!resp.ok || !resp.data?.data) continue;
    for (const item of resp.data.data) {
      if (item.imageUrl) map.set(item.targetId, item.imageUrl);
    }
  }
  return map;
}

interface ProfileDetail {
  userId: number;
  names?: {
    username?: string;
    displayName?: string;
    combinedName?: string;
  };
  isVerified?: boolean;
  isDeleted?: boolean;
}

async function fetchUserProfilesBatch(userIds: number[]): Promise<Map<number, Partial<AvatarUser>>> {
  const uniqueIds = [...new Set(userIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  const map = new Map<number, Partial<AvatarUser>>();
  const missing: number[] = [];

  for (const id of uniqueIds) {
    const cached = getCached<Partial<AvatarUser>>(`profile-basic-v2:${id}`);
    if (cached) map.set(id, cached);
    else missing.push(id);
  }

  const responses = await Promise.all(
    chunkArray(missing, 100).map((ids) =>
      robloxFetch<{ profileDetails?: ProfileDetail[] }>(
        "https://apis.roblox.com/user-profile-api/v1/user/profiles/get-profiles",
        {
          method: "POST",
          body: {
            userIds: ids,
            fields: [
              "names.combinedName",
              "names.username",
              "names.displayName",
              "isVerified",
              "isDeleted",
            ],
          },
        }
      )
    )
  );

  for (const resp of responses) {
    if (!resp.ok || !resp.data?.profileDetails) continue;
    for (const detail of resp.data.profileDetails) {
      const normalized: Partial<AvatarUser> = {
        id: detail.userId,
        username: detail.names?.username || "",
        displayName: detail.names?.displayName || detail.names?.combinedName || "",
        hasVerifiedBadge: Boolean(detail.isVerified),
        isDeleted: Boolean(detail.isDeleted),
      };
      map.set(detail.userId, normalized);
      setCached(`profile-basic-v2:${detail.userId}`, normalized);
    }
  }

  return map;
}

interface RobloxUserPayload {
  id: number;
  name: string;
  displayName: string;
  description?: string;
  created?: string;
  isBanned?: boolean;
  hasVerifiedBadge?: boolean;
  errors?: Array<{ message?: string }>;
}

interface OmniSearchUserItem {
  contentId?: number;
  username?: string;
  displayName?: string;
  hasVerifiedBadge?: boolean;
}

interface OmniSearchResponse {
  searchResults?: Array<{
    contentGroupType?: string;
    contents?: OmniSearchUserItem[];
  }>;
  errors?: Array<{ message?: string }>;
}

interface UsernameLookupResponse {
  data?: Array<{
    requestedUsername?: string;
    hasVerifiedBadge?: boolean;
    id: number;
    name: string;
    displayName: string;
  }>;
}

export async function searchUsers(
  query: string,
  size: AvatarSize,
  cookie = ""
): Promise<SearchUsersResponse> {
  const q = query.trim();
  if (!q) {
    throw new RobloxApiError("Missing search query 'q'", 400);
  }

  const thumbType: ThumbnailType = size === "150x150" ? "AvatarHeadShot" : "Avatar";
  const rosterCacheKey = `search-roster-v2:${q.toLowerCase()}`;
  const cachedRoster = getCached<
    Array<{
      id: number;
      username: string;
      displayName: string;
      hasVerifiedBadge: boolean;
      description?: string;
      created?: string | null;
      friendsCount?: number | null;
    }>
  >(rosterCacheKey);

  if (cachedRoster) {
    const thumbMap = await batchFetchThumbnails(
      cachedRoster.map((u) => u.id),
      { type: thumbType, size }
    );
    return {
      users: cachedRoster.map((u) => {
        const thumb = thumbMap.get(u.id);
        return {
          ...u,
          avatarUrl: thumb?.imageUrl || null,
          avatarState: thumb?.state || "Unavailable",
        };
      }),
    };
  }

  const urlMatch = q.match(/roblox\.com\/users\/(\d+)/i);
  const directId = urlMatch ? urlMatch[1] : /^\d+$/.test(q) ? q : null;

  if (directId) {
    const numericId = Number(directId);
    const [userRes, countRes, thumbMap] = await Promise.all([
      robloxFetch<RobloxUserPayload>(`https://users.roblox.com/v1/users/${directId}`),
      robloxFetch<{ count?: number }>(`https://friends.roblox.com/v1/users/${directId}/friends/count`),
      batchFetchThumbnails([numericId], { type: thumbType, size }),
    ]);

    if (!userRes.ok || !userRes.data) {
      throw new RobloxApiError(
        userRes.data?.errors?.[0]?.message || `User ${directId} not found`,
        userRes.status || 404
      );
    }

    const u = userRes.data;
    const rosterEntry = {
      id: u.id,
      username: u.name,
      displayName: u.displayName,
      hasVerifiedBadge: Boolean(u.hasVerifiedBadge),
      description: u.description || "",
      created: u.created || null,
      friendsCount: countRes.ok ? (countRes.data?.count ?? null) : null,
    };
    setCached(rosterCacheKey, [rosterEntry]);
    const thumb = thumbMap.get(u.id);
    return {
      users: [
        {
          ...rosterEntry,
          avatarUrl: thumb?.imageUrl || null,
          avatarState: thumb?.state || "Unavailable",
        },
      ],
    };
  }

  const cleanKeyword = q.replace(/^@+/, "").trim();
  if (!cleanKeyword) {
    throw new RobloxApiError("Missing search query 'q'", 400);
  }

  const canExactLookup = /^[A-Za-z0-9_]{3,20}$/.test(cleanKeyword);
  const sessionId = crypto.randomUUID();
  const omniUrl = `https://apis.roblox.com/search-api/omni-search?searchQuery=${encodeURIComponent(
    cleanKeyword
  )}&sessionId=${encodeURIComponent(sessionId)}&pageType=all&verticalType=user`;

  const [omniRes, exactRes] = await Promise.all([
    robloxFetch<OmniSearchResponse>(omniUrl, { cookie }),
    canExactLookup
      ? robloxFetch<UsernameLookupResponse>("https://users.roblox.com/v1/usernames/users", {
          method: "POST",
          body: { usernames: [cleanKeyword], excludeBannedUsers: false },
        })
      : Promise.resolve<FetchResult<UsernameLookupResponse>>({ ok: false, status: 0, data: null }),
  ]);

  const merged: Array<{
    id: number;
    username: string;
    displayName: string;
    hasVerifiedBadge: boolean;
  }> = [];
  const seen = new Set<number>();

  const pushCandidate = (u: {
    id: number;
    username: string;
    displayName: string;
    hasVerifiedBadge: boolean;
  }) => {
    if (!Number.isFinite(u.id) || u.id <= 0 || seen.has(u.id)) return;
    seen.add(u.id);
    merged.push(u);
  };

  if (exactRes.ok && Array.isArray(exactRes.data?.data)) {
    for (const u of exactRes.data.data) {
      pushCandidate({
        id: u.id,
        username: u.name || "",
        displayName: u.displayName || u.name || `User ${u.id}`,
        hasVerifiedBadge: Boolean(u.hasVerifiedBadge),
      });
    }
  }

  let searchSucceeded = false;
  let lastErrorStatus = 502;
  let lastErrorMessage = "";

  if (omniRes.ok && omniRes.data) {
    searchSucceeded = true;
    const userGroup = (omniRes.data.searchResults || []).find(
      (g) => g.contentGroupType === "User"
    );
    for (const item of userGroup?.contents || []) {
      const id = Number(item.contentId);
      if (!Number.isFinite(id) || id <= 0) continue;
      pushCandidate({
        id,
        username: item.username || "",
        displayName: item.displayName || item.username || `User ${id}`,
        hasVerifiedBadge: Boolean(item.hasVerifiedBadge),
      });
    }
  } else {
    lastErrorStatus = omniRes.status || 502;
    lastErrorMessage = omniRes.data?.errors?.[0]?.message || "";

    // Fallback to legacy users search endpoint (forwarding auth cookie when present)
    const legacyRes = await robloxFetch<{
      data?: RobloxUserPayload[];
      errors?: Array<{ message?: string }>;
    }>(
      `https://users.roblox.com/v1/users/search?keyword=${encodeURIComponent(cleanKeyword)}&limit=25`,
      { cookie }
    );
    if (legacyRes.ok && legacyRes.data) {
      searchSucceeded = true;
      for (const u of legacyRes.data.data || []) {
        pushCandidate({
          id: u.id,
          username: u.name || "",
          displayName: u.displayName || u.name || `User ${u.id}`,
          hasVerifiedBadge: Boolean(u.hasVerifiedBadge),
        });
      }
    } else {
      lastErrorStatus = legacyRes.status || lastErrorStatus;
      lastErrorMessage = legacyRes.data?.errors?.[0]?.message || lastErrorMessage;
    }
  }

  if (!searchSucceeded && merged.length === 0) {
    throw new RobloxApiError(
      lastErrorMessage ||
        (lastErrorStatus === 429
          ? "Roblox rate-limited user search. Try signing in or waiting a moment."
          : `Roblox user search failed (HTTP ${lastErrorStatus})`),
      lastErrorStatus
    );
  }

  const topUsers = merged.slice(0, 25);
  setCached(rosterCacheKey, topUsers);
  const thumbMap = await batchFetchThumbnails(
    topUsers.map((u) => u.id),
    { type: thumbType, size }
  );

  return {
    users: topUsers.map((u) => {
      const thumb = thumbMap.get(u.id);
      return {
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        hasVerifiedBadge: u.hasVerifiedBadge,
        avatarUrl: thumb?.imageUrl || null,
        avatarState: thumb?.state || "Unavailable",
      };
    }),
  };
}

export async function getUserSummary(userId: number, size: AvatarSize): Promise<AvatarUser> {
  const cacheKey = `user-summary:${size}:${userId}`;
  const cached = getCached<AvatarUser>(cacheKey);
  if (cached) return cached;

  const [userRes, countRes, thumbMap] = await Promise.all([
    robloxFetch<RobloxUserPayload>(`https://users.roblox.com/v1/users/${userId}`),
    robloxFetch<{ count?: number }>(`https://friends.roblox.com/v1/users/${userId}/friends/count`),
    batchFetchThumbnails([userId], { type: "Avatar", size }),
  ]);

  if (!userRes.ok || !userRes.data) {
    throw new RobloxApiError(
      userRes.data?.errors?.[0]?.message || "User not found",
      userRes.status || 404
    );
  }

  const u = userRes.data;
  const thumb = thumbMap.get(u.id);
  const payload: AvatarUser = {
    id: u.id,
    username: u.name,
    displayName: u.displayName,
    description: u.description || "",
    created: u.created || null,
    hasVerifiedBadge: Boolean(u.hasVerifiedBadge),
    friendsCount: countRes.ok ? (countRes.data?.count ?? null) : null,
    avatarUrl: thumb?.imageUrl || null,
    avatarState: thumb?.state || "Unavailable",
  };
  setCached(cacheKey, payload);
  return payload;
}

interface FriendsFindResponse {
  PageItems?: Array<{ id: number }>;
  PreviousCursor?: string | null;
  NextCursor?: string | null;
  errors?: Array<{ message?: string }>;
}

interface FriendsAllResponse {
  data?: Array<{
    id: number;
    name?: string;
    displayName?: string;
    hasVerifiedBadge?: boolean;
    isDeleted?: boolean;
  }>;
  errors?: Array<{ message?: string }>;
}

export async function getUserFriends(params: {
  userId: number;
  cookie: string;
  cursor?: string;
  limit?: number;
  mode?: FriendsMode;
  size?: AvatarSize;
  type?: ThumbnailType;
}): Promise<FriendsPageResponse> {
  const {
    userId,
    cookie,
    cursor = "",
    limit = 50,
    mode = "paged",
    size = "420x420",
    type = "Avatar",
  } = params;

  if (!cookie) {
    throw new RobloxApiError(
      "Connect your Roblox account in the top bar to browse friend lists.",
      401,
      "MISSING_COOKIE"
    );
  }

  const clampedLimit = Math.min(Math.max(limit, 1), 100);
  const rosterCacheKey = `friends-roster-v2:${mode}:${userId}:${clampedLimit}:${cursor}`;
  const cachedRoster = getCached<{
    rawIds: number[];
    prevCursor: string | null;
    nextCursor: string | null;
    profiles: Array<[number, Partial<AvatarUser>]>;
  }>(rosterCacheKey);

  if (cachedRoster) {
    const profileMap = new Map(cachedRoster.profiles);
    const thumbMap = await batchFetchThumbnails(cachedRoster.rawIds, { type, size });
    const friends: AvatarUser[] = cachedRoster.rawIds.map((id) => {
      const profile = profileMap.get(id) || {};
      const thumb = thumbMap.get(id);
      return {
        id,
        username: profile.username || "",
        displayName: profile.displayName || profile.username || `User ${id}`,
        hasVerifiedBadge: Boolean(profile.hasVerifiedBadge),
        isDeleted: Boolean(profile.isDeleted),
        avatarUrl: thumb?.imageUrl || null,
        avatarState: thumb?.state || "Unavailable",
      };
    });
    return {
      userId,
      mode,
      totalReturned: friends.length,
      prevCursor: cachedRoster.prevCursor,
      nextCursor: cachedRoster.nextCursor,
      friends,
      fromCache: true,
    };
  }

  let rawIds: number[] = [];
  let prevCursor: string | null = null;
  let nextCursor: string | null = null;
  const inlineProfiles = new Map<number, Partial<AvatarUser>>();

  if (mode === "all") {
    const friendsRes = await robloxFetch<FriendsAllResponse>(
      `https://friends.roblox.com/v1/users/${userId}/friends`,
      { cookie }
    );
    if (!friendsRes.ok || !friendsRes.data) {
      throw new RobloxApiError(
        friendsRes.data?.errors?.[0]?.message || `friends.roblox.com returned HTTP ${friendsRes.status}`,
        friendsRes.status || 502
      );
    }
    const items = friendsRes.data.data || [];
    rawIds = items.map((f) => f.id);
    for (const f of items) {
      if (f.name || f.displayName || f.isDeleted) {
        inlineProfiles.set(f.id, {
          id: f.id,
          username: f.name || "",
          displayName: f.displayName || f.name || "",
          hasVerifiedBadge: Boolean(f.hasVerifiedBadge),
          isDeleted: Boolean(f.isDeleted),
        });
      }
    }
  } else {
    const url = new URL(`https://friends.roblox.com/v1/users/${userId}/friends/find`);
    url.searchParams.set("limit", String(clampedLimit));
    if (cursor) url.searchParams.set("cursor", cursor);

    const friendsRes = await robloxFetch<FriendsFindResponse>(url.toString(), { cookie });
    if (!friendsRes.ok || !friendsRes.data) {
      throw new RobloxApiError(
        friendsRes.data?.errors?.[0]?.message || `friends.roblox.com returned HTTP ${friendsRes.status}`,
        friendsRes.status || 502
      );
    }
    rawIds = (friendsRes.data.PageItems || []).map((f) => f.id);
    prevCursor = friendsRes.data.PreviousCursor || null;
    nextCursor = friendsRes.data.NextCursor || null;
  }

  // Filter out invalid/deleted placeholders (e.g., Roblox returns id: -1 for deleted accounts) and duplicates
  rawIds = [...new Set(rawIds.filter((id) => Number.isFinite(id) && id > 0))];

  const missingProfileIds = rawIds.filter((id) => !inlineProfiles.has(id));
  const [fetchedProfiles, thumbMap] = await Promise.all([
    fetchUserProfilesBatch(missingProfileIds),
    batchFetchThumbnails(rawIds, { type, size }),
  ]);

  const combinedProfiles: Array<[number, Partial<AvatarUser>]> = [];
  const friends: AvatarUser[] = rawIds.map((id) => {
    const profile = inlineProfiles.get(id) || fetchedProfiles.get(id) || {};
    combinedProfiles.push([id, profile]);
    const thumb = thumbMap.get(id);
    return {
      id,
      username: profile.username || "",
      displayName: profile.displayName || profile.username || `User ${id}`,
      hasVerifiedBadge: Boolean(profile.hasVerifiedBadge),
      isDeleted: Boolean(profile.isDeleted),
      avatarUrl: thumb?.imageUrl || null,
      avatarState: thumb?.state || "Unavailable",
    };
  });

  setCached(rosterCacheKey, {
    rawIds,
    prevCursor,
    nextCursor,
    profiles: combinedProfiles,
  });

  return {
    userId,
    mode,
    totalReturned: friends.length,
    prevCursor,
    nextCursor,
    friends,
    fromCache: false,
  };
}

interface AvatarApiPayload {
  playerAvatarType?: string;
  assets?: Array<{
    id: number;
    name: string;
    assetType?: { id?: number; name?: string };
  }>;
}

const NON_WEARABLE_ANIMATION_TYPE_IDS = new Set([
  24, // Animation
  48, // ClimbAnimation
  49, // DeathAnimation
  50, // FallAnimation
  51, // IdleAnimation
  52, // JumpAnimation
  53, // RunAnimation
  54, // SwimAnimation
  55, // WalkAnimation
  56, // PoseAnimation
  61, // EmoteAnimation
  78, // MoodAnimation
]);

function isNonWearableAnimationAsset(assetType?: { id?: number; name?: string }): boolean {
  if (!assetType) return false;
  if (typeof assetType.id === "number" && NON_WEARABLE_ANIMATION_TYPE_IDS.has(assetType.id)) {
    return true;
  }
  const name = assetType.name?.trim() || "";
  return name === "Animation" || /Animation$/i.test(name);
}

interface CatalogItemDetail {
  id: number;
  name?: string;
  creatorName?: string;
  price?: number;
  isOffSale?: boolean;
}

export async function getAvatarDetails(userId: number): Promise<AvatarDetailsResponse> {
  const cacheKey = `avatar-details:${userId}`;
  const cached = getCached<AvatarDetailsResponse>(cacheKey);
  if (cached) return cached;

  const [userRes, avatarRes, outfitsRes, thumbMap] = await Promise.all([
    robloxFetch<RobloxUserPayload>(`https://users.roblox.com/v1/users/${userId}`),
    robloxFetch<AvatarApiPayload>(`https://avatar.roblox.com/v1/users/${userId}/avatar`),
    robloxFetch<{ data?: OutfitSummary[] }>(`https://avatar.roblox.com/v1/users/${userId}/outfits?itemsPerPage=25`),
    batchFetchThumbnails([userId], { type: "Avatar", size: "720x720" }),
  ]);

  if (!userRes.ok || !userRes.data) {
    throw new RobloxApiError("User not found", userRes.status || 404);
  }

  const rawAssets = avatarRes.ok && avatarRes.data?.assets ? avatarRes.data.assets : [];
  const assets = rawAssets.filter((a) => !isNonWearableAnimationAsset(a.assetType));
  const assetIds = assets.map((a) => a.id).filter((id) => Number.isFinite(id) && id > 0);

  const [catalogRes, assetThumbs] = await Promise.all([
    assetIds.length
      ? robloxFetch<{ data?: CatalogItemDetail[] }>("https://catalog.roblox.com/v1/catalog/items/details", {
          method: "POST",
          body: { items: assetIds.map((id) => ({ itemType: "Asset", id })) },
        })
      : Promise.resolve({ ok: true, status: 200, data: { data: [] } }),
    batchFetchAssetThumbnails(assetIds, "150x150"),
  ]);

  const catalogMap = new Map<number, CatalogItemDetail>();
  if (catalogRes.ok && catalogRes.data?.data) {
    for (const item of catalogRes.data.data) {
      catalogMap.set(item.id, item);
    }
  }

  // Fallback to zero-auth economy endpoint when catalog/items/details returns 403 without CSRF
  const missingIds = assetIds.filter((id) => !catalogMap.has(id)).slice(0, 25);
  const econMap = new Map<number, Awaited<ReturnType<typeof fetchEconomyAssetSummary>>>();
  if (missingIds.length > 0) {
    const econResults = await Promise.all(
      missingIds.map(async (id) => [id, await fetchEconomyAssetSummary(id)] as const)
    );
    for (const [id, info] of econResults) {
      if (info) econMap.set(id, info);
    }
  }

  const resolvedItems = assets.map((a) => {
    const cat = catalogMap.get(a.id);
    const econ = econMap.get(a.id);
    const assetType =
      a.assetType?.name ||
      (a.assetType?.id ? ASSET_TYPE_ID_NAMES[a.assetType.id] : undefined) ||
      econ?.assetType ||
      "Asset";
    const price = cat ? (cat.price ?? null) : (econ?.price ?? null);
    const isOffSale = cat ? (cat.isOffSale ?? null) : (econ?.isOffSale ?? null);
    return {
      id: a.id,
      name: cat?.name || econ?.name || a.name,
      assetType,
      creatorName: cat?.creatorName ?? econ?.creatorName ?? null,
      price,
      isOffSale,
      thumbnailUrl: assetThumbs.get(a.id) || null,
      catalogUrl: `https://www.roblox.com/catalog/${a.id}`,
    };
  });

  const bundleMissingIds = resolvedItems
    .filter((i) => i.isOffSale === true || i.price == null)
    .map((i) => i.id);
  const bundleMap = await batchResolveAssetBundles(bundleMissingIds);

  const wornItems: WornItem[] = resolvedItems.map((item) => {
    const bundle = bundleMap.get(item.id);
    return bundle !== undefined ? { ...item, bundle } : item;
  });

  const payload: AvatarDetailsResponse = {
    user: {
      id: userRes.data.id,
      username: userRes.data.name,
      displayName: userRes.data.displayName,
      description: userRes.data.description || "",
      hasVerifiedBadge: Boolean(userRes.data.hasVerifiedBadge),
      avatarUrl: thumbMap.get(userRes.data.id)?.imageUrl || null,
    },
    playerAvatarType: avatarRes.ok ? avatarRes.data?.playerAvatarType || null : null,
    wornItems,
    outfits: outfitsRes.ok ? outfitsRes.data?.data || [] : [],
  };

  setCached(cacheKey, payload);
  return payload;
}

const ALLOWED_CDN_HOST_RE = /^(?:[a-z0-9-]+\.rbxcdn\.com|mats-thumbnails\.roblox\.com)$/i;

export function isAllowedRobloxCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && ALLOWED_CDN_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Resolves a Roblox 3D asset hash to its t0..t7.rbxcdn.com CDN URL
 * (matches the XOR-mod-8 resolver observed in Roblox's Thumbnails3d.js).
 */
export function resolveRobloxCdnHash(hashOrUrl: string): string {
  const trimmed = hashOrUrl.trim();
  if (trimmed.startsWith("https://") || trimmed.startsWith("/")) return trimmed;
  let hash = 31;
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i);
  }
  return `https://t${hash % 8}.rbxcdn.com/${trimmed}`;
}

function toCdnProxyUrl(hashOrUrl: string): string {
  const resolved = resolveRobloxCdnHash(hashOrUrl);
  if (resolved.startsWith("/")) return resolved;
  return `/api/roblox-cdn?url=${encodeURIComponent(resolved)}`;
}

// Texture keys actively consumed by Roblox's Thumbnails3d.js MaterialCreator (sh)
const MTL_TEXTURE_KEYS = new Set([
  "map_kd",
  "map_ks",
  "map_ns",
  "map_ke",
  "norm",
  "map_bump",
  "bump",
]);
// Unused legacy/duplicate keys ignored by Roblox's MaterialCreator (sh)
const MTL_IGNORED_KEYS = new Set(["ka", "ks", "ns", "map_ka", "map_d"]);

function rewriteMtlTextureDirective(directive: string, rest: string): string {
  const tokens = rest.split(/\s+/);
  const optionTokens: string[] = [];
  const urlTokens: string[] = [];

  for (let i = 0; i < tokens.length; ) {
    const tok = tokens[i];
    if (tok === "-bm" && i + 1 < tokens.length) {
      optionTokens.push(tokens[i], tokens[i + 1]);
      i += 2;
    } else if ((tok === "-s" || tok === "-o") && i + 3 < tokens.length) {
      optionTokens.push(tokens[i], tokens[i + 1], tokens[i + 2], tokens[i + 3]);
      i += 4;
    } else {
      urlTokens.push(tok);
      i += 1;
    }
  }

  const rawAsset = urlTokens.join(" ").trim();
  if (!rawAsset) return `${directive} ${rest}`;

  const proxied = toCdnProxyUrl(rawAsset);
  return optionTokens.length > 0
    ? `${directive} ${optionTokens.join(" ")} ${proxied}`
    : `${directive} ${proxied}`;
}

function rewriteMtlForProxy(mtlRaw: string): { mtlText: string; doubleSidedMaterials: string[] } {
  const doubleSidedMaterials: string[] = [];
  let currentMaterial = "";
  const outLines: string[] = [];

  for (const rawLine of mtlRaw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      outLines.push(rawLine);
      continue;
    }

    const spaceIdx = trimmed.search(/\s/);
    const directive = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
    const key = directive.toLowerCase();
    const rest = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx).trim();

    if (key === "newmtl") {
      currentMaterial = rest;
      outLines.push(rawLine);
      continue;
    }

    if (key === "rbx_doublesided") {
      if (rest === "1" && currentMaterial) {
        doubleSidedMaterials.push(currentMaterial);
      }
      outLines.push(rawLine);
      continue;
    }

    if (MTL_IGNORED_KEYS.has(key)) {
      continue;
    }

    if (MTL_TEXTURE_KEYS.has(key) && rest) {
      outLines.push(rewriteMtlTextureDirective(directive, rest));
      continue;
    }

    // Preserve Kd, Ke, d, Tr, rbx_alphamode, rbx_color, etc. verbatim
    outLines.push(rawLine);
  }

  return { mtlText: outLines.join("\n"), doubleSidedMaterials };
}

interface Roblox3DApiResponse {
  targetId?: number;
  state?: string;
  imageUrl?: string | null;
  version?: string;
  errors?: Array<{ code?: number; message?: string }>;
}

interface Roblox3DManifestJson {
  camera?: {
    position?: Vec3;
    direction?: Vec3;
    fov?: number;
  };
  aabb?: {
    min?: Vec3;
    max?: Vec3;
  };
  obj?: string;
  mtl?: string;
}

export async function getAvatar3D(userId: number, cookie: string): Promise<Avatar3DManifestResponse> {
  if (!cookie) {
    throw new RobloxApiError(
      "Connect your Roblox account in the top bar to enable interactive 3D avatars.",
      401,
      "MISSING_COOKIE"
    );
  }

  const cacheKey = `avatar-3d:${userId}`;
  const cached = getCached<Avatar3DManifestResponse>(cacheKey);
  if (cached) return cached;

  let imageUrl: string | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt > 0) {
      await sleep(Math.min(800 * attempt, 2500));
    }
    const res = await robloxFetch<Roblox3DApiResponse>(
      `https://thumbnails.roblox.com/v1/users/avatar-3d?userId=${userId}`,
      { cookie }
    );
    if (!res.ok || !res.data) {
      const msg = res.data?.errors?.[0]?.message || `3D thumbnail API returned HTTP ${res.status}`;
      throw new RobloxApiError(msg, res.status || 502);
    }
    if (res.data.state === "Completed" && res.data.imageUrl) {
      imageUrl = res.data.imageUrl;
      break;
    }
    if (res.data.state !== "Pending" && res.data.state !== "InReview") {
      throw new RobloxApiError(`3D avatar unavailable (${res.data.state || "Error"})`, 502);
    }
  }

  if (!imageUrl || !isAllowedRobloxCdnUrl(imageUrl)) {
    throw new RobloxApiError("3D avatar timed out while generating on Roblox", 504);
  }

  const manifestRes = await robloxFetch<Roblox3DManifestJson>(imageUrl);
  if (!manifestRes.ok || !manifestRes.data?.obj) {
    throw new RobloxApiError("Failed to load 3D avatar manifest", 502);
  }

  const m = manifestRes.data;
  const objUrl = toCdnProxyUrl(m.obj!);

  let mtlText: string | null = null;
  let doubleSidedMaterials: string[] = [];

  if (m.mtl && m.mtl.trim()) {
    const mtlCdnUrl = resolveRobloxCdnHash(m.mtl);
    if (isAllowedRobloxCdnUrl(mtlCdnUrl)) {
      const mtlFetch = await fetch(mtlCdnUrl, {
        headers: { "User-Agent": "Mozilla/5.0" },
        cache: "no-store",
      });
      if (mtlFetch.ok) {
        const rawMtl = await mtlFetch.text();
        const rewritten = rewriteMtlForProxy(rawMtl);
        mtlText = rewritten.mtlText;
        doubleSidedMaterials = rewritten.doubleSidedMaterials;
      }
    }
  }

  const payload: Avatar3DManifestResponse = {
    userId,
    camera: {
      position: m.camera?.position || { x: 0, y: 2.5, z: -6 },
      direction: m.camera?.direction || { x: 0, y: 0, z: -1 },
      fov: m.camera?.fov ?? 70,
    },
    aabb: {
      min: m.aabb?.min || { x: -2, y: 0, z: -2 },
      max: m.aabb?.max || { x: 2, y: 5, z: 2 },
    },
    objUrl,
    mtlText,
    doubleSidedMaterials,
  };

  setCached(cacheKey, payload, 15 * 60 * 1000);
  return payload;
}


// ---------------------------------------------------------------------------
// Read-Only Avatar Spec, Roblox Outfit Details & Catalog Asset Metadata
// ---------------------------------------------------------------------------

const ASSET_TYPE_ID_NAMES: Record<number, string> = {
  2: "TShirt",
  8: "Hat",
  11: "Shirt",
  12: "Pants",
  17: "Head",
  18: "Face",
  19: "Gear",
  24: "Animation",
  27: "Torso",
  28: "RightArm",
  29: "LeftArm",
  30: "LeftLeg",
  31: "RightLeg",
  41: "HairAccessory",
  42: "FaceAccessory",
  43: "NeckAccessory",
  44: "ShoulderAccessory",
  45: "FrontAccessory",
  46: "BackAccessory",
  47: "WaistAccessory",
  48: "ClimbAnimation",
  49: "DeathAnimation",
  50: "FallAnimation",
  51: "IdleAnimation",
  52: "JumpAnimation",
  53: "RunAnimation",
  54: "SwimAnimation",
  55: "WalkAnimation",
  56: "PoseAnimation",
  61: "EmoteAnimation",
  64: "TShirtAccessory",
  65: "ShirtAccessory",
  66: "PantsAccessory",
  67: "JacketAccessory",
  68: "SweaterAccessory",
  69: "ShortsAccessory",
  70: "LeftShoeAccessory",
  71: "RightShoeAccessory",
  72: "DressSkirtAccessory",
  76: "EyebrowAccessory",
  77: "EyelashAccessory",
  78: "MoodAnimation",
  79: "DynamicHead",
  88: "FaceMakeup",
  89: "LipMakeup",
  90: "EyeMakeup",
};

const DEFAULT_BODY_COLORS: OutfitBodyColors = {
  head: "#A3A2A5",
  torso: "#A3A2A5",
  leftArm: "#A3A2A5",
  rightArm: "#A3A2A5",
  leftLeg: "#A3A2A5",
  rightLeg: "#A3A2A5",
};

const DEFAULT_SCALES: OutfitScales = {
  height: 1,
  width: 1,
  head: 1,
  depth: 1,
  proportion: 0,
  bodyType: 0,
};

function normalizeHexColor(raw: string | undefined, fallback = "#A3A2A5"): string {
  if (!raw) return fallback;
  const cleaned = raw.trim().replace(/^#+/, "");
  if (/^[0-9A-Fa-f]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return fallback;
}

interface RobloxV2AssetPayload {
  id: number;
  name?: string;
  assetType?: { id?: number; name?: string };
  meta?: {
    order?: number;
    puffiness?: number;
    version?: number;
    position?: { X?: number; Y?: number; Z?: number; x?: number; y?: number; z?: number };
    rotation?: { X?: number; Y?: number; Z?: number; x?: number; y?: number; z?: number };
    scale?: { X?: number; Y?: number; Z?: number; x?: number; y?: number; z?: number };
  };
}

interface RobloxAvatarV2Payload {
  playerAvatarType?: string;
  scales?: Partial<OutfitScales>;
  bodyColor3s?: {
    headColor3?: string;
    torsoColor3?: string;
    leftArmColor3?: string;
    rightArmColor3?: string;
    leftLegColor3?: string;
    rightLegColor3?: string;
  };
  assets?: RobloxV2AssetPayload[];
  emotes?: Array<{
    assetId?: number;
    assetName?: string;
    position?: number;
  }>;
  defaultShirtApplied?: boolean;
  defaultPantsApplied?: boolean;
}

interface EconomyAssetDetailPayload {
  AssetId?: number;
  Name?: string;
  Description?: string | null;
  AssetTypeId?: number;
  Created?: string | null;
  Updated?: string | null;
  Creator?: {
    Id?: number;
    Name?: string;
    CreatorType?: "User" | "Group" | string;
    CreatorTargetId?: number;
    HasVerifiedBadge?: boolean;
  };
  PriceInRobux?: number | null;
  IsForSale?: boolean;
  IsLimited?: boolean;
  IsLimitedUnique?: boolean;
  CollectiblesItemDetails?: {
    CollectibleLowestResalePrice?: number | null;
    IsForSale?: boolean;
  } | null;
}

export interface CatalogBatchItemEntry {
  id: number;
  itemType?: "Asset" | "Bundle" | string;
  assetType?: number;
  bundleType?: number;
  name?: string;
  description?: string | null;
  creatorName?: string;
  creatorType?: "User" | "Group" | string;
  creatorTargetId?: number;
  creatorHasVerifiedBadge?: boolean;
  price?: number | null;
  lowestPrice?: number | null;
  lowestResalePrice?: number | null;
  priceStatus?: string;
  isOffSale?: boolean;
  favoriteCount?: number | null;
  itemRestrictions?: string[];
  bundledItems?: Array<{
    id?: number;
    name?: string;
    type?: string;
    assetType?: number;
  }>;
}

export async function postCatalogItemsDetailsBatch(
  items: Array<{ id: number; itemType: "Asset" | "Bundle" }>,
  cookie?: string
): Promise<Map<string, CatalogBatchItemEntry>> {
  const result = new Map<string, CatalogBatchItemEntry>();
  if (items.length === 0) return result;

  const uniqueMap = new Map<string, { id: number; itemType: "Asset" | "Bundle" }>();
  for (const it of items) {
    if (!Number.isInteger(it.id) || it.id <= 0) continue;
    const t = it.itemType === "Bundle" ? "Bundle" : "Asset";
    uniqueMap.set(`${t}:${it.id}`, { id: it.id, itemType: t });
  }
  const uniqueList = [...uniqueMap.values()];

  for (const batch of chunkArray(uniqueList, 100)) {
    let res = await robloxFetch<{ data?: CatalogBatchItemEntry[] }>(
      "https://catalog.roblox.com/v1/catalog/items/details",
      {
        method: "POST",
        body: { items: batch },
        cookie,
      }
    );

    if (res.status === 403) {
      const csrf = res.headers?.get("x-csrf-token");
      if (csrf) {
        res = await robloxFetch<{ data?: CatalogBatchItemEntry[] }>(
          "https://catalog.roblox.com/v1/catalog/items/details",
          {
            method: "POST",
            body: { items: batch },
            cookie,
            headers: { "x-csrf-token": csrf },
          }
        );
      }
    }

    if (res.ok && Array.isArray(res.data?.data)) {
      for (const entry of res.data.data) {
        if (typeof entry?.id !== "number") continue;
        const kind = entry.itemType === "Bundle" ? "Bundle" : "Asset";
        result.set(`${kind}:${entry.id}`, entry);
      }
    }
  }

  return result;
}

function normalizeVec3(
  raw?: { X?: number; Y?: number; Z?: number; x?: number; y?: number; z?: number }
): Vec3 | undefined {
  if (!raw) return undefined;
  const x = raw.x ?? raw.X;
  const y = raw.y ?? raw.Y;
  const z = raw.z ?? raw.Z;
  if (typeof x === "number" && typeof y === "number" && typeof z === "number") {
    return { x, y, z };
  }
  return undefined;
}

function extractAssetMeta(raw?: RobloxV2AssetPayload["meta"]): OutfitItemAdjustment | undefined {
  if (!raw) return undefined;
  const position = normalizeVec3(raw.position);
  const rotation = normalizeVec3(raw.rotation);
  const scale = normalizeVec3(raw.scale);
  const order = typeof raw.order === "number" && Number.isFinite(raw.order) ? raw.order : undefined;
  const puffiness =
    typeof raw.puffiness === "number" && Number.isFinite(raw.puffiness)
      ? raw.puffiness
      : undefined;
  const version =
    typeof raw.version === "number" && Number.isFinite(raw.version) ? raw.version : undefined;
  if (
    !position &&
    !rotation &&
    !scale &&
    order === undefined &&
    puffiness === undefined &&
    version === undefined
  ) {
    return undefined;
  }
  return {
    ...(position ? { position } : {}),
    ...(rotation ? { rotation } : {}),
    ...(scale ? { scale } : {}),
    ...(order !== undefined ? { order } : {}),
    ...(puffiness !== undefined ? { puffiness } : {}),
    ...(version !== undefined ? { version } : {}),
  };
}

interface EconomyAssetSummary {
  name: string | null;
  description: string | null;
  assetType: string | null;
  assetTypeId: number | null;
  creatorName: string | null;
  creatorType: "User" | "Group" | null;
  creatorTargetId: number | null;
  creatorHasVerifiedBadge: boolean;
  price: number | null;
  isOffSale: boolean | null;
  isLimited: boolean;
  lowestResalePrice: number | null;
  createdAt: string | null;
  updatedAt: string | null;
}

async function fetchEconomyAssetSummary(assetId: number): Promise<EconomyAssetSummary | null> {
  const cacheKey = `econ-asset-v2:${assetId}`;
  const cached = getCached<EconomyAssetSummary>(cacheKey);
  if (cached) return cached;

  const res = await robloxFetch<EconomyAssetDetailPayload>(
    `https://economy.roblox.com/v2/assets/${assetId}/details`
  );
  if (!res.ok || !res.data || !res.data.AssetId) return null;

  const d = res.data;
  const resale = d.CollectiblesItemDetails?.CollectibleLowestResalePrice ?? null;
  const isForSale = Boolean(d.IsForSale || d.CollectiblesItemDetails?.IsForSale || resale != null);
  const price = d.IsForSale ? (d.PriceInRobux ?? null) : resale;
  const assetTypeId = typeof d.AssetTypeId === "number" ? d.AssetTypeId : null;
  const creatorType =
    d.Creator?.CreatorType === "Group"
      ? "Group"
      : d.Creator?.CreatorType === "User"
        ? "User"
        : null;
  const summary: EconomyAssetSummary = {
    name: d.Name || null,
    description: d.Description ?? null,
    assetType: assetTypeId ? ASSET_TYPE_ID_NAMES[assetTypeId] || "Asset" : null,
    assetTypeId,
    creatorName: d.Creator?.Name || null,
    creatorType,
    creatorTargetId:
      typeof d.Creator?.CreatorTargetId === "number"
        ? d.Creator.CreatorTargetId
        : typeof d.Creator?.Id === "number"
          ? d.Creator.Id
          : null,
    creatorHasVerifiedBadge: Boolean(d.Creator?.HasVerifiedBadge),
    price: isForSale ? price : null,
    isOffSale: !isForSale,
    isLimited: Boolean(d.IsLimited || d.IsLimitedUnique || resale != null),
    lowestResalePrice: resale,
    createdAt: d.Created || null,
    updatedAt: d.Updated || null,
  };
  setCached(cacheKey, summary);
  return summary;
}

interface RobloxAssetBundleEntry {
  id?: number;
  name?: string;
  bundleType?: string;
  product?: {
    isForSale?: boolean;
    priceInRobux?: number | null;
  };
  collectibleItemDetail?: {
    price?: number | null;
    saleStatus?: string;
  };
}

function normalizeBundleEntryPrice(b: RobloxAssetBundleEntry): CachedBundleInfo | null {
  if (typeof b.id !== "number" || !Number.isFinite(b.id) || b.id <= 0) return null;
  const productForSale = Boolean(b.product?.isForSale);
  const collectibleForSale = b.collectibleItemDetail?.saleStatus === "OnSale";
  const isForSale = productForSale || collectibleForSale;
  const price = productForSale
    ? (b.product?.priceInRobux ?? 0)
    : collectibleForSale
      ? (b.collectibleItemDetail?.price ?? 0)
      : null;

  return {
    id: b.id,
    name: b.name || `Bundle ${b.id}`,
    price,
    isOffSale: !isForSale,
  };
}

async function fetchAssetPrimaryBundle(assetId: number): Promise<CachedBundleInfo | null> {
  const cacheKey = `asset-bundle:${assetId}`;
  const cached = getCached<{ bundle: CachedBundleInfo | null }>(cacheKey);
  if (cached) return cached.bundle;

  let res = await robloxFetch<{ data?: RobloxAssetBundleEntry[] }>(
    `https://catalog.roblox.com/v1/assets/${assetId}/bundles?limit=10`
  );
  if (res.status === 429) {
    await sleep(600);
    res = await robloxFetch<{ data?: RobloxAssetBundleEntry[] }>(
      `https://catalog.roblox.com/v1/assets/${assetId}/bundles?limit=10`
    );
  }

  if (!res.ok || !Array.isArray(res.data?.data)) {
    setCached(cacheKey, { bundle: null }, 5 * 60 * 1000);
    return null;
  }

  const parsed = res.data.data
    .map(normalizeBundleEntryPrice)
    .filter((entry): entry is CachedBundleInfo => entry !== null);

  if (parsed.length === 0) {
    setCached(cacheKey, { bundle: null }, 15 * 60 * 1000);
    return null;
  }

  const onSale = parsed
    .filter((b) => !b.isOffSale && typeof b.price === "number")
    .sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
  const best = onSale[0] || parsed[0];
  setCached(cacheKey, { bundle: best }, 15 * 60 * 1000);
  return best;
}

async function batchResolveAssetBundles(
  assetIds: number[]
): Promise<Map<number, CachedBundleInfo | null>> {
  const uniqueIds = [
    ...new Set(assetIds.map(Number).filter((id) => Number.isFinite(id) && id > 0)),
  ];
  const map = new Map<number, CachedBundleInfo | null>();
  if (uniqueIds.length === 0) return map;

  for (const batch of chunkArray(uniqueIds, 8)) {
    const resolved = await Promise.all(
      batch.map(async (id) => [id, await fetchAssetPrimaryBundle(id)] as const)
    );
    for (const [id, info] of resolved) {
      map.set(id, info);
    }
  }
  return map;
}

async function buildOutfitRecipeFromV2(
  payload: RobloxAvatarV2Payload,
  cookie?: string
): Promise<OutfitRecipe> {
  const rigType: "R6" | "R15" = payload.playerAvatarType === "R6" ? "R6" : "R15";
  const c = payload.bodyColor3s;
  const bodyColors: OutfitBodyColors = {
    head: normalizeHexColor(c?.headColor3, DEFAULT_BODY_COLORS.head),
    torso: normalizeHexColor(c?.torsoColor3, DEFAULT_BODY_COLORS.torso),
    leftArm: normalizeHexColor(c?.leftArmColor3, DEFAULT_BODY_COLORS.leftArm),
    rightArm: normalizeHexColor(c?.rightArmColor3, DEFAULT_BODY_COLORS.rightArm),
    leftLeg: normalizeHexColor(c?.leftLegColor3, DEFAULT_BODY_COLORS.leftLeg),
    rightLeg: normalizeHexColor(c?.rightLegColor3, DEFAULT_BODY_COLORS.rightLeg),
  };

  const s = payload.scales;
  const scales: OutfitScales = {
    height: typeof s?.height === "number" ? s.height : DEFAULT_SCALES.height,
    width: typeof s?.width === "number" ? s.width : DEFAULT_SCALES.width,
    head: typeof s?.head === "number" ? s.head : DEFAULT_SCALES.head,
    depth: typeof s?.depth === "number" ? s.depth : DEFAULT_SCALES.depth,
    proportion: typeof s?.proportion === "number" ? s.proportion : DEFAULT_SCALES.proportion,
    bodyType: typeof s?.bodyType === "number" ? s.bodyType : DEFAULT_SCALES.bodyType,
  };

  // Lossless: keep EVERY asset (wearables, body parts, makeup, AND animations)
  const rawAssets = (Array.isArray(payload.assets) ? payload.assets : []).filter(
    (a) => Number.isFinite(a?.id) && a.id > 0
  );
  const assetIds = rawAssets.map((a) => a.id);

  const [catalogRes, assetThumbs] = await Promise.all([
    assetIds.length
      ? robloxFetch<{ data?: CatalogItemDetail[] }>(
          "https://catalog.roblox.com/v1/catalog/items/details",
          {
            method: "POST",
            body: { items: assetIds.map((id) => ({ itemType: "Asset", id })) },
            cookie,
          }
        )
      : Promise.resolve({ ok: true, status: 200, data: { data: [] as CatalogItemDetail[] } }),
    batchFetchAssetThumbnails(assetIds, "150x150"),
  ]);

  const catalogMap = new Map<number, CatalogItemDetail>();
  if (catalogRes.ok && catalogRes.data?.data) {
    for (const item of catalogRes.data.data) {
      catalogMap.set(item.id, item);
    }
  }

  // Fallback to zero-auth economy endpoint; prioritize wearable items first (up to 30 assets)
  const prioritizedMissing = [
    ...rawAssets.filter((a) => !isNonWearableAnimationAsset(a.assetType)),
    ...rawAssets.filter((a) => isNonWearableAnimationAsset(a.assetType)),
  ]
    .map((a) => a.id)
    .filter((id) => !catalogMap.has(id))
    .slice(0, 30);

  const econMap = new Map<
    number,
    Awaited<ReturnType<typeof fetchEconomyAssetSummary>>
  >();
  if (prioritizedMissing.length > 0) {
    const econResults = await Promise.all(
      prioritizedMissing.map(async (id) => [id, await fetchEconomyAssetSummary(id)] as const)
    );
    for (const [id, info] of econResults) {
      if (info) econMap.set(id, info);
    }
  }

  const now = Date.now();
  const baseItems: OutfitAssetEntry[] = rawAssets.map((a) => {
    const cat = catalogMap.get(a.id);
    const econ = econMap.get(a.id);
    const assetType =
      a.assetType?.name ||
      (a.assetType?.id ? ASSET_TYPE_ID_NAMES[a.assetType.id] : undefined) ||
      econ?.assetType ||
      "Asset";

    return {
      assetId: a.id,
      assetType,
      ...(typeof a.assetType?.id === "number" ? { assetTypeId: a.assetType.id } : {}),
      meta: extractAssetMeta(a.meta),
      cached: {
        name: cat?.name || econ?.name || a.name || `Asset ${a.id}`,
        creatorName: cat?.creatorName ?? econ?.creatorName ?? null,
        price: cat ? (cat.price ?? null) : (econ?.price ?? null),
        isOffSale: cat ? (cat.isOffSale ?? null) : (econ?.isOffSale ?? null),
        thumbnailUrl: assetThumbs.get(a.id) || null,
        priceCheckedAt: now,
      },
    };
  });

  const wearableBundleLookupIds = baseItems
    .filter(
      (entry) =>
        !isNonWearableAnimationAsset({
          id: entry.assetTypeId,
          name: entry.assetType,
        }) &&
        (entry.cached?.isOffSale === true || entry.cached?.price == null)
    )
    .map((entry) => entry.assetId);

  const bundleMap = await batchResolveAssetBundles(wearableBundleLookupIds);

  const items: OutfitAssetEntry[] = baseItems.map((entry) => {
    if (!entry.cached) return entry;
    const bundle = bundleMap.get(entry.assetId);
    if (bundle === undefined) return entry;
    return {
      ...entry,
      cached: {
        ...entry.cached,
        bundle,
      },
    };
  });

  const emotes: OutfitEmoteEntry[] | undefined = Array.isArray(payload.emotes)
    ? payload.emotes
        .filter((e) => typeof e?.assetId === "number" && e.assetId > 0)
        .map((e, idx) => ({
          assetId: e.assetId!,
          assetName: e.assetName,
          position: typeof e.position === "number" ? e.position : idx + 1,
        }))
    : undefined;

  return {
    rigType,
    bodyColors,
    scales,
    items,
    ...(emotes && emotes.length > 0 ? { emotes } : {}),
    ...(typeof payload.defaultShirtApplied === "boolean"
      ? { defaultShirtApplied: payload.defaultShirtApplied }
      : {}),
    ...(typeof payload.defaultPantsApplied === "boolean"
      ? { defaultPantsApplied: payload.defaultPantsApplied }
      : {}),
  };
}

export async function getAvatarSpec(
  userId: number,
  cookie?: string
): Promise<AvatarSpecResponse> {
  const cacheKey = `avatar-spec:${userId}`;
  const cached = getCached<AvatarSpecResponse>(cacheKey);
  if (cached) return cached;

  const [userRes, avatarV2Res, outfitsRes, thumbMap] = await Promise.all([
    robloxFetch<RobloxUserPayload>(`https://users.roblox.com/v1/users/${userId}`),
    robloxFetch<RobloxAvatarV2Payload>(
      `https://avatar.roblox.com/v2/avatar/users/${userId}/avatar`
    ),
    robloxFetch<{ data?: OutfitSummary[] }>(
      `https://avatar.roblox.com/v1/users/${userId}/outfits?itemsPerPage=25`
    ),
    batchFetchThumbnails([userId], { type: "Avatar", size: "720x720" }),
  ]);

  if (!userRes.ok || !userRes.data) {
    throw new RobloxApiError("User not found", userRes.status || 404);
  }
  if (!avatarV2Res.ok || !avatarV2Res.data) {
    throw new RobloxApiError(
      "Unable to load avatar specification from Roblox",
      avatarV2Res.status || 502
    );
  }

  const recipe = await buildOutfitRecipeFromV2(avatarV2Res.data, cookie);
  const thumbUrl = thumbMap.get(userId)?.imageUrl || null;

  const result: AvatarSpecResponse = {
    user: {
      id: userRes.data.id,
      username: userRes.data.name,
      displayName: userRes.data.displayName,
      description: userRes.data.description || "",
      hasVerifiedBadge: Boolean(userRes.data.hasVerifiedBadge),
      avatarUrl: thumbUrl,
    },
    thumbnailUrl: thumbUrl,
    recipe,
    outfits: outfitsRes.ok ? outfitsRes.data?.data || [] : [],
  };

  setCached(cacheKey, result);
  return result;
}

interface RobloxOutfitV3Payload extends RobloxAvatarV2Payload {
  id?: number;
  name?: string;
}

interface RobloxOutfitV4Payload {
  outfitModel?: {
    id?: string | number;
    name?: string;
    playerAvatarType?: string;
    scale?: Partial<OutfitScales>;
    bodyColors?: {
      headColor?: string;
      torsoColor?: string;
      leftArmColor?: string;
      rightArmColor?: string;
      leftLegColor?: string;
      rightLegColor?: string;
    };
    assets?: RobloxV2AssetPayload[];
    emotes?: RobloxAvatarV2Payload["emotes"];
  };
}

export async function getRobloxOutfitSpec(
  outfitId: number,
  cookie?: string
): Promise<RobloxOutfitSpecResponse> {
  const cacheKey = `outfit-spec:${outfitId}`;
  const cached = getCached<RobloxOutfitSpecResponse>(cacheKey);
  if (cached) return cached;

  const [detailsRes, thumbRes] = await Promise.all([
    robloxFetch<RobloxOutfitV3Payload>(
      `https://avatar.roblox.com/v3/outfits/${outfitId}/details`
    ),
    robloxFetch<{ data?: ThumbnailItem[] }>(
      `https://thumbnails.roblox.com/v1/users/outfits?userOutfitIds=${outfitId}&size=420x420&format=Png&isCircular=false`
    ),
  ]);

  let normalizedPayload: RobloxAvatarV2Payload | null = null;
  let resolvedId = outfitId;
  let resolvedName = `Outfit ${outfitId}`;

  if (detailsRes.ok && detailsRes.data) {
    normalizedPayload = detailsRes.data;
    resolvedId = detailsRes.data.id || outfitId;
    resolvedName = detailsRes.data.name || resolvedName;
  } else {
    const v4Res = await robloxFetch<RobloxOutfitV4Payload>(
      `https://avatar.roblox.com/v4/outfits/${outfitId}/details`,
      { cookie }
    );
    const m = v4Res.ok ? v4Res.data?.outfitModel : undefined;
    if (m) {
      normalizedPayload = {
        playerAvatarType: m.playerAvatarType,
        scales: m.scale,
        bodyColor3s: m.bodyColors
          ? {
              headColor3: m.bodyColors.headColor,
              torsoColor3: m.bodyColors.torsoColor,
              leftArmColor3: m.bodyColors.leftArmColor,
              rightArmColor3: m.bodyColors.rightArmColor,
              leftLegColor3: m.bodyColors.leftLegColor,
              rightLegColor3: m.bodyColors.rightLegColor,
            }
          : undefined,
        assets: m.assets,
        emotes: m.emotes,
      };
      resolvedId = Number(m.id) || outfitId;
      resolvedName = m.name || resolvedName;
    }
  }

  if (!normalizedPayload) {
    throw new RobloxApiError(
      "Roblox outfit not found or unavailable",
      detailsRes.status || 404
    );
  }

  const recipe = await buildOutfitRecipeFromV2(normalizedPayload, cookie);
  const thumbUrl = thumbRes.data?.data?.[0]?.imageUrl || null;

  const result: RobloxOutfitSpecResponse = {
    id: resolvedId,
    name: resolvedName,
    thumbnailUrl: thumbUrl,
    recipe,
  };

  setCached(cacheKey, result);
  return result;
}

interface RobloxBundleDetailPayload {
  id?: number;
  name?: string;
  description?: string | null;
  bundleType?: string | number;
  creator?: {
    id?: number;
    name?: string;
    type?: "User" | "Group" | string;
    hasVerifiedBadge?: boolean;
  };
  product?: {
    isForSale?: boolean;
    priceInRobux?: number | null;
  };
  collectibleItemDetail?: {
    price?: number | null;
    lowestResalePrice?: number | null;
    collectibleItemType?: string;
    saleStatus?: string;
  };
  items?: Array<{
    id?: number;
    name?: string;
    type?: string;
    assetType?: number;
  }>;
}

function mapBatchEntryToSearchItem(
  entry: CatalogBatchItemEntry,
  thumbUrl: string | null
): CatalogSearchItem | null {
  if (typeof entry.id !== "number" || !Number.isFinite(entry.id) || entry.id <= 0) {
    return null;
  }
  const isBundle = entry.itemType === "Bundle";
  const isAnimationBundle = isBundle && entry.bundleType === 2;
  if (!isBundle && entry.assetType === BACKGROUND_ASSET_TYPE_ID) return null;

  const isLimited = Boolean(
    entry.itemRestrictions?.some((r) => /limited/i.test(r)) ||
      (typeof entry.lowestResalePrice === "number" && entry.lowestResalePrice > 0)
  );
  const resolvedPriceRaw = entry.lowestPrice ?? entry.price ?? null;
  const isOffSale =
    entry.isOffSale === true || entry.priceStatus === "Off Sale"
      ? true
      : entry.isOffSale === false || entry.priceStatus === "Free" || resolvedPriceRaw !== null
        ? false
        : null;
  const price = isOffSale === true
    ? null
    : entry.priceStatus === "Free"
      ? 0
      : resolvedPriceRaw;

  const assetType = isBundle
    ? entry.bundleType === 2
      ? "Animation Pack"
      : entry.bundleType === 4
        ? "DynamicHead"
        : "Bundle"
    : (typeof entry.assetType === "number" ? ASSET_TYPE_ID_NAMES[entry.assetType] : undefined) ||
      "Accessory";

  const creatorType =
    entry.creatorType === "Group"
      ? "Group"
      : entry.creatorType === "User"
        ? "User"
        : null;

  const bundledItems = Array.isArray(entry.bundledItems)
    ? entry.bundledItems
        .filter(
          (bi): bi is { id: number; name?: string; type?: string; assetType?: number } =>
            bi.type === "Asset" &&
            typeof bi.id === "number" &&
            bi.id > 0 &&
            bi.assetType !== BACKGROUND_ASSET_TYPE_ID &&
            (isAnimationBundle || !isNonWearableAnimationAsset({ id: bi.assetType }))
        )
        .map((bi) => ({
          id: bi.id,
          name: bi.name || `Asset ${bi.id}`,
          assetType:
            (typeof bi.assetType === "number" ? ASSET_TYPE_ID_NAMES[bi.assetType] : undefined) ||
            "Accessory",
          ...(typeof bi.assetType === "number" ? { assetTypeId: bi.assetType } : {}),
        }))
    : undefined;

  return {
    key: `${isBundle ? "Bundle" : "Asset"}:${entry.id}`,
    id: entry.id,
    itemType: isBundle ? "Bundle" : "Asset",
    name: entry.name || `${isBundle ? "Bundle" : "Asset"} ${entry.id}`,
    assetType,
    ...(typeof entry.assetType === "number" && !isBundle ? { assetTypeId: entry.assetType } : {}),
    ...(typeof entry.bundleType === "number" && isBundle ? { bundleTypeId: entry.bundleType } : {}),
    description: entry.description ?? null,
    creatorName: entry.creatorName || null,
    creatorType,
    creatorTargetId: typeof entry.creatorTargetId === "number" ? entry.creatorTargetId : null,
    creatorHasVerifiedBadge: Boolean(entry.creatorHasVerifiedBadge),
    price,
    isOffSale,
    isLimited,
    lowestResalePrice:
      typeof entry.lowestResalePrice === "number" && entry.lowestResalePrice > 0
        ? entry.lowestResalePrice
        : null,
    favoriteCount: typeof entry.favoriteCount === "number" ? entry.favoriteCount : null,
    thumbnailUrl: thumbUrl,
    catalogUrl: isBundle
      ? `https://www.roblox.com/bundles/${entry.id}`
      : `https://www.roblox.com/catalog/${entry.id}`,
    ...(bundledItems && bundledItems.length > 0 ? { bundledItems } : {}),
  };
}

export async function getCatalogItemSummary(
  id: number,
  itemType: "Asset" | "Bundle" = "Asset",
  cookie?: string
): Promise<CatalogItemSummaryResponse> {
  const cacheKey = `catalog-summary-v3:${itemType}:${id}`;
  const cached = getCached<CatalogItemSummaryResponse>(cacheKey);
  if (cached) return cached;

  if (itemType === "Bundle") {
    const [bundleRes, bundleThumbs, batchMap] = await Promise.all([
      robloxFetch<RobloxBundleDetailPayload>(
        `https://catalog.roblox.com/v1/bundles/${id}/details`,
        { cookie }
      ),
      batchFetchBundleThumbnails([id], "420x420"),
      postCatalogItemsDetailsBatch([{ id, itemType: "Bundle" }], cookie).catch(
        () => new Map<string, CatalogBatchItemEntry>()
      ),
    ]);

    if (!bundleRes.ok || !bundleRes.data?.id) {
      throw new RobloxApiError("Bundle not found on Roblox Catalog", bundleRes.status || 404);
    }

    const b = bundleRes.data;
    const batchEntry = batchMap.get(`Bundle:${id}`);
    const productForSale = Boolean(b.product?.isForSale);
    const collectibleForSale = b.collectibleItemDetail?.saleStatus === "OnSale";
    const isForSale = productForSale || collectibleForSale;
    const price = productForSale
      ? (b.product?.priceInRobux ?? null)
      : collectibleForSale
        ? (b.collectibleItemDetail?.price ?? null)
        : null;
    const bundleTypeId =
      typeof b.bundleType === "number"
        ? b.bundleType
        : batchEntry?.bundleType ??
          (b.bundleType && isCatalogAnimationPack(b.bundleType) ? 2 : undefined);
    const isAnimationBundle =
      bundleTypeId === 2 || (typeof b.bundleType === "string" && isCatalogAnimationPack(b.bundleType));
    const bundleAssetType =
      isAnimationBundle
        ? "Animation Pack"
        : typeof b.bundleType === "string"
          ? b.bundleType
          : bundleTypeId === 4
            ? "DynamicHead"
            : "Bundle";
    const bundleName = b.name || `Bundle ${id}`;
    const bundleInfo: CachedBundleInfo = {
      id,
      name: bundleName,
      price,
      isOffSale: !isForSale,
    };

    const userOutfitEntry = (b.items || []).find(
      (it) => it.type === "UserOutfit" && typeof it.id === "number" && it.id > 0
    );
    const bundleOutfitId = userOutfitEntry?.id ?? null;

    const rawAssets = (b.items || []).filter(
      (it): it is { id: number; name?: string; type?: string; assetType?: number } =>
        it.type === "Asset" && typeof it.id === "number" && Number.isFinite(it.id) && it.id > 0
    );

    const resolvedParts: CatalogBundleAssetItem[] = [];
    const batchParts = new Map(
      (batchEntry?.bundledItems || [])
        .filter((it) => it.type === "Asset" && typeof it.id === "number")
        .map((it) => [it.id!, it])
    );
    const needEcon = rawAssets.filter(
      (it) =>
        typeof it.assetType !== "number" &&
        typeof batchParts.get(it.id)?.assetType !== "number"
    );
    const econMap = new Map<number, EconomyAssetSummary | null>();
    if (needEcon.length > 0) {
      for (const chunk of chunkArray(needEcon, 8)) {
        const resChunk = await Promise.all(
          chunk.map(async (it) => [it.id, await fetchEconomyAssetSummary(it.id).catch(() => null)] as const)
        );
        for (const [eid, esum] of resChunk) econMap.set(eid, esum);
      }
    }

    for (const it of rawAssets) {
      const econ = econMap.get(it.id) || null;
      const assetTypeId =
        typeof it.assetType === "number"
          ? it.assetType
          : batchParts.get(it.id)?.assetType ?? econ?.assetTypeId ?? undefined;
      if (assetTypeId === BACKGROUND_ASSET_TYPE_ID) continue;
      const assetType =
        (typeof assetTypeId === "number" ? ASSET_TYPE_ID_NAMES[assetTypeId] : undefined) ||
        econ?.assetType ||
        "Asset";
      if (
        !isAnimationBundle &&
        (isNonWearableAnimationAsset({ id: assetTypeId, name: assetType }) ||
          (!assetTypeId && !econ?.assetType && /mood|animation/i.test(it.name || "")))
      ) {
        continue;
      }
      resolvedParts.push({
        id: it.id,
        name: econ?.name || it.name || `Asset ${it.id}`,
        assetType,
        ...(assetTypeId !== undefined ? { assetTypeId } : {}),
      });
    }

    const partThumbs = await batchFetchAssetThumbnails(
      resolvedParts.map((p) => p.id),
      "150x150"
    );
    const bundleItems: CatalogBundleAssetItem[] = resolvedParts.map((p) => ({
      ...p,
      thumbnailUrl: partThumbs.get(p.id) || null,
    }));

    const lowestResale =
      b.collectibleItemDetail?.lowestResalePrice ?? batchEntry?.lowestResalePrice ?? null;
    const isLimited = Boolean(
      b.collectibleItemDetail?.collectibleItemType === "Limited" ||
        batchEntry?.itemRestrictions?.some((r) => /limited/i.test(r)) ||
        (typeof lowestResale === "number" && lowestResale > 0)
    );
    const creatorType =
      b.creator?.type === "Group"
        ? "Group"
        : b.creator?.type === "User"
          ? "User"
          : batchEntry?.creatorType === "Group"
            ? "Group"
            : batchEntry?.creatorType === "User"
              ? "User"
              : null;

    const result: CatalogItemSummaryResponse = {
      key: `Bundle:${id}`,
      id,
      itemType: "Bundle",
      name: bundleName,
      assetType: bundleAssetType,
      ...(bundleTypeId !== undefined ? { bundleTypeId } : {}),
      description: b.description ?? batchEntry?.description ?? null,
      creatorName: b.creator?.name || batchEntry?.creatorName || null,
      creatorType,
      creatorTargetId: b.creator?.id ?? batchEntry?.creatorTargetId ?? null,
      creatorHasVerifiedBadge: Boolean(
        b.creator?.hasVerifiedBadge || batchEntry?.creatorHasVerifiedBadge
      ),
      price,
      isOffSale: !isForSale,
      isLimited,
      lowestResalePrice: typeof lowestResale === "number" && lowestResale > 0 ? lowestResale : null,
      favoriteCount: typeof batchEntry?.favoriteCount === "number" ? batchEntry.favoriteCount : null,
      thumbnailUrl: bundleThumbs.get(id) || null,
      catalogUrl: `https://www.roblox.com/bundles/${id}`,
      bundle: bundleInfo,
      bundleItems,
      bundleOutfitId,
    };
    setCached(cacheKey, result);
    return result;
  }

  const [econ, thumbMap, batchMap] = await Promise.all([
    fetchEconomyAssetSummary(id),
    batchFetchAssetThumbnails([id], "420x420"),
    postCatalogItemsDetailsBatch([{ id, itemType: "Asset" }], cookie).catch(
      () => new Map<string, CatalogBatchItemEntry>()
    ),
  ]);

  const batchEntry = batchMap.get(`Asset:${id}`);
  if (!econ && !batchEntry) {
    throw new RobloxApiError("Catalog asset not found on Roblox", 404);
  }

  const assetTypeId = econ?.assetTypeId ?? batchEntry?.assetType ?? undefined;
  if (assetTypeId === BACKGROUND_ASSET_TYPE_ID) {
    throw new RobloxApiError("Backgrounds are not supported in Creator", 400);
  }
  const isOffSale =
    econ?.isOffSale ??
    (batchEntry?.isOffSale === true || batchEntry?.priceStatus === "Off Sale"
      ? true
      : batchEntry?.isOffSale === false ||
          batchEntry?.priceStatus === "Free" ||
          batchEntry?.lowestPrice != null ||
          batchEntry?.price != null
        ? false
        : null);
  const price =
    econ?.price ??
    (batchEntry?.priceStatus === "Free"
      ? 0
      : batchEntry?.lowestPrice ?? batchEntry?.price ?? null);
  const shouldCheckBundle = isOffSale === true || price == null;
  const bundle = shouldCheckBundle ? await fetchAssetPrimaryBundle(id) : undefined;
  const assetType =
    econ?.assetType ||
    (typeof assetTypeId === "number" ? ASSET_TYPE_ID_NAMES[assetTypeId] : undefined) ||
    "Asset";

  const result: CatalogItemSummaryResponse = {
    key: `Asset:${id}`,
    id,
    itemType: "Asset",
    name: econ?.name || batchEntry?.name || `Asset ${id}`,
    assetType,
    ...(typeof assetTypeId === "number" ? { assetTypeId } : {}),
    description: econ?.description ?? batchEntry?.description ?? null,
    creatorName: econ?.creatorName ?? batchEntry?.creatorName ?? null,
    creatorType:
      econ?.creatorType ??
      (batchEntry?.creatorType === "Group"
        ? "Group"
        : batchEntry?.creatorType === "User"
          ? "User"
          : null),
    creatorTargetId: econ?.creatorTargetId ?? batchEntry?.creatorTargetId ?? null,
    creatorHasVerifiedBadge: Boolean(
      econ?.creatorHasVerifiedBadge || batchEntry?.creatorHasVerifiedBadge
    ),
    price,
    isOffSale,
    isLimited: Boolean(
      econ?.isLimited ||
        batchEntry?.itemRestrictions?.some((r) => /limited/i.test(r)) ||
        (typeof batchEntry?.lowestResalePrice === "number" && batchEntry.lowestResalePrice > 0)
    ),
    lowestResalePrice: econ?.lowestResalePrice ?? batchEntry?.lowestResalePrice ?? null,
    favoriteCount: typeof batchEntry?.favoriteCount === "number" ? batchEntry.favoriteCount : null,
    createdAt: econ?.createdAt ?? null,
    updatedAt: econ?.updatedAt ?? null,
    thumbnailUrl: thumbMap.get(id) || null,
    catalogUrl: `https://www.roblox.com/catalog/${id}`,
    ...(bundle !== undefined ? { bundle } : {}),
  };

  setCached(cacheKey, result);
  return result;
}

export async function refreshCatalogPricesBatch(
  items: Array<{ id: number; itemType: "Asset" | "Bundle" }>,
  cookie?: string
): Promise<
  Record<
    string,
    {
      price: number | null;
      isOffSale: boolean | null;
      creatorName?: string | null;
      name?: string;
      assetType?: string;
      thumbnailUrl?: string | null;
      bundle?: CachedBundleInfo | null;
    }
  >
> {
  const capped = items.slice(0, 100);
  const out: Record<
    string,
    {
      price: number | null;
      isOffSale: boolean | null;
      creatorName?: string | null;
      name?: string;
      assetType?: string;
      thumbnailUrl?: string | null;
      bundle?: CachedBundleInfo | null;
    }
  > = {};

  const assetIds = [
    ...new Set(
      capped.filter((i) => i.itemType === "Asset" && i.id > 0).map((i) => i.id)
    ),
  ];
  const bundleIds = [
    ...new Set(
      capped.filter((i) => i.itemType === "Bundle" && i.id > 0).map((i) => i.id)
    ),
  ];

  if (assetIds.length > 0) {
    const [thumbs, batchMap] = await Promise.all([
      batchFetchAssetThumbnails(assetIds, "420x420"),
      postCatalogItemsDetailsBatch(
        assetIds.map((id) => ({ itemType: "Asset" as const, id })),
        cookie
      ).catch(() => new Map<string, CatalogBatchItemEntry>()),
    ]);

    for (const id of assetIds) {
      const item = batchMap.get(`Asset:${id}`);
      if (!item) continue;
      const isOffSale = item.isOffSale === true || item.priceStatus === "Off Sale";
      const price = isOffSale
        ? null
        : item.priceStatus === "Free"
          ? 0
          : (item.lowestPrice ?? item.price ?? null);
      out[`Asset:${id}`] = {
        name: item.name,
        ...(typeof item.assetType === "number" && ASSET_TYPE_ID_NAMES[item.assetType]
          ? { assetType: ASSET_TYPE_ID_NAMES[item.assetType] }
          : {}),
        creatorName: item.creatorName ?? null,
        price,
        isOffSale,
        thumbnailUrl: thumbs.get(id) || null,
      };
    }

    const unresolved = assetIds.filter((id) => !(`Asset:${id}` in out));
    for (const batch of chunkArray(unresolved, 12)) {
      await Promise.all(
        batch.map(async (id) => {
          cache.delete(`econ-asset-v2:${id}`);
          const econ = await fetchEconomyAssetSummary(id);
          if (econ) {
            out[`Asset:${id}`] = {
              name: econ.name || undefined,
              assetType: econ.assetType || undefined,
              creatorName: econ.creatorName,
              price: econ.price,
              isOffSale: econ.isOffSale,
              thumbnailUrl: thumbs.get(id) || null,
            };
          }
        })
      );
    }

    const bundleLookupIds = assetIds.filter((id) => {
      const entry = out[`Asset:${id}`];
      return entry && (entry.isOffSale === true || entry.price == null);
    });
    if (bundleLookupIds.length > 0) {
      const bundleMap = await batchResolveAssetBundles(bundleLookupIds);
      for (const id of bundleLookupIds) {
        const key = `Asset:${id}`;
        const bundle = bundleMap.get(id);
        if (out[key] && bundle !== undefined) {
          out[key].bundle = bundle;
        }
      }
    }
  }

  if (bundleIds.length > 0) {
    await Promise.all(
      bundleIds.slice(0, 20).map(async (id) => {
        cache.delete(`catalog-summary-v3:Bundle:${id}`);
        try {
          const b = await getCatalogItemSummary(id, "Bundle", cookie);
          out[b.key] = {
            name: b.name,
            assetType: b.assetType,
            creatorName: b.creatorName,
            price: b.price,
            isOffSale: b.isOffSale,
            thumbnailUrl: b.thumbnailUrl,
            bundle: b.bundle ?? null,
          };
        } catch {
          // ignore single bundle refresh error
        }
      })
    );
  }

  return out;
}

interface RobloxCatalogSearchEntry extends CatalogBatchItemEntry {
  taxonomy?: Array<{ taxonomyId?: string; taxonomyName?: string }>;
}

const DEFAULT_ALL_TAXONOMY = "tZsUsd2BqGViQrJ9Vs3Wah";

export async function searchCatalogItems(params: {
  taxonomy?: string;
  assetTypeIds?: number[];
  bundleTypeIds?: number[];
  keyword?: string;
  sortType?: number;
  sortAggregation?: number;
  minPrice?: number;
  maxPrice?: number;
  salesTypeFilter?: number;
  includeNotForSale?: boolean;
  creatorName?: string;
  creatorType?: "User" | "Group";
  cursor?: string;
  limit?: 10 | 28 | 30 | 60;
  cookie?: string;
}): Promise<CatalogSearchResponse> {
  const taxonomy = (params.taxonomy || "").trim();
  const assetTypeIds = (params.assetTypeIds || []).filter(
    (n) => Number.isInteger(n) && n > 0
  );
  const bundleTypeIds = (params.bundleTypeIds || []).filter(
    (n) => Number.isInteger(n) && n > 0
  );
  const useExplicitTypes = assetTypeIds.length > 0 || bundleTypeIds.length > 0;
  const keyword = (params.keyword || "").trim();
  const cursor = (params.cursor || "").trim();
  const limit: 10 | 28 | 30 | 60 =
    params.limit === 10 || params.limit === 28 || params.limit === 30 ? params.limit : 60;
  const sortType =
    typeof params.sortType === "number" && Number.isInteger(params.sortType)
      ? params.sortType
      : undefined;
  const sortAggregation =
    typeof params.sortAggregation === "number" && Number.isInteger(params.sortAggregation)
      ? params.sortAggregation
      : undefined;
  const minPrice =
    typeof params.minPrice === "number" && Number.isFinite(params.minPrice) && params.minPrice >= 0
      ? Math.trunc(params.minPrice)
      : undefined;
  const maxPrice =
    typeof params.maxPrice === "number" && Number.isFinite(params.maxPrice) && params.maxPrice >= 0
      ? Math.trunc(params.maxPrice)
      : undefined;
  const salesTypeFilter = params.salesTypeFilter === 2 ? 2 : undefined;
  const includeNotForSale = params.includeNotForSale === true;
  const creatorName = (params.creatorName || "").trim();
  const creatorType =
    params.creatorType === "Group" ? "Group" : params.creatorType === "User" ? "User" : undefined;
  const cookie = cleanRobloxCookie(params.cookie);

  const cacheKey = [
    "catalog-search-v3",
    cookie ? "auth" : "anon",
    useExplicitTypes ? `a:${assetTypeIds.join(",")}|b:${bundleTypeIds.join(",")}` : `t:${taxonomy || DEFAULT_ALL_TAXONOMY}`,
    keyword.toLowerCase(),
    sortType ?? "",
    sortAggregation ?? "",
    minPrice ?? "",
    maxPrice ?? "",
    salesTypeFilter ?? "",
    includeNotForSale ? "offsale" : "",
    creatorName.toLowerCase(),
    creatorType ?? "",
    cursor,
    limit,
  ].join(":");

  const cached = getCached<CatalogSearchResponse>(cacheKey);
  if (cached) return cached;

  const existingInflight = catalogSearchInflight.get(cacheKey);
  if (existingInflight) return existingInflight;

  const work = (async (): Promise<CatalogSearchResponse> => {
    const url = new URL("https://catalog.roblox.com/v2/search/items/details");

    // Mutually exclusive on v2: either (AssetTypeIds/BundleTypeIds) OR Taxonomy
    if (useExplicitTypes) {
      for (const aid of assetTypeIds) url.searchParams.append("AssetTypeIds", String(aid));
      for (const bid of bundleTypeIds) url.searchParams.append("BundleTypeIds", String(bid));
    } else {
      url.searchParams.set("Taxonomy", taxonomy || DEFAULT_ALL_TAXONOMY);
    }

    if (keyword) url.searchParams.set("Keyword", keyword);
    if (cursor) url.searchParams.set("Cursor", cursor);
    url.searchParams.set("limit", String(limit));
    if (sortType !== undefined) {
      url.searchParams.set("SortType", String(sortType));
      if ((sortType === 1 || sortType === 2) && sortAggregation !== undefined) {
        url.searchParams.set("SortAggregation", String(sortAggregation));
      }
    }
    if (minPrice !== undefined) url.searchParams.set("MinPrice", String(minPrice));
    if (maxPrice !== undefined) url.searchParams.set("MaxPrice", String(maxPrice));
    if (salesTypeFilter !== undefined) url.searchParams.set("SalesTypeFilter", String(salesTypeFilter));
    if (includeNotForSale) url.searchParams.set("IncludeNotForSale", "true");
    if (creatorName) {
      url.searchParams.set("CreatorName", creatorName);
      if (creatorType) url.searchParams.set("CreatorType", creatorType);
    }

    const res = await robloxFetch<{
      data?: RobloxCatalogSearchEntry[];
      nextPageCursor?: string | null;
      errors?: Array<{ message?: string }>;
    }>(url.toString(), { cookie });

    if (res.status === 429) {
      const retryRaw = res.headers?.get("retry-after") || res.headers?.get("x-ratelimit-reset");
      const parsedRetry = retryRaw ? Number.parseInt(retryRaw, 10) : NaN;
      const retryAfterSeconds = Number.isFinite(parsedRetry)
        ? Math.min(Math.max(parsedRetry, 2), 60)
        : 10;
      throw new RobloxApiError(
        `Roblox catalog rate limit reached — retry in ${retryAfterSeconds}s`,
        429,
        "RATE_LIMITED",
        retryAfterSeconds
      );
    }

    if (!res.ok || !res.data) {
      const msg =
        res.data?.errors?.[0]?.message || `Roblox catalog search returned HTTP ${res.status}`;
      throw new RobloxApiError(msg, res.status || 502);
    }

    const rawEntries = (res.data.data || []).filter(
      (entry): entry is RobloxCatalogSearchEntry & { id: number } => {
        if (typeof entry?.id !== "number" || !Number.isFinite(entry.id) || entry.id <= 0) {
          return false;
        }
        return (
          entry.assetType !== BACKGROUND_ASSET_TYPE_ID &&
          !entry.taxonomy?.some(
            (taxonomy) =>
              taxonomy.taxonomyId === "ijFKKMZq6jV4gkJQC4v7L1" ||
              /^backgrounds?$/i.test(taxonomy.taxonomyName || "")
          )
        );
      }
    );

    const assetIds = rawEntries.filter((e) => e.itemType !== "Bundle").map((e) => e.id);
    const bundleIds = rawEntries.filter((e) => e.itemType === "Bundle").map((e) => e.id);

    const [assetThumbs, bundleThumbs] = await Promise.all([
      batchFetchAssetThumbnails(assetIds, "150x150"),
      batchFetchBundleThumbnails(bundleIds, "150x150"),
    ]);

    const items = rawEntries
      .map((entry) => {
        const isBundle = entry.itemType === "Bundle";
        const thumbUrl = isBundle
          ? bundleThumbs.get(entry.id) || null
          : assetThumbs.get(entry.id) || null;
        return mapBatchEntryToSearchItem(entry, thumbUrl);
      })
      .filter((item): item is CatalogSearchItem => item !== null);

    const payload: CatalogSearchResponse = {
      items,
      nextCursor: res.data.nextPageCursor || null,
    };
    setCached(cacheKey, payload, CACHE_TTL_MS);
    return payload;
  })();

  catalogSearchInflight.set(cacheKey, work);
  try {
    return await work;
  } finally {
    catalogSearchInflight.delete(cacheKey);
  }
}

const FALLBACK_CATALOG_TAXONOMY: CatalogTaxonomyResponse = {
  categories: [
    {
      id: "all",
      label: "All",
      taxonomy: "tZsUsd2BqGViQrJ9Vs3Wah",
      categoryId: 1,
      assetTypeIds: [11, 2, 12, 17, 18, 19, 8, 41, 42, 43, 44, 45, 46, 47, 64, 65, 68, 67, 66, 69, 72, ...CATALOG_MOTION_ASSET_TYPE_IDS, 61],
      bundleTypeIds: [1, 2, 3, 4],
      subcategories: [],
    },
    {
      id: "accessories",
      label: "Accessories",
      taxonomy: "wNYJso48d1XnhMyFWT3oX3",
      categoryId: 11,
      assetTypeIds: [8, 42, 43, 44, 45, 46, 47, 19],
      bundleTypeIds: [],
      subcategories: [
        { id: "head-acc", label: "Head", taxonomy: "thukPQUFe5EHxRrtsgq43u", assetTypeIds: [8], subcategoryId: 54 },
        { id: "face-acc", label: "Face", taxonomy: "b5rkQhGSfwhfTK177y6ERa", assetTypeIds: [42], subcategoryId: 21 },
        { id: "neck-acc", label: "Neck", taxonomy: "tvckLAbtDAGwF9Y2sph2Ce", assetTypeIds: [43], subcategoryId: 22 },
        { id: "shoulder-acc", label: "Shoulder", taxonomy: "8i1sggNTrxoN799hpRrR1S", assetTypeIds: [44], subcategoryId: 23 },
        { id: "front-acc", label: "Front", taxonomy: "kj535RzJxHTCnXPBLo5KaE", assetTypeIds: [45], subcategoryId: 24 },
        { id: "back-acc", label: "Back", taxonomy: "7yGywzp5JeDsNjhXWJqSw3", assetTypeIds: [46], subcategoryId: 25 },
        { id: "waist-acc", label: "Waist", taxonomy: "6jYQPDtkVwQZcKtvVpyYAN", assetTypeIds: [47], subcategoryId: 26 },
        { id: "gear", label: "Gear", taxonomy: "gUtxkR951g3VPgRkb5ay8u", assetTypeIds: [19], subcategoryId: 5 },
      ],
    },
    {
      id: "clothing",
      label: "Clothing",
      taxonomy: "5G3bZScC9Hxp2D2EUtGSNm",
      categoryId: 3,
      assetTypeIds: [11, 2, 12, 64, 65, 68, 67, 66, 69, 72],
      bundleTypeIds: [3],
      subcategories: [
        { id: "classic-shirts", label: "Classic Shirts", taxonomy: "2a2rf9qyeTd8W5iegK2Prc", assetTypeIds: [11], subcategoryId: 56 },
        { id: "classic-pants", label: "Classic Pants", taxonomy: "49cFNAJWuwiJJVUSADG6DR", assetTypeIds: [12], subcategoryId: 57 },
        { id: "classic-tshirts", label: "Classic T-Shirts", taxonomy: "43H35nJKHzCQM63q3wPaJG", assetTypeIds: [2], subcategoryId: 55 },
        { id: "shirts", label: "Shirts (3D)", taxonomy: "pJ71PxerdfEuarTNRtSZYs", assetTypeIds: [65], subcategoryId: 59 },
        { id: "tshirts", label: "T-Shirts (3D)", taxonomy: "fLRqNzGqjX7MzcqeMro9hc", assetTypeIds: [64], subcategoryId: 58 },
        { id: "sweaters", label: "Sweaters", taxonomy: "31M6WgEMmyq9TTfk3pUUpZ", assetTypeIds: [68], subcategoryId: 62 },
        { id: "jackets", label: "Jackets", taxonomy: "kPZpEVNdProGcqMbj1jDKJ", assetTypeIds: [67], subcategoryId: 61 },
        { id: "pants", label: "Pants (3D)", taxonomy: "1MvRtnnsy2FJWmkErSBxBa", assetTypeIds: [66], subcategoryId: 60 },
        { id: "shorts", label: "Shorts", taxonomy: "etAPg889P243JyjdbZCXhw", assetTypeIds: [69], subcategoryId: 63 },
        { id: "dresses", label: "Dresses & Skirts", taxonomy: "oSSCBSqkQPZu6HataAUAxB", assetTypeIds: [72], subcategoryId: 65 },
        { id: "bodysuits", label: "Bodysuits", taxonomy: "u5jaNLyf2ZhvR95GS37ui5", assetTypeIds: [], subcategoryId: null },
        { id: "shoes", label: "Shoes", taxonomy: "uLRgNoJ1awZkhpVw9WyvKo", assetTypeIds: [], bundleTypeIds: [3], subcategoryId: 64 },
      ],
    },
    {
      id: "body",
      label: "Body",
      taxonomy: "mwkR3QvDBVzYk4o9RAVVa2",
      categoryId: 18,
      assetTypeIds: [41],
      bundleTypeIds: [4, 1],
      subcategories: [
        { id: "full-bodies", label: "Full Bodies", taxonomy: "kfHzJwaNYM8s2CWRqYUhRa", bundleTypeIds: [1], subcategoryId: 37 },
        { id: "hair", label: "Hair", taxonomy: "d6a7M7r9MMrpf7z7VxW9ZS", assetTypeIds: [41], subcategoryId: 20 },
        { id: "heads", label: "Heads", taxonomy: "s5NLP7BS9PRLKvUVca4XKg", bundleTypeIds: [4], subcategoryId: 66 },
      ],
    },
    {
      id: "makeup",
      label: "Makeup",
      taxonomy: "dBM565GC3YYTdi9UKvr87Z",
      categoryId: null,
      assetTypeIds: [],
      bundleTypeIds: [],
      subcategories: [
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
      categoryId: 12,
      assetTypeIds: [61],
      bundleTypeIds: [2],
      subcategories: [
        {
          id: "animationbundles",
          label: "Animation Packs",
          taxonomy: ANIMATION_PACKS_TAXONOMY,
          assetTypeIds: [],
          bundleTypeIds: [2],
          subcategoryId: 38,
        },
        {
          id: "emoteanimations",
          label: "Emotes",
          taxonomy: EMOTES_TAXONOMY,
          assetTypeIds: [61],
          bundleTypeIds: [],
          subcategoryId: 39,
        },
        {
          id: MOTION_ASSETS_FILTER_ID,
          label: "Motion Assets",
          assetTypeIds: [...CATALOG_MOTION_ASSET_TYPE_IDS],
          bundleTypeIds: [],
        },
      ],
    },
  ],
};

interface RobloxNavMenuResponse {
  categories?: Array<{
    category?: string | null;
    taxonomy?: string | null;
    assetTypeIds?: number[];
    bundleTypeIds?: number[];
    categoryId?: number | null;
    name?: string | null;
    subcategories?: Array<{
      subcategory?: string | null;
      taxonomy?: string | null;
      assetTypeIds?: number[];
      bundleTypeIds?: number[];
      subcategoryId?: number | null;
      name?: string | null;
    }>;
  }>;
}

export async function getCatalogTaxonomy(): Promise<CatalogTaxonomyResponse> {
  const cacheKey = "catalog-taxonomy-v2";
  const cached = getCached<CatalogTaxonomyResponse>(cacheKey);
  if (cached) return cached;

  try {
    const res = await robloxFetch<RobloxNavMenuResponse>(
      "https://catalog.roblox.com/v1/search/navigation-menu-items"
    );
    if (!res.ok || !Array.isArray(res.data?.categories)) {
      return FALLBACK_CATALOG_TAXONOMY;
    }

    const categories: CatalogTaxonomyCategory[] = [];
    for (const c of res.data.categories) {
      const rawCatKey = (c.category || c.name || "").trim().toLowerCase();
      const compactCatKey = rawCatKey.replace(/[\s_-]+/g, "");
      if (!c.taxonomy || /^(?:avatar)?backgrounds?$/.test(compactCatKey)) {
        continue;
      }
      const catKey = compactCatKey === "avataranimations" ? "animations" : rawCatKey;
      const subs: CatalogTaxonomySubcategory[] = (c.subcategories || [])
        .filter((s) =>
          Boolean(s.name && (s.taxonomy || s.assetTypeIds?.length || s.bundleTypeIds?.length))
        )
        .map((s) => ({
          id: (s.subcategory || s.name!).toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          label: s.name!,
          taxonomy: s.taxonomy || null,
          assetTypeIds: s.assetTypeIds || [],
          bundleTypeIds: s.bundleTypeIds || [],
          subcategoryId: s.subcategoryId ?? null,
        }));

      if (catKey === "animations" && !subs.some((s) => s.id === MOTION_ASSETS_FILTER_ID)) {
        subs.push({
          id: MOTION_ASSETS_FILTER_ID,
          label: "Motion Assets",
          assetTypeIds: [...CATALOG_MOTION_ASSET_TYPE_IDS],
          bundleTypeIds: [],
        });
      }

      categories.push({
        id: catKey,
        label: c.name || c.category || catKey,
        taxonomy: c.taxonomy,
        categoryId: c.categoryId ?? null,
        assetTypeIds: c.assetTypeIds || [],
        bundleTypeIds: c.bundleTypeIds || [],
        subcategories: subs,
      });
    }

    if (categories.length > 0) {
      if (!categories.some((category) => category.id === "animations")) {
        const fallbackAnimations = FALLBACK_CATALOG_TAXONOMY.categories.find(
          (category) => category.id === "animations"
        );
        if (fallbackAnimations) categories.push(fallbackAnimations);
      }
      const result: CatalogTaxonomyResponse = { categories };
      setCached(cacheKey, result, 60 * 60 * 1000);
      return result;
    }
  } catch {
    // use static verified fallback
  }

  return FALLBACK_CATALOG_TAXONOMY;
}

export async function getCatalogItem3DManifest(
  id: number,
  itemType: "Asset" | "Bundle",
  cookie: string,
  bundleOutfitId?: number | null
): Promise<Avatar3DManifestResponse> {
  if (!cookie) {
    throw new RobloxApiError(
      "Connect your Roblox account for official 3D previews.",
      401,
      "AUTH_REQUIRED"
    );
  }

  let targetEndpoint = "";
  let subjectId = id;
  if (itemType === "Bundle") {
    let outfitId = bundleOutfitId && bundleOutfitId > 0 ? bundleOutfitId : null;
    if (!outfitId) {
      const summary = await getCatalogItemSummary(id, "Bundle", cookie);
      outfitId = summary.bundleOutfitId ?? null;
    }
    if (!outfitId) {
      throw new RobloxApiError("No 3D preview outfit found for this bundle.", 404);
    }
    subjectId = outfitId;
    targetEndpoint = `https://thumbnails.roblox.com/v1/users/outfit-3d?outfitId=${outfitId}`;
  } else {
    targetEndpoint = `https://thumbnails.roblox.com/v1/assets-thumbnail-3d?assetId=${id}`;
  }

  const cacheKey = `item-3d:${itemType}:${id}:${subjectId}`;
  const cached = getCached<Avatar3DManifestResponse>(cacheKey);
  if (cached) return cached;

  let imageUrl: string | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt > 0) await sleep(Math.min(500 * attempt, 1800));
    const res = await robloxFetch<Roblox3DApiResponse>(targetEndpoint, { cookie });
    if (!res.ok || !res.data) {
      const msg = res.data?.errors?.[0]?.message || `3D thumbnail API returned HTTP ${res.status}`;
      throw new RobloxApiError(msg, res.status || 502);
    }
    if (res.data.state === "Completed" && res.data.imageUrl) {
      imageUrl = res.data.imageUrl;
      break;
    }
    if (res.data.state !== "Pending" && res.data.state !== "InReview") {
      throw new RobloxApiError(`3D preview unavailable (${res.data.state || "Error"})`, 404);
    }
  }

  if (!imageUrl || !isAllowedRobloxCdnUrl(imageUrl)) {
    throw new RobloxApiError("3D preview timed out while generating on Roblox", 504);
  }

  const manifestRes = await robloxFetch<Roblox3DManifestJson>(imageUrl);
  if (!manifestRes.ok || !manifestRes.data?.obj) {
    throw new RobloxApiError("Failed to load 3D item manifest", 502);
  }

  const m = manifestRes.data;
  const objUrl = toCdnProxyUrl(m.obj!);

  let mtlText: string | null = null;
  let doubleSidedMaterials: string[] = [];

  if (m.mtl && m.mtl.trim()) {
    const mtlCdnUrl = resolveRobloxCdnHash(m.mtl);
    if (isAllowedRobloxCdnUrl(mtlCdnUrl)) {
      const mtlFetch = await fetch(mtlCdnUrl, {
        headers: { "User-Agent": "Mozilla/5.0" },
        cache: "no-store",
      });
      if (mtlFetch.ok) {
        const rawMtl = await mtlFetch.text();
        const rewritten = rewriteMtlForProxy(rawMtl);
        mtlText = rewritten.mtlText;
        doubleSidedMaterials = rewritten.doubleSidedMaterials;
      }
    }
  }

  const payload: Avatar3DManifestResponse = {
    userId: subjectId,
    camera: {
      position: m.camera?.position || { x: 0, y: 2.5, z: -6 },
      direction: m.camera?.direction || { x: 0, y: 0, z: -1 },
      fov: m.camera?.fov ?? 70,
    },
    aabb: {
      min: m.aabb?.min || { x: -2, y: 0, z: -2 },
      max: m.aabb?.max || { x: 2, y: 5, z: 2 },
    },
    objUrl,
    mtlText,
    doubleSidedMaterials,
  };

  setCached(cacheKey, payload, 15 * 60 * 1000);
  return payload;
}

export async function getCatalogRecommendations(
  id: number,
  itemType: "Asset" | "Bundle",
  assetTypeId?: number,
  cookie?: string
): Promise<CatalogRecommendationResponse> {
  const cacheKey = `catalog-recs-v1:${itemType}:${id}:${assetTypeId ?? ""}`;
  const cached = getCached<CatalogRecommendationResponse>(cacheKey);
  if (cached) return cached;

  if (itemType === "Bundle") {
    const res = await robloxFetch<{ data?: RobloxBundleDetailPayload[] }>(
      `https://catalog.roblox.com/v1/bundles/${id}/recommendations`,
      { cookie }
    );
    if (!res.ok || !Array.isArray(res.data?.data)) {
      return { items: [] };
    }
    const rawBundles = res.data.data
      .filter((b): b is RobloxBundleDetailPayload & { id: number } => typeof b.id === "number" && b.id > 0 && b.id !== id)
      .slice(0, 12);
    const thumbMap = await batchFetchBundleThumbnails(
      rawBundles.map((b) => b.id),
      "150x150"
    );

    const items: CatalogSearchItem[] = rawBundles.map((b) => {
      const productForSale = Boolean(b.product?.isForSale);
      const collectibleForSale = b.collectibleItemDetail?.saleStatus === "OnSale";
      const isForSale = productForSale || collectibleForSale;
      const price = productForSale
        ? (b.product?.priceInRobux ?? null)
        : collectibleForSale
          ? (b.collectibleItemDetail?.price ?? null)
          : null;
      const bundleTypeId =
        typeof b.bundleType === "number"
          ? b.bundleType
          : b.bundleType && isCatalogAnimationPack(b.bundleType)
            ? 2
            : undefined;
      return {
        key: `Bundle:${b.id}`,
        id: b.id,
        itemType: "Bundle",
        name: b.name || `Bundle ${b.id}`,
        assetType:
          bundleTypeId === 2
            ? "Animation Pack"
            : typeof b.bundleType === "string"
              ? b.bundleType
              : "Bundle",
        ...(bundleTypeId !== undefined ? { bundleTypeId } : {}),
        description: b.description ?? null,
        creatorName: b.creator?.name || null,
        creatorType:
          b.creator?.type === "Group" ? "Group" : b.creator?.type === "User" ? "User" : null,
        creatorTargetId: b.creator?.id ?? null,
        creatorHasVerifiedBadge: Boolean(b.creator?.hasVerifiedBadge),
        price,
        isOffSale: !isForSale,
        favoriteCount: null,
        thumbnailUrl: thumbMap.get(b.id) || null,
        catalogUrl: `https://www.roblox.com/bundles/${b.id}`,
      };
    });

    const payload = { items };
    setCached(cacheKey, payload, 10 * 60 * 1000);
    return payload;
  }

  let resolvedTypeId = assetTypeId;
  if (!resolvedTypeId || resolvedTypeId <= 0) {
    try {
      const summary = await getCatalogItemSummary(id, "Asset", cookie);
      resolvedTypeId = summary.assetTypeId;
    } catch {
      resolvedTypeId = 8;
    }
  }
  const typeIdForRecs = resolvedTypeId && resolvedTypeId > 0 ? resolvedTypeId : 8;
  const recRes = await robloxFetch<{ data?: number[] }>(
    `https://catalog.roblox.com/v2/recommendations/assets?assetId=${id}&assetTypeId=${typeIdForRecs}&numItems=12`,
    { cookie }
  );
  if (!recRes.ok || !Array.isArray(recRes.data?.data) || recRes.data.data.length === 0) {
    return { items: [] };
  }

  const recIds = [...new Set(recRes.data.data.filter((rid) => typeof rid === "number" && rid > 0 && rid !== id))].slice(0, 12);
  if (recIds.length === 0) return { items: [] };

  const [batchMap, thumbMap] = await Promise.all([
    postCatalogItemsDetailsBatch(
      recIds.map((rid) => ({ id: rid, itemType: "Asset" as const })),
      cookie
    ),
    batchFetchAssetThumbnails(recIds, "150x150"),
  ]);

  const items: CatalogSearchItem[] = [];
  for (const rid of recIds) {
    const entry = batchMap.get(`Asset:${rid}`);
    if (!entry) continue;
    const mapped = mapBatchEntryToSearchItem(entry, thumbMap.get(rid) || null);
    if (mapped) items.push(mapped);
  }

  const payload = { items };
  setCached(cacheKey, payload, 10 * 60 * 1000);
  return payload;
}

// ---------------------------------------------------------------------------
// Read-Only Arbitrary Outfit Rendering (POST avatar.roblox.com/v1/avatar/render)
// ---------------------------------------------------------------------------

const globalForCsrf = globalThis as unknown as {
  __robloxRenderCsrf?: Map<string, string>;
};
const renderCsrfCache = globalForCsrf.__robloxRenderCsrf ?? new Map<string, string>();
globalForCsrf.__robloxRenderCsrf = renderCsrfCache;

function cookieFingerprint(cookie: string): string {
  return crypto.createHash("sha256").update(cookie).digest("hex").slice(0, 16);
}

function clampFinite(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.min(Math.max(val, min), max);
}

interface RenderApiAsset {
  id: number;
  meta?: {
    position?: { X: number; Y: number; Z: number };
    rotation?: { X: number; Y: number; Z: number };
    scale?: { X: number; Y: number; Z: number };
    order?: number;
    puffiness?: number;
    version?: number;
  };
}

function buildRenderAvatarDefinition(recipe: OutfitRecipe, includeMeta = true) {
  const seen = new Set<number>();
  const assets: RenderApiAsset[] = [];

  for (const item of Array.isArray(recipe.items) ? recipe.items : []) {
    const id = Math.trunc(Number(item?.assetId));
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);

    const entry: RenderApiAsset = { id };
    if (includeMeta && item.meta) {
      const m = item.meta;
      const metaOut: NonNullable<RenderApiAsset["meta"]> = {};
      let hasAny = false;

      if (m.position && Number.isFinite(m.position.x) && Number.isFinite(m.position.y) && Number.isFinite(m.position.z)) {
        metaOut.position = { X: m.position.x, Y: m.position.y, Z: m.position.z };
        hasAny = true;
      }
      if (m.rotation && Number.isFinite(m.rotation.x) && Number.isFinite(m.rotation.y) && Number.isFinite(m.rotation.z)) {
        metaOut.rotation = { X: m.rotation.x, Y: m.rotation.y, Z: m.rotation.z };
        hasAny = true;
      }
      if (m.scale && Number.isFinite(m.scale.x) && Number.isFinite(m.scale.y) && Number.isFinite(m.scale.z)) {
        metaOut.scale = { X: m.scale.x, Y: m.scale.y, Z: m.scale.z };
        hasAny = true;
      }
      if (typeof m.order === "number" && Number.isFinite(m.order)) {
        metaOut.order = m.order;
        hasAny = true;
      }
      if (typeof m.puffiness === "number" && Number.isFinite(m.puffiness)) {
        metaOut.puffiness = m.puffiness;
        hasAny = true;
      }
      if (hasAny) {
        metaOut.version = typeof m.version === "number" && Number.isFinite(m.version) ? m.version : 1;
        entry.meta = metaOut;
      }
    }

    assets.push(entry);
    if (assets.length >= 60) break;
  }

  const c = recipe.bodyColors || DEFAULT_BODY_COLORS;
  const s = recipe.scales || DEFAULT_SCALES;

  return {
    assets,
    bodyColors: {
      headColor: normalizeHexColor(c.head, DEFAULT_BODY_COLORS.head),
      torsoColor: normalizeHexColor(c.torso, DEFAULT_BODY_COLORS.torso),
      leftArmColor: normalizeHexColor(c.leftArm, DEFAULT_BODY_COLORS.leftArm),
      rightArmColor: normalizeHexColor(c.rightArm, DEFAULT_BODY_COLORS.rightArm),
      leftLegColor: normalizeHexColor(c.leftLeg, DEFAULT_BODY_COLORS.leftLeg),
      rightLegColor: normalizeHexColor(c.rightLeg, DEFAULT_BODY_COLORS.rightLeg),
    },
    scales: {
      height: clampFinite(s.height, DEFAULT_SCALES.height, 0.5, 2.0),
      width: clampFinite(s.width, DEFAULT_SCALES.width, 0.5, 2.0),
      head: clampFinite(s.head, DEFAULT_SCALES.head, 0.5, 2.0),
      depth: clampFinite(s.depth, DEFAULT_SCALES.depth, 0.5, 2.0),
      proportion: clampFinite(s.proportion, DEFAULT_SCALES.proportion, 0, 1),
      bodyType: clampFinite(s.bodyType, DEFAULT_SCALES.bodyType, 0, 1),
    },
    playerAvatarType: {
      playerAvatarType: recipe.rigType === "R6" ? "R6" : "R15",
    },
  };
}

async function fetchRenderEndpointWithCsrf(
  cookie: string,
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; data: Roblox3DApiResponse | null; rawText: string }> {
  const fp = cookieFingerprint(cookie);
  let csrf = renderCsrfCache.get(fp) || "";

  for (let attempt = 0; attempt < 3; attempt++) {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0",
      Cookie: `.ROBLOSECURITY=${cookie}`,
    };
    if (csrf) {
      headers["x-csrf-token"] = csrf;
    }

    const res = await fetch("https://avatar.roblox.com/v1/avatar/render", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      cache: "no-store",
    });

    const freshCsrf = res.headers.get("x-csrf-token");
    if (freshCsrf) {
      csrf = freshCsrf;
      renderCsrfCache.set(fp, freshCsrf);
      if (renderCsrfCache.size > 32) {
        const firstKey = renderCsrfCache.keys().next().value;
        if (firstKey) renderCsrfCache.delete(firstKey);
      }
    }

    if (res.status === 403 && freshCsrf && attempt < 2) {
      continue;
    }

    const rawText = await res.text();
    let data: Roblox3DApiResponse | null = null;
    try {
      data = JSON.parse(rawText) as Roblox3DApiResponse;
    } catch {
      data = null;
    }

    return { ok: res.ok, status: res.status, data, rawText };
  }

  return { ok: false, status: 403, data: null, rawText: "CSRF negotiation failed" };
}

export async function renderOutfitRecipe(params: {
  recipe: OutfitRecipe;
  mode: "2d" | "3d";
  size?: "420x420" | "720x720";
  cookie: string;
  forceRefresh?: boolean;
}): Promise<OutfitRenderResponse> {
  const { recipe, mode, cookie, forceRefresh = false } = params;
  const size: "420x420" | "720x720" = params.size === "720x720" ? "720x720" : "420x420";

  if (!cookie) {
    throw new RobloxApiError(
      "Connect your Roblox account in the top bar to render outfits from their recipe.",
      401,
      "MISSING_COOKIE"
    );
  }

  let includeMeta = true;
  let avatarDefinition = buildRenderAvatarDefinition(recipe, true);

  const defHash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ mode, size, avatarDefinition }))
    .digest("hex")
    .slice(0, 24);
  const cacheKey = `outfit-render:${mode}:${size}:${defHash}`;

  if (!forceRefresh) {
    const cached = getCached<OutfitRenderResponse>(cacheKey);
    if (cached) return cached;
  }

  let imageUrl: string | null = null;
  for (let attempt = 0; attempt < 9; attempt++) {
    if (attempt > 0) {
      await sleep(Math.min(650 + attempt * 200, 1500));
    }

    const res = await fetchRenderEndpointWithCsrf(cookie, {
      thumbnailConfig: {
        thumbnailId: 1,
        thumbnailType: mode,
        size,
      },
      avatarDefinition,
    });

    if (res.status === 401) {
      throw new RobloxApiError(
        "Your Roblox session expired. Reconnect your account to render outfits.",
        401,
        "INVALID_COOKIE"
      );
    }

    if (
      res.status === 400 &&
      includeMeta &&
      /InapplicableMeta|Meta/i.test(res.rawText)
    ) {
      includeMeta = false;
      avatarDefinition = buildRenderAvatarDefinition(recipe, false);
      continue;
    }

    if (!res.ok || !res.data) {
      const msg =
        res.data?.errors?.[0]?.message ||
        `Roblox outfit render returned HTTP ${res.status}`;
      throw new RobloxApiError(msg, res.status || 502);
    }

    if (res.data.state === "Completed" && res.data.imageUrl) {
      imageUrl = res.data.imageUrl;
      break;
    }

    if (res.data.state !== "Pending" && res.data.state !== "InReview") {
      throw new RobloxApiError(
        `Outfit render unavailable (${res.data.state || "Error"})`,
        502
      );
    }
  }

  if (!imageUrl || !isAllowedRobloxCdnUrl(imageUrl)) {
    throw new RobloxApiError("Outfit render timed out while generating on Roblox", 504);
  }

  if (mode === "2d") {
    const imgRes = await fetch(imageUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
      cache: "no-store",
    });
    if (!imgRes.ok) {
      throw new RobloxApiError("Failed to download rendered outfit image", 502);
    }
    const contentType = (imgRes.headers.get("content-type") || "image/png").split(";")[0];
    const buf = Buffer.from(await imgRes.arrayBuffer());
    const dataUrl = `data:${contentType};base64,${buf.toString("base64")}`;
    const result: OutfitRenderResponse = { mode: "2d", dataUrl, size };
    setCached(cacheKey, result, 15 * 60 * 1000);
    return result;
  }

  // 3D mode: parse manifest + rewrite OBJ/MTL CDN hashes through /api/roblox-cdn
  const manifestRes = await robloxFetch<Roblox3DManifestJson>(imageUrl);
  if (!manifestRes.ok || !manifestRes.data?.obj) {
    throw new RobloxApiError("Failed to load rendered 3D outfit manifest", 502);
  }

  const m = manifestRes.data;
  const objUrl = toCdnProxyUrl(m.obj!);

  let mtlText: string | null = null;
  let doubleSidedMaterials: string[] = [];

  if (m.mtl && m.mtl.trim()) {
    const mtlCdnUrl = resolveRobloxCdnHash(m.mtl);
    if (isAllowedRobloxCdnUrl(mtlCdnUrl)) {
      const mtlFetch = await fetch(mtlCdnUrl, {
        headers: { "User-Agent": "Mozilla/5.0" },
        cache: "no-store",
      });
      if (mtlFetch.ok) {
        const rawMtl = await mtlFetch.text();
        const rewritten = rewriteMtlForProxy(rawMtl);
        mtlText = rewritten.mtlText;
        doubleSidedMaterials = rewritten.doubleSidedMaterials;
      }
    }
  }

  const manifest: Avatar3DManifestResponse = {
    userId: 0,
    camera: {
      position: m.camera?.position || { x: 0, y: 2.5, z: -6 },
      direction: m.camera?.direction || { x: 0, y: 0, z: -1 },
      fov: m.camera?.fov ?? 70,
    },
    aabb: {
      min: m.aabb?.min || { x: -2, y: 0, z: -2 },
      max: m.aabb?.max || { x: 2, y: 5, z: 2 },
    },
    objUrl,
    mtlText,
    doubleSidedMaterials,
  };

  const result: OutfitRenderResponse = { mode: "3d", manifest };
  setCached(cacheKey, result, 15 * 60 * 1000);
  return result;
}

// ---------------------------------------------------------------------------
// Read-Only Roblox Asset Delivery Proxy (Binary .rbxm, XML .rbxmx, .mesh, PNG)
// ---------------------------------------------------------------------------

const MAX_ASSET_BYTES = 25 * 1024 * 1024;

function sniffAssetContentType(bytes: Uint8Array, headerContentType: string | null): string {
  if (bytes.length >= 8) {
    // <roblox! binary RBXM
    if (
      bytes[0] === 0x3c &&
      bytes[1] === 0x72 &&
      bytes[2] === 0x6f &&
      bytes[3] === 0x62 &&
      bytes[4] === 0x6c &&
      bytes[5] === 0x6f &&
      bytes[6] === 0x78 &&
      bytes[7] === 0x21
    ) {
      return "application/octet-stream";
    }
    // PNG
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return "image/png";
    }
    // JPEG
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    // WEBP (RIFF....WEBP)
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return "image/webp";
    }
    // <roblox XML RBXMX
    if (
      bytes[0] === 0x3c &&
      bytes[1] === 0x72 &&
      bytes[2] === 0x6f &&
      bytes[3] === 0x62 &&
      bytes[4] === 0x6c &&
      bytes[5] === 0x6f &&
      bytes[6] === 0x78
    ) {
      return "application/xml; charset=utf-8";
    }
    // FileMesh "version "
    if (
      bytes[0] === 0x76 &&
      bytes[1] === 0x65 &&
      bytes[2] === 0x72 &&
      bytes[3] === 0x73 &&
      bytes[4] === 0x69 &&
      bytes[5] === 0x6f &&
      bytes[6] === 0x6e &&
      bytes[7] === 0x20
    ) {
      return "application/octet-stream";
    }
  }

  return headerContentType || "application/octet-stream";
}

interface AssetDeliveryV2Response {
  locations?: Array<{ assetFormat?: string; location?: string }>;
  assetTypeId?: number;
  errors?: Array<{ code?: number; message?: string }>;
}

export type RobloxAssetFormat = "avatar_meshpart_head" | "avatar_meshpart_accessory";

export function parseRobloxAssetFormat(
  raw: string | null | undefined
): RobloxAssetFormat | undefined {
  if (raw === "avatar_meshpart_head" || raw === "avatar_meshpart_accessory") {
    return raw;
  }
  return undefined;
}

export async function getRobloxAssetBinary(
  assetId: number,
  cookie?: string,
  assetFormat?: RobloxAssetFormat
): Promise<{ bytes: Uint8Array; contentType: string; assetTypeId: number | null }> {
  const cacheScope = cookie ? `auth:${cookieFingerprint(cookie)}` : "anonymous";
  const locCacheKey = `asset-loc:${cacheScope}:${assetId}:${assetFormat || "source"}`;
  let cachedLoc = getCached<{ location: string; assetTypeId: number | null }>(locCacheKey);

  if (!cachedLoc) {
    const fetchLoc = async (withCookie: string | undefined, fmt: RobloxAssetFormat | undefined) => {
      const headers = fmt ? { "Roblox-AssetFormat": fmt } : undefined;
      let res = await robloxFetch<AssetDeliveryV2Response>(
        `https://assetdelivery.roblox.com/v2/assetId/${assetId}`,
        { cookie: withCookie, headers }
      );
      if (res.status === 429) {
        await sleep(600);
        res = await robloxFetch<AssetDeliveryV2Response>(
          `https://assetdelivery.roblox.com/v2/assetId/${assetId}`,
          { cookie: withCookie, headers }
        );
      }
      if ((!res.ok || !res.data?.locations?.[0]?.location) && withCookie) {
        // Retry anonymously if cookie caused auth issue on a public asset
        res = await robloxFetch<AssetDeliveryV2Response>(
          `https://assetdelivery.roblox.com/v2/assetId/${assetId}`,
          { headers }
        );
      }
      return res;
    };

    let res = await fetchLoc(cookie, assetFormat);
    if ((!res.ok || !res.data?.locations?.[0]?.location) && assetFormat) {
      // Fallback to default 'source' format if requested MeshPart format is unavailable
      res = await fetchLoc(cookie, undefined);
    }

    const location = res.data?.locations?.[0]?.location;
    if (!res.ok || !location) {
      const msg =
        res.data?.errors?.[0]?.message || `Asset ${assetId} unavailable (HTTP ${res.status})`;
      const errorCode = res.data?.errors?.[0]?.code;
      const status = res.status >= 400 && res.status <= 599
        ? res.status
        : typeof errorCode === "number" && errorCode >= 400 && errorCode <= 599
          ? errorCode
          : 502;
      throw new RobloxApiError(msg, status);
    }

    if (!isAllowedRobloxCdnUrl(location)) {
      throw new RobloxApiError("Disallowed asset delivery CDN host", 502);
    }

    cachedLoc = {
      location,
      assetTypeId: typeof res.data?.assetTypeId === "number" ? res.data.assetTypeId : null,
    };
    setCached(locCacheKey, cachedLoc, 10 * 60 * 1000);
  }

  const binRes = await fetch(cachedLoc.location, {
    headers: { "User-Agent": "Mozilla/5.0" },
    cache: "no-store",
  });

  if (!binRes.ok) {
    cache.delete(locCacheKey);
    throw new RobloxApiError(`Failed to download asset ${assetId} (HTTP ${binRes.status})`, 502);
  }

  const contentLength = Number(binRes.headers.get("content-length") || "0");
  if (contentLength > MAX_ASSET_BYTES) {
    throw new RobloxApiError("Asset exceeds 25 MB size limit", 413);
  }

  const arr = await binRes.arrayBuffer();
  if (arr.byteLength > MAX_ASSET_BYTES) {
    throw new RobloxApiError("Asset exceeds 25 MB size limit", 413);
  }

  let bytes = new Uint8Array(arr);
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      const gunzipped = gunzipSync(bytes);
      if (gunzipped.byteLength > MAX_ASSET_BYTES) {
        throw new RobloxApiError("Decompressed asset exceeds 25 MB size limit", 413);
      }
      bytes = new Uint8Array(gunzipped);
    } catch (err) {
      if (err instanceof RobloxApiError) throw err;
      // Leave raw bytes intact if buffer only shared gzip magic bytes accidentally
    }
  }
  const contentType = sniffAssetContentType(bytes, binRes.headers.get("content-type"));

  return {
    bytes,
    contentType,
    assetTypeId: cachedLoc.assetTypeId,
  };
}
