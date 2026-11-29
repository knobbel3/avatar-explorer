"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AvatarSize,
  AvatarUser,
  FriendsMode,
  FriendsPageResponse,
  HealthResponse,
  SavedAvatar,
  SearchUsersResponse,
  ThumbnailType,
  ToastItem,
  UserPreferences,
  WorkspaceBranch,
} from "@/lib/types";
import { AvatarCard, AvatarSkeletonCard } from "./AvatarCard";
import { ContextStrip } from "./ContextStrip";
import { ExplorationSidebar } from "./ExplorationSidebar";
import { QuickLookModal } from "./QuickLookModal";
import { SavedDrawer } from "./SavedDrawer";
import { ToastHost } from "./ToastHost";
import { TopBar } from "./TopBar";

type ViewMode = "empty" | "search" | "friends";

const DEFAULT_PREFS: UserPreferences = {
  theme: "dark",
  plinth: "studio",
  thumbSize: "420x420",
  cardSize: 195,
  alwaysShowNames: false,
  hideSeen: false,
  hideBroken: false,
  sidebarOpen: true,
  cookieSessionOnly: false,
};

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

export function AvatarExplorer() {
  const [hydrated, setHydrated] = useState(false);
  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_PREFS);
  const [cookie, setCookie] = useState("");
  const [hasEnvCookie, setHasEnvCookie] = useState(false);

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
  const [savedOpen, setSavedOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const galleryPaneRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const pagePrefetchRef = useRef<Map<string, Promise<FriendsPageResponse>>>(new Map());
  const activePrefetchCountRef = useRef(0);
  const seenIdsRef = useRef<Set<number>>(seenIds);
  seenIdsRef.current = seenIds;

  const branchesRef = useRef<WorkspaceBranch[]>(branches);
  branchesRef.current = branches;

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

  const apiFetch = useCallback(
    async <T,>(url: string, overrideCookie?: string): Promise<T> => {
      const headers: Record<string, string> = {};
      const activeCookie = overrideCookie !== undefined ? overrideCookie : cookie;
      if (activeCookie) {
        headers["x-roblox-cookie"] = activeCookie;
      }
      const res = await fetch(url, { headers });
      const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      if (!res.ok) {
        throw new ClientApiError(data.error || `HTTP ${res.status}`, res.status, data.code);
      }
      return data as T;
    },
    [cookie]
  );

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
      opts?: { mode?: FriendsMode; size?: AvatarSize; overrideCookie?: string }
    ): Promise<FriendsPageResponse> => {
      const mode = opts?.mode ?? "paged";
      const size = opts?.size ?? prefs.thumbSize;
      const url = buildFriendsUrl(userId, cursor, mode, size);
      const cached = pagePrefetchRef.current.get(url);
      if (cached) return cached;

      const promise = apiFetch<FriendsPageResponse>(url, opts?.overrideCookie).catch((err) => {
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
    async (userId: number, overrideCookie?: string) => {
      if (activePrefetchCountRef.current >= 2) return;
      const effectiveCookie = overrideCookie !== undefined ? overrideCookie : cookie;
      if (!effectiveCookie && !hasEnvCookie) return;

      activePrefetchCountRef.current += 1;
      setBranches((prev) =>
        prev.map((b) =>
          b.user.id === userId && b.friends.length === 0 ? { ...b, status: "prefetching" } : b
        )
      );

      try {
        const data = await fetchFriendsCached(userId, "", { overrideCookie });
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
    [cookie, fetchFriendsCached, hasEnvCookie]
  );

  // Load initial page for active branch (and prefetch page 2)
  const loadBranchInitial = useCallback(
    async (
      userId: number,
      opts?: { size?: AvatarSize; overrideCookie?: string; forceReload?: boolean }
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
        if (err instanceof ClientApiError && err.code === "MISSING_COOKIE") {
          setSettingsOpen(true);
        }
      }
    },
    [fetchFriendsCached, recordSeenUsers]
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
    async (user: AvatarUser, opts?: { viaUsername?: string; overrideCookie?: string; size?: AvatarSize }) => {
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
    async (rawQuery: string, size = prefs.thumbSize, overrideCookie?: string) => {
      const q = rawQuery.trim();
      if (!q) return;
      setErrorText("");
      setSearchLoading(true);

      try {
        const data = await apiFetch<SearchUsersResponse>(
          `/api/users/search?q=${encodeURIComponent(q)}&size=${encodeURIComponent(size)}`,
          overrideCookie
        );
        const users = dedupeUsers(data.users || []);

        if (users.length === 1 && (/^\d+$/.test(q) || /roblox\.com\/users\/\d+/i.test(q))) {
          setSearchLoading(false);
          await jumpToBranch(users[0], { overrideCookie, size });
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

  // Hydrate persistent state + URL ?user= param on mount
  useEffect(() => {
    let loadedPrefs = DEFAULT_PREFS;
    try {
      const rawPrefs = localStorage.getItem("roblox_studio_prefs");
      if (rawPrefs) {
        loadedPrefs = { ...DEFAULT_PREFS, ...(JSON.parse(rawPrefs) as Partial<UserPreferences>) };
        setPrefs(loadedPrefs);
      }
    } catch {
      // ignore
    }

    const storedCookie = loadedPrefs.cookieSessionOnly
      ? sessionStorage.getItem("roblox_cookie") || ""
      : localStorage.getItem("roblox_cookie") || sessionStorage.getItem("roblox_cookie") || "";
    if (storedCookie) setCookie(storedCookie);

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

    fetch("/api/health")
      .then((r) => r.json() as Promise<HealthResponse>)
      .then((h) => setHasEnvCookie(Boolean(h.hasEnvCookie)))
      .catch(() => {});

    const urlUserParam = new URLSearchParams(window.location.search).get("user");
    const targetId = urlUserParam && /^\d+$/.test(urlUserParam) ? Number(urlUserParam) : restoredActiveId;

    if (targetId && targetId > 0) {
      const found = restoredBranches.find((b) => b.user.id === targetId);
      const seedUser: AvatarUser = found?.user || {
        id: targetId,
        username: "",
        displayName: `User ${targetId}`,
        hasVerifiedBadge: false,
        avatarUrl: null,
      };
      jumpToBranch(seedUser, { overrideCookie: storedCookie, size: loadedPrefs.thumbSize });
    }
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
          });
          pushToast(`Saved @${user.username || user.id}`, "success");
        }
        try {
          localStorage.setItem("roblox_saved_avatars", JSON.stringify([...next.values()]));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [pushToast]
  );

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
    if (viewMode !== "friends" || !activeBranch) return [];

    const q = filterText.trim().toLowerCase();
    return activeBranch.friends.filter((u) => {
      if (prefs.hideSeen && seenBeforeCurrentSet.has(u.id)) return false;
      if (prefs.hideBroken && !u.avatarUrl) return false;
      if (q) {
        const hay = `${u.displayName} ${u.username} ${u.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeBranch, filterText, prefs.hideBroken, prefs.hideSeen, searchResults, seenBeforeCurrentSet, viewMode]);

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
        setSavedOpen(false);
        setSettingsOpen(false);
        return;
      }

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

      if (inInput) return;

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

  const handleSaveCookie = (val: string, sessionOnly: boolean) => {
    setCookie(val);
    updatePrefs({ cookieSessionOnly: sessionOnly });
    if (sessionOnly) {
      localStorage.removeItem("roblox_cookie");
      if (val) sessionStorage.setItem("roblox_cookie", val);
      else sessionStorage.removeItem("roblox_cookie");
    } else {
      sessionStorage.removeItem("roblox_cookie");
      if (val) localStorage.setItem("roblox_cookie", val);
      else localStorage.removeItem("roblox_cookie");
    }
    pagePrefetchRef.current.clear();
    setSettingsOpen(false);
    setErrorText("");
    pushToast(val ? "Session cookie saved" : "Cookie cleared", "success");

    if (viewMode === "friends" && activeBranch) {
      loadBranchInitial(activeBranch.user.id, { overrideCookie: val, forceReload: true });
    }
  };

  const handleClearCookie = () => {
    setCookie("");
    localStorage.removeItem("roblox_cookie");
    sessionStorage.removeItem("roblox_cookie");
    pagePrefetchRef.current.clear();
    pushToast("Cookie cleared");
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
        savedCount={savedMap.size}
        cookieActive={Boolean(cookie || hasEnvCookie)}
        cookie={cookie}
        hasEnvCookie={hasEnvCookie}
        prefs={prefs}
        settingsOpen={settingsOpen}
        onSearchInputChange={setSearchInput}
        onSubmitSearch={() => runSearch(searchInput)}
        onToggleSidebar={() => updatePrefs({ sidebarOpen: !prefs.sidebarOpen })}
        onOpenSaved={() => setSavedOpen(true)}
        onToggleSettings={() => setSettingsOpen((v) => !v)}
        onCloseSettings={() => setSettingsOpen(false)}
        onUpdatePrefs={handlePrefsPatch}
        onSaveCookie={handleSaveCookie}
        onClearCookie={handleClearCookie}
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
                onClick={() => setSettingsOpen(true)}
              >
                Open Settings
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

          {(viewMode !== "empty" || searchLoading) && (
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
        cookie={cookie}
        hasPrev={quickLookIndex > 0}
        hasNext={quickLookIndex >= 0 && quickLookIndex < displayedUsers.length - 1}
        isSaved={quickLookUser ? savedMap.has(quickLookUser.id) : false}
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
        onToggleSave={toggleSaveUser}
        onQueueBranch={queueBranch}
        onJumpBranch={(u) => jumpToBranch(u)}
        onCopyText={copyText}
        onOpenSettings={() => {
          setQuickLookUser(null);
          setSettingsOpen(true);
        }}
      />

      <SavedDrawer
        open={savedOpen}
        items={[...savedMap.values()]}
        onClose={() => setSavedOpen(false)}
        onQuickLook={setQuickLookUser}
        onQueueBranch={queueBranch}
        onJumpBranch={(u) => jumpToBranch(u)}
        onRemove={(id) => {
          setSavedMap((prev) => {
            const next = new Map(prev);
            next.delete(id);
            localStorage.setItem("roblox_saved_avatars", JSON.stringify([...next.values()]));
            return next;
          });
        }}
        onClearAll={() => {
          setSavedMap(new Map());
          localStorage.removeItem("roblox_saved_avatars");
          pushToast("Cleared saved avatars");
        }}
        onCopyText={copyText}
      />

      <ToastHost toasts={toasts} />
    </div>
  );
}
