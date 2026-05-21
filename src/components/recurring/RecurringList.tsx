/**
 * <RecurringList /> — settings-embedded view of every active recurring
 * schedule.
 *
 * Layout
 * ------
 * Three sections — Monthly / Weekly / Yearly / Custom (in that order,
 * skipping empty groups). Each row shows the template title, a human
 * "Every N <unit>" cadence, the next due date, and the projected amount.
 *
 * Tapping a row opens a <Sheet> with the schedule details and a
 * "Skip this occurrence" button that calls
 * `useRecurringStore.advance(id, next)` where `next` is computed by the
 * colocated `nextOccurrenceAfter()` helper. The helper mirrors the Rust
 * `repo::schedules::expand` semantics:
 *
 *   - weekly  → +7 * interval days
 *   - monthly → +interval months (day clamped to last valid day of target)
 *   - yearly  → +interval years (Feb 29 clamps to Feb 28 on non-leap)
 *   - custom  → +interval days
 *
 * Template title + currency come from `tx.get(transactionTemplateId)`.
 * We fetch templates on demand and cache them in a local state map so
 * the list re-renders smoothly without re-issuing IPC calls. The cache
 * is intentionally component-local — recurring is a low-traffic surface
 * and the user lives on the screen for seconds at a time.
 */

import { useEffect, useMemo, useState } from "react";

import { tx as txApi } from "@/lib/tauri";
import type {
  Frequency,
  RecurringSchedule,
  Transaction,
} from "@/lib/db-types";
import { formatCents } from "@/lib/format";
import { isRpcError } from "@/lib/rpc-error";
import { Sheet } from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { useRecurringStore } from "@/stores/recurring";

// ---------- Date math (mirrors `src-tauri/src/repo/schedules.rs`) ----------

interface YMD {
  y: number;
  m: number; // 1..12
  d: number; // 1..31
}

function parseIsoDate(iso: string): YMD | null {
  const [yStr, mStr, dStr] = iso.split("-");
  if (!yStr || !mStr || !dStr) return null;
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const d = Number.parseInt(dStr, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return null;
  }
  return { y, m, d };
}

function formatIsoDate(ymd: YMD): string {
  const mm = String(ymd.m).padStart(2, "0");
  const dd = String(ymd.d).padStart(2, "0");
  return `${ymd.y}-${mm}-${dd}`;
}

function daysInMonth(year: number, month1to12: number): number {
  // Day 0 of next month = last day of this month.
  return new Date(year, month1to12, 0).getDate();
}

function addDays(iso: string, days: number): string | null {
  const parts = parseIsoDate(iso);
  if (!parts) return null;
  // Use UTC math to avoid DST shifts.
  const base = Date.UTC(parts.y, parts.m - 1, parts.d);
  const shifted = new Date(base + days * 86_400_000);
  return formatIsoDate({
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth() + 1,
    d: shifted.getUTCDate(),
  });
}

function addMonthsClamped(iso: string, months: number): string | null {
  const parts = parseIsoDate(iso);
  if (!parts) return null;
  const total = parts.y * 12 + (parts.m - 1) + months;
  const yNext = Math.floor(total / 12);
  const mNext = (((total % 12) + 12) % 12) + 1; // 1..12
  const day = Math.min(parts.d, daysInMonth(yNext, mNext));
  return formatIsoDate({ y: yNext, m: mNext, d: day });
}

/**
 * Compute the schedule's NEXT occurrence after `currentDue`. Returns
 * `null` if the date can't be parsed.
 *
 * Used by the "Skip this occurrence" button: we advance the schedule's
 * `nextDueDate` past the currently-due occurrence without recording a
 * transaction.
 */
export function nextOccurrenceAfter(
  schedule: Pick<RecurringSchedule, "frequency" | "interval">,
  currentDue: string,
): string | null {
  const interval = Math.max(1, schedule.interval);
  switch (schedule.frequency) {
    case "daily":
      return addDays(currentDue, interval);
    case "weekly":
      return addDays(currentDue, 7 * interval);
    case "monthly":
      return addMonthsClamped(currentDue, interval);
    case "yearly":
      return addMonthsClamped(currentDue, 12 * interval);
    case "custom":
      return addDays(currentDue, interval);
  }
}

// ---------- Presentation helpers ----------

const FREQUENCY_ORDER: Frequency[] = [
  "daily",
  "monthly",
  "weekly",
  "yearly",
  "custom",
];

function groupLabel(freq: Frequency): string {
  switch (freq) {
    case "daily":
      return "Daily";
    case "weekly":
      return "Weekly";
    case "monthly":
      return "Monthly";
    case "yearly":
      return "Yearly";
    case "custom":
      return "Custom";
  }
}

function cadenceLabel(freq: Frequency, interval: number): string {
  const n = Math.max(1, interval);
  switch (freq) {
    case "daily":
      return n === 1 ? "Every day" : `Every ${n} days`;
    case "weekly":
      return n === 1 ? "Every week" : `Every ${n} weeks`;
    case "monthly":
      return n === 1 ? "Every month" : `Every ${n} months`;
    case "yearly":
      return n === 1 ? "Every year" : `Every ${n} years`;
    case "custom":
      return n === 1 ? "Every day" : `Every ${n} days`;
  }
}

function formatDueDate(iso: string): string {
  const parts = parseIsoDate(iso);
  if (!parts) return iso;
  return new Date(parts.y, parts.m - 1, parts.d).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (isRpcError(err)) return err.detail || err.kind;
  if (err instanceof Error) return err.message;
  return fallback;
}

// ---------- Component ----------

export function RecurringList() {
  const toast = useToast();
  const active = useRecurringStore((s) => s.active);
  const status = useRecurringStore((s) => s.status);
  const loadActive = useRecurringStore((s) => s.loadActive);

  // Template cache: id → transaction or "missing" sentinel. Keeps the
  // list cheap to re-render after schedules invalidate.
  const [templates, setTemplates] = useState<Record<string, Transaction | "missing">>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [skipping, setSkipping] = useState(false);

  useEffect(() => {
    if (status === "idle") {
      void loadActive();
    }
  }, [status, loadActive]);

  // Lazy-fetch templates for any schedule we haven't seen yet.
  useEffect(() => {
    const missing = active
      .map((s) => s.transactionTemplateId)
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
  }, [active, templates]);

  const grouped = useMemo(() => {
    const out: Record<Frequency, RecurringSchedule[]> = {
      daily: [],
      weekly: [],
      monthly: [],
      yearly: [],
      custom: [],
    };
    for (const s of active) {
      out[s.frequency].push(s);
    }
    for (const k of FREQUENCY_ORDER) {
      out[k].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
    }
    return out;
  }, [active]);

  const selected = useMemo(
    () => active.find((s) => s.id === selectedId) ?? null,
    [active, selectedId],
  );

  const empty = active.length === 0;

  async function handleSkip(schedule: RecurringSchedule) {
    if (skipping) return;
    const next = nextOccurrenceAfter(schedule, schedule.nextDueDate);
    if (!next) {
      toast.error("Couldn't compute the next due date.");
      return;
    }
    setSkipping(true);
    try {
      await useRecurringStore.getState().advance(schedule.id, next);
      toast.success("Occurrence skipped.");
      setSelectedId(null);
    } catch (err) {
      toast.error(extractErrorMessage(err, "Failed to skip occurrence."));
    } finally {
      setSkipping(false);
    }
  }

  return (
    <section
      aria-labelledby="recurring-list-heading"
      className="flex flex-col gap-4"
      data-testid="recurring-list"
    >
      <header className="flex items-center justify-between">
        <h2
          id="recurring-list-heading"
          className="text-base font-semibold text-[var(--fg)]"
        >
          Active schedules
        </h2>
      </header>

      {status === "loading" && empty ? (
        <p className="text-sm text-[var(--fg-muted)]" role="status">
          Loading schedules…
        </p>
      ) : null}

      {empty && status !== "loading" ? (
        <p
          className="text-sm text-[var(--fg-muted)]"
          data-testid="recurring-list-empty"
        >
          No recurring schedules yet. Mark a transaction as recurring to create one.
        </p>
      ) : null}

      <div className="flex flex-col gap-4">
        {FREQUENCY_ORDER.map((freq) => {
          const rows = grouped[freq];
          if (rows.length === 0) return null;
          return (
            <div
              key={freq}
              data-testid={`recurring-group-${freq}`}
              className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3"
            >
              <h3 className="text-sm font-semibold text-[var(--fg)]">
                {groupLabel(freq)}
              </h3>
              <ul className="flex flex-col divide-y divide-[var(--border)]">
                {rows.map((schedule) => {
                  const template = templates[schedule.transactionTemplateId];
                  const title =
                    template && template !== "missing"
                      ? template.title
                      : template === "missing"
                        ? "(template unavailable)"
                        : "…";
                  const currency =
                    template && template !== "missing" ? template.currency : "EUR";
                  const projected =
                    template && template !== "missing"
                      ? formatCents(template.amountCents, currency)
                      : "—";
                  return (
                    <li key={schedule.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(schedule.id)}
                        data-testid={`recurring-row-${schedule.id}`}
                        className="flex w-full items-center justify-between gap-3 py-2 text-left hover:bg-[var(--bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-md px-1"
                      >
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-sm font-medium text-[var(--fg)]">
                            {title}
                          </span>
                          <span className="text-xs text-[var(--fg-muted)]">
                            {cadenceLabel(schedule.frequency, schedule.interval)} ·
                            {" "}
                            next {formatDueDate(schedule.nextDueDate)}
                          </span>
                        </div>
                        <span className="shrink-0 text-sm font-medium text-[var(--fg)]">
                          {projected}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>

      <Sheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        title="Schedule details"
      >
        {selected ? (
          <ScheduleDetails
            schedule={selected}
            template={templates[selected.transactionTemplateId]}
            skipping={skipping}
            onSkip={() => void handleSkip(selected)}
            onClose={() => setSelectedId(null)}
          />
        ) : null}
      </Sheet>
    </section>
  );
}

// ---------- Sheet body ----------

interface ScheduleDetailsProps {
  schedule: RecurringSchedule;
  template: Transaction | "missing" | undefined;
  skipping: boolean;
  onSkip: () => void;
  onClose: () => void;
}

function ScheduleDetails({
  schedule,
  template,
  skipping,
  onSkip,
  onClose,
}: ScheduleDetailsProps) {
  const title =
    template && template !== "missing"
      ? template.title
      : template === "missing"
        ? "(template unavailable)"
        : "…";
  const amount =
    template && template !== "missing"
      ? formatCents(template.amountCents, template.currency)
      : "—";
  const nextSkip = nextOccurrenceAfter(schedule, schedule.nextDueDate);

  return (
    <div className="flex flex-col gap-4" data-testid="schedule-details">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-[var(--fg-muted)]">Template</dt>
        <dd className="font-medium text-[var(--fg)]">{title}</dd>

        <dt className="text-[var(--fg-muted)]">Cadence</dt>
        <dd className="text-[var(--fg)]">
          {cadenceLabel(schedule.frequency, schedule.interval)}
        </dd>

        <dt className="text-[var(--fg-muted)]">Next due</dt>
        <dd className="text-[var(--fg)]">{formatDueDate(schedule.nextDueDate)}</dd>

        <dt className="text-[var(--fg-muted)]">Projected amount</dt>
        <dd className="text-[var(--fg)]">{amount}</dd>

        <dt className="text-[var(--fg-muted)]">Start</dt>
        <dd className="text-[var(--fg)]">{formatDueDate(schedule.startDate)}</dd>

        <dt className="text-[var(--fg-muted)]">End</dt>
        <dd className="text-[var(--fg)]">
          {schedule.endDate ? formatDueDate(schedule.endDate) : "Never"}
        </dd>
      </dl>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)]"
        >
          Close
        </button>
        <button
          type="button"
          onClick={onSkip}
          disabled={skipping || nextSkip === null}
          data-testid="skip-occurrence"
          className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
        >
          {skipping ? "Skipping…" : "Skip this occurrence"}
        </button>
      </div>
    </div>
  );
}
