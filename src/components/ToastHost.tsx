"use client";

import { Check, AlertCircle, Sparkles } from "lucide-react";
import type { ToastItem } from "@/lib/types";

export function ToastHost({ toasts }: { toasts: ToastItem[] }) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-pill ${t.tone || "default"}`}>
          {t.tone === "success" && <Check size={14} color="var(--success)" />}
          {t.tone === "error" && <AlertCircle size={14} color="var(--danger)" />}
          {(!t.tone || t.tone === "default") && <Sparkles size={14} color="var(--accent-hover)" />}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
