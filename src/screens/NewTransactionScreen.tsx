/**
 * New transaction screen — hosts the create flow.
 *
 * Three route-driven steps, each one resolved by reading the query
 * string and falling through to a chooser when the value is missing:
 *
 *   1. `?kind` missing                  → kind chooser (Expense / Income).
 *   2. `?kind=…`, `?recurring` missing  → recurring chooser (One-time / Recurring).
 *   3. `?kind=…&recurring=true|false`   → `<TransactionForm />`.
 *
 * Splitting recurring out keeps it a deliberate up-front choice rather
 * than a checkbox the user might forget to tick, and lets us strip
 * recurring controls entirely from edit mode. Splitting kind out lets
 * the top-bar "New" button drop you into the flow without committing
 * to expense vs. income.
 */

import { useNavigate, useSearchParams } from "react-router-dom";

import { TransactionForm } from "@/components/transactions/TransactionForm";
import type { TransactionKind } from "@/lib/db-types";

function parseKind(raw: string | null): TransactionKind | null {
  if (raw === "income") return "income";
  if (raw === "expense") return "expense";
  return null;
}

function parseRecurring(raw: string | null): boolean | null {
  if (raw === "true") return true;
  if (raw === "false") return false;
  return null;
}

export function NewTransactionScreen() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const kind = parseKind(params.get("kind"));
  const isRecurring = parseRecurring(params.get("recurring"));

  if (kind === null) {
    return (
      <section className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">New transaction</h1>
        <p className="text-sm text-[var(--fg-muted)]">
          Is this money going out or coming in?
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={() =>
              navigate(`/transactions/new?kind=expense`, { replace: true })
            }
            className="flex-1 rounded-md border border-[var(--border)] px-4 py-3 text-sm font-medium hover:bg-[var(--bg-muted)]"
            data-testid="choose-expense"
          >
            Expense
          </button>
          <button
            type="button"
            onClick={() =>
              navigate(`/transactions/new?kind=income`, { replace: true })
            }
            className="flex-1 rounded-md border border-[var(--border)] px-4 py-3 text-sm font-medium hover:bg-[var(--bg-muted)]"
            data-testid="choose-income"
          >
            Income
          </button>
        </div>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="self-start text-xs text-[var(--fg-muted)] hover:underline"
        >
          Cancel
        </button>
      </section>
    );
  }

  const heading = kind === "income" ? "New income" : "New expense";

  if (isRecurring === null) {
    return (
      <section className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">{heading}</h1>
        <p className="text-sm text-[var(--fg-muted)]">
          Is this a one-time entry or a recurring one?
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={() =>
              navigate(`/transactions/new?kind=${kind}&recurring=false`, {
                replace: true,
              })
            }
            className="flex-1 rounded-md border border-[var(--border)] px-4 py-3 text-sm font-medium hover:bg-[var(--bg-muted)]"
            data-testid="choose-one-time"
          >
            One-time
          </button>
          <button
            type="button"
            onClick={() =>
              navigate(`/transactions/new?kind=${kind}&recurring=true`, {
                replace: true,
              })
            }
            className="flex-1 rounded-md border border-[var(--border)] px-4 py-3 text-sm font-medium hover:bg-[var(--bg-muted)]"
            data-testid="choose-recurring"
          >
            Recurring
          </button>
        </div>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="self-start text-xs text-[var(--fg-muted)] hover:underline"
        >
          Cancel
        </button>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">
        {heading}
        {isRecurring ? " · recurring" : ""}
      </h1>
      <TransactionForm
        kind={kind}
        isRecurring={isRecurring}
        onSaved={(tx) => navigate(`/transactions/${tx.id}`)}
        onCancel={() => navigate(-1)}
      />
    </section>
  );
}
