import crypto from "node:crypto";
import type {
  AuthenticatedRobloxUser,
  Avatar3DManifestResponse,
  AvatarDetailsResponse,
  AvatarSize,
  AvatarUser,
  FriendsMode,
  FriendsPageResponse,
  OutfitSummary,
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

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const globalForCache = globalThis as unknown as {
  __robloxCache?: Map<string, CacheEntry<unknown>>;
};
const cache = globalForCache.__robloxCache ?? new Map<string, CacheEntry<unknown>>();
globalForCache.__robloxCache = cache;

export class RobloxApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 500, code?: string) {
    super(message);
    this.name = "RobloxApiError";
    this.status = status;
    this.code = code;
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
}

async function robloxFetch<T>(
  url: string,
  options: { method?: "GET" | "POST"; body?: unknown; cookie?: string; timeoutMs?: number } = {}
): Promise<FetchResult<T>> {
  const { method = "GET", body = null, cookie = "", timeoutMs = 12000 } = options;
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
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
    return { ok: res.ok, status: res.status, data };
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
          cookie,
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
    assetType?: { name?: string };
  }>;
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

  const assets = avatarRes.ok && avatarRes.data?.assets ? avatarRes.data.assets : [];
  const assetIds = assets.map((a) => a.id);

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

  const wornItems: WornItem[] = assets.map((a) => {
    const cat = catalogMap.get(a.id);
    return {
      id: a.id,
      name: cat?.name || a.name,
      assetType: a.assetType?.name || "Asset",
      creatorName: cat?.creatorName || null,
      price: cat?.price ?? null,
      isOffSale: cat?.isOffSale ?? null,
      thumbnailUrl: assetThumbs.get(a.id) || null,
      catalogUrl: `https://www.roblox.com/catalog/${a.id}`,
    };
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
