"use client";

import { useEffect, useRef, useState } from "react";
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
  Plus,
  StickyNote,
  Tag,
  X,
} from "lucide-react";
import type { AvatarDetailsResponse, AvatarUser, SavedAvatar } from "@/lib/types";
import { Avatar3DViewer } from "./Avatar3DViewer";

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
  onQueueBranch: (user: AvatarUser) => void;
  onJumpBranch: (user: AvatarUser) => void;
  onCopyText: (text: string, label: string) => void;
  onOpenAccount: () => void;
}

const hdCache = new Map<number, string>();
const detailsCache = new Map<number, AvatarDetailsResponse>();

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
  onQueueBranch,
  onJumpBranch,
  onCopyText,
  onOpenAccount,
}: QuickLookModalProps) {
  const [renderMode, setRenderMode] = useState<"2d" | "3d">("2d");
  const [hdUrl, setHdUrl] = useState<string | null>(null);
  const [wornExpanded, setWornExpanded] = useState(false);
  const [details, setDetails] = useState<AvatarDetailsResponse | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const tagInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTagDraft("");
  }, [user?.id]);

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

  // Instant 720x720 HD render upgrade without blocking modal open
  useEffect(() => {
    if (!user) return;
    const cached = hdCache.get(user.id);
    if (cached) {
      setHdUrl(cached);
      return;
    }
    setHdUrl(null);
    let cancelled = false;

    fetch("/api/thumbnails/avatars", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userIds: [user.id], size: "720x720", type: "Avatar" }),
    })
      .then((r) => r.json())
      .then((payload: { data?: Array<{ targetId: number; imageUrl?: string }> }) => {
        if (cancelled) return;
        const url = payload.data?.[0]?.imageUrl;
        if (url) {
          hdCache.set(user.id, url);
          setHdUrl(url);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Fetch worn items only when expanded
  useEffect(() => {
    if (!user || !wornExpanded) {
      setDetails(null);
      return;
    }
    const cached = detailsCache.get(user.id);
    if (cached) {
      setDetails(cached);
      return;
    }

    let cancelled = false;
    setDetailsLoading(true);
    fetch(`/api/users/${user.id}/avatar-details`)
      .then((r) => r.json())
      .then((data: AvatarDetailsResponse) => {
        if (cancelled) return;
        detailsCache.set(user.id, data);
        setDetails(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setDetailsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, wornExpanded]);

  if (!user) return null;

  const isBookmarked = Boolean(bookmark);
  const currentTags = bookmark?.tags || [];
  const suggestedTags = existingTags.filter((t) => !currentTags.includes(t)).slice(0, 5);
  const displayUrl = hdUrl || user.avatarUrl;
  const usernameText = user.username || String(user.id);
  const userWithBestThumb: AvatarUser = { ...user, avatarUrl: displayUrl || user.avatarUrl };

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
                onRequireAuth={onOpenAccount}
                onFallback2D={() => setRenderMode("2d")}
              />
            ) : displayUrl ? (
              <img src={displayUrl} alt={user.displayName || usernameText} />
            ) : (
              <div className="wall-placeholder">No avatar render</div>
            )}

            <button type="button" className="lightbox-close" onClick={onClose} title="Close (Esc)">
              <X size={16} />
            </button>

            {renderMode === "2d" && hdUrl && <span className="lightbox-hd-badge">720p HD</span>}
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
                    placeholder="+ Add tag (Enter · T to focus)"
                    onChange={(e) => setTagDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === ",") {
                        e.preventDefault();
                        addTag(tagDraft);
                      } else if (e.key === "Backspace" && !tagDraft && currentTags.length > 0) {
                        removeTag(currentTags[currentTags.length - 1]);
                      }
                    }}
                  />
                </div>

                {suggestedTags.length > 0 && (
                  <div className="ql-tag-suggestions">
                    {suggestedTags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className="tag-pill suggestion"
                        onClick={() => addTag(t)}
                      >
                        +{t}
                      </button>
                    ))}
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
                  details?.wornItems.map((item) => (
                    <a
                      key={item.id}
                      className="worn-row"
                      href={item.catalogUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {item.thumbnailUrl && <img src={item.thumbnailUrl} alt={item.name} />}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {item.name}
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>
                          {item.assetType}
                          {item.creatorName ? ` · ${item.creatorName}` : ""}
                        </div>
                      </div>
                    </a>
                  ))}
              </div>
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
