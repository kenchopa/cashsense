/**
 * <UpcomingRecurring /> — dashboard card listing the next 7 days of
 * recurring occurrences.
 *
 * Behaviour
 * ---------
 *   * Loads `useRecurringStore.loadUpcoming(7)` on mount.
 *   * Hides itself entirely when the list is empty — no skeleton, no
 *     "Nothing planned" placeholder. The dashboard already has a lot of
 *     vertical density; an empty widget would be noise.
 *   * Shows at most 4 rows visible. When more exist, a trailing
 *     "+ N more" link routes to `/settings` (where the full
 *     `<RecurringList />` lives).
 *
 * Template title / currency come from `tx.get(transactionTemplateId)`
 * cached in local state, same pattern as `<RecurringList />`. We
 * deliberately keep the cache scoped to each component instance — the
 * widget is mounted only on the dashboard surface and the cost of a
 * second fetch (when the user opens settings) is one tiny IPC per
 * schedule, which dwarfs the complexity of a cross-component cache.
 */

import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { tx as txApi } from "@/lib/tauri";
import type { Transaction, UpcomingRecurring as UpcomingRecurringRow } from "@/lib/db-types";
import { formatCents } from "@/lib/format";
import { useRecurringStore } from "@/stores/recurring";

const VISIBLE_LIMIT = 4;
const WINDOW_DAYS = 7;

function formatShortDate(iso: string): string {
  const [yStr, mStr, dStr] = iso.split("-");
  if (!yStr || !mStr || !dStr) return iso;
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const d = Number.parseInt(dStr, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

export function UpcomingRecurring() {
  const navigate = useNavigate();
  const upcoming = useRecurringStore((s) => s.upcoming);
  const loadUpcoming = useRecurringStore((s) => s.loadUpcoming);

  const [templates, setTemplates] = useState<Record<string, Transaction | "missing">>({});

  useEffect(() => {
    void loadUpcoming(WINDOW_DAYS);
  }, [loadUpcoming]);

  useEffect(() => {
    const missing = upcoming
      .map((u) => u.schedule.transactionTemplateId)
      .filter((id) => templates[id] === undefined);
    if (missing.length === 0) return;
    let cancelled = false;
    for (const id of missing) {
      txApi
        .get(id)
        .then((t) => {
          if (cancelled) return;
          setTemplates((prev) => ({ ...prev, [id]: t }));
        })
        .catch(() => {
          if (cancelled) return;
          setTemplates((prev) => ({ ...prev, [id]: "missing" }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [upcoming, templates]);

  const sorted = useMemo(
    () =>
      [...upcoming].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate)),
    [upcoming],
  );

  if (sorted.length === 0) return null;

  const visible = sorted.slice(0, VISIBLE_LIMIT);
  const overflow = Math.max(0, sorted.length - VISIBLE_LIMIT);

  return (
    <section
      aria-labelledby="upcoming-recurring-heading"
      data-testid="upcoming-recurring"
      className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
    >
      <header className="flex items-center justify-between">
        <h2
          id="upcoming-recurring-heading"
          className="text-sm font-semibold text-[var(--fg)]"
        >
          Upcoming recurring
        </h2>
        <span className="text-[10px] uppercase tracking-wide text-[var(--fg-muted)]">
          next {WINDOW_DAYS} days
        </span>
      </header>

      <ul className="flex flex-col divide-y divide-[var(--border)]">
        {visible.map((row) => (
          <UpcomingRow
            key={`${row.schedule.id}|${row.nextDueDate}`}
            row={row}
            template={templates[row.schedule.transactionTemplateId]}
          />
        ))}
      </ul>

      {overflow > 0 ? (
        <button
          type="button"
          onClick={() => navigate("/settings")}
          data-testid="upcoming-recurring-more"
          className="self-start text-xs font-medium text-[var(--primary)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
        >
          + {overflow} more
        </button>
      ) : null}
    </section>
  );
}

interface UpcomingRowProps {
  row: UpcomingRecurringRow;
  template: Transaction | "missing" | undefined;
}

function UpcomingRow({ row, template }: UpcomingRowProps) {
  const title =
    template && template !== "missing"
      ? template.title
      : template === "missing"
        ? "(template unavailable)"
        : "…";
  const currency =
    template && template !== "missing" ? template.currency : "EUR";
  const amount = formatCents(row.projectedAmountCents, currency);

  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium text-[var(--fg)]">
          {title}
        </span>
        <span className="text-xs text-[var(--fg-muted)]">
          {formatShortDate(row.nextDueDate)}
        </span>
      </div>
      <span className="shrink-0 text-sm font-medium text-[var(--fg)]">
        {amount}
      </span>
    </li>
  );
}
