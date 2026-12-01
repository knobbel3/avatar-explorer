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
  AvatarUser,
  CustomOutfit,
  FriendsPageResponse,
  OutfitDraft,
  SavedAvatar,
  SavedWardrobeItem,
  ToastItem,
  UserPreferences,
  WorkspaceBranch,
} from "@/lib/types";
import {
  applyStudioBackupToDb,
  buildStudioBackupPayload,
  DEFAULT_USER_PREFS,
  deleteBookmarksFromDb,
  hydrateStudioStorage,
  MAX_PERSISTED_SEEN,
  parseStudioBackupPayload,
  putBookmarksInDb,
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

const INITIAL_AUTH_SESSION: AuthSessionResponse = {
  status: "none",
  source: null,
  user: null,
  hasEnvCookie: false,
};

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

  // Custom Outfits & Wardrobe (IndexedDB-backed, populated across Slices 2-5)
  outfitsMap: Map<string, CustomOutfit>;
  wardrobeMap: Map<string, SavedWardrobeItem>;
  pinnedOutfitTags: string[];
  pinnedWardrobeTags: string[];
  activeOutfitDraft: OutfitDraft | null;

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
  const [authNonce, setAuthNonce] = useState(0);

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

  const authSessionRef = useRef<AuthSessionResponse>(authSession);
  authSessionRef.current = authSession;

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

      setOutfitsMap(new Map(data.outfits.map((o) => [o.id, o])));
      setWardrobeMap(new Map(data.wardrobeItems.map((w) => [w.key, w])));

      pinnedTagsRef.current = data.pinnedTags;
      setPinnedTags(data.pinnedTags);
      setPinnedOutfitTags(data.pinnedOutfitTags);
      setPinnedWardrobeTags(data.pinnedWardrobeTags);
      setActiveOutfitDraft(data.activeOutfitDraft);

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
      setAuthNonce((n) => n + 1);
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
      setAuthNonce((n) => n + 1);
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
        setOutfitsMap(applied.outfits);
        setWardrobeMap(applied.wardrobeItems);
        pinnedTagsRef.current = applied.pinnedTags;
        setPinnedTags(applied.pinnedTags);
        setPinnedOutfitTags(applied.pinnedOutfitTags);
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
    wardrobeMap,
    pinnedOutfitTags,
    pinnedWardrobeTags,
    activeOutfitDraft,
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
