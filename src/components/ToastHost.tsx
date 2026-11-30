"use client";

import { AlertCircle, Check, Sparkles } from "lucide-react";
import type { ToastItem } from "@/lib/types";

interface ToastHostProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastHost({ toasts, onDismiss }: ToastHostProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-pill ${t.tone || "default"}`}>
          {t.tone === "success" && <Check size={14} color="var(--success)" />}
          {t.tone === "error" && <AlertCircle size={14} color="var(--danger)" />}
          {(!t.tone || t.tone === "default") && <Sparkles size={14} color="var(--accent-hover)" />}
          <span>{t.message}</span>
          {t.action && (
            <button
              type="button"
              className="toast-action-btn"
              onClick={() => {
                t.action?.onClick();
                onDismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
