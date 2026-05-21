/**
 * AppShell — wraps every screen with the top bar, bottom/side
 * navigation, and the toast region.
 *
 * # Topbar actions API
 *
 *   import { useTopBarActions } from "@/components/layout/AppShell";
 *
 *   export function MyScreen() {
 *     useTopBarActions(
 *       <button onClick={…}>Save</button>
 *     );
 *     // …
 *   }
 *
 * Pass either a `ReactNode` or a function returning a `ReactNode`.
 * The shell renders whatever the current screen registered into the
 * actions slot. The registration is cleaned up automatically on
 * unmount, so there's no global leak between routes.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Outlet, useLocation } from "react-router-dom";

import { BottomNav } from "./BottomNav";
import { SideNav } from "./SideNav";
import { TopBar } from "./TopBar";
import { NAV_ITEMS, titleFor } from "./nav";
import { ToastRegion } from "@/components/ui/Toast";

type ActionsValue = ReactNode | (() => ReactNode);

interface TopBarActionsContextValue {
  setActions: (actions: ActionsValue | null) => void;
}

const TopBarActionsContext = createContext<TopBarActionsContextValue | null>(null);

export function AppShell() {
  const [actions, setActions] = useState<ActionsValue | null>(null);
  const location = useLocation();

  const title = useMemo(() => titleFor(location.pathname), [location.pathname]);

  // Route depth heuristic: anything beyond the first path segment is a
  // "nested" view that warrants a back button (e.g. `/transactions/:id`).
  const showBack = useMemo(() => {
    const segments = location.pathname.split("/").filter(Boolean);
    return segments.length > 1;
  }, [location.pathname]);

  const contextValue = useMemo<TopBarActionsContextValue>(
    () => ({ setActions: (next) => setActions(next) }),
    [],
  );

  const renderedActions = typeof actions === "function" ? actions() : actions;

  return (
    <TopBarActionsContext.Provider value={contextValue}>
      <div className="flex h-full min-h-screen w-full bg-[var(--bg)] text-[var(--fg)]">
        {/* Side nav — md and up */}
        <aside className="hidden border-r border-[var(--border)] bg-[var(--bg-elevated)] md:flex md:w-16 md:flex-col lg:w-56">
          <SideNav items={NAV_ITEMS} />
        </aside>

        {/* Main column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar title={title} actions={renderedActions} showBack={showBack} />
          <main className="flex-1 overflow-y-auto pl-safe pr-safe pb-[calc(var(--safe-bottom)+5rem)] md:pb-[var(--safe-bottom)]">
            <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:px-6">
              <Outlet />
            </div>
          </main>
        </div>

        {/* Bottom nav — only on small screens */}
        <BottomNav items={NAV_ITEMS} />

        <ToastRegion />
      </div>
    </TopBarActionsContext.Provider>
  );
}

/**
 * Register top-bar actions for the current screen. Pass a node (or
 * factory) and the shell renders it in the right-hand slot of the
 * top bar. The registration is cleared on unmount.
 */
export function useTopBarActions(actions: ActionsValue | null): void {
  const ctx = useContext(TopBarActionsContext);
  // Stabilise the setter callback so screens don't have to memoise.
  const set = useCallback(
    (value: ActionsValue | null) => ctx?.setActions(value),
    [ctx],
  );

  useEffect(() => {
    set(actions);
    return () => set(null);
  }, [actions, set]);
}
