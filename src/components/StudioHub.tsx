"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import { ArrowUpRight, Bookmark, Compass, Package, Sparkles } from "lucide-react";
import { WORKSPACES, type WorkspaceIconKey } from "@/lib/workspaces";

function WorkspaceCardIcon({ icon }: { icon: WorkspaceIconKey }) {
  if (icon === "bookmark") return <Bookmark size={18} />;
  if (icon === "sparkles") return <Sparkles size={18} />;
  if (icon === "package") return <Package size={18} />;
  return <Compass size={18} />;
}

export function StudioHub() {
  return (
    <main className="hub-pane">
      <div className="hub-menu view-fade-in">
        <div className="hub-workspaces-grid" role="navigation" aria-label="Workspaces">
          {WORKSPACES.map((ws) => {
            const isReady = ws.status === "ready";
            const cardStyle = { "--ws-accent": ws.accent } as CSSProperties;

            const inner = (
              <>
                <span className="ws-card-icon">
                  <WorkspaceCardIcon icon={ws.icon} />
                </span>

                <div className="ws-card-copy">
                  <div className="ws-card-heading">
                    <span className="ws-card-title">{ws.title}</span>
                    {isReady ? (
                      <ArrowUpRight size={15} className="ws-card-arrow" />
                    ) : (
                      <span className="ws-soon-badge">Soon</span>
                    )}
                  </div>
                  <p className="ws-card-desc">{ws.subtitle}</p>
                </div>
              </>
            );

            if (isReady) {
              return (
                <Link key={ws.id} href={ws.href} className="ws-card ready" style={cardStyle}>
                  {inner}
                </Link>
              );
            }

            return (
              <div
                key={ws.id}
                className="ws-card soon"
                style={cardStyle}
                aria-disabled="true"
              >
                {inner}
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}
