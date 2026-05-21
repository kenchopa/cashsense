/**
 * Toast primitives.
 *
 *   - `useToastStore` — zustand-backed queue (matches the rest of our
 *     state layer; no separate context plumbing required).
 *   - `useToast()` — ergonomic hook returning `{ show, error, success }`.
 *   - `<ToastRegion />` — mounted once inside `AppShell`.
 *
 * Toasts auto-dismiss after `DEFAULT_TIMEOUT_MS`. Manual dismissal is
 * exposed via the `x` button. Variants drive only the colour token —
 * keep this primitive intentionally small; richer behaviour can layer
 * on top in later tasks.
 */

import { useEffect } from "react";
import { create } from "zustand";

export type ToastVariant = "info" | "success" | "error";

export interface ToastOptions {
  variant?: ToastVariant;
  /** Override the auto-dismiss timeout (ms). Pass `0` to keep until manually dismissed. */
  timeoutMs?: number;
}

export interface ToastEntry {
  id: string;
  message: string;
  variant: ToastVariant;
  timeoutMs: number;
}

interface ToastStoreState {
  toasts: ToastEntry[];
  show: (message: string, options?: ToastOptions) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

const DEFAULT_TIMEOUT_MS = 4000;

function makeId(): string {
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export const useToastStore = create<ToastStoreState>((set) => ({
  toasts: [],
  show: (message, options) => {
    const id = makeId();
    const entry: ToastEntry = {
      id,
      message,
      variant: options?.variant ?? "info",
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    };
    set((s) => ({ toasts: [...s.toasts, entry] }));
    return id;
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  clear: () => set({ toasts: [] }),
}));

export interface ToastApi {
  show: (message: string, options?: ToastOptions) => string;
  success: (message: string, options?: Omit<ToastOptions, "variant">) => string;
  error: (message: string, options?: Omit<ToastOptions, "variant">) => string;
  dismiss: (id: string) => void;
}

export function useToast(): ToastApi {
  const show = useToastStore((s) => s.show);
  const dismiss = useToastStore((s) => s.dismiss);
  return {
    show,
    success: (message, options) => show(message, { ...options, variant: "success" }),
    error: (message, options) => show(message, { ...options, variant: "error" }),
    dismiss,
  };
}

interface ToastItemProps {
  toast: ToastEntry;
  onDismiss: (id: string) => void;
}

function ToastItem({ toast, onDismiss }: ToastItemProps) {
  useEffect(() => {
    if (toast.timeoutMs <= 0) return;
    const handle = window.setTimeout(() => onDismiss(toast.id), toast.timeoutMs);
    return () => window.clearTimeout(handle);
  }, [toast.id, toast.timeoutMs, onDismiss]);

  const variantClasses: Record<ToastVariant, string> = {
    info: "bg-[var(--bg-elevated)] text-[var(--fg)] border-[var(--border)]",
    success: "bg-[var(--success)] text-white border-transparent",
    error: "bg-[var(--danger)] text-[var(--danger-fg)] border-transparent",
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-auto flex w-full items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-lg ${variantClasses[toast.variant]}`}
    >
      <span className="flex-1 whitespace-pre-wrap">{toast.message}</span>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss"
        className="-mr-1 -mt-1 rounded p-1 opacity-80 hover:opacity-100"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}

export function ToastRegion() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 px-4 pb-[calc(var(--safe-bottom)+1rem)] sm:bottom-4 sm:right-4 sm:left-auto sm:items-end sm:px-0"
    >
      <div className="flex w-full max-w-sm flex-col gap-2">
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </div>
  );
}
