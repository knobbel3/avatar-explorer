"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AuthSessionResponse,
  AvatarSize,
  AvatarUser,
  BookmarkSort,
  BookmarkStatusFilter,
  FriendsMode,
  FriendsPageResponse,
  SavedAvatar,
  SearchUsersResponse,
  ThumbnailType,
  ToastItem,
  UserPreferences,
  WorkspaceBranch,
} from "@/lib/types";
import { AvatarCard, AvatarSkeletonCard } from "./AvatarCard";
import { BookmarksView } from "./BookmarksView";
import { ContextStrip } from "./ContextStrip";
import { ExplorationSidebar } from "./ExplorationSidebar";
import { QuickLookModal } from "./QuickLookModal";
import { ToastHost } from "./ToastHost";
import { TopBar } from "./TopBar";

type ViewMode = "empty" | "search" | "friends" | "bookmarks";

const DEFAULT_PREFS: UserPreferences = {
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

function isDeletedOrBlankUser(u: AvatarUser): boolean {
  if (u.isDeleted) return true;
  if (u.username === "Account Deleted") return true;
  if (!u.avatarUrl) return true;
  if (u.avatarState && u.avatarState !== "Completed") return true;
  if (u.avatarUrl.includes("/UnapprovedImage/")) return true;
  return false;
}

const MAX_PERSISTED_SEEN = 5000;

class ClientApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function warmImages(items: AvatarUser[]): void {
  for (const item of items) {
    if (item.avatarUrl) {
      const img = new Image();
      img.decoding = "async";
      img.src = item.avatarUrl;
    }
  }
}

function dedupeUsers(items: AvatarUser[]): AvatarUser[] {
  const seen = new Set<number>();
  const out: AvatarUser[] = [];
  for (const u of items) {
    if (!Number.isFinite(u.id) || u.id <= 0 || seen.has(u.id)) continue;
    seen.add(u.id);
    out.push(u);
  }
  return out;
}

const INITIAL_AUTH_SESSION: AuthSessionResponse = {
  status: "none",
  source: null,
  user: null,
  hasEnvCookie: false,
};

export function AvatarExplorer() {
  const [hydrated, setHydrated] = useState(false);
  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_PREFS);
  const [authSession, setAuthSession] = useState<AuthSessionResponse>(INITIAL_AUTH_SESSION);
  const [authChecking, setAuthChecking] = useState(true);
  const [authNonce, setAuthNonce] = useState(0);

  const [searchInput, setSearchInput] = useState("");
  const [filterText, setFilterText] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("empty");
  const [searchResults, setSearchResults] = useState<AvatarUser[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  const [branches, setBranches] = useState<WorkspaceBranch[]>([]);
  const [activeUserId, setActiveUserId] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const [errorText, setErrorText] = useState("");

  const [seenIds, setSeenIds] = useState<Set<number>>(() => new Set());
  const [savedMap, setSavedMap] = useState<Map<number, SavedAvatar>>(() => new Map());

  const [quickLookUser, setQuickLookUser] = useState<AvatarUser | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [bookmarkSearch, setBookmarkSearch] = useState("");
  const [bookmarkSort, setBookmarkSort] = useState<BookmarkSort>("newest");
  const [bookmarkStatusFilter, setBookmarkStatusFilter] = useState<BookmarkStatusFilter>("all");
  const [bookmarkTagFilter, setBookmarkTagFilter] = useState<string | null>(null);
  const [refreshingBookmarks, setRefreshingBookmarks] = useState(false);

  const galleryPaneRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const pagePrefetchRef = useRef<Map<string, Promise<FriendsPageResponse>>>(new Map());
  const activePrefetchCountRef = useRef(0);
  const seenIdsRef = useRef<Set<number>>(seenIds);
  seenIdsRef.current = seenIds;

  const branchesRef = useRef<WorkspaceBranch[]>(branches);
  branchesRef.current = branches;

  const authSessionRef = useRef<AuthSessionResponse>(authSession);
  authSessionRef.current = authSession;

  const thumbType: ThumbnailType = prefs.thumbSize === "150x150" ? "AvatarHeadShot" : "Avatar";
  const activeBranch = useMemo(
    () => branches.find((b) => b.user.id === activeUserId) || null,
    [branches, activeUserId]
  );

  const pushToast = useCallback((message: string, tone: ToastItem["tone"] = "default") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2200);
  }, []);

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

  // Sync theme & plinth attributes to document root
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", prefs.theme);
    if (prefs.plinth === "studio") {
      document.documentElement.removeAttribute("data-plinth");
    } else {
      document.documentElement.setAttribute("data-plinth", prefs.plinth);
    }
  }, [prefs.theme, prefs.plinth]);

  const updatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem("roblox_studio_prefs", JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const persistSeen = useCallback((nextSeen: Set<number>) => {
    setSeenIds(nextSeen);
    try {
      const arr = [...nextSeen];
      const trimmed = arr.length > MAX_PERSISTED_SEEN ? arr.slice(arr.length - MAX_PERSISTED_SEEN) : arr;
      localStorage.setItem("roblox_seen_ids", JSON.stringify(trimmed));
    } catch {
      // ignore
    }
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

  const apiFetch = useCallback(async <T,>(url: string): Promise<T> => {
    const res = await fetch(url);
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    if (!res.ok) {
      throw new ClientApiError(data.error || `HTTP ${res.status}`, res.status, data.code);
    }
    return data as T;
  }, []);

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

  const buildFriendsUrl = useCallback(
    (userId: number, cursor: string, mode: FriendsMode = "paged", size: AvatarSize = prefs.thumbSize) => {
      const type: ThumbnailType = size === "150x150" ? "AvatarHeadShot" : "Avatar";
      const params = new URLSearchParams({
        mode,
        limit: "50",
        size,
        type,
      });
      if (cursor) params.set("cursor", cursor);
      return `/api/users/${userId}/friends?${params.toString()}`;
    },
    [prefs.thumbSize]
  );

  const fetchFriendsCached = useCallback(
    (
      userId: number,
      cursor: string,
      opts?: { mode?: FriendsMode; size?: AvatarSize }
    ): Promise<FriendsPageResponse> => {
      const mode = opts?.mode ?? "paged";
      const size = opts?.size ?? prefs.thumbSize;
      const url = buildFriendsUrl(userId, cursor, mode, size);
      const cached = pagePrefetchRef.current.get(url);
      if (cached) return cached;

      const promise = apiFetch<FriendsPageResponse>(url).catch((err) => {
        pagePrefetchRef.current.delete(url);
        throw err;
      });
      pagePrefetchRef.current.set(url, promise);
      return promise;
    },
    [apiFetch, buildFriendsUrl, prefs.thumbSize]
  );

  const enrichBranchSummary = useCallback(
    (userId: number, size = prefs.thumbSize) => {
      apiFetch<AvatarUser>(`/api/users/${userId}?size=${encodeURIComponent(size)}`)
        .then((summary) => {
          setBranches((prev) =>
            prev.map((b) => (b.user.id === userId ? { ...b, user: { ...b.user, ...summary } } : b))
          );
        })
        .catch(() => {});
    },
    [apiFetch, prefs.thumbSize]
  );

  // Quietly prefetch queued branch's first 50 friends
  const prefetchQueuedBranch = useCallback(
    async (userId: number) => {
      if (activePrefetchCountRef.current >= 2) return;
      if (authSessionRef.current.status !== "authenticated") return;

      activePrefetchCountRef.current += 1;
      setBranches((prev) =>
        prev.map((b) =>
          b.user.id === userId && b.friends.length === 0 ? { ...b, status: "prefetching" } : b
        )
      );

      try {
        const data = await fetchFriendsCached(userId, "");
        const deduped = dedupeUsers(data.friends || []);
        warmImages(deduped);
        setBranches((prev) =>
          prev.map((b) =>
            b.user.id === userId && b.friends.length === 0
              ? {
                  ...b,
                  friends: deduped,
                  nextCursor: data.nextCursor || null,
                  exhausted: !data.nextCursor,
                  status: "ready",
                }
              : b
          )
        );
      } catch {
        setBranches((prev) =>
          prev.map((b) => (b.user.id === userId && b.friends.length === 0 ? { ...b, status: "idle" } : b))
        );
      } finally {
        activePrefetchCountRef.current -= 1;
      }
    },
    [fetchFriendsCached]
  );

  // Load initial page for active branch (and prefetch page 2)
  const loadBranchInitial = useCallback(
    async (
      userId: number,
      opts?: { size?: AvatarSize; forceReload?: boolean }
    ) => {
      setErrorText("");
      const existing = branchesRef.current.find((b) => b.user.id === userId);
      if (existing && existing.friends.length > 0 && !opts?.forceReload) {
        // Snapshot seen before viewing if not snapshotted yet, then record seen
        if (!existing.seenSnapshotIds) {
          const snap = [...seenIdsRef.current];
          setBranches((prev) =>
            prev.map((b) => (b.user.id === userId ? { ...b, seenSnapshotIds: snap } : b))
          );
        }
        recordSeenUsers(existing.friends);
        if (existing.nextCursor) {
          fetchFriendsCached(userId, existing.nextCursor, opts)
            .then((next) => warmImages(next.friends || []))
            .catch(() => {});
        }
        return;
      }

      const seenSnap = [...seenIdsRef.current];
      setBranches((prev) =>
        prev.map((b) =>
          b.user.id === userId ? { ...b, status: "loading", seenSnapshotIds: seenSnap } : b
        )
      );

      try {
        const data = await fetchFriendsCached(userId, "", opts);
        const deduped = dedupeUsers(data.friends || []);
        warmImages(deduped);
        recordSeenUsers(deduped);

        setBranches((prev) =>
          prev.map((b) =>
            b.user.id === userId
              ? {
                  ...b,
                  friends: deduped,
                  nextCursor: data.nextCursor || null,
                  exhausted: !data.nextCursor,
                  status: "ready",
                }
              : b
          )
        );

        if (data.nextCursor) {
          fetchFriendsCached(userId, data.nextCursor, opts)
            .then((next) => warmImages(next.friends || []))
            .catch(() => {});
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to load friends";
        setErrorText(msg);
        setBranches((prev) =>
          prev.map((b) => (b.user.id === userId ? { ...b, status: "error" } : b))
        );
        if (err instanceof ClientApiError && (err.code === "MISSING_COOKIE" || err.status === 401 || err.status === 403)) {
          setAccountOpen(true);
          refreshAuthSession();
        }
      }
    },
    [fetchFriendsCached, recordSeenUsers, refreshAuthSession]
  );

  // Save current scroll position before switching branches
  const saveCurrentScroll = useCallback(() => {
    if (!activeUserId || !galleryPaneRef.current) return;
    const scrollTop = galleryPaneRef.current.scrollTop;
    setBranches((prev) =>
      prev.map((b) => (b.user.id === activeUserId ? { ...b, scrollY: scrollTop } : b))
    );
  }, [activeUserId]);

  const syncUrlUser = useCallback((userId: number | null) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (userId) url.searchParams.set("user", String(userId));
    else url.searchParams.delete("user");
    window.history.replaceState({}, "", url.toString());
  }, []);

  // Jump immediately into a user's friend branch
  const jumpToBranch = useCallback(
    async (user: AvatarUser, opts?: { viaUsername?: string; size?: AvatarSize }) => {
      saveCurrentScroll();
      setFilterText("");
      setViewMode("friends");
      setActiveUserId(user.id);
      syncUrlUser(user.id);

      const exists = branchesRef.current.find((b) => b.user.id === user.id);
      const via =
        opts?.viaUsername ??
        (activeBranch && activeBranch.user.id !== user.id ? activeBranch.user.username : undefined);

      if (!exists) {
        const newBranch: WorkspaceBranch = {
          user: {
            id: user.id,
            username: user.username || "",
            displayName: user.displayName || user.username || `User ${user.id}`,
            hasVerifiedBadge: Boolean(user.hasVerifiedBadge),
            avatarUrl: user.avatarUrl || null,
            friendsCount: user.friendsCount ?? null,
          },
          viaUsername: via,
          addedAt: Date.now(),
          friends: [],
          nextCursor: null,
          exhausted: false,
          status: "loading",
          scrollY: 0,
        };
        branchesRef.current = [...branchesRef.current, newBranch];
        setBranches(branchesRef.current);
      }

      if (!exists?.user.avatarUrl || exists?.user.friendsCount == null) {
        enrichBranchSummary(user.id, opts?.size);
      }

      await loadBranchInitial(user.id, opts);

      requestAnimationFrame(() => {
        if (galleryPaneRef.current) {
          const targetScroll = branchesRef.current.find((b) => b.user.id === user.id)?.scrollY ?? 0;
          galleryPaneRef.current.scrollTop = targetScroll;
        }
      });
    },
    [activeBranch, enrichBranchSummary, loadBranchInitial, saveCurrentScroll, syncUrlUser]
  );

  // Queue branch in sidebar without leaving current spot
  const queueBranch = useCallback(
    (user: AvatarUser) => {
      const existing = branchesRef.current.find((b) => b.user.id === user.id);
      if (existing) {
        pushToast(`@${user.username || user.id} is already in your sidebar`);
        return;
      }

      const via = activeBranch ? activeBranch.user.username || String(activeBranch.user.id) : undefined;
      const newBranch: WorkspaceBranch = {
        user: {
          id: user.id,
          username: user.username || "",
          displayName: user.displayName || user.username || `User ${user.id}`,
          hasVerifiedBadge: Boolean(user.hasVerifiedBadge),
          avatarUrl: user.avatarUrl || null,
          friendsCount: user.friendsCount ?? null,
        },
        viaUsername: via,
        addedAt: Date.now(),
        friends: [],
        nextCursor: null,
        exhausted: false,
        status: "idle",
        scrollY: 0,
      };

      branchesRef.current = [...branchesRef.current, newBranch];
      setBranches(branchesRef.current);
      if (!prefs.sidebarOpen) {
        updatePrefs({ sidebarOpen: true });
      }
      pushToast(`Queued @${user.username || user.id}`, "success");

      enrichBranchSummary(user.id);
      prefetchQueuedBranch(user.id);
    },
    [activeBranch, enrichBranchSummary, prefetchQueuedBranch, prefs.sidebarOpen, pushToast, updatePrefs]
  );

  // Append next page on infinite scroll
  const loadNextFriendsPage = useCallback(async () => {
    if (!activeBranch || loadingMore || !activeBranch.nextCursor) return;
    const userId = activeBranch.user.id;
    const cursor = activeBranch.nextCursor;
    setLoadingMore(true);

    try {
      const data = await fetchFriendsCached(userId, cursor);
      const incoming = data.friends || [];
      warmImages(incoming);
      recordSeenUsers(incoming);

      setBranches((prev) =>
        prev.map((b) => {
          if (b.user.id !== userId) return b;
          const merged = dedupeUsers([...b.friends, ...incoming]);
          return {
            ...b,
            friends: merged,
            nextCursor: data.nextCursor || null,
            exhausted: !data.nextCursor,
            status: "ready",
          };
        })
      );

      if (data.nextCursor) {
        fetchFriendsCached(userId, data.nextCursor)
          .then((next) => warmImages(next.friends || []))
          .catch(() => {});
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : "Failed to load more friends");
    } finally {
      setLoadingMore(false);
    }
  }, [activeBranch, fetchFriendsCached, loadingMore, recordSeenUsers]);

  // Load All Friends (up to 200) shortcut
  const handleLoadAll = useCallback(async () => {
    if (!activeBranch || loadingAll) return;
    const userId = activeBranch.user.id;
    setLoadingAll(true);
    setErrorText("");

    try {
      const data = await fetchFriendsCached(userId, "", { mode: "all" });
      const allFriends = dedupeUsers(data.friends || []);
      warmImages(allFriends);
      recordSeenUsers(allFriends);

      setBranches((prev) =>
        prev.map((b) =>
          b.user.id === userId
            ? {
                ...b,
                friends: allFriends,
                nextCursor: null,
                exhausted: true,
                status: "ready",
              }
            : b
        )
      );
      pushToast(`Loaded all ${allFriends.length} avatars`, "success");
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : "Load All failed");
    } finally {
      setLoadingAll(false);
    }
  }, [activeBranch, fetchFriendsCached, loadingAll, pushToast, recordSeenUsers]);

  // Omnibox search
  const runSearch = useCallback(
    async (rawQuery: string, size = prefs.thumbSize) => {
      const q = rawQuery.trim();
      if (!q) return;
      setErrorText("");
      setSearchLoading(true);

      try {
        const data = await apiFetch<SearchUsersResponse>(
          `/api/users/search?q=${encodeURIComponent(q)}&size=${encodeURIComponent(size)}`
        );
        const users = dedupeUsers(data.users || []);

        if (users.length === 1 && (/^\d+$/.test(q) || /roblox\.com\/users\/\d+/i.test(q))) {
          setSearchLoading(false);
          await jumpToBranch(users[0], { size });
          return;
        }

        saveCurrentScroll();
        setViewMode("search");
        setActiveUserId(null);
        syncUrlUser(null);
        setSearchResults(users);
        warmImages(users);
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : "Search failed");
      } finally {
        setSearchLoading(false);
      }
    },
    [apiFetch, jumpToBranch, prefs.thumbSize, saveCurrentScroll, syncUrlUser]
  );

  // Hydrate persistent state, migrate any legacy client cookie to HttpOnly, and restore ?user=
  useEffect(() => {
    let loadedPrefs = DEFAULT_PREFS;
    try {
      const rawPrefs = localStorage.getItem("roblox_studio_prefs");
      if (rawPrefs) {
        const parsed = JSON.parse(rawPrefs) as Partial<UserPreferences>;
        loadedPrefs = { ...DEFAULT_PREFS, ...parsed };
        // One-time upgrade so existing users get Hide Deleted on by default
        if (!localStorage.getItem("roblox_hide_deleted_default_v1")) {
          loadedPrefs = { ...loadedPrefs, hideBroken: true };
          localStorage.setItem("roblox_hide_deleted_default_v1", "1");
          localStorage.setItem("roblox_studio_prefs", JSON.stringify(loadedPrefs));
        }
        setPrefs(loadedPrefs);
      } else {
        localStorage.setItem("roblox_hide_deleted_default_v1", "1");
      }
    } catch {
      // ignore
    }

    try {
      const rawSaved = localStorage.getItem("roblox_saved_avatars");
      if (rawSaved) {
        const parsed = JSON.parse(rawSaved) as SavedAvatar[];
        setSavedMap(new Map(parsed.map((item) => [item.id, item])));
      }
    } catch {
      // ignore
    }

    try {
      const rawSeen = localStorage.getItem("roblox_seen_ids");
      if (rawSeen) {
        const parsed = JSON.parse(rawSeen) as number[];
        const set = new Set(parsed.filter((id) => Number.isFinite(id) && id > 0));
        seenIdsRef.current = set;
        setSeenIds(set);
      }
    } catch {
      // ignore
    }

    let restoredBranches: WorkspaceBranch[] = [];
    let restoredActiveId: number | null = null;
    try {
      const rawWorkspace = localStorage.getItem("roblox_workspace_v2");
      if (rawWorkspace) {
        const parsed = JSON.parse(rawWorkspace) as {
          activeUserId?: number | null;
          branches?: Array<{ user: AvatarUser; viaUsername?: string; addedAt: number }>;
        };
        if (Array.isArray(parsed.branches)) {
          restoredBranches = parsed.branches
            .filter((b) => b?.user?.id > 0)
            .map((b) => ({
              user: b.user,
              viaUsername: b.viaUsername,
              addedAt: b.addedAt || Date.now(),
              friends: [],
              nextCursor: null,
              exhausted: false,
              status: "idle" as const,
              scrollY: 0,
            }));
        }
        restoredActiveId = parsed.activeUserId ?? null;
      }
    } catch {
      // ignore
    }

    branchesRef.current = restoredBranches;
    setBranches(restoredBranches);
    setHydrated(true);

    const legacyCookie =
      localStorage.getItem("roblox_cookie") || sessionStorage.getItem("roblox_cookie") || "";
    if (legacyCookie) {
      localStorage.removeItem("roblox_cookie");
      sessionStorage.removeItem("roblox_cookie");
    }

    const urlUserParam = new URLSearchParams(window.location.search).get("user");
    const targetId = urlUserParam && /^\d+$/.test(urlUserParam) ? Number(urlUserParam) : restoredActiveId;

    (async () => {
      let currentSession = await refreshAuthSession();
      if (legacyCookie && currentSession.status === "none") {
        try {
          const res = await fetch("/api/auth/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              cookie: legacyCookie,
              sessionOnly: loadedPrefs.cookieSessionOnly,
            }),
          });
          if (res.ok) {
            const migrated = (await res.json()) as AuthSessionResponse;
            setAuthSession(migrated);
            currentSession = migrated;
          }
        } catch {
          // ignore migration error
        }
      }

      if (targetId && targetId > 0) {
        const found = restoredBranches.find((b) => b.user.id === targetId);
        const seedUser: AvatarUser = found?.user || {
          id: targetId,
          username: "",
          displayName: `User ${targetId}`,
          hasVerifiedBadge: false,
          avatarUrl: null,
        };
        jumpToBranch(seedUser, { size: loadedPrefs.thumbSize });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist open sidebar branches & activeUserId whenever they change
  useEffect(() => {
    if (!hydrated) return;
    try {
      const compact = {
        activeUserId,
        branches: branches.map((b) => ({
          user: b.user,
          viaUsername: b.viaUsername,
          addedAt: b.addedAt,
        })),
      };
      localStorage.setItem("roblox_workspace_v2", JSON.stringify(compact));
    } catch {
      // ignore
    }
  }, [hydrated, branches, activeUserId]);

  // IntersectionObserver for seamless infinite scroll
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = galleryPaneRef.current;
    if (!sentinel || !root || viewMode !== "friends" || !activeBranch?.nextCursor) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadNextFriendsPage();
        }
      },
      { root, rootMargin: "650px" }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [activeBranch?.nextCursor, loadNextFriendsPage, viewMode]);

  const persistBookmarks = useCallback((nextMap: Map<number, SavedAvatar>) => {
    try {
      localStorage.setItem("roblox_saved_avatars", JSON.stringify([...nextMap.values()]));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const toggleSaveUser = useCallback(
    (user: AvatarUser) => {
      setSavedMap((prev) => {
        const next = new Map(prev);
        if (next.has(user.id)) {
          next.delete(user.id);
          pushToast(`Removed @${user.username || user.id}`);
        } else {
          next.set(user.id, {
            id: user.id,
            username: user.username,
            displayName: user.displayName,
            avatarUrl: user.avatarUrl,
            savedAt: Date.now(),
            checked: false,
            tags: [],
            note: "",
          });
          pushToast(`Bookmarked @${user.username || user.id}`, "success");
        }
        persistBookmarks(next);
        return next;
      });
    },
    [persistBookmarks, pushToast]
  );

  const updateBookmarkMeta = useCallback(
    (user: AvatarUser, patch: { checked?: boolean; tags?: string[]; note?: string }) => {
      setSavedMap((prev) => {
        const next = new Map(prev);
        const existing = next.get(user.id) || {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
          savedAt: Date.now(),
          checked: false,
          tags: [],
          note: "",
        };
        next.set(user.id, { ...existing, ...patch });
        persistBookmarks(next);
        return next;
      });
    },
    [persistBookmarks]
  );

  const toggleBookmarkChecked = useCallback(
    (id: number) => {
      setSavedMap((prev) => {
        const existing = prev.get(id);
        if (!existing) return prev;
        const next = new Map(prev);
        next.set(id, { ...existing, checked: !existing.checked });
        persistBookmarks(next);
        return next;
      });
    },
    [persistBookmarks]
  );

  const handleBulkAddTag = useCallback(
    (ids: number[], rawTag: string) => {
      const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
      if (!clean || ids.length === 0) return;
      setSavedMap((prev) => {
        const next = new Map(prev);
        for (const id of ids) {
          const item = next.get(id);
          if (!item) continue;
          const tags = item.tags || [];
          if (!tags.includes(clean)) {
            next.set(id, { ...item, tags: [...tags, clean] });
          }
        }
        persistBookmarks(next);
        return next;
      });
      pushToast(`Tagged ${ids.length} player${ids.length === 1 ? "" : "s"} with #${clean}`, "success");
    },
    [persistBookmarks, pushToast]
  );

  const handleBulkSetChecked = useCallback(
    (ids: number[], checked: boolean) => {
      if (ids.length === 0) return;
      setSavedMap((prev) => {
        const next = new Map(prev);
        for (const id of ids) {
          const item = next.get(id);
          if (item) next.set(id, { ...item, checked });
        }
        persistBookmarks(next);
        return next;
      });
      pushToast(
        `${checked ? "Checked" : "Unchecked"} ${ids.length} player${ids.length === 1 ? "" : "s"}`,
        "success"
      );
    },
    [persistBookmarks, pushToast]
  );

  const handleBulkRemove = useCallback(
    (ids: number[]) => {
      if (ids.length === 0) return;
      setSavedMap((prev) => {
        const next = new Map(prev);
        for (const id of ids) next.delete(id);
        persistBookmarks(next);
        return next;
      });
      pushToast(`Removed ${ids.length} bookmark${ids.length === 1 ? "" : "s"}`);
    },
    [persistBookmarks, pushToast]
  );

  const handleBulkQueue = useCallback(
    (users: AvatarUser[]) => {
      let queuedCount = 0;
      const via = "bookmarks";
      const currentBranches = [...branchesRef.current];
      const existingIds = new Set(currentBranches.map((b) => b.user.id));

      for (const user of users) {
        if (existingIds.has(user.id)) continue;
        existingIds.add(user.id);
        queuedCount += 1;
        currentBranches.push({
          user: {
            id: user.id,
            username: user.username || "",
            displayName: user.displayName || user.username || `User ${user.id}`,
            hasVerifiedBadge: Boolean(user.hasVerifiedBadge),
            avatarUrl: user.avatarUrl || null,
            friendsCount: user.friendsCount ?? null,
          },
          viaUsername: via,
          addedAt: Date.now(),
          friends: [],
          nextCursor: null,
          exhausted: false,
          status: "idle",
          scrollY: 0,
        });
      }

      if (queuedCount === 0) {
        pushToast("Selected players are already in your sidebar");
        return;
      }

      branchesRef.current = currentBranches;
      setBranches(currentBranches);
      if (!prefs.sidebarOpen) updatePrefs({ sidebarOpen: true });
      pushToast(`Queued ${queuedCount} player${queuedCount === 1 ? "" : "s"} into sidebar`, "success");

      for (const user of users) {
        enrichBranchSummary(user.id);
        prefetchQueuedBranch(user.id);
      }
    },
    [enrichBranchSummary, prefetchQueuedBranch, prefs.sidebarOpen, pushToast, updatePrefs]
  );

  const handleRefreshBookmarkRenders = useCallback(async () => {
    const allIds = [...savedMap.keys()];
    if (allIds.length === 0 || refreshingBookmarks) return;

    setRefreshingBookmarks(true);
    try {
      const updatedUrls = new Map<number, string>();
      for (let i = 0; i < allIds.length; i += 100) {
        const chunk = allIds.slice(i, i + 100);
        const res = await fetch("/api/thumbnails/avatars", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userIds: chunk, size: prefs.thumbSize, type: thumbType }),
        });
        if (!res.ok) continue;
        const payload = (await res.json()) as {
          data?: Array<{ targetId: number; imageUrl?: string }>;
        };
        for (const item of payload.data || []) {
          if (item.imageUrl) updatedUrls.set(item.targetId, item.imageUrl);
        }
      }

      setSavedMap((prev) => {
        const next = new Map(prev);
        for (const [id, url] of updatedUrls) {
          const item = next.get(id);
          if (item) next.set(id, { ...item, avatarUrl: url });
        }
        persistBookmarks(next);
        return next;
      });
      pushToast(`Refreshed ${updatedUrls.size} avatar render${updatedUrls.size === 1 ? "" : "s"}`, "success");
    } catch {
      pushToast("Failed to refresh renders", "error");
    } finally {
      setRefreshingBookmarks(false);
    }
  }, [persistBookmarks, prefs.thumbSize, pushToast, refreshingBookmarks, savedMap, thumbType]);

  const handleToggleBookmarksView = useCallback(() => {
    if (viewMode === "bookmarks") {
      if (activeBranch) {
        setViewMode("friends");
        requestAnimationFrame(() => {
          if (galleryPaneRef.current) {
            galleryPaneRef.current.scrollTop = activeBranch.scrollY || 0;
          }
        });
      } else {
        setViewMode(searchResults.length > 0 ? "search" : "empty");
      }
      return;
    }
    saveCurrentScroll();
    setViewMode("bookmarks");
    requestAnimationFrame(() => {
      if (galleryPaneRef.current) galleryPaneRef.current.scrollTop = 0;
    });
  }, [activeBranch, saveCurrentScroll, searchResults.length, viewMode]);

  const allBookmarkItems = useMemo(() => [...savedMap.values()], [savedMap]);

  const allBookmarkTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allBookmarkItems) {
      for (const t of item.tags || []) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }));
  }, [allBookmarkItems]);

  const filteredBookmarks = useMemo(() => {
    const q = bookmarkSearch.trim().toLowerCase();
    const list = allBookmarkItems.filter((item) => {
      if (bookmarkStatusFilter === "checked" && !item.checked) return false;
      if (bookmarkStatusFilter === "unchecked" && item.checked) return false;
      if (bookmarkTagFilter && !(item.tags || []).includes(bookmarkTagFilter)) return false;
      if (q) {
        const hay = `${item.displayName} ${item.username} ${item.id} ${(item.tags || []).join(" ")} ${item.note || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (bookmarkSort === "oldest") return (a.savedAt || 0) - (b.savedAt || 0);
      if (bookmarkSort === "az") {
        return (a.displayName || a.username).localeCompare(b.displayName || b.username);
      }
      if (bookmarkSort === "unchecked") {
        const diff = Number(Boolean(a.checked)) - Number(Boolean(b.checked));
        if (diff !== 0) return diff;
      }
      return (b.savedAt || 0) - (a.savedAt || 0);
    });

    return list;
  }, [allBookmarkItems, bookmarkSearch, bookmarkSort, bookmarkStatusFilter, bookmarkTagFilter]);

  const handleCloseBranch = useCallback(
    (userId: number) => {
      const remaining = branchesRef.current.filter((b) => b.user.id !== userId);
      branchesRef.current = remaining;
      setBranches(remaining);

      if (activeUserId === userId) {
        if (remaining.length > 0) {
          jumpToBranch(remaining[remaining.length - 1].user);
        } else {
          setActiveUserId(null);
          setViewMode(searchResults.length > 0 ? "search" : "empty");
          syncUrlUser(null);
        }
      }
    },
    [activeUserId, jumpToBranch, searchResults.length, syncUrlUser]
  );

  const handleClearInactiveBranches = useCallback(() => {
    if (!activeUserId) {
      branchesRef.current = [];
      setBranches([]);
      return;
    }
    const kept = branchesRef.current.filter((b) => b.user.id === activeUserId);
    branchesRef.current = kept;
    setBranches(kept);
    pushToast("Cleared inactive branches");
  }, [activeUserId, pushToast]);

  const seenBeforeCurrentSet = useMemo(
    () => new Set(activeBranch?.seenSnapshotIds || []),
    [activeBranch?.seenSnapshotIds]
  );

  const queuedIdsSet = useMemo(() => new Set(branches.map((b) => b.user.id)), [branches]);

  const displayedUsers = useMemo(() => {
    if (viewMode === "search") return searchResults;
    if (viewMode === "bookmarks") {
      return filteredBookmarks.map((b) => ({
        id: b.id,
        username: b.username,
        displayName: b.displayName,
        hasVerifiedBadge: false,
        avatarUrl: b.avatarUrl,
      }));
    }
    if (viewMode !== "friends" || !activeBranch) return [];

    const q = filterText.trim().toLowerCase();
    return activeBranch.friends.filter((u) => {
      if (prefs.hideSeen && seenBeforeCurrentSet.has(u.id)) return false;
      if (prefs.hideBroken && isDeletedOrBlankUser(u)) return false;
      if (q) {
        const hay = `${u.displayName} ${u.username} ${u.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    activeBranch,
    filterText,
    filteredBookmarks,
    prefs.hideBroken,
    prefs.hideSeen,
    searchResults,
    seenBeforeCurrentSet,
    viewMode,
  ]);

  const quickLookIndex = useMemo(() => {
    if (!quickLookUser) return -1;
    return displayedUsers.findIndex((u) => u.id === quickLookUser.id);
  }, [displayedUsers, quickLookUser]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

      if (e.key === "Escape") {
        setQuickLookUser(null);
        setAccountOpen(false);
        setSettingsOpen(false);
        return;
      }

      if (inInput) return;

      if (quickLookUser) {
        if (e.key === "ArrowLeft" && quickLookIndex > 0) {
          e.preventDefault();
          setQuickLookUser(displayedUsers[quickLookIndex - 1]);
        } else if (e.key === "ArrowRight" && quickLookIndex >= 0 && quickLookIndex < displayedUsers.length - 1) {
          e.preventDefault();
          setQuickLookUser(displayedUsers[quickLookIndex + 1]);
        }
        return;
      }

      if (e.key === "[") {
        e.preventDefault();
        updatePrefs({ sidebarOpen: !prefs.sidebarOpen });
      } else if (e.key === "/") {
        e.preventDefault();
        document.querySelector<HTMLInputElement>(".omnibox input")?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [displayedUsers, prefs.sidebarOpen, quickLookIndex, quickLookUser, updatePrefs]);

  const handleAuthVerified = (nextSession: AuthSessionResponse, sessionOnly: boolean) => {
    setAuthSession(nextSession);
    setAuthNonce((n) => n + 1);
    updatePrefs({ cookieSessionOnly: sessionOnly });
    pagePrefetchRef.current.clear();
    setAccountOpen(false);
    setErrorText("");
    pushToast(
      nextSession.user ? `Signed in as @${nextSession.user.username}` : "Roblox account connected",
      "success"
    );

    if (viewMode === "friends" && activeBranch) {
      loadBranchInitial(activeBranch.user.id, { forceReload: true });
    }
  };

  const handleAuthDisconnected = (nextSession: AuthSessionResponse) => {
    setAuthSession(nextSession);
    setAuthNonce((n) => n + 1);
    pagePrefetchRef.current.clear();
    pushToast("Disconnected Roblox session");
  };

  const handlePrefsPatch = (patch: Partial<UserPreferences>) => {
    updatePrefs(patch);
    if (patch.thumbSize && patch.thumbSize !== prefs.thumbSize) {
      pagePrefetchRef.current.clear();
      if (viewMode === "friends" && activeBranch) {
        loadBranchInitial(activeBranch.user.id, { size: patch.thumbSize, forceReload: true });
      } else if (viewMode === "search" && searchInput.trim()) {
        runSearch(searchInput, patch.thumbSize);
      }
    }
  };

  const isInitialBranchLoading =
    viewMode === "friends" &&
    activeBranch?.status === "loading" &&
    activeBranch.friends.length === 0;

  return (
    <div className="app-shell">
      <TopBar
        searchInput={searchInput}
        bookmarksCount={savedMap.size}
        bookmarksActive={viewMode === "bookmarks"}
        authSession={authSession}
        authChecking={authChecking}
        prefs={prefs}
        accountOpen={accountOpen}
        settingsOpen={settingsOpen}
        onSearchInputChange={setSearchInput}
        onSubmitSearch={() => runSearch(searchInput)}
        onToggleSidebar={() => updatePrefs({ sidebarOpen: !prefs.sidebarOpen })}
        onToggleBookmarks={handleToggleBookmarksView}
        onToggleAccount={() => {
          setSettingsOpen(false);
          setAccountOpen((v) => !v);
        }}
        onCloseAccount={() => setAccountOpen(false)}
        onToggleSettings={() => {
          setAccountOpen(false);
          setSettingsOpen((v) => !v);
        }}
        onCloseSettings={() => setSettingsOpen(false)}
        onUpdatePrefs={handlePrefsPatch}
        onAuthVerified={handleAuthVerified}
        onAuthDisconnected={handleAuthDisconnected}
        onExploreSelf={(u) => jumpToBranch(u)}
      />

      <div className="shell-body">
        <ExplorationSidebar
          open={prefs.sidebarOpen}
          branches={branches}
          activeUserId={activeUserId}
          onSelectBranch={(userId) => {
            const target = branches.find((b) => b.user.id === userId);
            if (target) jumpToBranch(target.user);
          }}
          onCloseBranch={handleCloseBranch}
          onClearInactive={handleClearInactiveBranches}
        />

        <main ref={galleryPaneRef} className="gallery-pane">
          {viewMode === "friends" && activeBranch && (
            <ContextStrip
              user={activeBranch.user}
              loadedCount={activeBranch.friends.length}
              visibleCount={displayedUsers.length}
              filterText={filterText}
              hideSeen={prefs.hideSeen}
              hideBroken={prefs.hideBroken}
              seenTotal={seenIds.size}
              canLoadAll={
                !activeBranch.exhausted &&
                (activeBranch.user.friendsCount == null || activeBranch.user.friendsCount <= 200)
              }
              loadingAll={loadingAll}
              onFilterChange={setFilterText}
              onToggleHideSeen={() => updatePrefs({ hideSeen: !prefs.hideSeen })}
              onResetSeen={() => {
                persistSeen(new Set());
                setBranches((prev) => prev.map((b) => ({ ...b, seenSnapshotIds: [] })));
                pushToast("Cleared seen avatar history");
              }}
              onToggleHideBroken={() => updatePrefs({ hideBroken: !prefs.hideBroken })}
              onLoadAll={handleLoadAll}
              onInspectSeed={() => setQuickLookUser(activeBranch.user)}
              onCopyText={copyText}
            />
          )}

          {errorText && (
            <div className="error-banner">
              <span>{errorText}</span>
              <button
                type="button"
                className="pill-btn"
                onClick={() => setAccountOpen(true)}
              >
                Connect Account
              </button>
            </div>
          )}

          {viewMode === "empty" && !searchLoading && (
            <section className="hero-empty">
              <h2>Obsidian Avatar Discovery Studio</h2>
              <p>
                Search a starting player, scan crisp full-body renders on an infinite wall, and{" "}
                <strong>middle-click</strong> (or press <strong>+ Queue</strong>) on interesting
                avatars to preload their friend lists into your sidebar without losing your place.
              </p>

              <div className="seed-chips">
                {[
                  { id: "261", label: "Shedletsky" },
                  { id: "1", label: "Roblox" },
                  { id: "156", label: "builderman" },
                ].map((seed) => (
                  <button
                    key={seed.id}
                    type="button"
                    className="pill-btn"
                    onClick={() => {
                      setSearchInput(seed.id);
                      runSearch(seed.id);
                    }}
                  >
                    {seed.label} (#{seed.id})
                  </button>
                ))}
              </div>

              <div className="shortcuts-hint">
                <span>
                  <kbd>/</kbd> Search
                </span>
                <span>
                  <kbd>[</kbd> Sidebar
                </span>
                <span>
                  <kbd>Middle-click</kbd> Queue Branch
                </span>
                <span>
                  <kbd>←</kbd> <kbd>→</kbd> Quick-Look Step
                </span>
              </div>
            </section>
          )}

          {viewMode === "bookmarks" && (
            <BookmarksView
              allItems={allBookmarkItems}
              filteredItems={filteredBookmarks}
              allTags={allBookmarkTags}
              searchQuery={bookmarkSearch}
              sortBy={bookmarkSort}
              statusFilter={bookmarkStatusFilter}
              activeTag={bookmarkTagFilter}
              cardSize={prefs.cardSize}
              alwaysShowNames={prefs.alwaysShowNames}
              queuedIds={queuedIdsSet}
              refreshing={refreshingBookmarks}
              returnLabel={
                activeBranch
                  ? activeBranch.user.username
                    ? `@${activeBranch.user.username}`
                    : activeBranch.user.displayName
                  : null
              }
              onReturnToBranch={handleToggleBookmarksView}
              onSearchChange={setBookmarkSearch}
              onSortChange={setBookmarkSort}
              onStatusFilterChange={setBookmarkStatusFilter}
              onTagFilterChange={setBookmarkTagFilter}
              onRefreshRenders={handleRefreshBookmarkRenders}
              onQuickLook={setQuickLookUser}
              onToggleChecked={toggleBookmarkChecked}
              onQueueBranch={queueBranch}
              onJumpBranch={(u) => jumpToBranch(u)}
              onCopyText={copyText}
              onRemove={(id) => {
                setSavedMap((prev) => {
                  const next = new Map(prev);
                  next.delete(id);
                  persistBookmarks(next);
                  return next;
                });
                pushToast("Removed bookmark");
              }}
              onClearAll={() => {
                setSavedMap(new Map());
                localStorage.removeItem("roblox_saved_avatars");
                setBookmarkTagFilter(null);
                pushToast("Cleared all bookmarks");
              }}
              onBulkAddTag={handleBulkAddTag}
              onBulkSetChecked={handleBulkSetChecked}
              onBulkQueue={handleBulkQueue}
              onBulkRemove={handleBulkRemove}
            />
          )}

          {((viewMode !== "empty" && viewMode !== "bookmarks") || searchLoading) && (
            <>
              <section
                className="avatar-wall"
                style={{
                  gridTemplateColumns: `repeat(auto-fill, minmax(${prefs.cardSize}px, 1fr))`,
                }}
              >
                {(searchLoading || isInitialBranchLoading) &&
                  Array.from({ length: 18 }).map((_, idx) => <AvatarSkeletonCard key={`sk-${idx}`} />)}

                {!searchLoading &&
                  !isInitialBranchLoading &&
                  displayedUsers.map((user) => (
                    <AvatarCard
                      key={user.id}
                      user={user}
                      wasSeen={viewMode === "friends" && seenBeforeCurrentSet.has(user.id)}
                      isSaved={savedMap.has(user.id)}
                      isQueued={queuedIdsSet.has(user.id)}
                      alwaysShowNames={prefs.alwaysShowNames}
                      onQuickLook={setQuickLookUser}
                      onToggleSave={toggleSaveUser}
                      onQueueBranch={queueBranch}
                      onJumpBranch={(u) => jumpToBranch(u)}
                      onCopyUsername={(u) =>
                        copyText(u.username || String(u.id), `@${u.username || u.id}`)
                      }
                    />
                  ))}

                {loadingMore &&
                  Array.from({ length: 8 }).map((_, idx) => (
                    <AvatarSkeletonCard key={`more-sk-${idx}`} />
                  ))}
              </section>

              {viewMode === "friends" && activeBranch && !isInitialBranchLoading && (
                <div ref={sentinelRef} className="scroll-sentinel">
                  {activeBranch.nextCursor
                    ? loadingMore
                      ? "Loading next 50 avatars..."
                      : "Scroll for more"
                    : activeBranch.friends.length > 0
                      ? `End of friend list (${activeBranch.friends.length} avatars)`
                      : !errorText
                        ? "No visible friends found."
                        : ""}
                </div>
              )}
            </>
          )}
        </main>
      </div>

      <QuickLookModal
        user={quickLookUser}
        authNonce={authNonce}
        hasPrev={quickLookIndex > 0}
        hasNext={quickLookIndex >= 0 && quickLookIndex < displayedUsers.length - 1}
        bookmark={quickLookUser ? savedMap.get(quickLookUser.id) || null : null}
        existingTags={allBookmarkTags.map((t) => t.tag)}
        isQueued={quickLookUser ? queuedIdsSet.has(quickLookUser.id) : false}
        onClose={() => setQuickLookUser(null)}
        onStepPrev={() => {
          if (quickLookIndex > 0) setQuickLookUser(displayedUsers[quickLookIndex - 1]);
        }}
        onStepNext={() => {
          if (quickLookIndex >= 0 && quickLookIndex < displayedUsers.length - 1) {
            setQuickLookUser(displayedUsers[quickLookIndex + 1]);
          }
        }}
        onToggleBookmark={toggleSaveUser}
        onUpdateBookmarkMeta={updateBookmarkMeta}
        onQueueBranch={queueBranch}
        onJumpBranch={(u) => jumpToBranch(u)}
        onCopyText={copyText}
        onOpenAccount={() => {
          setQuickLookUser(null);
          setAccountOpen(true);
        }}
      />

      <ToastHost toasts={toasts} />
    </div>
  );
}
