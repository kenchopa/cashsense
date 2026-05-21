/**
 * TopBar — page title (with optional back button) plus a per-screen
 * actions slot driven by `useTopBarActions`.
 */

import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { ArrowLeftIcon } from "./icons";

export interface TopBarProps {
  title: string;
  actions: ReactNode;
  showBack: boolean;
}

export function TopBar({ title, actions, showBack }: TopBarProps) {
  const navigate = useNavigate();

  return (
    <header className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--bg-elevated)] pt-safe">
      <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-3 px-4 sm:px-6">
        {showBack ? (
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="-ml-1 inline-flex h-9 w-9 items-center justify-center rounded-md text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]"
          >
            <ArrowLeftIcon />
          </button>
        ) : null}
        <h1 className="flex-1 truncate text-base font-semibold sm:text-lg">{title}</h1>
        <div className="flex items-center gap-2">{actions}</div>
      </div>
    </header>
  );
}
