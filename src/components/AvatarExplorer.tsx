"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type {
  AvatarSize,
  AvatarUser,
  BookmarkSort,
  FriendsMode,
  FriendsPageResponse,
  SearchUsersResponse,
  ThumbnailType,
  WorkspaceBranch,
} from "@/lib/types";
import { putBookmarksInDb } from "@/lib/storage";
import { AvatarCard, AvatarSkeletonCard } from "./AvatarCard";
import { clearAvatar3DCache } from "./Avatar3DViewer";
import { BookmarksView } from "./BookmarksView";
import { ContextStrip } from "./ContextStrip";
import { ExplorationSidebar } from "./ExplorationSidebar";
import { clearQuickLookCaches, QuickLookModal } from "./QuickLookModal";
import { type ExplorerViewMode, useStudio } from "./StudioProvider";

function isDeletedOrBlankUser(u: AvatarUser): boolean {
  if (u.isDeleted) return true;
  if (u.username === "Account Deleted") return true;
  if (!u.avatarUrl) return true;
  if (u.avatarState && u.avatarState !== "Completed") return true;
  if (u.avatarUrl.includes("/UnapprovedImage/")) return true;
  return false;
}

function extractAvatarHash(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = url.match(/30DAY-[^-]+-([A-Fa-f0-9]+)-/);
  return match ? match[1].toUpperCase() : null;
}

const BOOKMARK_THUMB_TTL_MS = 3 * 60 * 1000;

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
  const searchParams = useSearchParams();
  const {
    hydrated,
    prefs,
    updatePrefs,
    authSessionRef,
    authChecking,
    authNonce,
    refreshAuthSession,
    setAccountOpen,
    setSettingsOpen,
    pushToast,
    copyText,
    seenIds,
    seenIdsRef,
    persistSeen,
    recordSeenUsers,
    savedMap,
    savedMapRef,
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
    branches,
    setBranches,
    branchesRef,
    activeUserId,
    setActiveUserId,
    pagePrefetchRef,
    explorerMemoryRef,
    setExplorerBindings,
  } = useStudio();

  const [searchInput, setSearchInput] = useState(() => explorerMemoryRef.current.searchInput);
  const [lastSearchQuery, setLastSearchQuery] = useState(
    () => explorerMemoryRef.current.lastSearchQuery
  );
  const [filterText, setFilterText] = useState("");
  const [viewMode, setViewMode] = useState<ExplorerViewMode>(
    () => explorerMemoryRef.current.viewMode
  );
  const [searchResults, setSearchResults] = useState<AvatarUser[]>(
    () => explorerMemoryRef.current.searchResults
  );
  const [searchLoading, setSearchLoading] = useState(false);

  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const [errorText, setErrorText] = useState("");

  const [quickLookUser, setQuickLookUser] = useState<AvatarUser | null>(null);
  const [quickLookFocusTag, setQuickLookFocusTag] = useState(false);

  const [bookmarkSearch, setBookmarkSearch] = useState("");
  const [bookmarkSort, setBookmarkSort] = useState<BookmarkSort>("newest");
  const [includeTags, setIncludeTags] = useState<string[]>([]);
  const [excludeTags, setExcludeTags] = useState<string[]>([]);
  const [untaggedOnly, setUntaggedOnly] = useState(false);
  const [refreshingBookmarks, setRefreshingBookmarks] = useState(false);

  const galleryPaneRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const bookmarksScrollRef = useRef(explorerMemoryRef.current.bookmarksScrollY);
  const activePrefetchCountRef = useRef(0);
  const handledSearchKeyRef = useRef<string | null>(null);
  const enrichedUsersRef = useRef<Set<number>>(new Set());
  const inFlightBranchLoadsRef = useRef<Set<number>>(new Set());

  // Keep in-memory session synced so navigating away to "/" and back preserves state
  useEffect(() => {
    explorerMemoryRef.current = {
      viewMode,
      searchInput,
      lastSearchQuery,
      searchResults,
      bookmarksScrollY: bookmarksScrollRef.current,
    };
  }, [explorerMemoryRef, lastSearchQuery, searchInput, searchResults, viewMode]);

  const thumbType: ThumbnailType = prefs.thumbSize === "150x150" ? "AvatarHeadShot" : "Avatar";
  const thumbSpecKey = `${thumbType}:${prefs.thumbSize}`;

  const activeBranch = useMemo(
    () => branches.find((b) => b.user.id === activeUserId) || null,
    [branches, activeUserId]
  );

  const openQuickLook = useCallback((user: AvatarUser, focusTag = false) => {
    setQuickLookFocusTag(focusTag);
    setQuickLookUser(user);
  }, []);

  const handleToggleSave = useCallback(
    (user: AvatarUser) => {
      toggleSaveUser(user, () => openQuickLook(user, true));
    },
    [openQuickLook, toggleSaveUser]
  );

  const apiFetch = useCallback(async <T,>(url: string): Promise<T> => {
    const res = await fetch(url);
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    if (!res.ok) {
      throw new ClientApiError(data.error || `HTTP ${res.status}`, res.status, data.code);
    }
    return data as T;
  }, []);

  const buildFriendsUrl = useCallback(
    (
      userId: number,
      cursor: string,
      mode: FriendsMode = "paged",
      size: AvatarSize = prefs.thumbSize
    ) => {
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
    [apiFetch, buildFriendsUrl, pagePrefetchRef, prefs.thumbSize]
  );

  const enrichBranchSummary = useCallback(
    (userId: number, size = prefs.thumbSize) => {
      if (enrichedUsersRef.current.has(userId)) return;
      enrichedUsersRef.current.add(userId);
      apiFetch<AvatarUser>(`/api/users/${userId}?size=${encodeURIComponent(size)}`)
        .then((summary) => {
          setBranches((prev) =>
            prev.map((b) => (b.user.id === userId ? { ...b, user: { ...b.user, ...summary } } : b))
          );
        })
        .catch(() => {
          enrichedUsersRef.current.delete(userId);
        });
    },
    [apiFetch, prefs.thumbSize, setBranches]
  );

  const prefetchQueuedBranch = useCallback(
    async (userId: number) => {
      if (activePrefetchCountRef.current >= 2) return;
      if (authSessionRef.current.status !== "authenticated") return;
      const existing = branchesRef.current.find((b) => b.user.id === userId);
      if (!existing || existing.status !== "idle" || existing.exhausted || existing.friends.length > 0) {
        return;
      }

      activePrefetchCountRef.current += 1;
      setBranches((prev) =>
        prev.map((b) =>
          b.user.id === userId && b.status === "idle" && b.friends.length === 0
            ? { ...b, status: "prefetching" }
            : b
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
          prev.map((b) =>
            b.user.id === userId && b.status === "prefetching" && b.friends.length === 0
              ? { ...b, status: "idle" }
              : b
          )
        );
      } finally {
        activePrefetchCountRef.current -= 1;
      }
    },
    [authSessionRef, branchesRef, fetchFriendsCached, setBranches]
  );

  const loadBranchInitial = useCallback(
    async (userId: number, opts?: { size?: AvatarSize; forceReload?: boolean }) => {
      setErrorText("");
      const existing = branchesRef.current.find((b) => b.user.id === userId);
      const alreadyLoaded = Boolean(
        existing && (existing.friends.length > 0 || existing.status === "ready" || existing.exhausted)
      );
      if (existing && !opts?.forceReload) {
        if (inFlightBranchLoadsRef.current.has(userId)) return;
        if (alreadyLoaded) {
          if (!existing.seenSnapshotIds) {
            const snap = [...seenIdsRef.current];
            setBranches((prev) =>
              prev.map((b) => (b.user.id === userId ? { ...b, seenSnapshotIds: snap } : b))
            );
          }
          if (existing.friends.length > 0) {
            recordSeenUsers(existing.friends);
          }
          if (existing.nextCursor) {
            fetchFriendsCached(userId, existing.nextCursor, opts)
              .then((next) => warmImages(next.friends || []))
              .catch(() => {});
          }
          return;
        }
      }

      inFlightBranchLoadsRef.current.add(userId);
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
        if (
          err instanceof ClientApiError &&
          (err.code === "MISSING_COOKIE" || err.status === 401 || err.status === 403)
        ) {
          setAccountOpen(true);
          void refreshAuthSession();
        }
      } finally {
        inFlightBranchLoadsRef.current.delete(userId);
      }
    },
    [
      branchesRef,
      fetchFriendsCached,
      recordSeenUsers,
      refreshAuthSession,
      seenIdsRef,
      setAccountOpen,
      setBranches,
    ]
  );

  const saveCurrentScroll = useCallback(() => {
    if (!galleryPaneRef.current) return;
    const scrollTop = galleryPaneRef.current.scrollTop;
    if (viewMode === "bookmarks") {
      bookmarksScrollRef.current = scrollTop;
      explorerMemoryRef.current.bookmarksScrollY = scrollTop;
      return;
    }
    if (viewMode === "friends" && activeUserId) {
      const updated = branchesRef.current.map((b) =>
        b.user.id === activeUserId ? { ...b, scrollY: scrollTop } : b
      );
      branchesRef.current = updated;
      setBranches(updated);
    }
  }, [activeUserId, branchesRef, explorerMemoryRef, setBranches, viewMode]);

  // Ensure scroll position is saved if unmounting (e.g. switching to "/" Hub)
  useEffect(() => {
    const pane = galleryPaneRef.current;
    if (!pane) return;
    const onScroll = () => {
      if (viewMode === "bookmarks") {
        bookmarksScrollRef.current = pane.scrollTop;
        explorerMemoryRef.current.bookmarksScrollY = pane.scrollTop;
      } else if (viewMode === "friends" && activeUserId) {
        const target = branchesRef.current.find((b) => b.user.id === activeUserId);
        if (target) target.scrollY = pane.scrollTop;
      }
    };
    pane.addEventListener("scroll", onScroll, { passive: true });
    return () => pane.removeEventListener("scroll", onScroll);
  }, [activeUserId, branchesRef, explorerMemoryRef, viewMode]);

  const syncUrlState = useCallback((opts: { userId?: number | null; view?: "bookmarks" | null }) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.delete("q");
    url.searchParams.delete("inspect");
    if (opts.view === "bookmarks") {
      url.searchParams.set("view", "bookmarks");
      url.searchParams.delete("user");
    } else {
      url.searchParams.delete("view");
      if (opts.userId) url.searchParams.set("user", String(opts.userId));
      else url.searchParams.delete("user");
    }
    const nextHref = url.toString();
    if (nextHref !== window.location.href) {
      window.history.replaceState({}, "", nextHref);
    }
  }, []);

  const jumpToBranch = useCallback(
    async (user: AvatarUser, opts?: { viaUsername?: string; size?: AvatarSize }) => {
      saveCurrentScroll();
      setFilterText("");
      setViewMode("friends");
      setActiveUserId(user.id);
      syncUrlState({ userId: user.id });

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
          const targetScroll =
            branchesRef.current.find((b) => b.user.id === user.id)?.scrollY ?? 0;
          galleryPaneRef.current.scrollTop = targetScroll;
        }
      });
    },
    [
      activeBranch,
      branchesRef,
      enrichBranchSummary,
      loadBranchInitial,
      saveCurrentScroll,
      setActiveUserId,
      setBranches,
      syncUrlState,
    ]
  );

  const queueBranch = useCallback(
    (user: AvatarUser) => {
      const existing = branchesRef.current.find((b) => b.user.id === user.id);
      if (existing) {
        pushToast(`@${user.username || user.id} is already in your sidebar`);
        return;
      }

      const via = activeBranch
        ? activeBranch.user.username || String(activeBranch.user.id)
        : undefined;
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
      void prefetchQueuedBranch(user.id);
    },
    [
      activeBranch,
      branchesRef,
      enrichBranchSummary,
      prefetchQueuedBranch,
      prefs.sidebarOpen,
      pushToast,
      setBranches,
      updatePrefs,
    ]
  );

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
  }, [activeBranch, fetchFriendsCached, loadingMore, recordSeenUsers, setBranches]);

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
  }, [activeBranch, fetchFriendsCached, loadingAll, pushToast, recordSeenUsers, setBranches]);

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
        setLastSearchQuery(q);
        setViewMode("search");
        syncUrlState({ userId: null });
        setSearchResults(users);
        warmImages(users);
        requestAnimationFrame(() => {
          if (galleryPaneRef.current) galleryPaneRef.current.scrollTop = 0;
        });
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : "Search failed");
      } finally {
        setSearchLoading(false);
      }
    },
    [apiFetch, jumpToBranch, prefs.thumbSize, saveCurrentScroll, syncUrlState]
  );

  // React to URL query params (?user=, ?view=bookmarks, ?q=, ?inspect=) and restore active session
  useEffect(() => {
    if (!hydrated || authChecking) return;

    const searchKey = searchParams.toString();
    const isNewNavigation = handledSearchKeyRef.current !== searchKey;
    handledSearchKeyRef.current = searchKey;

    const viewParam = searchParams.get("view");
    const userParam = searchParams.get("user");
    const queryParam = searchParams.get("q");
    const inspectParam = searchParams.get("inspect");

    if (inspectParam && /^\d+$/.test(inspectParam) && isNewNavigation) {
      const inspectId = Number(inspectParam);
      const saved = savedMapRef.current.get(inspectId);
      if (saved) {
        openQuickLook(
          {
            id: saved.id,
            username: saved.username,
            displayName: saved.displayName,
            hasVerifiedBadge: false,
            avatarUrl: saved.avatarUrl,
          },
          false
        );
      } else {
        apiFetch<AvatarUser>(`/api/users/${inspectId}`)
          .then((u) => openQuickLook(u, false))
          .catch(() => {});
      }
    }

    if (viewParam === "bookmarks") {
      if (viewMode !== "bookmarks") {
        setViewMode("bookmarks");
      }
      requestAnimationFrame(() => {
        if (galleryPaneRef.current) {
          galleryPaneRef.current.scrollTop = bookmarksScrollRef.current;
        }
      });
      return;
    }

    if (queryParam && queryParam.trim() && isNewNavigation) {
      const trimmed = queryParam.trim();
      setSearchInput(trimmed);
      void runSearch(trimmed);
      return;
    }

    if (userParam && /^\d+$/.test(userParam)) {
      const targetId = Number(userParam);
      const currentLoaded = branchesRef.current.find((b) => b.user.id === targetId);
      const isBranchSettledOrActive = Boolean(
        currentLoaded &&
          (currentLoaded.friends.length > 0 ||
            currentLoaded.status === "ready" ||
            currentLoaded.status === "loading" ||
            currentLoaded.status === "error" ||
            currentLoaded.exhausted)
      );
      if (viewMode === "friends" && activeUserId === targetId && isBranchSettledOrActive) {
        return;
      }
      const seedUser: AvatarUser = currentLoaded?.user || {
        id: targetId,
        username: "",
        displayName: `User ${targetId}`,
        hasVerifiedBadge: false,
        avatarUrl: null,
      };
      void jumpToBranch(seedUser);
      return;
    }

    // No explicit query params: restore active in-memory session or cold-boot activeUserId
    if (viewMode === "friends" && activeBranch) {
      if (
        activeBranch.friends.length === 0 &&
        activeBranch.status === "idle" &&
        !activeBranch.exhausted
      ) {
        void loadBranchInitial(activeBranch.user.id);
      } else {
        requestAnimationFrame(() => {
          if (galleryPaneRef.current) {
            galleryPaneRef.current.scrollTop = activeBranch.scrollY || 0;
          }
        });
      }
    } else if (viewMode === "empty" && activeUserId && activeUserId > 0) {
      const found = branchesRef.current.find((b) => b.user.id === activeUserId);
      if (found) {
        void jumpToBranch(found.user);
      }
    } else if (viewMode === "bookmarks") {
      requestAnimationFrame(() => {
        if (galleryPaneRef.current) {
          galleryPaneRef.current.scrollTop = bookmarksScrollRef.current;
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, authChecking, searchParams]);

  // IntersectionObserver for seamless infinite scroll
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = galleryPaneRef.current;
    if (!sentinel || !root || viewMode !== "friends" || !activeBranch?.nextCursor) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadNextFriendsPage();
        }
      },
      { root, rootMargin: "650px" }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [activeBranch?.nextCursor, loadNextFriendsPage, viewMode]);

  const handleToggleBookmarksView = useCallback(() => {
    if (viewMode === "bookmarks") {
      saveCurrentScroll();
      if (activeBranch) {
        setViewMode("friends");
        syncUrlState({ userId: activeBranch.user.id });
        if (
          activeBranch.friends.length === 0 &&
          activeBranch.status === "idle" &&
          !activeBranch.exhausted
        ) {
          void loadBranchInitial(activeBranch.user.id);
        }
        requestAnimationFrame(() => {
          if (galleryPaneRef.current) {
            galleryPaneRef.current.scrollTop = activeBranch.scrollY || 0;
          }
        });
      } else {
        setViewMode(searchResults.length > 0 ? "search" : "empty");
        syncUrlState({ userId: null });
      }
      return;
    }
    saveCurrentScroll();
    setViewMode("bookmarks");
    syncUrlState({ view: "bookmarks" });
    requestAnimationFrame(() => {
      if (galleryPaneRef.current) {
        galleryPaneRef.current.scrollTop = bookmarksScrollRef.current;
      }
    });
  }, [
    activeBranch,
    loadBranchInitial,
    saveCurrentScroll,
    searchResults.length,
    syncUrlState,
    viewMode,
  ]);

  // Register Explorer omnibox + sidebar/bookmarks bindings into the global StudioShell header
  useEffect(() => {
    setExplorerBindings({
      searchInput,
      bookmarksActive: viewMode === "bookmarks",
      onSearchInputChange: setSearchInput,
      onSubmitSearch: () => void runSearch(searchInput),
      onToggleSidebar: () => updatePrefs({ sidebarOpen: !prefs.sidebarOpen }),
      onToggleBookmarks: handleToggleBookmarksView,
      onExploreSelf: (u) => void jumpToBranch(u),
      onAuthChanged: (_nextSession, kind) => {
        if (kind === "verified") {
          setErrorText("");
          if (viewMode === "friends" && activeBranch) {
            void loadBranchInitial(activeBranch.user.id, { forceReload: true });
          }
        }
      },
      onThumbSizeChanged: (nextSize) => {
        if (viewMode === "friends" && activeBranch) {
          void loadBranchInitial(activeBranch.user.id, { size: nextSize, forceReload: true });
        } else if (viewMode === "search" && (lastSearchQuery || searchInput.trim())) {
          void runSearch(lastSearchQuery || searchInput.trim(), nextSize);
        }
      },
    });
  }, [
    activeBranch,
    handleToggleBookmarksView,
    jumpToBranch,
    lastSearchQuery,
    loadBranchInitial,
    prefs.sidebarOpen,
    runSearch,
    searchInput,
    setExplorerBindings,
    updatePrefs,
    viewMode,
  ]);

  useEffect(() => {
    return () => setExplorerBindings(null);
  }, [setExplorerBindings]);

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
      pushToast(
        `Queued ${queuedCount} player${queuedCount === 1 ? "" : "s"} into sidebar`,
        "success"
      );

      for (const user of users) {
        enrichBranchSummary(user.id);
        void prefetchQueuedBranch(user.id);
      }
    },
    [
      branchesRef,
      enrichBranchSummary,
      prefetchQueuedBranch,
      prefs.sidebarOpen,
      pushToast,
      setBranches,
      updatePrefs,
    ]
  );

  const handleRefreshBookmarkRenders = useCallback(async () => {
    const allIds = [...savedMap.keys()];
    if (allIds.length === 0 || refreshingBookmarks) return;

    const specKey = `${thumbType}:${prefs.thumbSize}`;
    setRefreshingBookmarks(true);
    clearQuickLookCaches();
    clearAvatar3DCache();
    fetchedBookmarkSpecsRef.current.clear();
    setBookmarkThumbOverrides({});
    try {
      const updatedUrls = new Map<number, string>();
      for (let i = 0; i < allIds.length; i += 100) {
        const chunk = allIds.slice(i, i + 100);
        const res = await fetch("/api/thumbnails/avatars", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userIds: chunk,
            size: prefs.thumbSize,
            type: thumbType,
            forceRefresh: true,
          }),
        });
        if (!res.ok) continue;
        const payload = (await res.json()) as {
          data?: Array<{ targetId: number; imageUrl?: string }>;
        };
        for (const item of payload.data || []) {
          if (item.imageUrl) updatedUrls.set(item.targetId, item.imageUrl);
        }
      }

      const specEntries: Record<number, string> = {};
      const now = Date.now();
      const fetchedTimes = new Map<number, number>();
      for (const id of allIds) fetchedTimes.set(id, now);
      fetchedBookmarkSpecsRef.current.set(specKey, fetchedTimes);

      const next = new Map(savedMapRef.current);
      for (const [id, url] of updatedUrls) {
        specEntries[id] = url;
        const item = next.get(id);
        if (item) next.set(id, { ...item, avatarUrl: url });
      }
      const nextOverrides = { [specKey]: specEntries };
      bookmarkThumbOverridesRef.current = nextOverrides;
      setBookmarkThumbOverrides(nextOverrides);
      replaceSavedBookmarksMap(next);
      setQuickLookUser((prev) => {
        if (!prev) return prev;
        const updated = updatedUrls.get(prev.id);
        return updated ? { ...prev, avatarUrl: updated } : prev;
      });
      pushToast(
        `Refreshed ${updatedUrls.size} avatar render${updatedUrls.size === 1 ? "" : "s"}`,
        "success"
      );
    } catch {
      pushToast("Failed to refresh renders", "error");
    } finally {
      setRefreshingBookmarks(false);
    }
  }, [
    bookmarkThumbOverridesRef,
    fetchedBookmarkSpecsRef,
    prefs.thumbSize,
    pushToast,
    refreshingBookmarks,
    replaceSavedBookmarksMap,
    savedMap,
    savedMapRef,
    setBookmarkThumbOverrides,
    thumbType,
  ]);

  const handleAvatarUrlRefreshed = useCallback(
    (userId: number, url: string) => {
      updateBookmarkedAvatarUrl(userId, url);
      setQuickLookUser((prev) => (prev && prev.id === userId ? { ...prev, avatarUrl: url } : prev));
    },
    [updateBookmarkedAvatarUrl]
  );

  // Ensure bookmarked cards follow active Avatar Resolution & evict stale outfit hashes
  useEffect(() => {
    if (!hydrated || viewMode !== "bookmarks" || savedMap.size === 0) return;

    const now = Date.now();
    let specFetchedMap = fetchedBookmarkSpecsRef.current.get(thumbSpecKey);
    if (!specFetchedMap) {
      specFetchedMap = new Map<number, number>();
      fetchedBookmarkSpecsRef.current.set(thumbSpecKey, specFetchedMap);
    }

    const missingIds: number[] = [];
    for (const item of savedMap.values()) {
      const lastFetchedAt = specFetchedMap.get(item.id);
      if (lastFetchedAt && now - lastFetchedAt < BOOKMARK_THUMB_TTL_MS) continue;
      missingIds.push(item.id);
    }
    if (missingIds.length === 0) return;

    for (const id of missingIds) specFetchedMap.set(id, now);
    let cancelled = false;
    const completedIds = new Set<number>();

    (async () => {
      try {
        for (let i = 0; i < missingIds.length; i += 100) {
          if (cancelled) return;
          const chunk = missingIds.slice(i, i + 100);
          const res = await fetch("/api/thumbnails/avatars", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              userIds: chunk,
              size: prefs.thumbSize,
              type: thumbType,
            }),
          });
          if (!res.ok || cancelled) continue;
          const payload = (await res.json()) as {
            data?: Array<{ targetId: number; state?: string; imageUrl?: string }>;
          };
          const chunkUpdates: Record<number, string> = {};
          for (const item of payload.data || []) {
            if (item.imageUrl && (!item.state || item.state === "Completed")) {
              chunkUpdates[item.targetId] = item.imageUrl;
            }
          }
          const completedAt = Date.now();
          for (const id of chunk) {
            completedIds.add(id);
            specFetchedMap?.set(id, completedAt);
          }

          const entries = Object.entries(chunkUpdates);
          if (entries.length > 0 && !cancelled) {
            const prevOverrides = bookmarkThumbOverridesRef.current;
            const nextOverrides: Record<string, Record<number, string>> = {};
            for (const [k, v] of Object.entries(prevOverrides)) {
              nextOverrides[k] = { ...v };
            }
            if (!nextOverrides[thumbSpecKey]) nextOverrides[thumbSpecKey] = {};

            const nextSaved = new Map(savedMapRef.current);
            const changedRecords = [];

            for (const [idStr, newUrl] of entries) {
              const id = Number(idStr);
              const newHash = extractAvatarHash(newUrl);
              nextOverrides[thumbSpecKey][id] = newUrl;

              if (newHash) {
                for (const otherSpec of Object.keys(nextOverrides)) {
                  if (otherSpec === thumbSpecKey) continue;
                  const oldUrl = nextOverrides[otherSpec][id];
                  const oldHash = extractAvatarHash(oldUrl);
                  if (oldUrl && oldHash && oldHash !== newHash) {
                    delete nextOverrides[otherSpec][id];
                    fetchedBookmarkSpecsRef.current.get(otherSpec)?.delete(id);
                    clearQuickLookCaches(id);
                    clearAvatar3DCache(id);
                  }
                }
              }

              const existing = nextSaved.get(id);
              if (existing) {
                const existingHash = extractAvatarHash(existing.avatarUrl);
                const outfitChanged = Boolean(
                  newHash && existingHash && existingHash !== newHash
                );
                if (
                  !existing.avatarUrl ||
                  outfitChanged ||
                  (thumbType === "Avatar" && existing.avatarUrl !== newUrl)
                ) {
                  const updated = { ...existing, avatarUrl: newUrl };
                  nextSaved.set(id, updated);
                  changedRecords.push(updated);
                }
              }
            }

            bookmarkThumbOverridesRef.current = nextOverrides;
            setBookmarkThumbOverrides(nextOverrides);
            if (changedRecords.length > 0) {
              replaceSavedBookmarksMap(nextSaved);
              void putBookmarksInDb(changedRecords);
            }
          }
        }
      } catch {
        for (const id of missingIds) {
          if (!completedIds.has(id)) specFetchedMap?.delete(id);
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const id of missingIds) {
        if (!completedIds.has(id)) specFetchedMap?.delete(id);
      }
    };
  }, [
    bookmarkThumbOverridesRef,
    fetchedBookmarkSpecsRef,
    hydrated,
    prefs.thumbSize,
    replaceSavedBookmarksMap,
    savedMap,
    savedMapRef,
    setBookmarkThumbOverrides,
    thumbSpecKey,
    thumbType,
    viewMode,
  ]);

  const handleClearTagFilters = useCallback(() => {
    setIncludeTags([]);
    setExcludeTags([]);
    setUntaggedOnly(false);
  }, []);

  const handleToggleUntaggedOnly = useCallback(() => {
    const next = !untaggedOnly;
    setUntaggedOnly(next);
    if (next) {
      setIncludeTags([]);
      setExcludeTags([]);
    }
  }, [untaggedOnly]);

  const handleCycleTagFilter = useCallback(
    (tag: string, forceExclude = false) => {
      setUntaggedOnly(false);
      const isInc = includeTags.includes(tag);
      const isExc = excludeTags.includes(tag);

      if (forceExclude) {
        if (isExc) {
          setExcludeTags((prev) => prev.filter((t) => t !== tag));
        } else {
          setIncludeTags((prev) => prev.filter((t) => t !== tag));
          setExcludeTags((prev) => [...prev, tag]);
        }
        return;
      }

      if (isInc) {
        setIncludeTags((prev) => prev.filter((t) => t !== tag));
        setExcludeTags((prev) => (prev.includes(tag) ? prev : [...prev, tag]));
      } else if (isExc) {
        setExcludeTags((prev) => prev.filter((t) => t !== tag));
      } else {
        setIncludeTags((prev) => [...prev, tag]);
      }
    },
    [excludeTags, includeTags]
  );

  const handleOpenBookmarksRoot = useCallback(() => {
    if (viewMode === "bookmarks") {
      if (includeTags.length > 0 || excludeTags.length > 0 || untaggedOnly) {
        setIncludeTags([]);
        setExcludeTags([]);
        setUntaggedOnly(false);
        requestAnimationFrame(() => {
          if (galleryPaneRef.current) galleryPaneRef.current.scrollTop = 0;
        });
        return;
      }
      handleToggleBookmarksView();
      return;
    }
    handleToggleBookmarksView();
  }, [
    excludeTags.length,
    handleToggleBookmarksView,
    includeTags.length,
    untaggedOnly,
    viewMode,
  ]);

  const handleSelectSidebarTag = useCallback(
    (tag: string) => {
      if (viewMode !== "bookmarks") {
        saveCurrentScroll();
        setViewMode("bookmarks");
        syncUrlState({ view: "bookmarks" });
      }
      setIncludeTags([tag]);
      setExcludeTags([]);
      setUntaggedOnly(false);
      requestAnimationFrame(() => {
        if (galleryPaneRef.current) galleryPaneRef.current.scrollTop = 0;
      });
    },
    [saveCurrentScroll, syncUrlState, viewMode]
  );

  const handleRenameTag = useCallback(
    (oldTag: string, rawNewTag: string) => {
      const res = renameBookmarkTagGlobally(oldTag, rawNewTag);
      if (!res) return;
      const { newTag } = res;
      setIncludeTags((prev) =>
        prev.includes(oldTag) ? [...new Set(prev.map((t) => (t === oldTag ? newTag : t)))] : prev
      );
      setExcludeTags((prev) =>
        prev.includes(oldTag) ? [...new Set(prev.map((t) => (t === oldTag ? newTag : t)))] : prev
      );
    },
    [renameBookmarkTagGlobally]
  );

  const handleDeleteTag = useCallback(
    (tag: string) => {
      deleteBookmarkTagGlobally(tag);
      setIncludeTags((prev) => prev.filter((t) => t !== tag));
      setExcludeTags((prev) => prev.filter((t) => t !== tag));
    },
    [deleteBookmarkTagGlobally]
  );

  const handleClearAll = useCallback(() => {
    setIncludeTags([]);
    setExcludeTags([]);
    setUntaggedOnly(false);
    clearAllBookmarks();
  }, [clearAllBookmarks]);

  const activeSingleTag =
    includeTags.length === 1 && excludeTags.length === 0 && !untaggedOnly
      ? includeTags[0]
      : null;

  const filteredBookmarks = useMemo(() => {
    const q = bookmarkSearch.trim().toLowerCase();
    const list = allBookmarkItems.filter((item) => {
      const tags = item.tags || [];
      if (untaggedOnly) {
        if (tags.length > 0) return false;
      } else {
        if (includeTags.length > 0 && !includeTags.every((t) => tags.includes(t))) {
          return false;
        }
        if (excludeTags.length > 0 && excludeTags.some((t) => tags.includes(t))) {
          return false;
        }
      }
      if (q) {
        const hay =
          `${item.displayName} ${item.username} ${item.id} ${tags.join(" ")} ${item.note || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (bookmarkSort === "oldest") return (a.savedAt || 0) - (b.savedAt || 0);
      if (bookmarkSort === "az") {
        return (a.displayName || a.username).localeCompare(b.displayName || b.username);
      }
      return (b.savedAt || 0) - (a.savedAt || 0);
    });

    return list;
  }, [allBookmarkItems, bookmarkSearch, bookmarkSort, excludeTags, includeTags, untaggedOnly]);

  const handleCloseBranch = useCallback(
    (userId: number) => {
      const remaining = branchesRef.current.filter((b) => b.user.id !== userId);
      branchesRef.current = remaining;
      setBranches(remaining);

      if (activeUserId === userId) {
        if (remaining.length > 0) {
          if (viewMode === "bookmarks") {
            setActiveUserId(remaining[remaining.length - 1].user.id);
          } else {
            void jumpToBranch(remaining[remaining.length - 1].user);
          }
        } else {
          setActiveUserId(null);
          if (viewMode !== "bookmarks") {
            setViewMode(searchResults.length > 0 ? "search" : "empty");
            syncUrlState({ userId: null });
          }
        }
      }
    },
    [
      activeUserId,
      branchesRef,
      jumpToBranch,
      searchResults.length,
      setActiveUserId,
      setBranches,
      syncUrlState,
      viewMode,
    ]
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
  }, [activeUserId, branchesRef, pushToast, setBranches]);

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

  // Explorer keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

      if (e.key === "Escape") {
        setQuickLookFocusTag(false);
        setQuickLookUser(null);
        setAccountOpen(false);
        setSettingsOpen(false);
        return;
      }

      if (inInput) return;

      if (quickLookUser) {
        if (e.key === "ArrowLeft" && quickLookIndex > 0) {
          e.preventDefault();
          openQuickLook(displayedUsers[quickLookIndex - 1], false);
        } else if (
          e.key === "ArrowRight" &&
          quickLookIndex >= 0 &&
          quickLookIndex < displayedUsers.length - 1
        ) {
          e.preventDefault();
          openQuickLook(displayedUsers[quickLookIndex + 1], false);
        }
        return;
      }

      if (e.key === "[") {
        e.preventDefault();
        updatePrefs({ sidebarOpen: !prefs.sidebarOpen });
      } else if (e.key === "/") {
        e.preventDefault();
        document.querySelector<HTMLInputElement>(".omnibox input")?.focus();
      } else if (e.key.toLowerCase() === "b" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleToggleBookmarksView();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    displayedUsers,
    handleToggleBookmarksView,
    openQuickLook,
    prefs.sidebarOpen,
    quickLookIndex,
    quickLookUser,
    setAccountOpen,
    setSettingsOpen,
    updatePrefs,
  ]);

  const isInitialBranchLoading =
    viewMode === "friends" &&
    activeBranch?.status === "loading" &&
    activeBranch.friends.length === 0;

  // Keep bookmarkThumbOverrides reactive marker read so ESLint/TS stays satisfied
  void bookmarkThumbOverrides;

  return (
    <>
      <div className="shell-body">
        <ExplorationSidebar
          open={prefs.sidebarOpen}
          viewMode={viewMode}
          branches={branches}
          activeUserId={activeUserId}
          bookmarksCount={savedMap.size}
          tags={allBookmarkTags}
          activeSingleTag={activeSingleTag}
          onOpenBookmarks={handleOpenBookmarksRoot}
          onSelectBookmarkTag={handleSelectSidebarTag}
          onTogglePinTag={togglePinBookmarkTag}
          onSelectBranch={(userId) => {
            const target = branches.find((b) => b.user.id === userId);
            if (target) void jumpToBranch(target.user);
          }}
          onCloseBranch={handleCloseBranch}
          onClearInactive={handleClearInactiveBranches}
        />

        <main ref={galleryPaneRef} className="gallery-pane">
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
            <section className="hero-empty view-fade-in">
              <h2>Avatar Explorer</h2>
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
                      void runSearch(seed.id);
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
                  <kbd>B</kbd> Bookmarks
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

          {viewMode === "bookmarks" && !searchLoading && (
            <BookmarksView
              allItems={allBookmarkItems}
              filteredItems={filteredBookmarks}
              allTags={allBookmarkTags}
              searchQuery={bookmarkSearch}
              sortBy={bookmarkSort}
              includeTags={includeTags}
              excludeTags={excludeTags}
              untaggedOnly={untaggedOnly}
              cardSize={prefs.cardSize}
              alwaysShowNames={prefs.alwaysShowNames}
              queuedIds={queuedIdsSet}
              refreshing={refreshingBookmarks}
              onSearchChange={setBookmarkSearch}
              onSortChange={setBookmarkSort}
              onCycleTagFilter={handleCycleTagFilter}
              onToggleUntaggedOnly={handleToggleUntaggedOnly}
              onClearTagFilters={handleClearTagFilters}
              onRenameTagGlobally={handleRenameTag}
              onDeleteTagGlobally={handleDeleteTag}
              onTogglePinTag={togglePinBookmarkTag}
              onToggleItemTag={toggleBookmarkItemTag}
              onRefreshRenders={handleRefreshBookmarkRenders}
              onQuickLook={(u) => openQuickLook(u, false)}
              onQueueBranch={queueBranch}
              onJumpBranch={(u) => void jumpToBranch(u)}
              onCopyText={copyText}
              onRemove={(id) => removeBookmarksWithUndo([id])}
              onClearAll={handleClearAll}
              onBulkAddTag={bulkAddBookmarkTag}
              onBulkRemoveTag={bulkRemoveBookmarkTag}
              onBulkQueue={handleBulkQueue}
              onBulkRemove={(ids) => removeBookmarksWithUndo(ids)}
            />
          )}

          {((viewMode !== "empty" && viewMode !== "bookmarks") || searchLoading) && (
            <div
              key={viewMode === "friends" ? `friends-${activeUserId}` : viewMode}
              className="view-fade-in"
            >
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
                    (activeBranch.user.friendsCount == null ||
                      activeBranch.user.friendsCount <= 200)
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
                  onInspectSeed={() => openQuickLook(activeBranch.user, false)}
                  onCopyText={copyText}
                />
              )}

              {viewMode === "search" && !searchLoading && (
                <section className="context-strip">
                  <div className="context-seed">
                    <div className="context-names">
                      <span className="context-display">
                        Search results for &ldquo;{lastSearchQuery || searchInput}&rdquo;
                      </span>
                      <span className="context-count">
                        {displayedUsers.length} player{displayedUsers.length === 1 ? "" : "s"}
                      </span>
                    </div>
                  </div>
                  {activeBranch && (
                    <div className="context-tools">
                      <button
                        type="button"
                        className="chip-btn"
                        onClick={() => void jumpToBranch(activeBranch.user)}
                      >
                        Back to @{activeBranch.user.username || activeBranch.user.id}
                      </button>
                    </div>
                  )}
                </section>
              )}

              {viewMode === "search" && !searchLoading && displayedUsers.length === 0 ? (
                <section className="hero-empty">
                  <h2>No Matching Players Found</h2>
                  <p>
                    No Roblox players matched &ldquo;{lastSearchQuery || searchInput}&rdquo;. Try a
                    different username, display name, or numeric User ID.
                  </p>
                </section>
              ) : (
                <section
                  className="avatar-wall"
                  style={{
                    gridTemplateColumns: `repeat(auto-fill, minmax(${prefs.cardSize}px, 1fr))`,
                  }}
                >
                  {(searchLoading || isInitialBranchLoading) &&
                    Array.from({ length: 18 }).map((_, idx) => (
                      <AvatarSkeletonCard key={`sk-${idx}`} />
                    ))}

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
                        onQuickLook={(u) => openQuickLook(u, false)}
                        onToggleSave={handleToggleSave}
                        onQueueBranch={queueBranch}
                        onJumpBranch={(u) => void jumpToBranch(u)}
                        onCopyUsername={(u) =>
                          void copyText(u.username || String(u.id), `@${u.username || u.id}`)
                        }
                      />
                    ))}

                  {loadingMore &&
                    Array.from({ length: 8 }).map((_, idx) => (
                      <AvatarSkeletonCard key={`more-sk-${idx}`} />
                    ))}
                </section>
              )}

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
            </div>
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
        autoFocusTag={quickLookFocusTag}
        isQueued={quickLookUser ? queuedIdsSet.has(quickLookUser.id) : false}
        onClose={() => {
          setQuickLookFocusTag(false);
          setQuickLookUser(null);
        }}
        onStepPrev={() => {
          if (quickLookIndex > 0) openQuickLook(displayedUsers[quickLookIndex - 1], false);
        }}
        onStepNext={() => {
          if (quickLookIndex >= 0 && quickLookIndex < displayedUsers.length - 1) {
            openQuickLook(displayedUsers[quickLookIndex + 1], false);
          }
        }}
        onToggleBookmark={handleToggleSave}
        onUpdateBookmarkMeta={updateBookmarkMeta}
        onAvatarUrlRefreshed={handleAvatarUrlRefreshed}
        onQueueBranch={queueBranch}
        onJumpBranch={(u) => void jumpToBranch(u)}
        onCopyText={copyText}
        onOpenAccount={() => {
          setQuickLookFocusTag(false);
          setQuickLookUser(null);
          setAccountOpen(true);
        }}
      />
    </>
  );
}
