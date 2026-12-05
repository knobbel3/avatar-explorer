"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type ReactNode,
  type SetStateAction,
} from "react";
import type {
  AuthSessionResponse,
  AvatarSpecResponse,
  AvatarUser,
  CachedBundleInfo,
  CatalogItemSummaryResponse,
  CustomOutfit,
  FriendsPageResponse,
  OutfitDraft,
  OutfitDraftHistory,
  OutfitRender2DResponse,
  RobloxOutfitSpecResponse,
  SavedAvatar,
  SavedWardrobeItem,
  ToastItem,
  UserPreferences,
  WorkspaceBranch,
} from "@/lib/types";
import { cloneOutfitRecipe, isWearableAsset } from "@/lib/outfit-utils";
import {
  applyStudioBackupToDb,
  buildStudioBackupPayload,
  DEFAULT_USER_PREFS,
  deleteBookmarksFromDb,
  deleteOutfitsFromDb,
  deleteWardrobeItemsFromDb,
  deriveWardrobeSlotGroup,
  hydrateStudioStorage,
  MAX_PERSISTED_SEEN,
  parseStudioBackupPayload,
  putBookmarksInDb,
  putOutfitsInDb,
  putWardrobeItemsInDb,
  replaceAllBookmarksInDb,
  setStudioMeta,
} from "@/lib/storage";

export type ExplorerViewMode = "empty" | "search" | "friends" | "bookmarks";

export interface ExplorerMemoryState {
  viewMode: ExplorerViewMode;
  searchInput: string;
  lastSearchQuery: string;
  searchResults: AvatarUser[];
  bookmarksScrollY: number;
}

export interface ExplorerTopbarBindings {
  searchInput: string;
  bookmarksActive: boolean;
  onSearchInputChange: (val: string) => void;
  onSubmitSearch: () => void;
  onToggleSidebar: () => void;
  onToggleBookmarks: () => void;
  onExploreSelf: (user: AvatarUser) => void;
  onAuthChanged?: (nextSession: AuthSessionResponse, kind: "verified" | "disconnected") => void;
  onThumbSizeChanged?: (nextSize: UserPreferences["thumbSize"]) => void;
}

export interface BookmarkTagSummary {
  tag: string;
  count: number;
  pinned: boolean;
}

export interface WardrobeSaveInput {
  id: number;
  itemType?: "Asset" | "Bundle";
  name: string;
  assetType: string;
  creatorName: string | null;
  price: number | null;
  isOffSale: boolean | null;
  thumbnailUrl: string | null;
  catalogUrl?: string;
}

function parseCatalogInput(
  rawInput: string
): { id: number; itemType: "Asset" | "Bundle" } | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    return id > 0 ? { id, itemType: "Asset" } : null;
  }
  const bundleMatch = trimmed.match(/roblox\.com\/bundles\/(\d+)/i);
  if (bundleMatch) {
    const id = Number(bundleMatch[1]);
    return id > 0 ? { id, itemType: "Bundle" } : null;
  }
  const assetMatch = trimmed.match(/roblox\.com\/(?:catalog|library)\/(\d+)/i);
  if (assetMatch) {
    const id = Number(assetMatch[1]);
    return id > 0 ? { id, itemType: "Asset" } : null;
  }
  return null;
}

const INITIAL_AUTH_SESSION: AuthSessionResponse = {
  status: "none",
  source: null,
  user: null,
  hasEnvCookie: false,
};

const AUTH_CHANGE_CHANNEL = "dadah-auth-change";
let authNonceCounter = 0;
const nextAuthNonce = () => ++authNonceCounter;

async function compressDataUrlToWebP(rawDataUrl: string): Promise<string> {
  if (typeof window === "undefined" || !rawDataUrl.startsWith("data:image/")) {
    return rawDataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || 420;
        const h = img.naturalHeight || 420;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const webp = canvas.toDataURL("image/webp", 0.9);
        resolve(webp.startsWith("data:image/webp") ? webp : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

interface StudioContextValue {
  hydrated: boolean;
  prefs: UserPreferences;
  updatePrefs: (patch: Partial<UserPreferences>) => void;

  // Auth
  authSession: AuthSessionResponse;
  authSessionRef: MutableRefObject<AuthSessionResponse>;
  authChecking: boolean;
  authNonce: number;
  refreshAuthSession: () => Promise<AuthSessionResponse>;
  handleAuthVerified: (nextSession: AuthSessionResponse, sessionOnly: boolean) => void;
  handleAuthDisconnected: (nextSession: AuthSessionResponse) => void;

  // Global popovers & toasts
  accountOpen: boolean;
  setAccountOpen: Dispatch<SetStateAction<boolean>>;
  settingsOpen: boolean;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  toasts: ToastItem[];
  pushToast: (
    message: string,
    tone?: ToastItem["tone"],
    action?: ToastItem["action"],
    durationMs?: number
  ) => void;
  dismissToast: (id: string) => void;
  copyText: (text: string, label: string) => Promise<void>;

  // Seen tracking
  seenIds: Set<number>;
  seenIdsRef: MutableRefObject<Set<number>>;
  persistSeen: (nextSeen: Set<number>) => void;
  recordSeenUsers: (users: AvatarUser[]) => void;

  // Player Bookmarks
  savedMap: Map<number, SavedAvatar>;
  savedMapRef: MutableRefObject<Map<number, SavedAvatar>>;
  pinnedTags: string[];
  allBookmarkItems: SavedAvatar[];
  allBookmarkTags: BookmarkTagSummary[];
  bookmarkThumbOverrides: Record<string, Record<number, string>>;
  setBookmarkThumbOverrides: Dispatch<SetStateAction<Record<string, Record<number, string>>>>;
  bookmarkThumbOverridesRef: MutableRefObject<Record<string, Record<number, string>>>;
  fetchedBookmarkSpecsRef: MutableRefObject<Map<string, Map<number, number>>>;
  toggleSaveUser: (user: AvatarUser, onTagClick?: () => void) => void;
  updateBookmarkMeta: (user: AvatarUser, patch: { tags?: string[]; note?: string }) => void;
  removeBookmarksWithUndo: (ids: number[], customLabel?: string) => void;
  clearAllBookmarks: () => void;
  toggleBookmarkItemTag: (id: number, rawTag: string) => void;
  bulkAddBookmarkTag: (ids: number[], rawTag: string) => void;
  bulkRemoveBookmarkTag: (ids: number[], rawTag: string) => void;
  togglePinBookmarkTag: (tag: string) => void;
  renameBookmarkTagGlobally: (
    oldTag: string,
    rawNewTag: string
  ) => { newTag: string; touched: number } | null;
  deleteBookmarkTagGlobally: (tag: string) => void;
  updateBookmarkedAvatarUrl: (userId: number, url: string) => void;
  replaceSavedBookmarksMap: (next: Map<number, SavedAvatar>) => void;

  // Custom Outfits & Accessories (IndexedDB-backed)
  outfitsMap: Map<string, CustomOutfit>;
  outfitsMapRef: MutableRefObject<Map<string, CustomOutfit>>;
  allOutfitItems: CustomOutfit[];
  allOutfitTags: BookmarkTagSummary[];
  pinnedOutfitTags: string[];
  renderingOutfitIds: Set<string>;
  renderOutfitThumbnail: (
    outfitId: string,
    opts?: { forceRefresh?: boolean; silent?: boolean }
  ) => Promise<string | null>;
  saveCustomOutfit: (outfit: CustomOutfit) => void;
  snapshotPlayerOutfit: (
    user: AvatarUser,
    opts?: { name?: string; onAction?: (outfit: CustomOutfit) => void; actionLabel?: string }
  ) => Promise<CustomOutfit | null>;
  snapshotRobloxOutfit: (
    outfitId: number,
    opts?: {
      name?: string;
      fallbackName?: string;
      onAction?: (outfit: CustomOutfit) => void;
      actionLabel?: string;
    }
  ) => Promise<CustomOutfit | null>;
  updateOutfitMeta: (
    id: string,
    patch: { name?: string; favorite?: boolean; tags?: string[]; note?: string }
  ) => void;
  toggleOutfitTag: (id: string, rawTag: string) => void;
  bulkAddOutfitTag: (ids: string[], rawTag: string) => void;
  bulkRemoveOutfitTag: (ids: string[], rawTag: string) => void;
  removeOutfitsWithUndo: (ids: string[], customLabel?: string) => void;
  clearAllOutfits: () => void;
  togglePinOutfitTag: (tag: string) => void;
  renameOutfitTagGlobally: (
    oldTag: string,
    rawNewTag: string
  ) => { newTag: string; touched: number } | null;
  deleteOutfitTagGlobally: (tag: string) => void;
  refreshOutfitPrices: (targetOutfitId?: string) => Promise<void>;

  wardrobeMap: Map<string, SavedWardrobeItem>;
  wardrobeMapRef: MutableRefObject<Map<string, SavedWardrobeItem>>;
  allWardrobeItems: SavedWardrobeItem[];
  allWardrobeTags: BookmarkTagSummary[];
  pinnedWardrobeTags: string[];
  saveItemsToWardrobe: (
    items: WardrobeSaveInput[],
    opts?: { onAction?: (saved: SavedWardrobeItem[]) => void; actionLabel?: string }
  ) => SavedWardrobeItem[];
  toggleWardrobeItem: (
    item: WardrobeSaveInput,
    opts?: { onAction?: (saved: SavedWardrobeItem) => void; actionLabel?: string }
  ) => boolean;
  addWardrobeByInput: (
    rawInput: string,
    opts?: { onAction?: (saved: SavedWardrobeItem) => void; actionLabel?: string }
  ) => Promise<SavedWardrobeItem | null>;
  updateWardrobeItemMeta: (
    key: string,
    patch: { favorite?: boolean; tags?: string[]; note?: string }
  ) => void;
  toggleWardrobeItemTag: (key: string, rawTag: string) => void;
  bulkAddWardrobeTag: (keys: string[], rawTag: string) => void;
  bulkRemoveWardrobeTag: (keys: string[], rawTag: string) => void;
  removeWardrobeItemsWithUndo: (keys: string[], customLabel?: string) => void;
  clearAllWardrobeItems: () => void;
  togglePinWardrobeTag: (tag: string) => void;
  renameWardrobeTagGlobally: (
    oldTag: string,
    rawNewTag: string
  ) => { newTag: string; touched: number } | null;
  deleteWardrobeTagGlobally: (tag: string) => void;
  refreshWardrobePrices: () => Promise<void>;

  activeOutfitDraft: OutfitDraft | null;
  activeOutfitDraftRef: MutableRefObject<OutfitDraft | null>;
  updateActiveOutfitDraft: (draft: OutfitDraft | null, opts?: { immediate?: boolean }) => void;
  activeOutfitHistory: OutfitDraftHistory;
  activeOutfitHistoryRef: MutableRefObject<OutfitDraftHistory>;
  updateActiveOutfitHistory: (
    next: OutfitDraftHistory,
    opts?: { immediate?: boolean }
  ) => void;
  saveDraftAsOutfit: (params: {
    draft: OutfitDraft;
    mode: "save" | "save-as-new";
    name?: string;
    thumbnailDataUrl?: string | null;
    thumbnailMode?: CustomOutfit["thumbnailMode"];
  }) => CustomOutfit;
  restoreOutfitRevision: (outfitId: string, revisionIndex: number) => CustomOutfit | null;
  duplicateCustomOutfit: (outfitId: string) => CustomOutfit | null;

  // Preserved Explorer Branches & In-Memory Session across route switches
  branches: WorkspaceBranch[];
  setBranches: Dispatch<SetStateAction<WorkspaceBranch[]>>;
  branchesRef: MutableRefObject<WorkspaceBranch[]>;
  activeUserId: number | null;
  setActiveUserId: Dispatch<SetStateAction<number | null>>;
  pagePrefetchRef: MutableRefObject<Map<string, Promise<FriendsPageResponse>>>;
  explorerMemoryRef: MutableRefObject<ExplorerMemoryState>;

  // Explorer TopBar slot bindings
  explorerBindings: ExplorerTopbarBindings | null;
  setExplorerBindings: (bindings: ExplorerTopbarBindings | null) => void;

  // Backup / Restore
  exportBackupJson: () => void;
  importBackupJson: (rawJson: string, mode: "merge" | "replace") => Promise<void>;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error("useStudio must be used within StudioProvider");
  }
  return ctx;
}

export function StudioProvider({ children }: { children: ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_USER_PREFS);
  const [authSession, setAuthSession] = useState<AuthSessionResponse>(INITIAL_AUTH_SESSION);
  const [authChecking, setAuthChecking] = useState(true);
  const [authNonce, setAuthNonce] = useState(nextAuthNonce);

  const [accountOpen, setAccountOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [seenIds, setSeenIds] = useState<Set<number>>(() => new Set());
  const [savedMap, setSavedMap] = useState<Map<number, SavedAvatar>>(() => new Map());
  const [pinnedTags, setPinnedTags] = useState<string[]>([]);
  const [bookmarkThumbOverrides, setBookmarkThumbOverrides] = useState<
    Record<string, Record<number, string>>
  >({});

  const [outfitsMap, setOutfitsMap] = useState<Map<string, CustomOutfit>>(() => new Map());
  const [wardrobeMap, setWardrobeMap] = useState<Map<string, SavedWardrobeItem>>(() => new Map());
  const [pinnedOutfitTags, setPinnedOutfitTags] = useState<string[]>([]);
  const [pinnedWardrobeTags, setPinnedWardrobeTags] = useState<string[]>([]);
  const [activeOutfitDraft, setActiveOutfitDraft] = useState<OutfitDraft | null>(null);
  const [activeOutfitHistory, setActiveOutfitHistory] = useState<OutfitDraftHistory>(() => ({
    past: [],
    future: [],
  }));
  const [renderingOutfitIds, setRenderingOutfitIds] = useState<Set<string>>(() => new Set());
  const renderingOutfitIdsRef = useRef<Set<string>>(new Set());

  const [branches, setBranches] = useState<WorkspaceBranch[]>([]);
  const [activeUserId, setActiveUserId] = useState<number | null>(null);
  const [explorerBindings, setExplorerBindingsState] = useState<ExplorerTopbarBindings | null>(
    null
  );

  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const prefsRef = useRef<UserPreferences>(prefs);
  prefsRef.current = prefs;

  const pinnedTagsRef = useRef<string[]>(pinnedTags);
  pinnedTagsRef.current = pinnedTags;

  const pinnedOutfitTagsRef = useRef<string[]>(pinnedOutfitTags);
  pinnedOutfitTagsRef.current = pinnedOutfitTags;

  const pinnedWardrobeTagsRef = useRef<string[]>(pinnedWardrobeTags);
  pinnedWardrobeTagsRef.current = pinnedWardrobeTags;

  const outfitsMapRef = useRef<Map<string, CustomOutfit>>(outfitsMap);
  outfitsMapRef.current = outfitsMap;

  const wardrobeMapRef = useRef<Map<string, SavedWardrobeItem>>(wardrobeMap);
  wardrobeMapRef.current = wardrobeMap;

  const activeOutfitDraftRef = useRef<OutfitDraft | null>(activeOutfitDraft);
  activeOutfitDraftRef.current = activeOutfitDraft;
  const draftSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeOutfitHistoryRef = useRef<OutfitDraftHistory>(activeOutfitHistory);
  activeOutfitHistoryRef.current = activeOutfitHistory;
  const historySaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const authSessionRef = useRef<AuthSessionResponse>(authSession);
  authSessionRef.current = authSession;
  const authChannelRef = useRef<BroadcastChannel | null>(null);

  const seenIdsRef = useRef<Set<number>>(seenIds);
  seenIdsRef.current = seenIds;

  const savedMapRef = useRef<Map<number, SavedAvatar>>(savedMap);
  savedMapRef.current = savedMap;

  const branchesRef = useRef<WorkspaceBranch[]>(branches);
  branchesRef.current = branches;

  const bookmarkThumbOverridesRef = useRef<Record<string, Record<number, string>>>(
    bookmarkThumbOverrides
  );
  bookmarkThumbOverridesRef.current = bookmarkThumbOverrides;

  const fetchedBookmarkSpecsRef = useRef<Map<string, Map<number, number>>>(new Map());
  const pagePrefetchRef = useRef<Map<string, Promise<FriendsPageResponse>>>(new Map());

  const explorerMemoryRef = useRef<ExplorerMemoryState>({
    viewMode: "empty",
    searchInput: "",
    lastSearchQuery: "",
    searchResults: [],
    bookmarksScrollY: 0,
  });

  const explorerBindingsRef = useRef<ExplorerTopbarBindings | null>(null);
  const setExplorerBindings = useCallback((bindings: ExplorerTopbarBindings | null) => {
    explorerBindingsRef.current = bindings;
    setExplorerBindingsState(bindings);
  }, []);

  // Sync theme & plinth attributes to <html>
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", prefs.theme);
    if (prefs.plinth === "studio") {
      document.documentElement.removeAttribute("data-plinth");
    } else {
      document.documentElement.setAttribute("data-plinth", prefs.plinth);
    }
  }, [prefs.theme, prefs.plinth]);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (
      message: string,
      tone: ToastItem["tone"] = "default",
      action?: ToastItem["action"],
      durationMs?: number
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone, action }]);
      const ms = durationMs ?? (action ? 5000 : 2200);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, ms);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        pushToast(`Copied ${label}`, "success");
      } catch {
        pushToast("Clipboard copy failed", "error");
      }
    },
    [pushToast]
  );

  const refreshAuthSession = useCallback(async (): Promise<AuthSessionResponse> => {
    setAuthChecking(true);
    try {
      const res = await fetch("/api/auth/session", { cache: "no-store" });
      const data = (await res.json()) as AuthSessionResponse;
      setAuthSession(data);
      return data;
    } catch {
      return authSessionRef.current;
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") {
      console.warn("Cross-tab Roblox authentication updates are unavailable in this browser.");
      return;
    }

    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel(AUTH_CHANGE_CHANNEL);
    } catch (error) {
      console.warn("Unable to listen for cross-tab Roblox authentication updates.", error);
      return;
    }
    let closed = false;
    authChannelRef.current = channel;
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (event.data !== "changed") return;
      setAuthNonce(nextAuthNonce());
      pagePrefetchRef.current.clear();
      void refreshAuthSession().then((session) => {
        if (closed) return;
        explorerBindingsRef.current?.onAuthChanged?.(
          session,
          session.status === "authenticated" ? "verified" : "disconnected"
        );
      });
    };

    return () => {
      closed = true;
      authChannelRef.current = null;
      channel.close();
    };
  }, [refreshAuthSession]);

  // Hydrate IndexedDB (with automatic localStorage migration) + auth session once on boot
  useEffect(() => {
    let cancelled = false;

    const legacyCookie =
      localStorage.getItem("roblox_cookie") || sessionStorage.getItem("roblox_cookie") || "";
    if (legacyCookie) {
      localStorage.removeItem("roblox_cookie");
      sessionStorage.removeItem("roblox_cookie");
    }

    (async () => {
      const data = await hydrateStudioStorage();
      if (cancelled) return;

      prefsRef.current = data.prefs;
      setPrefs(data.prefs);

      const bmMap = new Map(data.bookmarks.map((item) => [item.id, item]));
      savedMapRef.current = bmMap;
      setSavedMap(bmMap);

      const nextOutfits = new Map(data.outfits.map((o) => [o.id, o]));
      outfitsMapRef.current = nextOutfits;
      setOutfitsMap(nextOutfits);

      const nextWardrobe = new Map(data.wardrobeItems.map((w) => [w.key, w]));
      wardrobeMapRef.current = nextWardrobe;
      setWardrobeMap(nextWardrobe);

      pinnedTagsRef.current = data.pinnedTags;
      setPinnedTags(data.pinnedTags);
      pinnedOutfitTagsRef.current = data.pinnedOutfitTags;
      setPinnedOutfitTags(data.pinnedOutfitTags);
      pinnedWardrobeTagsRef.current = data.pinnedWardrobeTags;
      setPinnedWardrobeTags(data.pinnedWardrobeTags);
      activeOutfitDraftRef.current = data.activeOutfitDraft;
      setActiveOutfitDraft(data.activeOutfitDraft);
      const nextHistory: OutfitDraftHistory = data.activeOutfitHistory ?? {
        past: [],
        future: [],
      };
      activeOutfitHistoryRef.current = nextHistory;
      setActiveOutfitHistory(nextHistory);

      const seenSet = new Set(data.seenIds);
      seenIdsRef.current = seenSet;
      setSeenIds(seenSet);

      if (data.workspaceBranches) {
        const restoredBranches: WorkspaceBranch[] = data.workspaceBranches.branches.map((b) => ({
          user: b.user,
          viaUsername: b.viaUsername,
          addedAt: b.addedAt || Date.now(),
          friends: [],
          nextCursor: null,
          exhausted: false,
          status: "idle" as const,
          scrollY: 0,
        }));
        branchesRef.current = restoredBranches;
        setBranches(restoredBranches);
        setActiveUserId(data.workspaceBranches.activeUserId ?? null);
      }

      setHydrated(true);

      const currentSession = await refreshAuthSession();
      if (!cancelled && legacyCookie && currentSession.status === "none") {
        try {
          const res = await fetch("/api/auth/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              cookie: legacyCookie,
              sessionOnly: data.prefs.cookieSessionOnly,
            }),
          });
          if (res.ok && !cancelled) {
            const migrated = (await res.json()) as AuthSessionResponse;
            setAuthSession(migrated);
            setAuthNonce(nextAuthNonce());
            authChannelRef.current?.postMessage("changed");
          }
        } catch {
          // ignore
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshAuthSession]);

  // Persist compact branch list & activeUserId to IndexedDB whenever they change
  useEffect(() => {
    if (!hydrated) return;
    const compact = {
      activeUserId,
      branches: branches.map((b) => ({
        user: b.user,
        viaUsername: b.viaUsername,
        addedAt: b.addedAt,
      })),
    };
    void setStudioMeta("workspaceBranches", compact);
  }, [hydrated, branches, activeUserId]);

  const updatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    const prev = prefsRef.current;
    const next = { ...prev, ...patch };
    prefsRef.current = next;
    setPrefs(next);
    void setStudioMeta("prefs", next);

    if (patch.thumbSize && patch.thumbSize !== prev.thumbSize) {
      pagePrefetchRef.current.clear();
      const resetBranches = branchesRef.current.map((b) => ({
        ...b,
        friends: [],
        nextCursor: null,
        exhausted: false,
        status: "idle" as const,
      }));
      branchesRef.current = resetBranches;
      setBranches(resetBranches);
      explorerBindingsRef.current?.onThumbSizeChanged?.(patch.thumbSize);
    }
  }, []);

  const handleAuthVerified = useCallback(
    (nextSession: AuthSessionResponse, sessionOnly: boolean) => {
      setAuthSession(nextSession);
      setAuthNonce(nextAuthNonce());
      authChannelRef.current?.postMessage("changed");
      updatePrefs({ cookieSessionOnly: sessionOnly });
      pagePrefetchRef.current.clear();
      setAccountOpen(false);
      pushToast(
        nextSession.user
          ? `Signed in as @${nextSession.user.username}`
          : "Roblox account connected",
        "success"
      );
      explorerBindingsRef.current?.onAuthChanged?.(nextSession, "verified");
    },
    [pushToast, updatePrefs]
  );

  const handleAuthDisconnected = useCallback(
    (nextSession: AuthSessionResponse) => {
      setAuthSession(nextSession);
      setAuthNonce(nextAuthNonce());
      authChannelRef.current?.postMessage("changed");
      pagePrefetchRef.current.clear();
      pushToast("Disconnected Roblox session");
      explorerBindingsRef.current?.onAuthChanged?.(nextSession, "disconnected");
    },
    [pushToast]
  );

  const persistSeen = useCallback((nextSeen: Set<number>) => {
    seenIdsRef.current = nextSeen;
    setSeenIds(nextSeen);
    const arr = [...nextSeen];
    const trimmed =
      arr.length > MAX_PERSISTED_SEEN ? arr.slice(arr.length - MAX_PERSISTED_SEEN) : arr;
    void setStudioMeta("seenIds", trimmed);
  }, []);

  const recordSeenUsers = useCallback(
    (users: AvatarUser[]) => {
      if (users.length === 0) return;
      const current = seenIdsRef.current;
      let changed = false;
      const next = new Set(current);
      for (const u of users) {
        if (u.id > 0 && !next.has(u.id)) {
          next.add(u.id);
          changed = true;
        }
      }
      if (changed) persistSeen(next);
    },
    [persistSeen]
  );

  // Sync legacy localStorage fallback alongside IndexedDB writes
  const syncBookmarksFallback = useCallback((nextMap: Map<number, SavedAvatar>) => {
    try {
      localStorage.setItem("roblox_saved_avatars", JSON.stringify([...nextMap.values()]));
    } catch {
      // ignore
    }
  }, []);

  const replaceSavedBookmarksMap = useCallback((nextMap: Map<number, SavedAvatar>) => {
    savedMapRef.current = nextMap;
    setSavedMap(nextMap);
    void replaceAllBookmarksInDb([...nextMap.values()]);
  }, []);

  const restoreRemovedBookmarks = useCallback(
    (removed: SavedAvatar[]) => {
      if (removed.length === 0) return;
      const next = new Map(savedMapRef.current);
      for (const item of removed) {
        next.set(item.id, item);
      }
      savedMapRef.current = next;
      setSavedMap(next);
      syncBookmarksFallback(next);
      void putBookmarksInDb(removed);
      pushToast(
        removed.length === 1
          ? `Restored @${removed[0].username || removed[0].id}`
          : `Restored ${removed.length} bookmarks`,
        "success"
      );
    },
    [pushToast, syncBookmarksFallback]
  );

  const removeBookmarksWithUndo = useCallback(
    (ids: number[], customLabel?: string) => {
      const removed: SavedAvatar[] = [];
      const next = new Map(savedMapRef.current);
      for (const id of ids) {
        const existing = next.get(id);
        if (existing) {
          removed.push(existing);
          next.delete(id);
        }
      }
      if (removed.length === 0) return;
      savedMapRef.current = next;
      setSavedMap(next);
      syncBookmarksFallback(next);
      void deleteBookmarksFromDb(removed.map((r) => r.id));

      const msg =
        customLabel ??
        (removed.length === 1
          ? `Removed @${removed[0].username || removed[0].id}`
          : `Removed ${removed.length} bookmarks`);
      pushToast(msg, "default", {
        label: "Undo",
        onClick: () => restoreRemovedBookmarks(removed),
      });
    },
    [pushToast, restoreRemovedBookmarks, syncBookmarksFallback]
  );

  const toggleSaveUser = useCallback(
    (user: AvatarUser, onTagClick?: () => void) => {
      if (savedMapRef.current.has(user.id)) {
        removeBookmarksWithUndo([user.id]);
        return;
      }
      const record: SavedAvatar = {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        savedAt: Date.now(),
        tags: [],
        note: "",
      };
      const next = new Map(savedMapRef.current);
      next.set(user.id, record);
      savedMapRef.current = next;
      setSavedMap(next);
      syncBookmarksFallback(next);
      void putBookmarksInDb([record]);
      pushToast(
        `Bookmarked @${user.username || user.id}`,
        "success",
        onTagClick ? { label: "Tag", onClick: onTagClick } : undefined
      );
    },
    [pushToast, removeBookmarksWithUndo, syncBookmarksFallback]
  );

  const updateBookmarkMeta = useCallback(
    (user: AvatarUser, patch: { tags?: string[]; note?: string }) => {
      const next = new Map(savedMapRef.current);
      const existing = next.get(user.id) || {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        savedAt: Date.now(),
        tags: [],
        note: "",
      };
      const updated = { ...existing, ...patch };
      next.set(user.id, updated);
      savedMapRef.current = next;
      setSavedMap(next);
      syncBookmarksFallback(next);
      void putBookmarksInDb([updated]);
    },
    [syncBookmarksFallback]
  );

  const toggleBookmarkItemTag = useCallback(
    (id: number, rawTag: string) => {
      const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
      if (!clean) return;
      const next = new Map(savedMapRef.current);
      const item = next.get(id);
      if (!item) return;
      const tags = item.tags || [];
      const nextTags = tags.includes(clean)
        ? tags.filter((t) => t !== clean)
        : [...tags, clean];
      const updated = { ...item, tags: nextTags };
      next.set(id, updated);
      savedMapRef.current = next;
      setSavedMap(next);
      syncBookmarksFallback(next);
      void putBookmarksInDb([updated]);
    },
    [syncBookmarksFallback]
  );

  const bulkAddBookmarkTag = useCallback(
    (ids: number[], rawTag: string) => {
      const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
      if (!clean || ids.length === 0) return;
      const next = new Map(savedMapRef.current);
      const changed: SavedAvatar[] = [];
      for (const id of ids) {
        const item = next.get(id);
        if (!item) continue;
        const tags = item.tags || [];
        if (!tags.includes(clean)) {
          const updated = { ...item, tags: [...tags, clean] };
          next.set(id, updated);
          changed.push(updated);
        }
      }
      if (changed.length === 0) return;
      savedMapRef.current = next;
      setSavedMap(next);
      syncBookmarksFallback(next);
      void putBookmarksInDb(changed);
      pushToast(`Tagged ${ids.length} player${ids.length === 1 ? "" : "s"} with #${clean}`, "success");
    },
    [pushToast, syncBookmarksFallback]
  );

  const bulkRemoveBookmarkTag = useCallback(
    (ids: number[], rawTag: string) => {
      const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
      if (!clean || ids.length === 0) return;
      const next = new Map(savedMapRef.current);
      const changed: SavedAvatar[] = [];
      for (const id of ids) {
        const item = next.get(id);
        if (!item) continue;
        const tags = item.tags || [];
        if (tags.includes(clean)) {
          const updated = { ...item, tags: tags.filter((t) => t !== clean) };
          next.set(id, updated);
          changed.push(updated);
        }
      }
      if (changed.length === 0) return;
      savedMapRef.current = next;
      setSavedMap(next);
      syncBookmarksFallback(next);
      void putBookmarksInDb(changed);
      pushToast(`Removed #${clean} from ${ids.length} player${ids.length === 1 ? "" : "s"}`);
    },
    [pushToast, syncBookmarksFallback]
  );

  const clearAllBookmarks = useCallback(() => {
    const allIds = [...savedMapRef.current.keys()];
    if (allIds.length === 0) return;
    removeBookmarksWithUndo(
      allIds,
      `Cleared all ${allIds.length} bookmark${allIds.length === 1 ? "" : "s"}`
    );
  }, [removeBookmarksWithUndo]);

  const togglePinBookmarkTag = useCallback((tag: string) => {
    const prev = pinnedTagsRef.current;
    const next = prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag];
    pinnedTagsRef.current = next;
    setPinnedTags(next);
    void setStudioMeta("pinnedTags", next);
  }, []);

  const renameBookmarkTagGlobally = useCallback(
    (oldTag: string, rawNewTag: string): { newTag: string; touched: number } | null => {
      const newTag = rawNewTag.trim().replace(/^#+/, "").toLowerCase();
      if (!newTag || newTag === oldTag) return null;
      let merged = false;
      const changed: SavedAvatar[] = [];
      const next = new Map(savedMapRef.current);
      for (const [id, item] of next) {
        const tags = item.tags || [];
        if (tags.includes(newTag)) merged = true;
        if (!tags.includes(oldTag)) continue;
        const replaced = tags.map((t) => (t === oldTag ? newTag : t));
        const updated = { ...item, tags: [...new Set(replaced)] };
        next.set(id, updated);
        changed.push(updated);
      }
      if (changed.length === 0) return null;
      savedMapRef.current = next;
      setSavedMap(next);
      syncBookmarksFallback(next);
      void putBookmarksInDb(changed);

      if (pinnedTagsRef.current.includes(oldTag)) {
        const updatedPinned = [
          ...new Set(pinnedTagsRef.current.map((t) => (t === oldTag ? newTag : t))),
        ];
        pinnedTagsRef.current = updatedPinned;
        setPinnedTags(updatedPinned);
        void setStudioMeta("pinnedTags", updatedPinned);
      }

      pushToast(
        merged ? `Merged #${oldTag} into #${newTag}` : `Renamed #${oldTag} to #${newTag}`,
        "success"
      );
      return { newTag, touched: changed.length };
    },
    [pushToast, syncBookmarksFallback]
  );

  const deleteBookmarkTagGlobally = useCallback(
    (tag: string) => {
      const affectedIds: number[] = [];
      const changed: SavedAvatar[] = [];
      const next = new Map(savedMapRef.current);
      for (const [id, item] of next) {
        const tags = item.tags || [];
        if (!tags.includes(tag)) continue;
        affectedIds.push(id);
        const updated = { ...item, tags: tags.filter((t) => t !== tag) };
        next.set(id, updated);
        changed.push(updated);
      }
      if (affectedIds.length === 0) return;

      const wasPinned = pinnedTagsRef.current.includes(tag);
      savedMapRef.current = next;
      setSavedMap(next);
      syncBookmarksFallback(next);
      void putBookmarksInDb(changed);

      if (wasPinned) {
        const updatedPinned = pinnedTagsRef.current.filter((t) => t !== tag);
        pinnedTagsRef.current = updatedPinned;
        setPinnedTags(updatedPinned);
        void setStudioMeta("pinnedTags", updatedPinned);
      }

      pushToast(
        `Deleted #${tag} from ${affectedIds.length} bookmark${affectedIds.length === 1 ? "" : "s"}`,
        "default",
        {
          label: "Undo",
          onClick: () => {
            const restored = new Map(savedMapRef.current);
            const restoredItems: SavedAvatar[] = [];
            for (const id of affectedIds) {
              const item = restored.get(id);
              if (!item) continue;
              const tags = item.tags || [];
              if (!tags.includes(tag)) {
                const updated = { ...item, tags: [...tags, tag] };
                restored.set(id, updated);
                restoredItems.push(updated);
              }
            }
            savedMapRef.current = restored;
            setSavedMap(restored);
            syncBookmarksFallback(restored);
            void putBookmarksInDb(restoredItems);
            if (wasPinned && !pinnedTagsRef.current.includes(tag)) {
              const updatedPinned = [...pinnedTagsRef.current, tag];
              pinnedTagsRef.current = updatedPinned;
              setPinnedTags(updatedPinned);
              void setStudioMeta("pinnedTags", updatedPinned);
            }
            pushToast(
              `Restored #${tag} to ${restoredItems.length} bookmark${restoredItems.length === 1 ? "" : "s"}`,
              "success"
            );
          },
        }
      );
    },
    [pushToast, syncBookmarksFallback]
  );

  const updateBookmarkedAvatarUrl = useCallback(
    (userId: number, url: string) => {
      const current = savedMapRef.current;
      const existing = current.get(userId);
      if (existing && existing.avatarUrl !== url) {
        const updated = { ...existing, avatarUrl: url };
        const next = new Map(current);
        next.set(userId, updated);
        savedMapRef.current = next;
        setSavedMap(next);
        syncBookmarksFallback(next);
        void putBookmarksInDb([updated]);
      }
      for (const map of fetchedBookmarkSpecsRef.current.values()) {
        map.delete(userId);
      }
      let hd720Map = fetchedBookmarkSpecsRef.current.get("Avatar:720x720");
      if (!hd720Map) {
        hd720Map = new Map<number, number>();
        fetchedBookmarkSpecsRef.current.set("Avatar:720x720", hd720Map);
      }
      hd720Map.set(userId, Date.now());
      setBookmarkThumbOverrides((prev) => {
        const next: Record<string, Record<number, string>> = {};
        for (const [k, map] of Object.entries(prev)) {
          if (userId in map) {
            const copy = { ...map };
            delete copy[userId];
            next[k] = copy;
          } else {
            next[k] = map;
          }
        }
        next["Avatar:720x720"] = { ...(next["Avatar:720x720"] || {}), [userId]: url };
        return next;
      });
    },
    [syncBookmarksFallback]
  );

  // ---------------------------------------------------------------------------
  // Wardrobe (Saved Accessories, Clothing, Faces, Bundles) CRUD & Tags
  // ---------------------------------------------------------------------------

  const restoreRemovedWardrobe = useCallback(
    (removed: SavedWardrobeItem[]) => {
      if (removed.length === 0) return;
      const next = new Map(wardrobeMapRef.current);
      for (const item of removed) next.set(item.key, item);
      wardrobeMapRef.current = next;
      setWardrobeMap(next);
      void putWardrobeItemsInDb(removed);
      pushToast(
        removed.length === 1
          ? `Restored "${removed[0].name}"`
          : `Restored ${removed.length} wardrobe items`,
        "success"
      );
    },
    [pushToast]
  );

  const removeWardrobeItemsWithUndo = useCallback(
    (keys: string[], customLabel?: string) => {
      const removed: SavedWardrobeItem[] = [];
      const next = new Map(wardrobeMapRef.current);
      for (const key of keys) {
        const existing = next.get(key);
        if (existing) {
          removed.push(existing);
          next.delete(key);
        }
      }
      if (removed.length === 0) return;
      wardrobeMapRef.current = next;
      setWardrobeMap(next);
      void deleteWardrobeItemsFromDb(removed.map((r) => r.key));

      const msg =
        customLabel ??
        (removed.length === 1
          ? `Removed "${removed[0].name}" from Accessories`
          : `Removed ${removed.length} items from Accessories`);
      pushToast(msg, "default", {
        label: "Undo",
        onClick: () => restoreRemovedWardrobe(removed),
      });
    },
    [pushToast, restoreRemovedWardrobe]
  );

  const saveItemsToWardrobe = useCallback(
    (
      inputs: WardrobeSaveInput[],
      opts?: { onAction?: (saved: SavedWardrobeItem[]) => void; actionLabel?: string }
    ): SavedWardrobeItem[] => {
      if (inputs.length === 0) return [];
      const now = Date.now();
      const next = new Map(wardrobeMapRef.current);
      const addedOrUpdated: SavedWardrobeItem[] = [];
      let newCount = 0;

      for (const raw of inputs) {
        if (!Number.isFinite(raw.id) || raw.id <= 0) continue;
        const itemType: "Asset" | "Bundle" = raw.itemType === "Bundle" ? "Bundle" : "Asset";
        const key = `${itemType}:${raw.id}`;
        const existing = next.get(key);
        const slotGroup = deriveWardrobeSlotGroup(raw.assetType, itemType);
        const catalogUrl =
          raw.catalogUrl ||
          (itemType === "Bundle"
            ? `https://www.roblox.com/bundles/${raw.id}`
            : `https://www.roblox.com/catalog/${raw.id}`);

        if (existing) {
          const updated: SavedWardrobeItem = {
            ...existing,
            name: raw.name || existing.name,
            assetType: raw.assetType || existing.assetType,
            slotGroup,
            creatorName: raw.creatorName ?? existing.creatorName,
            price: raw.price ?? existing.price,
            isOffSale: raw.isOffSale ?? existing.isOffSale,
            thumbnailUrl: raw.thumbnailUrl || existing.thumbnailUrl,
            catalogUrl,
            priceCheckedAt: now,
          };
          next.set(key, updated);
          addedOrUpdated.push(updated);
        } else {
          newCount += 1;
          const record: SavedWardrobeItem = {
            key,
            id: raw.id,
            itemType,
            name: raw.name || `${itemType} ${raw.id}`,
            assetType: raw.assetType || itemType,
            slotGroup,
            creatorName: raw.creatorName,
            price: raw.price,
            isOffSale: raw.isOffSale,
            thumbnailUrl: raw.thumbnailUrl,
            catalogUrl,
            savedAt: now,
            priceCheckedAt: now,
            favorite: false,
            tags: [],
            note: "",
          };
          next.set(key, record);
          addedOrUpdated.push(record);
        }
      }

      if (addedOrUpdated.length === 0) return [];
      wardrobeMapRef.current = next;
      setWardrobeMap(next);
      void putWardrobeItemsInDb(addedOrUpdated);

      const label =
        addedOrUpdated.length === 1
          ? newCount > 0
            ? `Saved "${addedOrUpdated[0].name}" to Accessories`
            : `"${addedOrUpdated[0].name}" is already in Accessories`
          : newCount > 0
            ? `Saved ${newCount} new item${newCount === 1 ? "" : "s"} to Accessories`
            : `All ${addedOrUpdated.length} items are already in Accessories`;

      pushToast(
        label,
        newCount > 0 ? "success" : "default",
        opts?.onAction
          ? {
              label: opts.actionLabel || "+ Tag",
              onClick: () => opts.onAction?.(addedOrUpdated),
            }
          : undefined
      );

      return addedOrUpdated;
    },
    [pushToast]
  );

  const toggleWardrobeItem = useCallback(
    (
      input: WardrobeSaveInput,
      opts?: { onAction?: (saved: SavedWardrobeItem) => void; actionLabel?: string }
    ): boolean => {
      const itemType: "Asset" | "Bundle" = input.itemType === "Bundle" ? "Bundle" : "Asset";
      const key = `${itemType}:${input.id}`;
      if (wardrobeMapRef.current.has(key)) {
        removeWardrobeItemsWithUndo([key]);
        return false;
      }
      const saved = saveItemsToWardrobe([input], {
        actionLabel: opts?.actionLabel,
        onAction: opts?.onAction ? (arr) => arr[0] && opts.onAction?.(arr[0]) : undefined,
      });
      return saved.length > 0;
    },
    [removeWardrobeItemsWithUndo, saveItemsToWardrobe]
  );

  const addWardrobeByInput = useCallback(
    async (
      rawInput: string,
      opts?: { onAction?: (saved: SavedWardrobeItem) => void; actionLabel?: string }
    ): Promise<SavedWardrobeItem | null> => {
      const parsed = parseCatalogInput(rawInput);
      if (!parsed) {
        pushToast("Enter a valid Roblox Asset ID or roblox.com/catalog/... URL", "error");
        return null;
      }

      try {
        const res = await fetch(
          `/api/catalog/assets/${parsed.id}?type=${encodeURIComponent(parsed.itemType)}`
        );
        const data = (await res.json().catch(() => ({}))) as Partial<CatalogItemSummaryResponse> & {
          error?: string;
        };
        if (!res.ok || !data.id) {
          throw new Error(data.error || `Item not found (HTTP ${res.status})`);
        }

        const saved = saveItemsToWardrobe(
          [
            {
              id: data.id,
              itemType: data.itemType || parsed.itemType,
              name: data.name || `${parsed.itemType} ${data.id}`,
              assetType: data.assetType || parsed.itemType,
              creatorName: data.creatorName ?? null,
              price: data.price ?? null,
              isOffSale: data.isOffSale ?? null,
              thumbnailUrl: data.thumbnailUrl ?? null,
              catalogUrl: data.catalogUrl,
            },
          ],
          {
            actionLabel: opts?.actionLabel,
            onAction: opts?.onAction ? (arr) => arr[0] && opts.onAction?.(arr[0]) : undefined,
          }
        );
        return saved[0] ?? null;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : "Failed to fetch catalog item", "error");
        return null;
      }
    },
    [pushToast, saveItemsToWardrobe]
  );

  const updateWardrobeItemMeta = useCallback(
    (key: string, patch: { favorite?: boolean; tags?: string[]; note?: string }) => {
      const existing = wardrobeMapRef.current.get(key);
      if (!existing) return;
      const updated: SavedWardrobeItem = { ...existing, ...patch };
      const next = new Map(wardrobeMapRef.current);
      next.set(key, updated);
      wardrobeMapRef.current = next;
      setWardrobeMap(next);
      void putWardrobeItemsInDb([updated]);
    },
    []
  );

  const toggleWardrobeItemTag = useCallback((key: string, rawTag: string) => {
    const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
    if (!clean) return;
    const existing = wardrobeMapRef.current.get(key);
    if (!existing) return;
    const tags = existing.tags || [];
    const nextTags = tags.includes(clean) ? tags.filter((t) => t !== clean) : [...tags, clean];
    const updated: SavedWardrobeItem = { ...existing, tags: nextTags };
    const next = new Map(wardrobeMapRef.current);
    next.set(key, updated);
    wardrobeMapRef.current = next;
    setWardrobeMap(next);
    void putWardrobeItemsInDb([updated]);
  }, []);

  const bulkAddWardrobeTag = useCallback(
    (keys: string[], rawTag: string) => {
      const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
      if (!clean || keys.length === 0) return;
      const next = new Map(wardrobeMapRef.current);
      const changed: SavedWardrobeItem[] = [];
      for (const key of keys) {
        const item = next.get(key);
        if (!item) continue;
        const tags = item.tags || [];
        if (!tags.includes(clean)) {
          const updated = { ...item, tags: [...tags, clean] };
          next.set(key, updated);
          changed.push(updated);
        }
      }
      if (changed.length === 0) return;
      wardrobeMapRef.current = next;
      setWardrobeMap(next);
      void putWardrobeItemsInDb(changed);
      pushToast(`Tagged ${keys.length} item${keys.length === 1 ? "" : "s"} with #${clean}`, "success");
    },
    [pushToast]
  );

  const bulkRemoveWardrobeTag = useCallback(
    (keys: string[], rawTag: string) => {
      const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
      if (!clean || keys.length === 0) return;
      const next = new Map(wardrobeMapRef.current);
      const changed: SavedWardrobeItem[] = [];
      for (const key of keys) {
        const item = next.get(key);
        if (!item) continue;
        const tags = item.tags || [];
        if (tags.includes(clean)) {
          const updated = { ...item, tags: tags.filter((t) => t !== clean) };
          next.set(key, updated);
          changed.push(updated);
        }
      }
      if (changed.length === 0) return;
      wardrobeMapRef.current = next;
      setWardrobeMap(next);
      void putWardrobeItemsInDb(changed);
      pushToast(`Removed #${clean} from ${keys.length} item${keys.length === 1 ? "" : "s"}`);
    },
    [pushToast]
  );

  const clearAllWardrobeItems = useCallback(() => {
    const allKeys = [...wardrobeMapRef.current.keys()];
    if (allKeys.length === 0) return;
    removeWardrobeItemsWithUndo(
      allKeys,
      `Cleared all ${allKeys.length} Wardrobe item${allKeys.length === 1 ? "" : "s"}`
    );
  }, [removeWardrobeItemsWithUndo]);

  const togglePinWardrobeTag = useCallback((tag: string) => {
    const prev = pinnedWardrobeTagsRef.current;
    const next = prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag];
    pinnedWardrobeTagsRef.current = next;
    setPinnedWardrobeTags(next);
    void setStudioMeta("pinnedWardrobeTags", next);
  }, []);

  const renameWardrobeTagGlobally = useCallback(
    (oldTag: string, rawNewTag: string): { newTag: string; touched: number } | null => {
      const newTag = rawNewTag.trim().replace(/^#+/, "").toLowerCase();
      if (!newTag || newTag === oldTag) return null;
      let merged = false;
      const changed: SavedWardrobeItem[] = [];
      const next = new Map(wardrobeMapRef.current);
      for (const [key, item] of next) {
        const tags = item.tags || [];
        if (tags.includes(newTag)) merged = true;
        if (!tags.includes(oldTag)) continue;
        const replaced = tags.map((t) => (t === oldTag ? newTag : t));
        const updated = { ...item, tags: [...new Set(replaced)] };
        next.set(key, updated);
        changed.push(updated);
      }
      if (changed.length === 0) return null;
      wardrobeMapRef.current = next;
      setWardrobeMap(next);
      void putWardrobeItemsInDb(changed);

      if (pinnedWardrobeTagsRef.current.includes(oldTag)) {
        const updatedPinned = [
          ...new Set(pinnedWardrobeTagsRef.current.map((t) => (t === oldTag ? newTag : t))),
        ];
        pinnedWardrobeTagsRef.current = updatedPinned;
        setPinnedWardrobeTags(updatedPinned);
        void setStudioMeta("pinnedWardrobeTags", updatedPinned);
      }

      pushToast(
        merged ? `Merged #${oldTag} into #${newTag}` : `Renamed #${oldTag} to #${newTag}`,
        "success"
      );
      return { newTag, touched: changed.length };
    },
    [pushToast]
  );

  const deleteWardrobeTagGlobally = useCallback(
    (tag: string) => {
      const affectedKeys: string[] = [];
      const changed: SavedWardrobeItem[] = [];
      const next = new Map(wardrobeMapRef.current);
      for (const [key, item] of next) {
        const tags = item.tags || [];
        if (!tags.includes(tag)) continue;
        affectedKeys.push(key);
        const updated = { ...item, tags: tags.filter((t) => t !== tag) };
        next.set(key, updated);
        changed.push(updated);
      }
      if (affectedKeys.length === 0) return;

      const wasPinned = pinnedWardrobeTagsRef.current.includes(tag);
      wardrobeMapRef.current = next;
      setWardrobeMap(next);
      void putWardrobeItemsInDb(changed);

      if (wasPinned) {
        const updatedPinned = pinnedWardrobeTagsRef.current.filter((t) => t !== tag);
        pinnedWardrobeTagsRef.current = updatedPinned;
        setPinnedWardrobeTags(updatedPinned);
        void setStudioMeta("pinnedWardrobeTags", updatedPinned);
      }

      pushToast(
        `Deleted #${tag} from ${affectedKeys.length} item${affectedKeys.length === 1 ? "" : "s"}`,
        "default",
        {
          label: "Undo",
          onClick: () => {
            const restored = new Map(wardrobeMapRef.current);
            const restoredItems: SavedWardrobeItem[] = [];
            for (const key of affectedKeys) {
              const item = restored.get(key);
              if (!item) continue;
              const tags = item.tags || [];
              if (!tags.includes(tag)) {
                const updated = { ...item, tags: [...tags, tag] };
                restored.set(key, updated);
                restoredItems.push(updated);
              }
            }
            wardrobeMapRef.current = restored;
            setWardrobeMap(restored);
            void putWardrobeItemsInDb(restoredItems);
            if (wasPinned && !pinnedWardrobeTagsRef.current.includes(tag)) {
              const updatedPinned = [...pinnedWardrobeTagsRef.current, tag];
              pinnedWardrobeTagsRef.current = updatedPinned;
              setPinnedWardrobeTags(updatedPinned);
              void setStudioMeta("pinnedWardrobeTags", updatedPinned);
            }
          },
        }
      );
    },
    [pushToast]
  );

  const refreshWardrobePrices = useCallback(async () => {
    const items = [...wardrobeMapRef.current.values()];
    if (items.length === 0) return;

    try {
      const updatedRecords: SavedWardrobeItem[] = [];
      const next = new Map(wardrobeMapRef.current);
      const now = Date.now();

      for (let i = 0; i < items.length; i += 100) {
        const chunk = items.slice(i, i + 100);
        const res = await fetch("/api/catalog/refresh-prices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: chunk.map((c) => ({ id: c.id, itemType: c.itemType })),
          }),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          items?: Record<
            string,
            {
              price: number | null;
              isOffSale: boolean | null;
              creatorName?: string | null;
              name?: string;
              thumbnailUrl?: string | null;
            }
          >;
        };
        for (const [key, patch] of Object.entries(data.items || {})) {
          const existing = next.get(key);
          if (!existing) continue;
          const merged: SavedWardrobeItem = {
            ...existing,
            name: patch.name || existing.name,
            creatorName: patch.creatorName ?? existing.creatorName,
            price: patch.price,
            isOffSale: patch.isOffSale,
            thumbnailUrl: patch.thumbnailUrl || existing.thumbnailUrl,
            priceCheckedAt: now,
          };
          next.set(key, merged);
          updatedRecords.push(merged);
        }
      }

      if (updatedRecords.length > 0) {
        wardrobeMapRef.current = next;
        setWardrobeMap(next);
        void putWardrobeItemsInDb(updatedRecords);
      }
      pushToast(`Refreshed ${updatedRecords.length} accessory prices`, "success");
    } catch {
      pushToast("Failed to refresh accessory prices", "error");
    }
  }, [pushToast]);

  // ---------------------------------------------------------------------------
  // Saved Outfits (Snapshots & Custom Outfits) CRUD & Tags
  // ---------------------------------------------------------------------------

  const restoreRemovedOutfits = useCallback(
    (removed: CustomOutfit[]) => {
      if (removed.length === 0) return;
      const next = new Map(outfitsMapRef.current);
      for (const item of removed) next.set(item.id, item);
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void putOutfitsInDb(removed);
      pushToast(
        removed.length === 1
          ? `Restored "${removed[0].name}"`
          : `Restored ${removed.length} saved outfits`,
        "success"
      );
    },
    [pushToast]
  );

  const removeOutfitsWithUndo = useCallback(
    (ids: string[], customLabel?: string) => {
      const removed: CustomOutfit[] = [];
      const next = new Map(outfitsMapRef.current);
      for (const id of ids) {
        const existing = next.get(id);
        if (existing) {
          removed.push(existing);
          next.delete(id);
        }
      }
      if (removed.length === 0) return;
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void deleteOutfitsFromDb(removed.map((r) => r.id));

      const msg =
        customLabel ??
        (removed.length === 1
          ? `Deleted outfit "${removed[0].name}"`
          : `Deleted ${removed.length} outfits`);
      pushToast(msg, "default", {
        label: "Undo",
        onClick: () => restoreRemovedOutfits(removed),
      });
    },
    [pushToast, restoreRemovedOutfits]
  );

  const saveCustomOutfit = useCallback((outfit: CustomOutfit) => {
    const clean = { ...outfit } as CustomOutfit & { source?: unknown };
    if ("source" in clean) delete clean.source;
    const next = new Map(outfitsMapRef.current);
    next.set(clean.id, clean);
    outfitsMapRef.current = next;
    setOutfitsMap(next);
    void putOutfitsInDb([clean]);
  }, []);

  const updateActiveOutfitHistory = useCallback(
    (next: OutfitDraftHistory, opts?: { immediate?: boolean }) => {
      const capped: OutfitDraftHistory = {
        past: next.past.slice(-25),
        future: next.future.slice(0, 25),
      };
      activeOutfitHistoryRef.current = capped;
      setActiveOutfitHistory(capped);
      if (historySaveTimerRef.current) {
        clearTimeout(historySaveTimerRef.current);
        historySaveTimerRef.current = null;
      }
      if (opts?.immediate) {
        void setStudioMeta("activeOutfitHistory", capped);
        return;
      }
      historySaveTimerRef.current = setTimeout(() => {
        historySaveTimerRef.current = null;
        void setStudioMeta("activeOutfitHistory", activeOutfitHistoryRef.current);
      }, 300);
    },
    []
  );

  const updateActiveOutfitDraft = useCallback(
    (draft: OutfitDraft | null, opts?: { immediate?: boolean }) => {
      activeOutfitDraftRef.current = draft;
      setActiveOutfitDraft(draft);
      if (draftSaveTimerRef.current) {
        clearTimeout(draftSaveTimerRef.current);
        draftSaveTimerRef.current = null;
      }
      if (opts?.immediate || draft === null) {
        void setStudioMeta("activeOutfitDraft", draft);
        return;
      }
      draftSaveTimerRef.current = setTimeout(() => {
        draftSaveTimerRef.current = null;
        void setStudioMeta("activeOutfitDraft", activeOutfitDraftRef.current);
      }, 300);
    },
    []
  );

  const saveDraftAsOutfit = useCallback(
    (params: {
      draft: OutfitDraft;
      mode: "save" | "save-as-new";
      name?: string;
      thumbnailDataUrl?: string | null;
      thumbnailMode?: CustomOutfit["thumbnailMode"];
    }): CustomOutfit => {
      const now = Date.now();
      const chosenName = params.name?.trim() || params.draft.name.trim() || "Untitled Outfit";
      const existing =
        params.mode === "save" && params.draft.linkedOutfitId
          ? outfitsMapRef.current.get(params.draft.linkedOutfitId) || null
          : null;

      let savedRecord: CustomOutfit;
      if (existing) {
        const nextRevisions = [
          {
            savedAt: existing.updatedAt,
            recipe: cloneOutfitRecipe(existing.recipe),
            thumbnailDataUrl: existing.thumbnailDataUrl,
          },
          ...(existing.revisions || []),
        ].slice(0, 5);

        savedRecord = {
          ...existing,
          name: chosenName,
          updatedAt: now,
          recipe: cloneOutfitRecipe(params.draft.recipe),
          thumbnailDataUrl:
            params.thumbnailDataUrl !== undefined
              ? params.thumbnailDataUrl || existing.thumbnailDataUrl
              : existing.thumbnailDataUrl,
          thumbnailMode:
            params.thumbnailDataUrl && params.thumbnailMode
              ? params.thumbnailMode
              : existing.thumbnailMode,
          revisions: nextRevisions,
        };
      } else {
        savedRecord = {
          id: crypto.randomUUID(),
          name: chosenName,
          createdAt: now,
          updatedAt: now,
          favorite: false,
          tags: [],
          note: "",
          thumbnailDataUrl: params.thumbnailDataUrl ?? null,
          thumbnailMode: params.thumbnailMode ?? "front-auto",
          recipe: cloneOutfitRecipe(params.draft.recipe),
          revisions: [],
        };
      }

      const next = new Map(outfitsMapRef.current);
      next.set(savedRecord.id, savedRecord);
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void putOutfitsInDb([savedRecord]);

      updateActiveOutfitDraft(
        {
          name: savedRecord.name,
          linkedOutfitId: savedRecord.id,
          dirty: false,
          updatedAt: now,
          recipe: cloneOutfitRecipe(savedRecord.recipe),
        },
        { immediate: true }
      );

      pushToast(
        existing ? `Saved "${savedRecord.name}"` : `Saved new outfit "${savedRecord.name}"`,
        "success"
      );
      return savedRecord;
    },
    [pushToast, updateActiveOutfitDraft]
  );

  const restoreOutfitRevision = useCallback(
    (outfitId: string, revisionIndex: number): CustomOutfit | null => {
      const existing = outfitsMapRef.current.get(outfitId);
      if (!existing) return null;
      const rev = existing.revisions?.[revisionIndex];
      if (!rev) return null;

      const now = Date.now();
      const nextRevisions = [
        {
          savedAt: existing.updatedAt,
          recipe: cloneOutfitRecipe(existing.recipe),
          thumbnailDataUrl: existing.thumbnailDataUrl,
        },
        ...(existing.revisions || []).filter((_, idx) => idx !== revisionIndex),
      ].slice(0, 5);

      const restored: CustomOutfit = {
        ...existing,
        updatedAt: now,
        recipe: cloneOutfitRecipe(rev.recipe),
        thumbnailDataUrl:
          rev.thumbnailDataUrl !== undefined ? rev.thumbnailDataUrl : existing.thumbnailDataUrl,
        revisions: nextRevisions,
      };

      const next = new Map(outfitsMapRef.current);
      next.set(restored.id, restored);
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void putOutfitsInDb([restored]);

      if (activeOutfitDraftRef.current?.linkedOutfitId === restored.id) {
        updateActiveOutfitDraft(
          {
            name: restored.name,
            linkedOutfitId: restored.id,
            dirty: false,
            updatedAt: now,
            recipe: cloneOutfitRecipe(restored.recipe),
          },
          { immediate: true }
        );
      }

      pushToast(`Restored revision of "${restored.name}"`, "success");
      return restored;
    },
    [pushToast, updateActiveOutfitDraft]
  );

  const duplicateCustomOutfit = useCallback(
    (outfitId: string): CustomOutfit | null => {
      const existing = outfitsMapRef.current.get(outfitId);
      if (!existing) return null;
      const now = Date.now();
      const copy: CustomOutfit = {
        ...existing,
        id: crypto.randomUUID(),
        name: `${existing.name} (Copy)`,
        createdAt: now,
        updatedAt: now,
        tags: [...(existing.tags || [])],
        recipe: cloneOutfitRecipe(existing.recipe),
        revisions: [],
      };
      const next = new Map(outfitsMapRef.current);
      next.set(copy.id, copy);
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void putOutfitsInDb([copy]);
      pushToast(`Duplicated "${existing.name}"`, "success");
      return copy;
    },
    [pushToast]
  );

  const renderOutfitThumbnail = useCallback(
    async (
      outfitId: string,
      opts?: { forceRefresh?: boolean; silent?: boolean }
    ): Promise<string | null> => {
      const target = outfitsMapRef.current.get(outfitId);
      if (!target) return null;
      if (renderingOutfitIdsRef.current.has(outfitId)) return null;

      const nextSet = new Set(renderingOutfitIdsRef.current);
      nextSet.add(outfitId);
      renderingOutfitIdsRef.current = nextSet;
      setRenderingOutfitIds(nextSet);

      try {
        const res = await fetch("/api/outfits/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "2d",
            size: "420x420",
            recipe: target.recipe,
            forceRefresh: Boolean(opts?.forceRefresh),
          }),
        });

        const data = (await res.json().catch(() => ({}))) as Partial<OutfitRender2DResponse> & {
          error?: string;
          code?: string;
        };

        if (!res.ok || !data.dataUrl) {
          if (!opts?.silent) {
            if (res.status === 401 || data.code === "MISSING_COOKIE" || data.code === "INVALID_COOKIE") {
              pushToast(
                "Connect your Roblox account to render this outfit",
                "error",
                {
                  label: "Connect",
                  onClick: () => setAccountOpen(true),
                }
              );
            } else {
              pushToast(data.error || `Failed to render outfit (HTTP ${res.status})`, "error");
            }
          }
          return null;
        }

        const compressed = await compressDataUrlToWebP(data.dataUrl);
        const latest = outfitsMapRef.current.get(outfitId);
        if (!latest) return compressed;

        const updated: CustomOutfit = {
          ...latest,
          thumbnailDataUrl: compressed,
          thumbnailMode: "roblox-render",
        };
        const nextMap = new Map(outfitsMapRef.current);
        nextMap.set(outfitId, updated);
        outfitsMapRef.current = nextMap;
        setOutfitsMap(nextMap);
        void putOutfitsInDb([updated]);

        if (!opts?.silent) {
          pushToast(`Rendered "${updated.name}"`, "success");
        }
        return compressed;
      } catch (err) {
        if (!opts?.silent) {
          pushToast(err instanceof Error ? err.message : "Failed to render outfit", "error");
        }
        return null;
      } finally {
        const cleaned = new Set(renderingOutfitIdsRef.current);
        cleaned.delete(outfitId);
        renderingOutfitIdsRef.current = cleaned;
        setRenderingOutfitIds(cleaned);
      }
    },
    [pushToast]
  );

  const snapshotPlayerOutfit = useCallback(
    async (
      user: AvatarUser,
      opts?: { name?: string; onAction?: (outfit: CustomOutfit) => void; actionLabel?: string }
    ): Promise<CustomOutfit | null> => {
      try {
        const res = await fetch(`/api/users/${user.id}/avatar-spec`);
        const data = (await res.json().catch(() => ({}))) as Partial<AvatarSpecResponse> & {
          error?: string;
        };
        if (!res.ok || !data.recipe) {
          throw new Error(data.error || `Failed to copy avatar outfit (HTTP ${res.status})`);
        }

        const now = Date.now();
        const defaultName = data.user?.username || user.username || data.user?.displayName || "Outfit";
        const chosenName = opts?.name?.trim() || defaultName;

        const outfit: CustomOutfit = {
          id: crypto.randomUUID(),
          name: chosenName,
          createdAt: now,
          updatedAt: now,
          favorite: false,
          tags: [],
          note: "",
          thumbnailDataUrl: null,
          thumbnailMode: "roblox-render",
          recipe: data.recipe,
          revisions: [],
        };

        const next = new Map(outfitsMapRef.current);
        next.set(outfit.id, outfit);
        outfitsMapRef.current = next;
        setOutfitsMap(next);
        void putOutfitsInDb([outfit]);

        // Generate actual render strictly from the outfit's copied recipe
        void renderOutfitThumbnail(outfit.id, { silent: true });

        pushToast(
          `Saved outfit "${outfit.name}"`,
          "success",
          opts?.onAction
            ? {
                label: opts.actionLabel || "View",
                onClick: () => opts.onAction?.(outfit),
              }
            : undefined
        );
        return outfit;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : "Failed to save outfit", "error");
        return null;
      }
    },
    [pushToast, renderOutfitThumbnail]
  );

  const snapshotRobloxOutfit = useCallback(
    async (
      outfitId: number,
      opts?: {
        name?: string;
        fallbackName?: string;
        onAction?: (outfit: CustomOutfit) => void;
        actionLabel?: string;
      }
    ): Promise<CustomOutfit | null> => {
      try {
        const res = await fetch(`/api/outfits/${outfitId}`);
        const data = (await res.json().catch(() => ({}))) as Partial<RobloxOutfitSpecResponse> & {
          error?: string;
        };
        if (!res.ok || !data.recipe) {
          throw new Error(data.error || `Failed to load Roblox outfit (HTTP ${res.status})`);
        }

        const now = Date.now();
        const chosenName =
          opts?.name?.trim() || data.name || opts?.fallbackName || `Outfit ${outfitId}`;

        const outfit: CustomOutfit = {
          id: crypto.randomUUID(),
          name: chosenName,
          createdAt: now,
          updatedAt: now,
          favorite: false,
          tags: [],
          note: "",
          thumbnailDataUrl: null,
          thumbnailMode: "roblox-render",
          recipe: data.recipe,
          revisions: [],
        };

        const next = new Map(outfitsMapRef.current);
        next.set(outfit.id, outfit);
        outfitsMapRef.current = next;
        setOutfitsMap(next);
        void putOutfitsInDb([outfit]);

        // Generate actual render strictly from the outfit's copied recipe
        void renderOutfitThumbnail(outfit.id, { silent: true });

        pushToast(
          `Saved outfit "${outfit.name}"`,
          "success",
          opts?.onAction
            ? {
                label: opts.actionLabel || "View",
                onClick: () => opts.onAction?.(outfit),
              }
            : undefined
        );
        return outfit;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : "Failed to save outfit", "error");
        return null;
      }
    },
    [pushToast, renderOutfitThumbnail]
  );

  const updateOutfitMeta = useCallback(
    (
      id: string,
      patch: { name?: string; favorite?: boolean; tags?: string[]; note?: string }
    ) => {
      const existing = outfitsMapRef.current.get(id);
      if (!existing) return;
      const updated: CustomOutfit = {
        ...existing,
        ...patch,
        updatedAt: patch.name !== undefined ? Date.now() : existing.updatedAt,
      };
      const next = new Map(outfitsMapRef.current);
      next.set(id, updated);
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void putOutfitsInDb([updated]);
    },
    []
  );

  const toggleOutfitTag = useCallback((id: string, rawTag: string) => {
    const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
    if (!clean) return;
    const existing = outfitsMapRef.current.get(id);
    if (!existing) return;
    const tags = existing.tags || [];
    const nextTags = tags.includes(clean) ? tags.filter((t) => t !== clean) : [...tags, clean];
    const updated: CustomOutfit = { ...existing, tags: nextTags };
    const next = new Map(outfitsMapRef.current);
    next.set(id, updated);
    outfitsMapRef.current = next;
    setOutfitsMap(next);
    void putOutfitsInDb([updated]);
  }, []);

  const bulkAddOutfitTag = useCallback(
    (ids: string[], rawTag: string) => {
      const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
      if (!clean || ids.length === 0) return;
      const next = new Map(outfitsMapRef.current);
      const changed: CustomOutfit[] = [];
      for (const id of ids) {
        const item = next.get(id);
        if (!item) continue;
        const tags = item.tags || [];
        if (!tags.includes(clean)) {
          const updated = { ...item, tags: [...tags, clean] };
          next.set(id, updated);
          changed.push(updated);
        }
      }
      if (changed.length === 0) return;
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void putOutfitsInDb(changed);
      pushToast(`Tagged ${ids.length} outfit${ids.length === 1 ? "" : "s"} with #${clean}`, "success");
    },
    [pushToast]
  );

  const bulkRemoveOutfitTag = useCallback(
    (ids: string[], rawTag: string) => {
      const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
      if (!clean || ids.length === 0) return;
      const next = new Map(outfitsMapRef.current);
      const changed: CustomOutfit[] = [];
      for (const id of ids) {
        const item = next.get(id);
        if (!item) continue;
        const tags = item.tags || [];
        if (tags.includes(clean)) {
          const updated = { ...item, tags: tags.filter((t) => t !== clean) };
          next.set(id, updated);
          changed.push(updated);
        }
      }
      if (changed.length === 0) return;
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void putOutfitsInDb(changed);
      pushToast(`Removed #${clean} from ${ids.length} outfit${ids.length === 1 ? "" : "s"}`);
    },
    [pushToast]
  );

  const clearAllOutfits = useCallback(() => {
    const allIds = [...outfitsMapRef.current.keys()];
    if (allIds.length === 0) return;
    removeOutfitsWithUndo(
      allIds,
      `Cleared all ${allIds.length} saved outfit${allIds.length === 1 ? "" : "s"}`
    );
  }, [removeOutfitsWithUndo]);

  const togglePinOutfitTag = useCallback((tag: string) => {
    const prev = pinnedOutfitTagsRef.current;
    const next = prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag];
    pinnedOutfitTagsRef.current = next;
    setPinnedOutfitTags(next);
    void setStudioMeta("pinnedOutfitTags", next);
  }, []);

  const renameOutfitTagGlobally = useCallback(
    (oldTag: string, rawNewTag: string): { newTag: string; touched: number } | null => {
      const newTag = rawNewTag.trim().replace(/^#+/, "").toLowerCase();
      if (!newTag || newTag === oldTag) return null;
      let merged = false;
      const changed: CustomOutfit[] = [];
      const next = new Map(outfitsMapRef.current);
      for (const [id, item] of next) {
        const tags = item.tags || [];
        if (tags.includes(newTag)) merged = true;
        if (!tags.includes(oldTag)) continue;
        const replaced = tags.map((t) => (t === oldTag ? newTag : t));
        const updated = { ...item, tags: [...new Set(replaced)] };
        next.set(id, updated);
        changed.push(updated);
      }
      if (changed.length === 0) return null;
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void putOutfitsInDb(changed);

      if (pinnedOutfitTagsRef.current.includes(oldTag)) {
        const updatedPinned = [
          ...new Set(pinnedOutfitTagsRef.current.map((t) => (t === oldTag ? newTag : t))),
        ];
        pinnedOutfitTagsRef.current = updatedPinned;
        setPinnedOutfitTags(updatedPinned);
        void setStudioMeta("pinnedOutfitTags", updatedPinned);
      }

      pushToast(
        merged ? `Merged #${oldTag} into #${newTag}` : `Renamed #${oldTag} to #${newTag}`,
        "success"
      );
      return { newTag, touched: changed.length };
    },
    [pushToast]
  );

  const deleteOutfitTagGlobally = useCallback(
    (tag: string) => {
      const affectedIds: string[] = [];
      const changed: CustomOutfit[] = [];
      const next = new Map(outfitsMapRef.current);
      for (const [id, item] of next) {
        const tags = item.tags || [];
        if (!tags.includes(tag)) continue;
        affectedIds.push(id);
        const updated = { ...item, tags: tags.filter((t) => t !== tag) };
        next.set(id, updated);
        changed.push(updated);
      }
      if (affectedIds.length === 0) return;

      const wasPinned = pinnedOutfitTagsRef.current.includes(tag);
      outfitsMapRef.current = next;
      setOutfitsMap(next);
      void putOutfitsInDb(changed);

      if (wasPinned) {
        const updatedPinned = pinnedOutfitTagsRef.current.filter((t) => t !== tag);
        pinnedOutfitTagsRef.current = updatedPinned;
        setPinnedOutfitTags(updatedPinned);
        void setStudioMeta("pinnedOutfitTags", updatedPinned);
      }

      pushToast(
        `Deleted #${tag} from ${affectedIds.length} outfit${affectedIds.length === 1 ? "" : "s"}`,
        "default",
        {
          label: "Undo",
          onClick: () => {
            const restored = new Map(outfitsMapRef.current);
            const restoredItems: CustomOutfit[] = [];
            for (const id of affectedIds) {
              const item = restored.get(id);
              if (!item) continue;
              const tags = item.tags || [];
              if (!tags.includes(tag)) {
                const updated = { ...item, tags: [...tags, tag] };
                restored.set(id, updated);
                restoredItems.push(updated);
              }
            }
            outfitsMapRef.current = restored;
            setOutfitsMap(restored);
            void putOutfitsInDb(restoredItems);
            if (wasPinned && !pinnedOutfitTagsRef.current.includes(tag)) {
              const updatedPinned = [...pinnedOutfitTagsRef.current, tag];
              pinnedOutfitTagsRef.current = updatedPinned;
              setPinnedOutfitTags(updatedPinned);
              void setStudioMeta("pinnedOutfitTags", updatedPinned);
            }
          },
        }
      );
    },
    [pushToast]
  );

  const refreshOutfitPrices = useCallback(
    async (targetOutfitId?: string) => {
      const outfits = targetOutfitId
        ? [outfitsMapRef.current.get(targetOutfitId)].filter(Boolean) as CustomOutfit[]
        : [...outfitsMapRef.current.values()];
      if (outfits.length === 0) return;

      const uniqueAssetIds = new Set<number>();
      for (const o of outfits) {
        for (const item of o.recipe.items) {
          if (item.assetId > 0 && isWearableAsset(item)) uniqueAssetIds.add(item.assetId);
        }
      }
      const allIds = [...uniqueAssetIds];
      if (allIds.length === 0) return;

      try {
        const refreshedMap: Record<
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

        for (let i = 0; i < allIds.length; i += 100) {
          const chunk = allIds.slice(i, i + 100);
          const res = await fetch("/api/catalog/refresh-prices", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              items: chunk.map((id) => ({ id, itemType: "Asset" })),
            }),
          });
          if (!res.ok) continue;
          const data = (await res.json()) as { items?: typeof refreshedMap };
          Object.assign(refreshedMap, data.items || {});
        }

        const now = Date.now();
        const next = new Map(outfitsMapRef.current);
        const changedOutfits: CustomOutfit[] = [];

        for (const outfit of outfits) {
          let touched = false;
          const nextItems = outfit.recipe.items.map((entry) => {
            const patch = refreshedMap[`Asset:${entry.assetId}`];
            if (!patch) return entry;
            touched = true;
            const nextBundle =
              patch.bundle !== undefined ? patch.bundle : entry.cached?.bundle;
            return {
              ...entry,
              ...(patch.assetType && entry.assetType === "Asset"
                ? { assetType: patch.assetType }
                : {}),
              cached: {
                name: patch.name || entry.cached?.name || `Asset ${entry.assetId}`,
                creatorName: patch.creatorName ?? entry.cached?.creatorName ?? null,
                price: patch.price,
                isOffSale: patch.isOffSale,
                thumbnailUrl: patch.thumbnailUrl || entry.cached?.thumbnailUrl || null,
                priceCheckedAt: now,
                ...(nextBundle !== undefined ? { bundle: nextBundle } : {}),
              },
            };
          });
          if (touched) {
            const updated: CustomOutfit = {
              ...outfit,
              recipe: { ...outfit.recipe, items: nextItems },
            };
            next.set(outfit.id, updated);
            changedOutfits.push(updated);
          }
        }

        if (changedOutfits.length > 0) {
          outfitsMapRef.current = next;
          setOutfitsMap(next);
          void putOutfitsInDb(changedOutfits);

          const activeDraft = activeOutfitDraftRef.current;
          const matchedUpdated =
            activeDraft?.linkedOutfitId
              ? changedOutfits.find((o) => o.id === activeDraft.linkedOutfitId)
              : undefined;
          if (activeDraft && matchedUpdated) {
            updateActiveOutfitDraft({
              ...activeDraft,
              recipe: {
                ...activeDraft.recipe,
                items: activeDraft.recipe.items.map((entry) => {
                  const patch = refreshedMap[`Asset:${entry.assetId}`];
                  if (!patch) return entry;
                  const nextBundle =
                    patch.bundle !== undefined ? patch.bundle : entry.cached?.bundle;
                  return {
                    ...entry,
                    cached: {
                      name: patch.name || entry.cached?.name || `Asset ${entry.assetId}`,
                      creatorName: patch.creatorName ?? entry.cached?.creatorName ?? null,
                      price: patch.price,
                      isOffSale: patch.isOffSale,
                      thumbnailUrl: patch.thumbnailUrl || entry.cached?.thumbnailUrl || null,
                      priceCheckedAt: now,
                      ...(nextBundle !== undefined ? { bundle: nextBundle } : {}),
                    },
                  };
                }),
              },
            });
          }
        }
        pushToast("Refreshed outfit item prices", "success");
      } catch {
        pushToast("Failed to refresh outfit prices", "error");
      }
    },
    [pushToast, updateActiveOutfitDraft]
  );

  const allOutfitItems = useMemo(() => [...outfitsMap.values()], [outfitsMap]);
  const allWardrobeItems = useMemo(() => [...wardrobeMap.values()], [wardrobeMap]);

  const pinnedOutfitTagsSet = useMemo(() => new Set(pinnedOutfitTags), [pinnedOutfitTags]);
  const allOutfitTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allOutfitItems) {
      for (const t of item.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count, pinned: pinnedOutfitTagsSet.has(tag) }))
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          b.count - a.count ||
          a.tag.localeCompare(b.tag)
      );
  }, [allOutfitItems, pinnedOutfitTagsSet]);

  const pinnedWardrobeTagsSet = useMemo(() => new Set(pinnedWardrobeTags), [pinnedWardrobeTags]);
  const allWardrobeTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allWardrobeItems) {
      for (const t of item.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count, pinned: pinnedWardrobeTagsSet.has(tag) }))
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          b.count - a.count ||
          a.tag.localeCompare(b.tag)
      );
  }, [allWardrobeItems, pinnedWardrobeTagsSet]);

  const thumbType = prefs.thumbSize === "150x150" ? "AvatarHeadShot" : "Avatar";
  const thumbSpecKey = `${thumbType}:${prefs.thumbSize}`;
  const activeBookmarkOverrides = bookmarkThumbOverrides[thumbSpecKey];

  const allBookmarkItems = useMemo(() => {
    const items = [...savedMap.values()];
    if (!activeBookmarkOverrides) return items;
    return items.map((item) => {
      const override = activeBookmarkOverrides[item.id];
      return override ? { ...item, avatarUrl: override } : item;
    });
  }, [activeBookmarkOverrides, savedMap]);

  const pinnedTagsSet = useMemo(() => new Set(pinnedTags), [pinnedTags]);

  const allBookmarkTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allBookmarkItems) {
      for (const t of item.tags || []) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count, pinned: pinnedTagsSet.has(tag) }))
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          b.count - a.count ||
          a.tag.localeCompare(b.tag)
      );
  }, [allBookmarkItems, pinnedTagsSet]);

  const exportBackupJson = useCallback(() => {
    const payload = buildStudioBackupPayload({
      prefs,
      pinnedTags,
      pinnedOutfitTags,
      pinnedWardrobeTags,
      bookmarks: [...savedMapRef.current.values()],
      outfits: [...outfitsMap.values()],
      wardrobeItems: [...wardrobeMap.values()],
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const a = document.createElement("a");
    a.href = url;
    a.download = `avatar-studio-backup-${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    pushToast("Exported Studio backup (.json)", "success");
  }, [outfitsMap, pinnedOutfitTags, pinnedTags, pinnedWardrobeTags, prefs, pushToast, wardrobeMap]);

  const importBackupJson = useCallback(
    async (rawJson: string, mode: "merge" | "replace") => {
      try {
        const parsed = parseStudioBackupPayload(rawJson);
        const applied = await applyStudioBackupToDb(parsed, mode, {
          bookmarks: savedMapRef.current,
          outfits: outfitsMap,
          wardrobeItems: wardrobeMap,
          pinnedTags,
          pinnedOutfitTags,
          pinnedWardrobeTags,
        });

        prefsRef.current = applied.prefs;
        setPrefs(applied.prefs);
        savedMapRef.current = applied.bookmarks;
        setSavedMap(applied.bookmarks);
        outfitsMapRef.current = applied.outfits;
        setOutfitsMap(applied.outfits);
        wardrobeMapRef.current = applied.wardrobeItems;
        setWardrobeMap(applied.wardrobeItems);
        pinnedTagsRef.current = applied.pinnedTags;
        setPinnedTags(applied.pinnedTags);
        pinnedOutfitTagsRef.current = applied.pinnedOutfitTags;
        setPinnedOutfitTags(applied.pinnedOutfitTags);
        pinnedWardrobeTagsRef.current = applied.pinnedWardrobeTags;
        setPinnedWardrobeTags(applied.pinnedWardrobeTags);

        pushToast(
          `Imported backup (${applied.bookmarks.size} players, ${applied.outfits.size} outfits, ${applied.wardrobeItems.size} items)`,
          "success"
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : "Failed to import backup", "error");
      }
    },
    [outfitsMap, pinnedOutfitTags, pinnedTags, pinnedWardrobeTags, pushToast, wardrobeMap]
  );

  const value: StudioContextValue = {
    hydrated,
    prefs,
    updatePrefs,
    authSession,
    authSessionRef,
    authChecking,
    authNonce,
    refreshAuthSession,
    handleAuthVerified,
    handleAuthDisconnected,
    accountOpen,
    setAccountOpen,
    settingsOpen,
    setSettingsOpen,
    toasts,
    pushToast,
    dismissToast,
    copyText,
    seenIds,
    seenIdsRef,
    persistSeen,
    recordSeenUsers,
    savedMap,
    savedMapRef,
    pinnedTags,
    allBookmarkItems,
    allBookmarkTags,
    bookmarkThumbOverrides,
    setBookmarkThumbOverrides,
    bookmarkThumbOverridesRef,
    fetchedBookmarkSpecsRef,
    toggleSaveUser,
    updateBookmarkMeta,
    removeBookmarksWithUndo,
    clearAllBookmarks,
    toggleBookmarkItemTag,
    bulkAddBookmarkTag,
    bulkRemoveBookmarkTag,
    togglePinBookmarkTag,
    renameBookmarkTagGlobally,
    deleteBookmarkTagGlobally,
    updateBookmarkedAvatarUrl,
    replaceSavedBookmarksMap,
    outfitsMap,
    outfitsMapRef,
    allOutfitItems,
    allOutfitTags,
    pinnedOutfitTags,
    renderingOutfitIds,
    renderOutfitThumbnail,
    saveCustomOutfit,
    snapshotPlayerOutfit,
    snapshotRobloxOutfit,
    updateOutfitMeta,
    toggleOutfitTag,
    bulkAddOutfitTag,
    bulkRemoveOutfitTag,
    removeOutfitsWithUndo,
    clearAllOutfits,
    togglePinOutfitTag,
    renameOutfitTagGlobally,
    deleteOutfitTagGlobally,
    refreshOutfitPrices,
    wardrobeMap,
    wardrobeMapRef,
    allWardrobeItems,
    allWardrobeTags,
    pinnedWardrobeTags,
    saveItemsToWardrobe,
    toggleWardrobeItem,
    addWardrobeByInput,
    updateWardrobeItemMeta,
    toggleWardrobeItemTag,
    bulkAddWardrobeTag,
    bulkRemoveWardrobeTag,
    removeWardrobeItemsWithUndo,
    clearAllWardrobeItems,
    togglePinWardrobeTag,
    renameWardrobeTagGlobally,
    deleteWardrobeTagGlobally,
    refreshWardrobePrices,
    activeOutfitDraft,
    activeOutfitDraftRef,
    updateActiveOutfitDraft,
    activeOutfitHistory,
    activeOutfitHistoryRef,
    updateActiveOutfitHistory,
    saveDraftAsOutfit,
    restoreOutfitRevision,
    duplicateCustomOutfit,
    branches,
    setBranches,
    branchesRef,
    activeUserId,
    setActiveUserId,
    pagePrefetchRef,
    explorerMemoryRef,
    explorerBindings,
    setExplorerBindings,
    exportBackupJson,
    importBackupJson,
  };

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}
