/**
 * <SummaryCards /> — the three "Today / This month / This year" cards
 * that sit at the top of the dashboard.
 *
 * Each card renders income (green, large), expense (red, smaller), the
 * net amount with a `+` prefix when positive, and the underlying
 * transaction count. While the dashboard hook is loading we render
 * skeleton placeholders so the layout doesn't jump. If the hook reports
 * an error we render a subtle banner with a "Retry" button that defers
 * to the hook's `onRetry` callback.
 *
 * The component does no data fetching of its own — it is a pure
 * presentation layer over the `DashboardSummary` shape returned by
 * `useDashboardData`. Currency is read from the settings store (PRD
 * §15 keeps EUR as the MVP default; the indirection here mirrors
 * `TransactionForm.tsx` so swapping in a real "preferred currency" later
 * is a one-line change).
 */

import { useMemo } from "react";

import { formatCents } from "@/lib/format";
import type { DaySummary, MonthSummary, YearSummary } from "@/lib/db-types";
import type { RpcError } from "@/lib/rpc-error";
import { useSettingsStore } from "@/stores/settings";

export interface DashboardSummaryShape {
  day: DaySummary | null;
  month: MonthSummary | null;
  year: YearSummary | null;
}

export interface SummaryCardsProps {
  summary: DashboardSummaryShape;
  isLoading: boolean;
  error: RpcError | null;
  onRetry: () => void;
}

interface CardData {
  title: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  count: number;
}

function deriveCards(summary: DashboardSummaryShape): CardData[] {
  return [
    {
      title: "Today",
      incomeCents: summary.day?.incomeCents ?? 0,
      expenseCents: summary.day?.expenseCents ?? 0,
      netCents: summary.day?.netCents ?? 0,
      count: summary.day?.count ?? 0,
    },
    {
      title: "This month",
      incomeCents: summary.month?.incomeCents ?? 0,
      expenseCents: summary.month?.expenseCents ?? 0,
      netCents: summary.month?.netCents ?? 0,
      count: summary.month?.count ?? 0,
    },
    {
      title: "This year",
      incomeCents: summary.year?.incomeCents ?? 0,
      expenseCents: summary.year?.expenseCents ?? 0,
      netCents: summary.year?.netCents ?? 0,
      count: summary.year?.count ?? 0,
    },
  ];
}

export function SummaryCards({ summary, isLoading, error, onRetry }: SummaryCardsProps) {
  // PRD §15 keeps EUR as the MVP default; the settings store doesn't
  // expose a preferred currency yet, so we read `s.value.ui` purely to
  // subscribe (the indirection mirrors TransactionForm).
  const defaultCurrency = useSettingsStore((s) => {
    void s.value.ui;
    return "EUR";
  });

  const cards = useMemo(() => deriveCards(summary), [summary]);

  // Loading takes precedence over error so a refresh re-runs the
  // skeleton state cleanly.
  const showSkeleton = isLoading && !summary.day && !summary.month && !summary.year;

  return (
    <section
      aria-label="Summary"
      className="grid grid-cols-1 gap-3 md:grid-cols-3"
      data-testid="summary-cards"
    >
      {error && !showSkeleton ? (
        <div
          role="alert"
          className="md:col-span-3 flex items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/5 px-4 py-3 text-sm text-[var(--fg)]"
        >
          <span className="text-[var(--fg-muted)]">Couldn&rsquo;t load summary.</span>
          <button
            type="button"
            onClick={onRetry}
            aria-label="Retry"
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-1 text-xs font-medium hover:bg-[var(--bg-muted)]"
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="23 4 23 10 17 10" />
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
            </svg>
            Retry
          </button>
        </div>
      ) : null}

      {showSkeleton
        ? [0, 1, 2].map((i) => <SummaryCardSkeleton key={i} />)
        : cards.map((card) => (
            <SummaryCard
              key={card.title}
              data={card}
              currency={defaultCurrency}
            />
          ))}
    </section>
  );
}

interface SummaryCardProps {
  data: CardData;
  currency: string;
}

function SummaryCard({ data, currency }: SummaryCardProps) {
  const netPositive = data.netCents > 0;
  const netSign = netPositive ? "+" : "";
  return (
    <article
      className="flex flex-col gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
      data-testid="summary-card"
    >
      <header className="text-xs font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
        {data.title}
      </header>
      <p
        className="text-xl font-semibold tabular-nums text-[var(--success)]"
        data-testid="summary-income"
      >
        {formatCents(data.incomeCents, currency)}
      </p>
      <p
        className="text-sm tabular-nums text-[var(--danger)]"
        data-testid="summary-expense"
      >
        {formatCents(data.expenseCents, currency)}
      </p>
      <p className="text-sm font-bold tabular-nums" data-testid="summary-net">
        {netSign}
        {formatCents(data.netCents, currency)}
      </p>
      <p className="mt-1 text-xs text-[var(--fg-muted)]">
        {data.count} {data.count === 1 ? "transaction" : "transactions"}
      </p>
    </article>
  );
}

function SummaryCardSkeleton() {
  return (
    <div
      aria-hidden
      data-testid="summary-skeleton"
      className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
    >
      <div className="h-3 w-20 animate-pulse rounded bg-[var(--bg-muted)]" />
      <div className="h-6 w-28 animate-pulse rounded bg-[var(--bg-muted)]" />
      <div className="h-4 w-20 animate-pulse rounded bg-[var(--bg-muted)]" />
      <div className="h-4 w-24 animate-pulse rounded bg-[var(--bg-muted)]" />
      <div className="h-3 w-16 animate-pulse rounded bg-[var(--bg-muted)]" />
    </div>
  );
}
