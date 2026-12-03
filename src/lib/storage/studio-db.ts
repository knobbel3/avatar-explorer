import type {
  CompactWorkspaceState,
  CustomOutfit,
  OutfitDraft,
  OutfitDraftHistory,
  OutfitDraftSnapshot,
  SavedAvatar,
  SavedWardrobeItem,
  StudioBackupPayload,
  UserPreferences,
  WardrobeSlotGroup,
} from "@/lib/types";

export const DEFAULT_USER_PREFS: UserPreferences = {
  theme: "dark",
  plinth: "studio",
  thumbSize: "420x420",
  cardSize: 195,
  alwaysShowNames: false,
  hideSeen: false,
  hideBroken: true,
  sidebarOpen: true,
  cookieSessionOnly: false,
};

export const MAX_PERSISTED_SEEN = 5000;

const DB_NAME = "roblox-avatar-studio";
const DB_VERSION = 1;

const STORE_META = "meta";
const STORE_BOOKMARKS = "bookmarks";
const STORE_OUTFITS = "outfits";
const STORE_WARDROBE = "wardrobeItems";

export type StudioMetaKey =
  | "migrationVersion"
  | "prefs"
  | "pinnedTags"
  | "pinnedOutfitTags"
  | "pinnedWardrobeTags"
  | "seenIds"
  | "workspaceBranches"
  | "activeOutfitDraft"
  | "activeOutfitHistory";

interface MetaRecord {
  key: StudioMetaKey;
  value: unknown;
}

export interface HydratedStudioStorage {
  prefs: UserPreferences;
  bookmarks: SavedAvatar[];
  outfits: CustomOutfit[];
  wardrobeItems: SavedWardrobeItem[];
  pinnedTags: string[];
  pinnedOutfitTags: string[];
  pinnedWardrobeTags: string[];
  seenIds: number[];
  workspaceBranches: CompactWorkspaceState | null;
  activeOutfitDraft: OutfitDraft | null;
  activeOutfitHistory: OutfitDraftHistory | null;
}

export function sanitizeTagList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim().replace(/^#+/, "").toLowerCase())
        .filter(Boolean)
    ),
  ];
}

export function deriveWardrobeSlotGroup(
  assetType: string,
  itemType: "Asset" | "Bundle" = "Asset"
): WardrobeSlotGroup {
  if (itemType === "Bundle") return "bundles";
  const compact = (assetType || "").toLowerCase().replace(/[\s_-]+/g, "");
  if (
    compact === "torso" ||
    compact === "leftarm" ||
    compact === "rightarm" ||
    compact === "leftleg" ||
    compact === "rightleg"
  ) {
    return "bundles";
  }
  if (compact.includes("hair")) return "hair";
  if (compact === "hat" || compact.includes("hataccessory")) return "hat";
  if (
    compact === "face" ||
    compact === "head" ||
    compact.includes("faceaccessory") ||
    compact.includes("dynamichead") ||
    compact.includes("makeup") ||
    compact.includes("eyebrow") ||
    compact.includes("eyelash")
  ) {
    return "face";
  }
  if (compact.includes("backaccessory")) return "back";
  if (
    compact === "shirt" ||
    compact === "pants" ||
    compact === "tshirt" ||
    compact === "shirtgraphic"
  ) {
    return "classic-clothing";
  }
  if (
    compact.includes("jacket") ||
    compact.includes("sweater") ||
    compact.includes("tshirtaccessory") ||
    compact.includes("shirtaccessory") ||
    compact.includes("pantsaccessory") ||
    compact.includes("shortsaccessory") ||
    compact.includes("dressskirt") ||
    compact.includes("shoe")
  ) {
    return "layered-clothing";
  }
  return "accessories";
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openStudioDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
          db.createObjectStore(STORE_BOOKMARKS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_OUTFITS)) {
          db.createObjectStore(STORE_OUTFITS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_WARDROBE)) {
          db.createObjectStore(STORE_WARDROBE, { keyPath: "key" });
        }
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbTxComplete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function readLegacyLocalStorage(): {
  prefs: UserPreferences;
  bookmarks: SavedAvatar[];
  pinnedTags: string[];
  seenIds: number[];
  workspaceBranches: CompactWorkspaceState | null;
} {
  let prefs = { ...DEFAULT_USER_PREFS };
  try {
    const rawPrefs = localStorage.getItem("roblox_studio_prefs");
    if (rawPrefs) {
      const parsed = JSON.parse(rawPrefs) as Partial<UserPreferences>;
      prefs = { ...DEFAULT_USER_PREFS, ...parsed };
      if (!localStorage.getItem("roblox_hide_deleted_default_v1")) {
        prefs = { ...prefs, hideBroken: true };
        localStorage.setItem("roblox_hide_deleted_default_v1", "1");
        localStorage.setItem("roblox_studio_prefs", JSON.stringify(prefs));
      }
    } else {
      localStorage.setItem("roblox_hide_deleted_default_v1", "1");
    }
  } catch {
    // ignore
  }

  let bookmarks: SavedAvatar[] = [];
  try {
    const rawSaved = localStorage.getItem("roblox_saved_avatars");
    if (rawSaved) {
      const parsed = JSON.parse(rawSaved) as SavedAvatar[];
      if (Array.isArray(parsed)) {
        bookmarks = parsed.filter((b) => b && Number.isFinite(b.id) && b.id > 0);
      }
    }
  } catch {
    // ignore
  }

  let pinnedTags: string[] = [];
  try {
    const rawPinned = localStorage.getItem("roblox_pinned_tags");
    if (rawPinned) {
      pinnedTags = sanitizeTagList(JSON.parse(rawPinned));
    }
  } catch {
    // ignore
  }

  let seenIds: number[] = [];
  try {
    const rawSeen = localStorage.getItem("roblox_seen_ids");
    if (rawSeen) {
      const parsed = JSON.parse(rawSeen) as number[];
      if (Array.isArray(parsed)) {
        seenIds = parsed.filter((id) => Number.isFinite(id) && id > 0).slice(-MAX_PERSISTED_SEEN);
      }
    }
  } catch {
    // ignore
  }

  let workspaceBranches: CompactWorkspaceState | null = null;
  try {
    const rawWs = localStorage.getItem("roblox_workspace_v2");
    if (rawWs) {
      const parsed = JSON.parse(rawWs) as CompactWorkspaceState;
      if (parsed && Array.isArray(parsed.branches)) {
        workspaceBranches = {
          activeUserId: parsed.activeUserId ?? null,
          branches: parsed.branches.filter((b) => b?.user?.id > 0),
        };
      }
    }
  } catch {
    // ignore
  }

  return { prefs, bookmarks, pinnedTags, seenIds, workspaceBranches };
}

function sanitizeDraftHistory(raw: unknown): OutfitDraftHistory | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { past?: unknown; future?: unknown };
  const isSnap = (s: unknown): s is OutfitDraftSnapshot =>
    Boolean(
      s &&
        typeof s === "object" &&
        typeof (s as OutfitDraftSnapshot).name === "string" &&
        (s as OutfitDraftSnapshot).recipe &&
        Array.isArray((s as OutfitDraftSnapshot).recipe.items)
    );
  const past = Array.isArray(obj.past) ? obj.past.filter(isSnap).slice(-25) : [];
  const future = Array.isArray(obj.future) ? obj.future.filter(isSnap).slice(0, 25) : [];
  return { past, future };
}

export async function hydrateStudioStorage(): Promise<HydratedStudioStorage> {
  const legacy = readLegacyLocalStorage();
  const db = await openStudioDb();

  if (!db) {
    return {
      ...legacy,
      outfits: [],
      wardrobeItems: [],
      pinnedOutfitTags: [],
      pinnedWardrobeTags: [],
      activeOutfitDraft: null,
      activeOutfitHistory: null,
    };
  }

  try {
    const readTx = db.transaction(
      [STORE_META, STORE_BOOKMARKS, STORE_OUTFITS, STORE_WARDROBE],
      "readonly"
    );
    const [metaRows, bookmarkRows, outfitRows, wardrobeRows] = await Promise.all([
      idbRequest<MetaRecord[]>(readTx.objectStore(STORE_META).getAll()),
      idbRequest<SavedAvatar[]>(readTx.objectStore(STORE_BOOKMARKS).getAll()),
      idbRequest<CustomOutfit[]>(readTx.objectStore(STORE_OUTFITS).getAll()),
      idbRequest<SavedWardrobeItem[]>(readTx.objectStore(STORE_WARDROBE).getAll()),
    ]);

    const metaMap = new Map<StudioMetaKey, unknown>();
    for (const row of metaRows) {
      metaMap.set(row.key, row.value);
    }

    const migrationVersion = Number(metaMap.get("migrationVersion") ?? 0);

    if (migrationVersion < 1) {
      const writeTx = db.transaction([STORE_META, STORE_BOOKMARKS], "readwrite");
      const metaStore = writeTx.objectStore(STORE_META);
      const bmStore = writeTx.objectStore(STORE_BOOKMARKS);

      metaStore.put({ key: "prefs", value: legacy.prefs });
      metaStore.put({ key: "pinnedTags", value: legacy.pinnedTags });
      metaStore.put({ key: "seenIds", value: legacy.seenIds });
      if (legacy.workspaceBranches) {
        metaStore.put({ key: "workspaceBranches", value: legacy.workspaceBranches });
      }
      for (const bm of legacy.bookmarks) {
        bmStore.put(bm);
      }
      metaStore.put({ key: "migrationVersion", value: 1 });
      await idbTxComplete(writeTx);

      return {
        prefs: legacy.prefs,
        bookmarks: legacy.bookmarks,
        outfits: outfitRows,
        wardrobeItems: wardrobeRows,
        pinnedTags: legacy.pinnedTags,
        pinnedOutfitTags: [],
        pinnedWardrobeTags: [],
        seenIds: legacy.seenIds,
        workspaceBranches: legacy.workspaceBranches,
        activeOutfitDraft: null,
        activeOutfitHistory: null,
      };
    }

    const storedPrefs = metaMap.get("prefs") as Partial<UserPreferences> | undefined;
    const prefs: UserPreferences = storedPrefs
      ? { ...DEFAULT_USER_PREFS, ...storedPrefs }
      : legacy.prefs;

    const pinnedTags = sanitizeTagList(metaMap.get("pinnedTags"));
    const pinnedOutfitTags = sanitizeTagList(metaMap.get("pinnedOutfitTags"));
    const pinnedWardrobeTags = sanitizeTagList(metaMap.get("pinnedWardrobeTags"));

    const rawSeen = metaMap.get("seenIds");
    const seenIds = Array.isArray(rawSeen)
      ? rawSeen.filter((id): id is number => typeof id === "number" && Number.isFinite(id) && id > 0)
      : [];

    const rawWs = metaMap.get("workspaceBranches") as CompactWorkspaceState | undefined;
    const workspaceBranches =
      rawWs && Array.isArray(rawWs.branches)
        ? {
            activeUserId: rawWs.activeUserId ?? null,
            branches: rawWs.branches.filter((b) => b?.user?.id > 0),
          }
        : null;

    const activeOutfitDraft = (metaMap.get("activeOutfitDraft") as OutfitDraft | null) ?? null;
    const activeOutfitHistory = sanitizeDraftHistory(metaMap.get("activeOutfitHistory"));

    return {
      prefs,
      bookmarks: bookmarkRows,
      outfits: outfitRows.map(sanitizeOutfitRecord),
      wardrobeItems: wardrobeRows,
      pinnedTags,
      pinnedOutfitTags,
      pinnedWardrobeTags,
      seenIds,
      workspaceBranches,
      activeOutfitDraft,
      activeOutfitHistory,
    };
  } catch {
    return {
      ...legacy,
      outfits: [],
      wardrobeItems: [],
      pinnedOutfitTags: [],
      pinnedWardrobeTags: [],
      activeOutfitDraft: null,
      activeOutfitHistory: null,
    };
  }
}

export async function setStudioMeta(key: StudioMetaKey, value: unknown): Promise<void> {
  // Mirror lightweight keys to localStorage as fallback
  try {
    if (key === "prefs") localStorage.setItem("roblox_studio_prefs", JSON.stringify(value));
    else if (key === "pinnedTags") {
      localStorage.setItem("roblox_pinned_tags", JSON.stringify(value));
    } else if (key === "seenIds") {
      localStorage.setItem("roblox_seen_ids", JSON.stringify(value));
    } else if (key === "workspaceBranches") {
      localStorage.setItem("roblox_workspace_v2", JSON.stringify(value));
    }
  } catch {
    // ignore fallback quota errors
  }

  const db = await openStudioDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_META, "readwrite");
    tx.objectStore(STORE_META).put({ key, value });
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

export async function putBookmarksInDb(items: SavedAvatar[]): Promise<void> {
  if (items.length === 0) return;
  const db = await openStudioDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_BOOKMARKS, "readwrite");
    const store = tx.objectStore(STORE_BOOKMARKS);
    for (const item of items) store.put(item);
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

export async function replaceAllBookmarksInDb(items: SavedAvatar[]): Promise<void> {
  try {
    localStorage.setItem("roblox_saved_avatars", JSON.stringify(items));
  } catch {
    // ignore
  }

  const db = await openStudioDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_BOOKMARKS, "readwrite");
    const store = tx.objectStore(STORE_BOOKMARKS);
    store.clear();
    for (const item of items) store.put(item);
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

export async function deleteBookmarksFromDb(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openStudioDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_BOOKMARKS, "readwrite");
    const store = tx.objectStore(STORE_BOOKMARKS);
    for (const id of ids) store.delete(id);
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

function sanitizeOutfitRecord(raw: CustomOutfit): CustomOutfit {
  const copy = { ...raw } as CustomOutfit & { source?: unknown };
  if ("source" in copy) {
    delete copy.source;
  }
  return copy;
}

export async function putOutfitsInDb(items: CustomOutfit[]): Promise<void> {
  if (items.length === 0) return;
  const db = await openStudioDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_OUTFITS, "readwrite");
    const store = tx.objectStore(STORE_OUTFITS);
    for (const item of items) store.put(sanitizeOutfitRecord(item));
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

export async function deleteOutfitsFromDb(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openStudioDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_OUTFITS, "readwrite");
    const store = tx.objectStore(STORE_OUTFITS);
    for (const id of ids) store.delete(id);
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

export async function putWardrobeItemsInDb(items: SavedWardrobeItem[]): Promise<void> {
  if (items.length === 0) return;
  const db = await openStudioDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_WARDROBE, "readwrite");
    const store = tx.objectStore(STORE_WARDROBE);
    for (const item of items) store.put(item);
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

export async function deleteWardrobeItemsFromDb(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const db = await openStudioDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_WARDROBE, "readwrite");
    const store = tx.objectStore(STORE_WARDROBE);
    for (const key of keys) store.delete(key);
    await idbTxComplete(tx);
  } catch {
    // ignore
  }
}

export function buildStudioBackupPayload(state: {
  prefs: UserPreferences;
  pinnedTags: string[];
  pinnedOutfitTags: string[];
  pinnedWardrobeTags: string[];
  bookmarks: SavedAvatar[];
  outfits: CustomOutfit[];
  wardrobeItems: SavedWardrobeItem[];
}): StudioBackupPayload {
  return {
    schema: "roblox-avatar-studio-backup",
    version: 1,
    exportedAt: Date.now(),
    prefs: state.prefs,
    pinnedTags: state.pinnedTags,
    pinnedOutfitTags: state.pinnedOutfitTags,
    pinnedWardrobeTags: state.pinnedWardrobeTags,
    bookmarks: state.bookmarks,
    outfits: state.outfits,
    wardrobeItems: state.wardrobeItems,
  };
}

export function parseStudioBackupPayload(rawText: string): StudioBackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Invalid JSON file.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Backup file is empty or malformed.");
  }

  const obj = parsed as Partial<StudioBackupPayload>;
  if (obj.schema !== "roblox-avatar-studio-backup") {
    throw new Error("Unrecognized backup format (expected roblox-avatar-studio-backup).");
  }

  const bookmarks = Array.isArray(obj.bookmarks)
    ? obj.bookmarks.filter((b): b is SavedAvatar => Boolean(b && Number.isFinite(b.id) && b.id > 0))
    : [];
  const outfits = Array.isArray(obj.outfits)
    ? obj.outfits
        .filter((o): o is CustomOutfit => Boolean(o && typeof o.id === "string" && o.recipe))
        .map(sanitizeOutfitRecord)
    : [];
  const wardrobeItems = Array.isArray(obj.wardrobeItems)
    ? obj.wardrobeItems.filter(
        (w): w is SavedWardrobeItem => Boolean(w && typeof w.key === "string" && Number.isFinite(w.id))
      )
    : [];

  return {
    schema: "roblox-avatar-studio-backup",
    version: 1,
    exportedAt: typeof obj.exportedAt === "number" ? obj.exportedAt : Date.now(),
    prefs: obj.prefs ? { ...DEFAULT_USER_PREFS, ...obj.prefs } : { ...DEFAULT_USER_PREFS },
    pinnedTags: sanitizeTagList(obj.pinnedTags),
    pinnedOutfitTags: sanitizeTagList(obj.pinnedOutfitTags),
    pinnedWardrobeTags: sanitizeTagList(obj.pinnedWardrobeTags),
    bookmarks,
    outfits,
    wardrobeItems,
  };
}

export async function applyStudioBackupToDb(
  payload: StudioBackupPayload,
  mode: "merge" | "replace",
  current: {
    bookmarks: Map<number, SavedAvatar>;
    outfits: Map<string, CustomOutfit>;
    wardrobeItems: Map<string, SavedWardrobeItem>;
    pinnedTags: string[];
    pinnedOutfitTags: string[];
    pinnedWardrobeTags: string[];
  }
): Promise<{
  prefs: UserPreferences;
  bookmarks: Map<number, SavedAvatar>;
  outfits: Map<string, CustomOutfit>;
  wardrobeItems: Map<string, SavedWardrobeItem>;
  pinnedTags: string[];
  pinnedOutfitTags: string[];
  pinnedWardrobeTags: string[];
}> {
  const nextBookmarks = mode === "replace" ? new Map<number, SavedAvatar>() : new Map(current.bookmarks);
  for (const bm of payload.bookmarks) {
    const prev = nextBookmarks.get(bm.id);
    if (!prev || mode === "replace") {
      nextBookmarks.set(bm.id, bm);
    } else {
      const mergedTags = sanitizeTagList([...(prev.tags || []), ...(bm.tags || [])]);
      nextBookmarks.set(bm.id, {
        ...prev,
        ...bm,
        tags: mergedTags,
        note: prev.note || bm.note || "",
      });
    }
  }

  const nextOutfits = mode === "replace" ? new Map<string, CustomOutfit>() : new Map(current.outfits);
  for (const outfit of payload.outfits) {
    nextOutfits.set(outfit.id, outfit);
  }

  const nextWardrobe =
    mode === "replace" ? new Map<string, SavedWardrobeItem>() : new Map(current.wardrobeItems);
  for (const item of payload.wardrobeItems) {
    nextWardrobe.set(item.key, item);
  }

  const nextPinnedTags =
    mode === "replace"
      ? payload.pinnedTags
      : sanitizeTagList([...current.pinnedTags, ...payload.pinnedTags]);
  const nextPinnedOutfitTags =
    mode === "replace"
      ? payload.pinnedOutfitTags
      : sanitizeTagList([...current.pinnedOutfitTags, ...payload.pinnedOutfitTags]);
  const nextPinnedWardrobeTags =
    mode === "replace"
      ? payload.pinnedWardrobeTags
      : sanitizeTagList([...current.pinnedWardrobeTags, ...payload.pinnedWardrobeTags]);

  const db = await openStudioDb();
  if (db) {
    const tx = db.transaction(
      [STORE_META, STORE_BOOKMARKS, STORE_OUTFITS, STORE_WARDROBE],
      "readwrite"
    );
    const meta = tx.objectStore(STORE_META);
    const bmStore = tx.objectStore(STORE_BOOKMARKS);
    const outfitStore = tx.objectStore(STORE_OUTFITS);
    const wardStore = tx.objectStore(STORE_WARDROBE);

    if (mode === "replace") {
      bmStore.clear();
      outfitStore.clear();
      wardStore.clear();
    }

    for (const bm of nextBookmarks.values()) bmStore.put(bm);
    for (const o of nextOutfits.values()) outfitStore.put(o);
    for (const w of nextWardrobe.values()) wardStore.put(w);

    meta.put({ key: "prefs", value: payload.prefs });
    meta.put({ key: "pinnedTags", value: nextPinnedTags });
    meta.put({ key: "pinnedOutfitTags", value: nextPinnedOutfitTags });
    meta.put({ key: "pinnedWardrobeTags", value: nextPinnedWardrobeTags });
    await idbTxComplete(tx);
  }

  try {
    localStorage.setItem("roblox_studio_prefs", JSON.stringify(payload.prefs));
    localStorage.setItem("roblox_saved_avatars", JSON.stringify([...nextBookmarks.values()]));
    localStorage.setItem("roblox_pinned_tags", JSON.stringify(nextPinnedTags));
  } catch {
    // ignore
  }

  return {
    prefs: payload.prefs,
    bookmarks: nextBookmarks,
    outfits: nextOutfits,
    wardrobeItems: nextWardrobe,
    pinnedTags: nextPinnedTags,
    pinnedOutfitTags: nextPinnedOutfitTags,
    pinnedWardrobeTags: nextPinnedWardrobeTags,
  };
}
