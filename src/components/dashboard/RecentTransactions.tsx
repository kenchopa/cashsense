/**
 * <RecentTransactions /> — the "Recent" card on the dashboard.
 *
 * We deliberately do **not** reuse `<TransactionList />` here. The list
 * component groups by date with sticky day headers, which is the right
 * UX for the dedicated `/transactions` screen but crammed inside a
 * dashboard card. Instead we render a slimmer flat list (no day
 * headers) and link out to `/transactions` for the full grouped view.
 *
 * The data is whatever `useDashboardData` cached for us (limit 8). Tap
 * a row → navigate to `/transactions/:id`. While loading we render a
 * short skeleton; when there's nothing to show we fall back to a small
 * empty hint.
 */

import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";

import { formatCents } from "@/lib/format";
import type { Category, Transaction } from "@/lib/db-types";
import { useCategoriesStore } from "@/stores/categories";

export interface RecentTransactionsProps {
  items: Transaction[];
  isLoading: boolean;
}

function indexCategories(list: Category[]): Record<string, Category> {
  const out: Record<string, Category> = {};
  for (const c of list) {
    out[c.id] = c;
  }
  return out;
}

export function RecentTransactions({ items, isLoading }: RecentTransactionsProps) {
  const navigate = useNavigate();
  const categories = useCategoriesStore((s) => s.items);
  const categoryById = useMemo(() => indexCategories(categories), [categories]);

  const showSkeleton = isLoading && items.length === 0;

  return (
    <section
      aria-label="Recent transactions"
      className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
      data-testid="recent-transactions"
    >
      <header className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">Recent</h2>
        <Link
          to="/transactions"
          className="text-xs font-medium text-[var(--accent)] hover:underline"
          data-testid="recent-view-all"
        >
          View all
        </Link>
      </header>

      {showSkeleton ? (
        <ul aria-hidden className="flex flex-col divide-y divide-[var(--border)]">
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="flex items-center justify-between py-2">
              <div className="flex flex-col gap-1">
                <div className="h-3 w-32 animate-pulse rounded bg-[var(--bg-muted)]" />
                <div className="h-3 w-20 animate-pulse rounded bg-[var(--bg-muted)]" />
              </div>
              <div className="h-3 w-16 animate-pulse rounded bg-[var(--bg-muted)]" />
            </li>
          ))}
        </ul>
      ) : items.length === 0 ? (
        <p
          role="status"
          className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] px-3 py-6 text-center text-xs text-[var(--fg-muted)]"
        >
          No transactions yet. Add your first one with the quick actions above.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-[var(--border)]">
          {items.map((tx) => (
            <RecentRow
              key={tx.id}
              tx={tx}
              category={tx.categoryId ? categoryById[tx.categoryId] ?? null : null}
              onSelect={() => navigate(`/transactions/${tx.id}`)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

interface RecentRowProps {
  tx: Transaction;
  category: Category | null;
  onSelect: () => void;
}

function RecentRow({ tx, category, onSelect }: RecentRowProps) {
  const isExpense = tx.kind === "expense";
  const sign = isExpense ? "-" : "+";
  const amountClass = isExpense ? "text-[var(--danger)]" : "text-[var(--success)]";

  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        data-testid="recent-row"
        className="flex w-full items-center gap-3 py-2 text-left hover:bg-[var(--bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{tx.title}</span>
            {tx.isRecurring ? (
              <span
                aria-label="Recurring"
                title="Recurring"
                data-testid="recurring-badge"
                className="inline-flex flex-shrink-0 items-center text-[11px] leading-none text-[var(--fg-muted)]"
              >
                ↻
              </span>
            ) : null}
          </span>
          <span className="truncate text-xs text-[var(--fg-muted)]">
            {category ? category.name : tx.merchantOrSource || tx.date}
          </span>
        </div>
        <span className={`text-sm font-semibold tabular-nums ${amountClass}`}>
          {sign}
          {formatCents(tx.amountCents, tx.currency)}
        </span>
      </button>
    </li>
  );
}
