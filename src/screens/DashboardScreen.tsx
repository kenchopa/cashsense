/**
 * DashboardScreen — composes the five dashboard surfaces:
 *
 *   1. `<SummaryCards />`       — today / month / year totals
 *   2. `<QuickActions />`       — primary CRUD entry points
 *   3. `<UpcomingRecurring />`  — next 7 days of recurring entries
 *                                 (hides itself when empty)
 *   4. `<AIInsightCard />`      — latest cached AI insight or CTA
 *   5. `<RecentTransactions />` — last 8 transactions
 *
 * Data is composed by `useDashboardData()`, which fires exactly five
 * IPC calls on mount: `summary_day`, `summary_month`, `summary_year`,
 * `recent_transactions(8)`, and `insight_get_cached` (for the current
 * month). A small "Refresh" button in the top bar re-fires the same
 * five calls via the hook's `refresh()`.
 *
 * Note: the task brief used the field name `reload`. The hook itself
 * exports `refresh`. We call the hook's actual method — the brief was
 * "spirit, not literal."
 */

import { useMemo } from "react";

import { AIInsightCard } from "@/components/dashboard/AIInsightCard";
import { QuickActions } from "@/components/dashboard/QuickActions";
import { RecentTransactions } from "@/components/dashboard/RecentTransactions";
import { SummaryCards } from "@/components/dashboard/SummaryCards";
import { UpcomingRecurring } from "@/components/dashboard/UpcomingRecurring";
import { useTopBarActions } from "@/components/layout/AppShell";
import { useDashboardData } from "@/hooks/useDashboardData";

export function DashboardScreen() {
  const { summary, recent, cachedInsight, isLoading, error, refresh } =
    useDashboardData();

  const topBar = useMemo(
    () => (
      <button
        type="button"
        onClick={() => {
          void refresh();
        }}
        aria-label="Refresh dashboard"
        className="inline-flex h-9 w-9 items-center justify-center rounded-md text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]"
        data-testid="dashboard-refresh"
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
    [refresh],
  );
  useTopBarActions(topBar);

  return (
    <div className="flex flex-col gap-6" data-testid="dashboard-screen">
      <SummaryCards
        summary={summary}
        isLoading={isLoading}
        error={error}
        onRetry={() => {
          void refresh();
        }}
      />
      <QuickActions />
      <UpcomingRecurring />
      <AIInsightCard insight={cachedInsight} />
      <RecentTransactions items={recent} isLoading={isLoading} />
    </div>
  );
}
