/**
 * <Sheet> — bottom sheet on mobile, centered dialog on desktop.
 *
 * Backed by the native <dialog> element so we inherit the platform
 * focus trap, ESC handling, and modal semantics for free. We mirror
 * `open` into `showModal()` / `close()` and surface backdrop clicks
 * back through `onOpenChange`.
 */

import { useEffect, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  children: ReactNode;
  /** Optional aria description for screen readers. */
  description?: string;
}

export function Sheet({ open, onOpenChange, title, description, children }: SheetProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;

    if (open && !node.open) {
      node.showModal();
    } else if (!open && node.open) {
      node.close();
    }
  }, [open]);

  // Native dialog dispatches a `close` event when ESC closes it; we
  // forward that back into the controlled `open` prop.
  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    const onClose = () => onOpenChange(false);
    node.addEventListener("close", onClose);
    return () => node.removeEventListener("close", onClose);
  }, [onOpenChange]);

  // Backdrop click — the <dialog> itself receives clicks even outside
  // its visible content box, so we compare against the dialog's
  // bounding rect to detect a real backdrop click.
  const onDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (!inside) onOpenChange(false);
  };

  return (
    <dialog
      ref={dialogRef}
      onClick={onDialogClick}
      aria-label={title}
      aria-describedby={description ? "sheet-desc" : undefined}
      className="m-0 ml-auto mr-auto mt-auto w-full max-w-md rounded-t-2xl sm:my-auto sm:rounded-2xl"
    >
      <div className="flex max-h-[85vh] flex-col overflow-hidden rounded-t-2xl border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--fg)] shadow-xl sm:rounded-2xl">
        {title ? (
          <header className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
            <h2 className="text-base font-semibold">{title}</h2>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close"
              className="rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </header>
        ) : null}
        {description ? (
          <p id="sheet-desc" className="sr-only">
            {description}
          </p>
        ) : null}
        <div className="overflow-y-auto px-5 py-4 pb-[calc(var(--safe-bottom)+1rem)]">{children}</div>
      </div>
    </dialog>
  );
}
