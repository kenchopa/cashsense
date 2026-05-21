/**
 * OverviewScreen — Daily / Monthly / Yearly tab set. The heavy lifting
 * lives in `<OverviewTabs />`; this screen just registers a top-bar
 * refresh action that re-triggers the current tab's `usePeriodSummary`
 * fetch by force-remounting the tabs subtree.
 */

import { useCallback, useMemo, useState } from "react";

import { OverviewTabs } from "@/components/overview/OverviewTabs";
import { useTopBarActions } from "@/components/layout/AppShell";

export function OverviewScreen() {
  // Bumping this key remounts <OverviewTabs />, which re-mounts the
  // `usePeriodSummary` consumer and re-fires its three IPC calls.
  const [refreshKey, setRefreshKey] = useState(0);

  const handleRefresh = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  const topBar = useMemo(
    () => (
      <button
        type="button"
        onClick={handleRefresh}
        aria-label="Refresh overview"
        data-testid="overview-refresh"
        className="inline-flex h-9 w-9 items-center justify-center rounded-md text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="23 4 23 10 17 10" />
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
        </svg>
      </button>
    ),
    [handleRefresh],
  );
  useTopBarActions(topBar);

  return (
    <section className="flex flex-col gap-4" data-testid="overview-screen">
      <h1 className="text-xl font-semibold">Overview</h1>
      <OverviewTabs key={refreshKey} />
    </section>
  );
}
