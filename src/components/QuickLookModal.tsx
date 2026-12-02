"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Bookmark,
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  StickyNote,
  Tag,
  X,
} from "lucide-react";
import type { AvatarDetailsResponse, AvatarUser, SavedAvatar } from "@/lib/types";
import { Avatar3DViewer, clearAvatar3DCache } from "./Avatar3DViewer";
import { useStudio } from "./StudioProvider";

interface QuickLookModalProps {
  user: AvatarUser | null;
  authNonce: number;
  hasPrev: boolean;
  hasNext: boolean;
  bookmark: SavedAvatar | null;
  existingTags: string[];
  autoFocusTag?: boolean;
  isQueued: boolean;
  onClose: () => void;
  onStepPrev: () => void;
  onStepNext: () => void;
  onToggleBookmark: (user: AvatarUser) => void;
  onUpdateBookmarkMeta: (
    user: AvatarUser,
    patch: { tags?: string[]; note?: string }
  ) => void;
  onAvatarUrlRefreshed?: (userId: number, url: string) => void;
  onQueueBranch: (user: AvatarUser) => void;
  onJumpBranch: (user: AvatarUser) => void;
  onCopyText: (text: string, label: string) => void;
  onOpenAccount: () => void;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const hdCache = new Map<number, { url: string; fetchedAt: number }>();
const detailsCache = new Map<number, { data: AvatarDetailsResponse; fetchedAt: number }>();

export function clearQuickLookCaches(userId?: number): void {
  if (typeof userId === "number") {
    hdCache.delete(userId);
    detailsCache.delete(userId);
  } else {
    hdCache.clear();
    detailsCache.clear();
  }
}

function getFreshHdUrl(userId: number): string | null {
  const entry = hdCache.get(userId);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    hdCache.delete(userId);
    return null;
  }
  return entry.url;
}

function getFreshDetails(userId: number): AvatarDetailsResponse | null {
  const entry = detailsCache.get(userId);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    detailsCache.delete(userId);
    return null;
  }
  return entry.data;
}

function preloadImage(url: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve();
    img.onerror = () => resolve();
    img.src = url;
  });
}

export function QuickLookModal({
  user,
  authNonce,
  hasPrev,
  hasNext,
  bookmark,
  existingTags,
  autoFocusTag,
  isQueued,
  onClose,
  onStepPrev,
  onStepNext,
  onToggleBookmark,
  onUpdateBookmarkMeta,
  onAvatarUrlRefreshed,
  onQueueBranch,
  onJumpBranch,
  onCopyText,
  onOpenAccount,
}: QuickLookModalProps) {
  const router = useRouter();
  const {
    wardrobeMap,
    toggleWardrobeItem,
    saveItemsToWardrobe,
    snapshotPlayerOutfit,
    snapshotRobloxOutfit,
  } = useStudio();

  const [renderMode, setRenderMode] = useState<"2d" | "3d">("2d");
  const [hdState, setHdState] = useState<{ userId: number; url: string } | null>(null);
  const [hdRefreshing, setHdRefreshing] = useState(false);
  const [refreshRequest, setRefreshRequest] = useState<{ userId: number; nonce: number } | null>(
    null
  );
  const [wornExpanded, setWornExpanded] = useState(false);
  const [outfitsExpanded, setOutfitsExpanded] = useState(false);
  const [snapshottingCurrent, setSnapshottingCurrent] = useState(false);
  const [snapshottingOutfitId, setSnapshottingOutfitId] = useState<number | null>(null);
  const [namingTarget, setNamingTarget] = useState<
    | { kind: "current" }
    | { kind: "roblox-outfit"; outfitId: number; fallbackName: string }
    | null
  >(null);
  const [outfitNameDraft, setOutfitNameDraft] = useState("");
  const outfitNameInputRef = useRef<HTMLInputElement | null>(null);
  const [detailsState, setDetailsState] = useState<{
    userId: number;
    data: AvatarDetailsResponse;
  } | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const tagInputRef = useRef<HTMLInputElement | null>(null);

  const userId = user?.id ?? null;
  const activeRefreshNonce =
    refreshRequest && refreshRequest.userId === userId ? refreshRequest.nonce : 0;

  useEffect(() => {
    setTagDraft("");
    setNamingTarget(null);
    setOutfitNameDraft("");
    setRefreshRequest((prev) => (prev && prev.userId !== userId ? null : prev));
    if (userId === null) {
      setHdState(null);
      setDetailsState(null);
    }
  }, [userId]);

  const openOutfitNamePrompt = (
    target: { kind: "current" } | { kind: "roblox-outfit"; outfitId: number; fallbackName: string },
    defaultName: string
  ) => {
    setNamingTarget(target);
    setOutfitNameDraft(defaultName);
    requestAnimationFrame(() => {
      outfitNameInputRef.current?.focus();
      outfitNameInputRef.current?.select();
    });
  };

  useEffect(() => {
    if (user && bookmark && autoFocusTag) {
      requestAnimationFrame(() => tagInputRef.current?.focus());
    }
  }, [user, bookmark, autoFocusTag]);

  // Press 'T' in Quick-Look to focus the tag box directly
  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key.toLowerCase() === "t" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (!bookmark) {
          onToggleBookmark(user);
        }
        requestAnimationFrame(() => tagInputRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [user, bookmark, onToggleBookmark]);

  // Fetch 720x720 HD render scoped strictly to userId (preloaded before swap to prevent flashes)
  useEffect(() => {
    if (userId === null) return;
    const forceRefresh = activeRefreshNonce > 0;

    if (!forceRefresh) {
      const cached = getFreshHdUrl(userId);
      if (cached) {
        setHdState({ userId, url: cached });
        setHdRefreshing(false);
        return;
      }
    }

    let cancelled = false;
    setHdRefreshing(true);

    fetch("/api/thumbnails/avatars", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userIds: [userId],
        size: "720x720",
        type: "Avatar",
        forceRefresh,
      }),
    })
      .then((r) => r.json())
      .then(
        async (payload: {
          data?: Array<{ targetId: number; state?: string; imageUrl?: string }>;
        }) => {
          if (cancelled) return;
          const match =
            payload.data?.find((item) => item.targetId === userId) ?? payload.data?.[0];
          const url =
            match?.imageUrl && (!match.state || match.state === "Completed")
              ? match.imageUrl
              : null;
          if (url) {
            await preloadImage(url);
            if (cancelled) return;
            hdCache.set(userId, { url, fetchedAt: Date.now() });
            setHdState({ userId, url });
            if (forceRefresh) {
              onAvatarUrlRefreshed?.(userId, url);
            }
          }
        }
      )
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setHdRefreshing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [userId, activeRefreshNonce, onAvatarUrlRefreshed]);

  // Fetch worn items only when expanded
  useEffect(() => {
    if (userId === null || (!wornExpanded && !outfitsExpanded)) {
      setDetailsState(null);
      return;
    }
    const cached = getFreshDetails(userId);
    if (cached) {
      setDetailsState({ userId, data: cached });
      return;
    }

    let cancelled = false;
    setDetailsLoading(true);
    fetch(`/api/users/${userId}/avatar-details`)
      .then((r) => r.json())
      .then((data: AvatarDetailsResponse) => {
        if (cancelled) return;
        detailsCache.set(userId, { data, fetchedAt: Date.now() });
        setDetailsState({ userId, data });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setDetailsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [userId, wornExpanded, outfitsExpanded]);

  if (!user) return null;

  const isBookmarked = Boolean(bookmark);
  const currentTags = bookmark?.tags || [];
  const draftQuery = tagDraft.trim().replace(/^#+/, "").toLowerCase();
  const availableTags = existingTags.filter((t) => !currentTags.includes(t));
  const suggestedTags = draftQuery
    ? availableTags
        .filter((t) => t.includes(draftQuery))
        .sort((a, b) => Number(b.startsWith(draftQuery)) - Number(a.startsWith(draftQuery)))
        .slice(0, 8)
    : availableTags.slice(0, 8);
  const canCreateDraftTag =
    Boolean(draftQuery) &&
    !currentTags.includes(draftQuery) &&
    !existingTags.includes(draftQuery);
  const cachedHd = getFreshHdUrl(user.id);
  const activeHdUrl = hdState && hdState.userId === user.id ? hdState.url : cachedHd;
  const fallbackUrl = bookmark?.avatarUrl || user.avatarUrl;
  const displayUrl = activeHdUrl || fallbackUrl;
  const details = detailsState && detailsState.userId === user.id ? detailsState.data : null;
  const usernameText = user.username || String(user.id);
  const userWithBestThumb: AvatarUser = { ...user, avatarUrl: displayUrl || user.avatarUrl };

  const handleForceRefresh2D = () => {
    clearQuickLookCaches(user.id);
    clearAvatar3DCache(user.id);
    setRefreshRequest((prev) => ({ userId: user.id, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  const addTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, "").toLowerCase();
    if (!clean) return;
    if (currentTags.includes(clean)) {
      setTagDraft("");
      return;
    }
    onUpdateBookmarkMeta(userWithBestThumb, { tags: [...currentTags, clean] });
    setTagDraft("");
  };

  const removeTag = (tagToRemove: string) => {
    onUpdateBookmarkMeta(userWithBestThumb, {
      tags: currentTags.filter((t) => t !== tagToRemove),
    });
  };

  return (
    <div className="lightbox-backdrop" onClick={onClose}>
      <div className="lightbox-shell" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="lightbox-nav"
          disabled={!hasPrev}
          title="Previous avatar (←)"
          onClick={onStepPrev}
        >
          <ChevronLeft size={20} />
        </button>

        <div className="lightbox-card" role="dialog" aria-label="Avatar Quick-Look">
          <div className="lightbox-stage">
            <div className="stage-mode-toggle" role="tablist" aria-label="Avatar view mode">
              <button
                type="button"
                role="tab"
                aria-selected={renderMode === "2d"}
                className={renderMode === "2d" ? "active" : ""}
                onClick={() => setRenderMode("2d")}
              >
                <ImageIcon size={12} />
                <span>2D</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={renderMode === "3d"}
                className={renderMode === "3d" ? "active" : ""}
                onClick={() => setRenderMode("3d")}
              >
                <Box size={12} />
                <span>3D</span>
              </button>
            </div>

            {renderMode === "3d" ? (
              <Avatar3DViewer
                key={user.id}
                userId={user.id}
                authNonce={authNonce}
                refreshNonce={activeRefreshNonce}
                onRequireAuth={onOpenAccount}
                onFallback2D={() => setRenderMode("2d")}
              />
            ) : displayUrl ? (
              <img key={user.id} src={displayUrl} alt={user.displayName || usernameText} />
            ) : (
              <div className="wall-placeholder">No avatar render</div>
            )}

            <button type="button" className="lightbox-close" onClick={onClose} title="Close (Esc)">
              <X size={16} />
            </button>

            {renderMode === "2d" && (
              <div className="stage-2d-controls">
                <button
                  type="button"
                  className="stage-mini-btn"
                  title="Force refresh 2D render from Roblox"
                  disabled={hdRefreshing}
                  onClick={handleForceRefresh2D}
                >
                  <RefreshCw size={12} className={hdRefreshing ? "spin" : ""} />
                </button>
              </div>
            )}

            {renderMode === "2d" && activeHdUrl && <span className="lightbox-hd-badge">720p HD</span>}
          </div>

          <div className="lightbox-body">
            <div className="lightbox-identity">
              <div>
                <h3 className="lightbox-title">
                  {user.displayName || user.username || `User ${user.id}`}
                </h3>
                <span style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                  {user.username ? `@${user.username}` : `ID ${user.id}`}
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  className={`pill-btn ${namingTarget?.kind === "current" ? "active" : ""}`}
                  disabled={snapshottingCurrent}
                  title="Copy this avatar into your Library as a standalone outfit"
                  onClick={() => {
                    if (namingTarget?.kind === "current") {
                      setNamingTarget(null);
                      return;
                    }
                    openOutfitNamePrompt(
                      { kind: "current" },
                      user.username || user.displayName || "Outfit"
                    );
                  }}
                >
                  {snapshottingCurrent ? (
                    <Loader2 size={13} className="spin" />
                  ) : (
                    <Sparkles size={13} color="var(--accent-hover)" />
                  )}
                  <span>Save Outfit</span>
                </button>

                <button
                  type="button"
                  className={`pill-btn ${isBookmarked ? "active" : ""}`}
                  onClick={() => onToggleBookmark(userWithBestThumb)}
                >
                  <Bookmark
                    size={14}
                    color={isBookmarked ? "var(--bookmark)" : "currentColor"}
                    fill={isBookmarked ? "var(--bookmark)" : "none"}
                  />
                  <span>{isBookmarked ? "Bookmarked" : "Bookmark"}</span>
                </button>
              </div>
            </div>

            {namingTarget?.kind === "current" && (
              <form
                className="ql-save-outfit-bar"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (snapshottingCurrent) return;
                  setSnapshottingCurrent(true);
                  try {
                    const saved = await snapshotPlayerOutfit(userWithBestThumb, {
                      name: outfitNameDraft,
                      actionLabel: "View",
                      onAction: (o) => {
                        onClose();
                        router.push(`/library?tab=outfits&inspectOutfit=${o.id}`);
                      },
                    });
                    if (saved) setNamingTarget(null);
                  } finally {
                    setSnapshottingCurrent(false);
                  }
                }}
              >
                <Sparkles size={13} color="var(--accent-hover)" style={{ flexShrink: 0 }} />
                <input
                  ref={outfitNameInputRef}
                  type="text"
                  className="ql-save-outfit-input"
                  value={outfitNameDraft}
                  placeholder="Name this outfit..."
                  disabled={snapshottingCurrent}
                  onChange={(e) => setOutfitNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setNamingTarget(null);
                    }
                  }}
                />
                <button
                  type="submit"
                  className="pill-btn primary"
                  disabled={snapshottingCurrent}
                  style={{ height: 28, padding: "0 10px", fontSize: "0.75rem" }}
                >
                  {snapshottingCurrent ? <Loader2 size={12} className="spin" /> : "Save"}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26 }}
                  title="Cancel"
                  onClick={() => setNamingTarget(null)}
                >
                  <X size={12} />
                </button>
              </form>
            )}

            <div className="copy-strip">
              <button
                type="button"
                className="copy-box-btn"
                title="Copy username for Roblox avatar-inspector games"
                onClick={() => onCopyText(usernameText, `@${usernameText}`)}
              >
                <span>@{usernameText}</span>
                <Copy size={13} color="var(--muted)" />
              </button>

              <button
                type="button"
                className="copy-box-btn"
                title="Copy numeric Roblox User ID"
                onClick={() => onCopyText(String(user.id), `ID ${user.id}`)}
              >
                <span>ID: {user.id}</span>
                <Copy size={13} color="var(--muted)" />
              </button>
            </div>

            <div className="lightbox-actions">
              <button
                type="button"
                className="pill-btn"
                onClick={() => onQueueBranch(user)}
              >
                <Plus size={14} />
                <span>{isQueued ? "Queued" : "Queue Friends"}</span>
              </button>

              <button
                type="button"
                className="pill-btn primary"
                onClick={() => {
                  onClose();
                  onJumpBranch(user);
                }}
              >
                <span>Explore Friends</span>
                <ArrowRight size={14} />
              </button>

              <button
                type="button"
                className="pill-btn"
                title="Load this avatar into Outfit Creator to remix or edit"
                onClick={() => {
                  onClose();
                  router.push(`/outfits?importUser=${user.id}`);
                }}
              >
                <Sparkles size={13} color="var(--accent-hover)" />
                <span>Edit in Outfits</span>
              </button>

              <a
                className="icon-btn"
                href={`https://www.roblox.com/users/${user.id}/profile`}
                target="_blank"
                rel="noopener noreferrer"
                title="Open profile on Roblox"
                style={{ flex: "0 0 34px" }}
              >
                <ExternalLink size={14} />
              </a>
            </div>

            {isBookmarked && (
              <div className="ql-bookmark-meta">
                <div className="ql-meta-header">
                  <span className="popover-label" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <Tag size={11} />
                    <span>Tags & Note</span>
                  </span>
                </div>

                <div className="ql-tags-wrap">
                  {currentTags.map((tag) => (
                    <span key={tag} className="tag-pill active">
                      <span>#{tag}</span>
                      <button
                        type="button"
                        className="tag-remove-x"
                        title={`Remove #${tag}`}
                        onClick={() => removeTag(tag)}
                      >
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                  <input
                    ref={tagInputRef}
                    type="text"
                    className="ql-tag-input"
                    value={tagDraft}
                    placeholder="+ Add tag (Tab / Enter · T to focus)"
                    onChange={(e) => setTagDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Tab" && draftQuery && suggestedTags.length > 0) {
                        e.preventDefault();
                        addTag(suggestedTags[0]);
                      } else if (e.key === "Enter" || e.key === ",") {
                        e.preventDefault();
                        addTag(tagDraft);
                      } else if (e.key === "Backspace" && !tagDraft && currentTags.length > 0) {
                        removeTag(currentTags[currentTags.length - 1]);
                      }
                    }}
                  />
                </div>

                {(suggestedTags.length > 0 || canCreateDraftTag) && (
                  <div className="ql-tag-suggestions">
                    {suggestedTags.map((t, idx) => (
                      <button
                        key={t}
                        type="button"
                        className={`tag-pill suggestion ${draftQuery && idx === 0 ? "top-match" : ""}`}
                        onClick={() => addTag(t)}
                      >
                        +{t}
                      </button>
                    ))}
                    {canCreateDraftTag && (
                      <button
                        type="button"
                        className="tag-pill suggestion"
                        onClick={() => addTag(draftQuery)}
                      >
                        + Create &ldquo;#{draftQuery}&rdquo;
                      </button>
                    )}
                  </div>
                )}

                <div className="ql-note-wrap">
                  <StickyNote size={13} color="var(--muted)" />
                  <input
                    type="text"
                    className="ql-note-input"
                    value={bookmark?.note || ""}
                    placeholder="Short note (e.g. cool hair + layered jacket)..."
                    onChange={(e) =>
                      onUpdateBookmarkMeta(userWithBestThumb, { note: e.target.value })
                    }
                  />
                </div>
              </div>
            )}

            <div className="ql-accordion-header-row">
              <button
                type="button"
                className="worn-accordion-btn"
                onClick={() => setWornExpanded((v) => !v)}
              >
                <span>
                  {wornExpanded
                    ? `Currently Wearing${details ? ` (${details.wornItems.length})` : ""}`
                    : "Show worn accessories (optional)"}
                </span>
                {wornExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>

              {wornExpanded && details && details.wornItems.length > 0 && (
                <button
                  type="button"
                  className="chip-btn"
                  title="Save all wearable items to your Accessories library"
                  onClick={() => {
                    const wearables = details.wornItems.filter(
                      (i) => !/(?:Animation|Emote)$/i.test(i.assetType)
                    );
                    const list = wearables.length > 0 ? wearables : details.wornItems;
                    saveItemsToWardrobe(
                      list.map((i) => ({
                        id: i.id,
                        itemType: "Asset" as const,
                        name: i.name,
                        assetType: i.assetType,
                        creatorName: i.creatorName,
                        price: i.price,
                        isOffSale: i.isOffSale,
                        thumbnailUrl: i.thumbnailUrl,
                        catalogUrl: i.catalogUrl,
                      })),
                      {
                        actionLabel: "Open Accessories",
                        onAction: () => {
                          onClose();
                          router.push("/library?tab=accessories");
                        },
                      }
                    );
                  }}
                >
                  <Bookmark size={11} />
                  <span>Save All</span>
                </button>
              )}
            </div>

            {wornExpanded && (
              <div className="worn-grid">
                {detailsLoading && (
                  <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                    Loading worn catalog items...
                  </span>
                )}
                {!detailsLoading && details && details.wornItems.length === 0 && (
                  <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                    No public worn accessories found.
                  </span>
                )}
                {!detailsLoading &&
                  details?.wornItems.map((item) => {
                    const itemKey = `Asset:${item.id}`;
                    const inWardrobe = wardrobeMap.has(itemKey);
                    const priceText = item.isOffSale
                      ? "Off-Sale"
                      : item.price === 0
                        ? "Free"
                        : item.price != null
                          ? `R$ ${item.price.toLocaleString()}`
                          : null;

                    return (
                      <div key={item.id} className="worn-row">
                        {item.thumbnailUrl && <img src={item.thumbnailUrl} alt={item.name} />}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontWeight: 500,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {item.name}
                          </div>
                          <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>
                            {item.assetType}
                            {item.creatorName ? ` · ${item.creatorName}` : ""}
                            {priceText ? ` · ${priceText}` : ""}
                          </div>
                        </div>

                        <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="icon-btn worn-action-btn"
                            title="Try on in Outfit Creator"
                            onClick={() => {
                              onClose();
                              router.push(`/outfits?addAsset=${item.id}`);
                            }}
                          >
                            <Sparkles size={13} />
                          </button>

                          <button
                            type="button"
                            className={`icon-btn worn-action-btn ${inWardrobe ? "active" : ""}`}
                            title={inWardrobe ? "Saved in Accessories (click to remove)" : "Save to Accessories"}
                            onClick={() => {
                              toggleWardrobeItem(
                                {
                                  id: item.id,
                                  itemType: "Asset",
                                  name: item.name,
                                  assetType: item.assetType,
                                  creatorName: item.creatorName,
                                  price: item.price,
                                  isOffSale: item.isOffSale,
                                  thumbnailUrl: item.thumbnailUrl,
                                  catalogUrl: item.catalogUrl,
                                },
                                {
                                  actionLabel: "+ Tag",
                                  onAction: (saved) => {
                                    onClose();
                                    router.push(
                                      `/library?tab=accessories&tagItem=${encodeURIComponent(saved.key)}`
                                    );
                                  },
                                }
                              );
                            }}
                          >
                            <Bookmark
                              size={13}
                              color={inWardrobe ? "var(--bookmark)" : "currentColor"}
                              fill={inWardrobe ? "var(--bookmark)" : "none"}
                            />
                          </button>

                          <a
                            className="icon-btn worn-action-btn"
                            href={item.catalogUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open on Roblox Catalog"
                          >
                            <ExternalLink size={13} />
                          </a>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}

            {(outfitsExpanded || !details || details.outfits.length > 0) && (
              <>
                <button
                  type="button"
                  className="worn-accordion-btn"
                  onClick={() => setOutfitsExpanded((v) => !v)}
                >
                  <span>
                    {outfitsExpanded
                      ? `Public Saved Outfits${details ? ` (${details.outfits.length})` : ""}`
                      : `Show player's saved outfits${details ? ` (${details.outfits.length})` : ""}`}
                  </span>
                  {outfitsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                {outfitsExpanded && (
                  <div className="worn-grid">
                    {detailsLoading && (
                      <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                        Loading public outfits...
                      </span>
                    )}
                    {!detailsLoading && details && details.outfits.length === 0 && (
                      <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                        No public saved outfits found.
                      </span>
                    )}
                    {!detailsLoading &&
                      details?.outfits.map((outfit) => {
                        const busy = snapshottingOutfitId === outfit.id;
                        const isNamingThis =
                          namingTarget?.kind === "roblox-outfit" &&
                          namingTarget.outfitId === outfit.id;
                        return (
                          <div key={outfit.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            <div className="worn-row">
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div
                                  style={{
                                    fontWeight: 500,
                                    whiteSpace: "nowrap",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  {outfit.name}
                                </div>
                                <div style={{ fontSize: "0.71rem", color: "var(--muted)" }}>
                                  ID {outfit.id}
                                  {outfit.isEditable ? " · Custom Outfit" : ""}
                                </div>
                              </div>

                              <button
                                type="button"
                                className="chip-btn"
                                title="Open this outfit in Outfit Creator"
                                onClick={() => {
                                  onClose();
                                  router.push(`/outfits?importRobloxOutfit=${outfit.id}`);
                                }}
                              >
                                <Sparkles size={11} />
                                <span>Edit</span>
                              </button>

                              <button
                                type="button"
                                className={`chip-btn ${isNamingThis ? "active" : ""}`}
                                disabled={busy}
                                title="Copy this outfit into your Library"
                                onClick={() => {
                                  if (isNamingThis) {
                                    setNamingTarget(null);
                                    return;
                                  }
                                  openOutfitNamePrompt(
                                    {
                                      kind: "roblox-outfit",
                                      outfitId: outfit.id,
                                      fallbackName: outfit.name,
                                    },
                                    outfit.name || user.username || `Outfit ${outfit.id}`
                                  );
                                }}
                              >
                                {busy ? <Loader2 size={11} className="spin" /> : <Sparkles size={11} />}
                                <span>Save</span>
                              </button>
                            </div>

                            {isNamingThis && (
                              <form
                                className="ql-save-outfit-bar"
                                onSubmit={async (e) => {
                                  e.preventDefault();
                                  if (busy) return;
                                  setSnapshottingOutfitId(outfit.id);
                                  try {
                                    const saved = await snapshotRobloxOutfit(outfit.id, {
                                      name: outfitNameDraft,
                                      fallbackName: outfit.name,
                                      actionLabel: "View",
                                      onAction: (o) => {
                                        onClose();
                                        router.push(`/library?tab=outfits&inspectOutfit=${o.id}`);
                                      },
                                    });
                                    if (saved) setNamingTarget(null);
                                  } finally {
                                    setSnapshottingOutfitId(null);
                                  }
                                }}
                              >
                                <input
                                  ref={outfitNameInputRef}
                                  type="text"
                                  className="ql-save-outfit-input"
                                  value={outfitNameDraft}
                                  placeholder="Name this outfit..."
                                  disabled={busy}
                                  onChange={(e) => setOutfitNameDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      e.stopPropagation();
                                      setNamingTarget(null);
                                    }
                                  }}
                                />
                                <button
                                  type="submit"
                                  className="pill-btn primary"
                                  disabled={busy}
                                  style={{ height: 26, padding: "0 9px", fontSize: "0.73rem" }}
                                >
                                  {busy ? <Loader2 size={11} className="spin" /> : "Save"}
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  style={{ width: 24, height: 24 }}
                                  title="Cancel"
                                  onClick={() => setNamingTarget(null)}
                                >
                                  <X size={11} />
                                </button>
                              </form>
                            )}
                          </div>
                        );
                      })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          className="lightbox-nav"
          disabled={!hasNext}
          title="Next avatar (→)"
          onClick={onStepNext}
        >
          <ChevronRight size={20} />
        </button>
      </div>
    </div>
  );
}
