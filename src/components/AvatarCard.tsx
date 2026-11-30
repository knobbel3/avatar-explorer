"use client";

import { ArrowRight, Bookmark, Check, Copy, Plus } from "lucide-react";
import type { AvatarUser } from "@/lib/types";

interface AvatarCardProps {
  user: AvatarUser;
  wasSeen: boolean;
  isSaved: boolean;
  isQueued: boolean;
  alwaysShowNames: boolean;
  onQuickLook: (user: AvatarUser) => void;
  onToggleSave: (user: AvatarUser) => void;
  onQueueBranch: (user: AvatarUser) => void;
  onJumpBranch: (user: AvatarUser) => void;
  onCopyUsername: (user: AvatarUser) => void;
}

export function AvatarCard({
  user,
  wasSeen,
  isSaved,
  isQueued,
  alwaysShowNames,
  onQuickLook,
  onToggleSave,
  onQueueBranch,
  onJumpBranch,
  onCopyUsername,
}: AvatarCardProps) {
  const display = user.displayName || user.username || `User ${user.id}`;
  const handle = user.username ? `@${user.username}` : `#${user.id}`;

  return (
    <article className={`wall-card${wasSeen ? " seen" : ""}`}>
      <div
        className="wall-plinth"
        onClick={() => onQuickLook(user)}
        onMouseDown={(e) => {
          // Prevent browser middle-click autoscroll cursor so middle-click cleanly queues
          if (e.button === 1) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            onQueueBranch(user);
          }
        }}
      >
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt={display} loading="eager" decoding="async" />
        ) : (
          <div className="wall-placeholder">{user.avatarState || "No render"}</div>
        )}

        {wasSeen && <span className="seen-pill">Seen</span>}

        <button
          type="button"
          className={`save-fab${isSaved ? " saved" : ""}`}
          title={isSaved ? "Remove bookmark" : "Bookmark player"}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSave(user);
          }}
        >
          <Bookmark size={14} fill={isSaved ? "currentColor" : "none"} />
        </button>

        <div className="wall-scrim">
          {!alwaysShowNames && (
            <div className="scrim-names">
              <div className="scrim-display">{display}</div>
              <div className="scrim-handle">{handle}</div>
            </div>
          )}

          <div className="scrim-actions" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={`scrim-btn queue-btn${isQueued ? " queued" : ""}`}
              title={isQueued ? "Already in sidebar queue" : "Queue friends into sidebar (or middle-click card)"}
              onClick={() => onQueueBranch(user)}
            >
              {isQueued ? <Check size={13} /> : <Plus size={13} />}
              <span className="scrim-btn-label">{isQueued ? "Queued" : "Queue"}</span>
            </button>

            <button
              type="button"
              className="scrim-btn accent friends-btn"
              title="Explore their friends now"
              onClick={() => onJumpBranch(user)}
            >
              <span className="scrim-btn-label">Friends</span>
              <ArrowRight size={13} />
            </button>

            <button
              type="button"
              className="scrim-btn icon-only"
              title={`Copy ${user.username || user.id}`}
              onClick={() => onCopyUsername(user)}
            >
              <Copy size={12} />
            </button>
          </div>
        </div>
      </div>

      {alwaysShowNames && (
        <div className="card-static-label">
          <div className="scrim-display">{display}</div>
          <div className="scrim-handle">{handle}</div>
        </div>
      )}
    </article>
  );
}

export function AvatarSkeletonCard() {
  return <div className="skeleton-card" aria-hidden="true" />;
}
