"use client";

import { ArrowRight, Copy, Plus, Trash2, X } from "lucide-react";
import type { AvatarUser, SavedAvatar } from "@/lib/types";

interface SavedDrawerProps {
  open: boolean;
  items: SavedAvatar[];
  onClose: () => void;
  onQuickLook: (user: AvatarUser) => void;
  onQueueBranch: (user: AvatarUser) => void;
  onJumpBranch: (user: AvatarUser) => void;
  onRemove: (id: number) => void;
  onClearAll: () => void;
  onCopyText: (text: string, label: string) => void;
}

export function SavedDrawer({
  open,
  items,
  onClose,
  onQuickLook,
  onQueueBranch,
  onJumpBranch,
  onRemove,
  onClearAll,
  onCopyText,
}: SavedDrawerProps) {
  if (!open) return null;

  const toAvatarUser = (item: SavedAvatar): AvatarUser => ({
    id: item.id,
    username: item.username,
    displayName: item.displayName,
    hasVerifiedBadge: false,
    avatarUrl: item.avatarUrl,
  });

  const handleCopyAllUsernames = () => {
    const list = items.map((u) => u.username || String(u.id)).join("\n");
    onCopyText(list, `${items.length} usernames`);
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="saved-drawer"
        aria-label="Saved avatars"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="saved-header">
          <div>
            <h3>Saved Avatars ({items.length})</h3>
          </div>

          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="pill-btn"
              disabled={items.length === 0}
              title="Copy all saved usernames (one per line)"
              onClick={handleCopyAllUsernames}
            >
              <Copy size={13} />
              <span>Copy All</span>
            </button>

            <button
              type="button"
              className="icon-btn"
              disabled={items.length === 0}
              title="Clear all saved avatars"
              onClick={onClearAll}
            >
              <Trash2 size={14} />
            </button>

            <button type="button" className="icon-btn" onClick={onClose} title="Close">
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="saved-scroll">
          {items.length === 0 ? (
            <div className="sidebar-empty" style={{ marginTop: 48 }}>
              Click the heart icon on any avatar card or in Quick-Look to bookmark outfits here.
            </div>
          ) : (
            <div className="saved-grid">
              {items.map((item) => {
                const userObj = toAvatarUser(item);
                const handle = item.username || String(item.id);
                return (
                  <div key={item.id} className="saved-card">
                    <div
                      className="saved-card-thumb"
                      onClick={() => onQuickLook(userObj)}
                    >
                      {item.avatarUrl && <img src={item.avatarUrl} alt={item.displayName} />}
                      <button
                        type="button"
                        className="saved-remove-btn"
                        title="Remove"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemove(item.id);
                        }}
                      >
                        <X size={12} />
                      </button>
                    </div>

                    <div className="saved-card-body">
                      <div style={{ minWidth: 0 }}>
                        <div className="scrim-display" style={{ color: "var(--text)" }}>
                          {item.displayName}
                        </div>
                        <div className="scrim-handle" style={{ color: "var(--muted)" }}>
                          @{handle}
                        </div>
                      </div>

                      <div className="saved-card-actions">
                        <button
                          type="button"
                          title={`Copy @${handle}`}
                          onClick={() => onCopyText(handle, `@${handle}`)}
                        >
                          <Copy size={11} />
                          <span>@</span>
                        </button>

                        <button
                          type="button"
                          title={`Copy User ID ${item.id}`}
                          onClick={() => onCopyText(String(item.id), `ID ${item.id}`)}
                        >
                          <span>ID</span>
                        </button>

                        <button
                          type="button"
                          title="Queue friends into sidebar"
                          onClick={() => onQueueBranch(userObj)}
                        >
                          <Plus size={12} />
                        </button>

                        <button
                          type="button"
                          title="Explore friends now"
                          onClick={() => {
                            onClose();
                            onJumpBranch(userObj);
                          }}
                        >
                          <ArrowRight size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
