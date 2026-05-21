/**
 * <TransactionList /> — vertical list of transactions, grouped by date.
 *
 * Design choice — gesture vs. menu
 * --------------------------------
 * The plan suggested either a touch-driven swipe-to-action or an inline
 * kebab menu. We picked the **kebab + Sheet** path. Reasons:
 *
 *  - Cross-platform consistency: the same UI works on desktop, tablet,
 *    and touch — no separate gesture handler needed.
 *  - Accessibility: a `<button>` + `<dialog>` is keyboard-navigable and
 *    screen-reader-friendly out of the box; swipe gestures aren't.
 *  - Simpler ownership: per the plan, an under-spec'd swipe was at risk
 *    of being unreliable. The Sheet primitive already exists.
 *
 * Virtualisation: for MVP we cap the rendered window at 500 most-recent
 * rows. A `// TODO: react-window` notes the upgrade path when we have
 * users with deep history.
 */

import { useMemo, useState } from "react";

import { formatCents, formatDateHeader } from "@/lib/format";
import type { Category, Transaction } from "@/lib/db-types";
import { useCategoriesStore } from "@/stores/categories";
import { Sheet } from "@/components/ui/Sheet";

const MAX_RENDERED = 500;
// TODO: react-window — once a user has >500 historical transactions we
// should virtualise. For MVP the slice keeps the DOM bounded.

export interface TransactionListProps {
  items: Transaction[];
  onSelect: (id: string) => void;
  onEdit?: (id: string) => void;
  onDelete?: (id: string) => void;
  /**
   * When set, the list renders in "selection mode": checkboxes appear
   * on every row, the kebab menu is suppressed, and tapping a row
   * toggles selection rather than navigating. The parent owns the
   * set of selected ids; this component is purely controlled.
   */
  selection?: {
    selectedIds: ReadonlySet<string>;
    onToggle: (id: string) => void;
  };
}

interface DayGroup {
  date: string;
  items: Transaction[];
}

function groupByDateDesc(items: Transaction[]): DayGroup[] {
  const byDate = new Map<string, Transaction[]>();
  for (const t of items) {
    const bucket = byDate.get(t.date);
    if (bucket) {
      bucket.push(t);
    } else {
      byDate.set(t.date, [t]);
    }
  }
  const dates = Array.from(byDate.keys()).sort((a, b) => (a < b ? 1 : -1));
  return dates.map((date) => ({
    date,
    // Inner-day order: preserve whatever order the backend returned,
    // which is already `created_at desc` for ties on the same date.
    items: byDate.get(date) ?? [],
  }));
}

function indexCategories(list: Category[]): Record<string, Category> {
  const out: Record<string, Category> = {};
  for (const c of list) {
    out[c.id] = c;
  }
  return out;
}

export function TransactionList({
  items,
  onSelect,
  onEdit,
  onDelete,
  selection,
}: TransactionListProps) {
  const selectionActive = selection !== undefined;
  const categories = useCategoriesStore((s) => s.items);
  const categoryById = useMemo(() => indexCategories(categories), [categories]);

  const limited = useMemo(
    () => (items.length > MAX_RENDERED ? items.slice(0, MAX_RENDERED) : items),
    [items],
  );
  const groups = useMemo(() => groupByDateDesc(limited), [limited]);

  const [menuFor, setMenuFor] = useState<Transaction | null>(null);

  if (items.length === 0) {
    return (
      <div
        role="status"
        className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-elevated)] px-6 py-10 text-center"
      >
        <p className="text-sm font-medium">No transactions yet</p>
        <p className="text-xs text-[var(--fg-muted)]">
          Tap the + button to add your first one.
        </p>
      </div>
    );
  }

  return (
    <>
      <ul aria-label="Transactions" className="flex flex-col gap-4">
        {groups.map((group) => (
          <li key={group.date} className="flex flex-col">
            <h2
              className="sticky top-0 z-10 bg-[var(--bg)] py-1 text-xs font-semibold uppercase tracking-wide text-[var(--fg-muted)]"
              data-testid="day-header"
            >
              {formatDateHeader(group.date)}
            </h2>
            <ul className="flex flex-col divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
              {group.items.map((t) => {
                const isSelected =
                  selection?.selectedIds.has(t.id) ?? false;
                return (
                  <Row
                    key={t.id}
                    tx={t}
                    category={
                      t.categoryId ? categoryById[t.categoryId] ?? null : null
                    }
                    onSelect={() => {
                      if (selectionActive) {
                        selection.onToggle(t.id);
                      } else {
                        onSelect(t.id);
                      }
                    }}
                    onMenu={
                      !selectionActive && (onEdit || onDelete)
                        ? () => setMenuFor(t)
                        : undefined
                    }
                    selectable={selectionActive}
                    selected={isSelected}
                  />
                );
              })}
            </ul>
          </li>
        ))}
      </ul>

      <Sheet
        open={menuFor !== null}
        onOpenChange={(open) => {
          if (!open) setMenuFor(null);
        }}
        title="Transaction actions"
      >
        {menuFor ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-[var(--fg-muted)]">
              {menuFor.title} —{" "}
              {formatCents(menuFor.amountCents, menuFor.currency)}
            </p>
            {onEdit ? (
              <button
                type="button"
                onClick={() => {
                  const id = menuFor.id;
                  setMenuFor(null);
                  onEdit(id);
                }}
                className="rounded-md border border-[var(--border)] px-4 py-2 text-left text-sm hover:bg-[var(--bg-muted)]"
              >
                Edit
              </button>
            ) : null}
            {onDelete ? (
              <button
                type="button"
                onClick={() => {
                  const id = menuFor.id;
                  setMenuFor(null);
                  onDelete(id);
                }}
                className="rounded-md border border-[var(--danger)] px-4 py-2 text-left text-sm text-[var(--danger)] hover:bg-[var(--danger)]/10"
              >
                Delete
              </button>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </>
  );
}

interface RowProps {
  tx: Transaction;
  category: Category | null;
  onSelect: () => void;
  onMenu?: () => void;
  /** Selection mode is active on the list. */
  selectable?: boolean;
  /** Whether this row is currently selected. */
  selected?: boolean;
}

function Row({ tx, category, onSelect, onMenu, selectable, selected }: RowProps) {
  const isExpense = tx.kind === "expense";
  const sign = isExpense ? "-" : "+";
  const amountClass = isExpense
    ? "text-[var(--danger)]"
    : "text-[var(--success)]";

  return (
    <li
      className={`flex items-center gap-3 px-3 py-2 ${
        selectable && selected ? "bg-[var(--primary)]/10" : ""
      }`}
    >
      {selectable ? (
        <input
          type="checkbox"
          aria-label={`Select ${tx.title}`}
          checked={selected ?? false}
          onChange={onSelect}
          data-testid="transaction-row-checkbox"
          className="h-4 w-4 flex-shrink-0 rounded border-[var(--border)]"
        />
      ) : null}
      <button
        type="button"
        onClick={onSelect}
        data-testid="transaction-row"
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{tx.title}</span>
            {tx.isRecurring ? (
              <span
                aria-label="Recurring"
                title="Recurring"
                data-testid="recurring-badge"
                className="inline-flex h-4 w-4 flex-shrink-0 items-center justify-center text-[11px] leading-none text-[var(--fg-muted)]"
              >
                {/* circular-arrow glyph */}
                ↻
              </span>
            ) : null}
            {tx.attachmentId ? (
              <span
                aria-label="Has attachment"
                title="Has attachment"
                className="inline-flex h-4 w-4 flex-shrink-0 items-center justify-center rounded bg-[var(--bg-muted)] text-[10px] text-[var(--fg-muted)]"
              >
                {/* paperclip glyph */}
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 11.5a5.5 5.5 0 0 1-11 0V6a3.5 3.5 0 1 1 7 0v5.5a1.5 1.5 0 1 1-3 0V6" />
                </svg>
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2 text-xs text-[var(--fg-muted)]">
            {category ? (
              <span className="rounded bg-[var(--bg-muted)] px-1.5 py-0.5">
                {category.name}
              </span>
            ) : null}
            {tx.merchantOrSource ? (
              <span className="truncate">{tx.merchantOrSource}</span>
            ) : null}
          </div>
        </div>
        <span className={`text-sm font-semibold tabular-nums ${amountClass}`}>
          {sign}
          {formatCents(tx.amountCents, tx.currency)}
        </span>
      </button>
      {onMenu ? (
        <button
          type="button"
          onClick={onMenu}
          aria-label="More actions"
          className="ml-1 rounded-md p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="5" r="1.5" />
            <circle cx="12" cy="12" r="1.5" />
            <circle cx="12" cy="19" r="1.5" />
          </svg>
        </button>
      ) : null}
    </li>
  );
}
