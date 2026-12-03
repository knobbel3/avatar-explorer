"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2, Users } from "lucide-react";
import type { AvatarSpecResponse, SearchUsersResponse } from "@/lib/types";

interface LoadPlayerPopoverProps {
  onLoadedAvatar: (spec: AvatarSpecResponse) => void;
}

function parseUserIdInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }
  const urlMatch = trimmed.match(/roblox\.com\/users\/(\d+)/i);
  if (urlMatch) {
    const id = Number(urlMatch[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }
  return null;
}

export function LoadPlayerPopover({ onLoadedAvatar }: LoadPlayerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    const t = setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = input.trim();
    if (!raw || loading) return;

    setError(null);
    setLoading(true);

    try {
      let targetUserId = parseUserIdInput(raw);
      const cleanName = raw.replace(/^@+/, "").trim();

      if (!targetUserId) {
        if (!cleanName) {
          setError("Enter a valid Roblox username or User ID.");
          return;
        }
        const searchRes = await fetch(`/api/users/search?q=${encodeURIComponent(cleanName)}`);
        const searchData = (await searchRes.json().catch(() => ({}))) as Partial<SearchUsersResponse> & {
          error?: string;
        };
        if (!searchRes.ok) {
          throw new Error(searchData.error || `User lookup failed (HTTP ${searchRes.status})`);
        }
        const users = searchData.users || [];
        const qLower = cleanName.toLowerCase();
        const exactUsername = users.find((u) => u.username.toLowerCase() === qLower);
        const exactDisplay = users.find((u) => u.displayName.toLowerCase() === qLower);
        const picked = exactUsername || exactDisplay || (users.length === 1 ? users[0] : null);

        if (!picked) {
          setError(
            users.length === 0
              ? `No Roblox player found matching "${cleanName}".`
              : `No exact username match for "${cleanName}". Try entering their User ID.`
          );
          return;
        }
        targetUserId = picked.id;
      }

      const specRes = await fetch(`/api/users/${targetUserId}/avatar-spec`);
      const specData = (await specRes.json().catch(() => ({}))) as Partial<AvatarSpecResponse> & {
        error?: string;
      };
      if (!specRes.ok || !specData.recipe) {
        throw new Error(specData.error || `Failed to load avatar (HTTP ${specRes.status})`);
      }

      onLoadedAvatar(specData as AvatarSpecResponse);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Roblox player avatar");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div ref={anchorRef} className="load-player-anchor">
      <button
        type="button"
        className={`pill-btn ${open ? "active" : ""}`}
        title="Load any Roblox player's avatar onto the stage"
        onClick={() => setOpen((v) => !v)}
      >
        <Users size={13} />
        <span>Load Player</span>
        <ChevronDown size={12} />
      </button>

      {open && (
        <div className="load-player-popover" role="dialog" aria-label="Load Roblox Player Avatar">
          <div className="oc-group-label" style={{ marginBottom: 6 }}>
            Import Roblox Player Avatar
          </div>
          <form className="load-player-form" onSubmit={handleSubmit}>
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Username, User ID, or profile URL"
              aria-label="Roblox username or User ID"
            />
            <button
              type="submit"
              className="pill-btn primary"
              disabled={loading || !input.trim()}
              style={{ height: 32, padding: "0 11px", fontSize: "0.76rem", flexShrink: 0 }}
            >
              {loading ? <Loader2 size={12} className="spin" /> : "Load"}
            </button>
          </form>

          {error && (
            <div className="oc-inline-error" role="alert" style={{ marginTop: 6 }}>
              {error}
            </div>
          )}

          <p className="oc-scale-note" style={{ marginTop: 6 }}>
            Loads that player&apos;s current avatar onto the stage (reversible with Undo).
          </p>
        </div>
      )}
    </div>
  );
}
