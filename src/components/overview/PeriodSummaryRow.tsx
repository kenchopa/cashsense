/**
 * <PeriodSummaryRow /> — single-card income/expense/net summary for the
 * currently-selected overview period.
 *
 * Differs from the dashboard's `SummaryCards`: we only ever render one
 * card here (the one matching the active tab) so the layout doesn't
 * crowd the charts below.
 */

import { formatCents } from "@/lib/format";

export interface PeriodSummaryRowProps {
  title: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  count: number;
  currency: string;
  isLoading?: boolean;
}

export function PeriodSummaryRow({
  title,
  incomeCents,
  expenseCents,
  netCents,
  count,
  currency,
  isLoading,
}: PeriodSummaryRowProps) {
  if (isLoading) {
    return (
      <section
        aria-hidden
        data-testid="period-summary-skeleton"
        className="grid grid-cols-2 gap-4 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 md:grid-cols-4"
      >
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-2">
            <div className="h-3 w-16 animate-pulse rounded bg-[var(--bg-muted)]" />
            <div className="h-5 w-24 animate-pulse rounded bg-[var(--bg-muted)]" />
          </div>
        ))}
      </section>
    );
  }
  const netSign = netCents > 0 ? "+" : "";
  return (
    <section
      aria-label={`${title} summary`}
      data-testid="period-summary-row"
      className="grid grid-cols-2 gap-4 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 md:grid-cols-4"
    >
      <Cell label={title} value={`${count}`} hint="transactions" />
      <Cell
        label="Income"
        value={formatCents(incomeCents, currency)}
        valueClass="text-[var(--success)]"
        testId="period-summary-income"
      />
      <Cell
        label="Expense"
        value={formatCents(expenseCents, currency)}
        valueClass="text-[var(--danger)]"
        testId="period-summary-expense"
      />
      <Cell
        label="Net"
        value={`${netSign}${formatCents(netCents, currency)}`}
        valueClass="font-bold"
        testId="period-summary-net"
      />
    </section>
  );
}

interface CellProps {
  label: string;
  value: string;
  hint?: string;
  valueClass?: string;
  testId?: string;
}

function Cell({ label, value, hint, valueClass, testId }: CellProps) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] uppercase tracking-wide text-[var(--fg-muted)]">
        {label}
      </span>
      <span
        className={`text-base tabular-nums ${valueClass ?? ""}`.trim()}
        data-testid={testId}
      >
        {value}
      </span>
      {hint ? (
        <span className="text-[10px] text-[var(--fg-muted)]">{hint}</span>
      ) : null}
    </div>
  );
}
