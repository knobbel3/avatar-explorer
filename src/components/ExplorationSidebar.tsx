"use client";

import { X } from "lucide-react";
import type { WorkspaceBranch } from "@/lib/types";

interface ExplorationSidebarProps {
  open: boolean;
  branches: WorkspaceBranch[];
  activeUserId: number | null;
  onSelectBranch: (userId: number) => void;
  onCloseBranch: (userId: number) => void;
  onClearInactive: () => void;
}

export function ExplorationSidebar({
  open,
  branches,
  activeUserId,
  onSelectBranch,
  onCloseBranch,
  onClearInactive,
}: ExplorationSidebarProps) {
  if (!open) return null;

  return (
    <aside className="sidebar" aria-label="Exploration branches and queue">
      <div className="sidebar-header">
        <span className="sidebar-title">Branches & Queue ({branches.length})</span>
        {branches.length > 1 && (
          <button type="button" className="sidebar-clear-btn" onClick={onClearInactive}>
            Clear others
          </button>
        )}
      </div>

      <div className="sidebar-list">
        {branches.length === 0 ? (
          <div className="sidebar-empty">
            Middle-click or click <strong>+</strong> on any avatar card to queue their friend list
            here while keeping your spot.
          </div>
        ) : (
          branches.map((branch) => {
            const isActive = branch.user.id === activeUserId;
            const loadedCount = branch.friends.length;
            const totalCount = branch.user.friendsCount;
            const countLabel =
              loadedCount > 0
                ? totalCount
                  ? `${loadedCount}/${totalCount}`
                  : `${loadedCount} loaded`
                : branch.status === "prefetching" || branch.status === "loading"
                  ? "Preloading..."
                  : totalCount
                    ? `${totalCount} friends`
                    : "Queued";

            return (
              <div
                key={branch.user.id}
                role="button"
                tabIndex={0}
                className={`branch-row ${isActive ? "active" : ""}`}
                onClick={() => onSelectBranch(branch.user.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectBranch(branch.user.id);
                  }
                }}
              >
                <div className="branch-avatar-wrap">
                  {branch.user.avatarUrl && (
                    <img src={branch.user.avatarUrl} alt={branch.user.displayName} />
                  )}
                  {(branch.status === "ready" ||
                    branch.status === "prefetching" ||
                    branch.status === "loading") && (
                    <span
                      className={`branch-status-dot ${branch.status === "ready" ? "ready" : "prefetching"}`}
                      title={branch.status === "ready" ? "Preloaded & ready" : "Loading in background"}
                    />
                  )}
                </div>

                <div className="branch-meta">
                  <div className="branch-name">
                    {branch.user.displayName || branch.user.username || `User ${branch.user.id}`}
                  </div>
                  <div className="branch-sub">
                    {countLabel}
                    {branch.viaUsername ? ` · via @${branch.viaUsername}` : ""}
                  </div>
                </div>

                <button
                  type="button"
                  className="branch-close"
                  title="Close branch"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseBranch(branch.user.id);
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
