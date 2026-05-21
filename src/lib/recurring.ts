/**
 * Pure date helpers for the recurring-schedule UI.
 *
 * The Rust side owns the authoritative expander (see
 * `src-tauri/src/repo/schedules.rs::expand`). These helpers exist so the
 * `<TransactionForm />` recurring picker can show a live "Next due:" hint
 * without bouncing through IPC. They mirror the Rust semantics:
 *
 *   * Weekly  — every N weeks from the start date.
 *   * Monthly — every N months; day-of-month clamps to the last day of
 *               the target month (Jan 31 + 1m → Feb 28/29).
 *   * Yearly  — every N years; Feb 29 clamps to Feb 28 on non-leap years.
 *   * Custom  — every N days.
 *
 * Inputs are `YYYY-MM-DD` strings; outputs are too.
 */

import type { Frequency } from "./db-types";

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

interface YMD {
  y: number;
  m: number; // 1..=12
  d: number; // 1..=31
}

function parseIso(iso: string): YMD | null {
  if (!ISO_RE.test(iso)) return null;
  const [yStr, mStr, dStr] = iso.split("-") as [string, string, string];
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const d = Number.parseInt(dStr, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return null;
  }
  // Validate by round-tripping through Date (local TZ is fine — we only
  // ever compare YMD components, never time-of-day).
  const probe = new Date(y, m - 1, d);
  if (
    probe.getFullYear() !== y ||
    probe.getMonth() !== m - 1 ||
    probe.getDate() !== d
  ) {
    return null;
  }
  return { y, m, d };
}

function formatIso({ y, m, d }: YMD): string {
  const mm = String(m).padStart(2, "0");
  const dd = String(d).padStart(2, "0");
  return `${y}-${mm}-${dd}`;
}

function daysInMonth(year: number, month: number): number {
  // month is 1..=12. JS trick: day 0 of the next month = last day of this month.
  return new Date(year, month, 0).getDate();
}

function addDays(ymd: YMD, days: number): YMD {
  const dt = new Date(ymd.y, ymd.m - 1, ymd.d);
  dt.setDate(dt.getDate() + days);
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() };
}

function addMonthsClamped(ymd: YMD, months: number): YMD {
  const total = ymd.y * 12 + (ymd.m - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = ((total % 12) + 12) % 12; // 0..=11
  const monthOneBased = targetMonth + 1;
  const clampedDay = Math.min(ymd.d, daysInMonth(targetYear, monthOneBased));
  return { y: targetYear, m: monthOneBased, d: clampedDay };
}

/**
 * Compute the first occurrence at or after `from` for a schedule
 * starting at `startDate`. Mirrors the Rust `expand` semantics.
 *
 * Returns `null` if any input is invalid; the form treats that as
 * "leave the hint blank".
 */
export function nextOccurrence(
  startDate: string,
  frequency: Frequency,
  interval: number,
  from: string,
): string | null {
  const start = parseIso(startDate);
  const cursor = parseIso(from);
  if (!start || !cursor) return null;
  const step = Math.max(1, Math.floor(interval));

  // Walk forward step by step until we hit/exceed `from`. A safety
  // cap prevents pathological inputs (e.g. start in the year 1000) from
  // looping forever — the UI's "from" is always "today", so even at
  // weekly cadence we converge in seconds.
  const HARD_LIMIT = 100_000;
  for (let i = 0; i < HARD_LIMIT; i += 1) {
    const occ = occurrenceAt(start, frequency, step, i);
    if (!occ) return null;
    if (compareYmd(occ, cursor) >= 0) {
      return formatIso(occ);
    }
  }
  return null;
}

function occurrenceAt(
  start: YMD,
  frequency: Frequency,
  step: number,
  index: number,
): YMD | null {
  switch (frequency) {
    case "daily":
      return addDays(start, index * step);
    case "weekly":
      return addDays(start, index * step * 7);
    case "custom":
      return addDays(start, index * step);
    case "monthly":
      return addMonthsClamped(start, index * step);
    case "yearly":
      return addMonthsClamped(start, index * step * 12);
    default:
      return null;
  }
}

function compareYmd(a: YMD, b: YMD): number {
  if (a.y !== b.y) return a.y - b.y;
  if (a.m !== b.m) return a.m - b.m;
  return a.d - b.d;
}

/**
 * Approximate number of occurrences the materializer will create for a
 * schedule of the given shape, plus the date of the LAST materialised
 * occurrence. Matches the Rust horizon constants in
 * `repo::schedules::horizon_for`:
 *
 *   - Daily   → 60 days (≈ 60 daily entries)
 *   - Weekly  → 26 weeks (≈ 26 weekly entries)
 *   - Monthly → 24 months
 *   - Yearly  → 5 years
 *   - Custom  → ~30 occurrences (interval × 30 days span)
 *
 * The form uses this purely for a hint string; the Rust materialiser is
 * still the source of truth, so we err on "approximate" — the count
 * reads naturally to the user even if it's off by ±1 at horizon edges.
 *
 * Returns `null` when the start date is unparseable.
 */
export function previewHorizon(
  frequency: Frequency,
  interval: number,
  startDate: string,
): { count: number; throughDate: string } | null {
  const start = parseIso(startDate);
  if (!start) return null;
  const step = Math.max(1, Math.floor(interval));

  let count: number;
  let through: YMD;
  switch (frequency) {
    case "daily": {
      // 60 days inclusive ≈ 60 occurrences at stride `step`.
      count = Math.max(1, Math.floor(60 / step));
      through = addDays(start, (count - 1) * step);
      break;
    }
    case "weekly": {
      count = Math.max(1, Math.floor(26 / step));
      through = addDays(start, (count - 1) * step * 7);
      break;
    }
    case "monthly": {
      count = Math.max(1, Math.floor(24 / step));
      through = addMonthsClamped(start, (count - 1) * step);
      break;
    }
    case "yearly": {
      count = Math.max(1, Math.floor(5 / step));
      through = addMonthsClamped(start, (count - 1) * step * 12);
      break;
    }
    case "custom": {
      // 30 occurrences regardless of stride.
      count = 30;
      through = addDays(start, (count - 1) * step);
      break;
    }
    default:
      return null;
  }
  return { count, throughDate: formatIso(through) };
}

/**
 * Render a human-friendly description of the cadence (e.g. "Every 2 weeks",
 * "Monthly", "Every 30 days"). Returns "" for invalid intervals.
 */
export function describeCadence(frequency: Frequency, interval: number): string {
  const n = Math.max(1, Math.floor(interval));
  if (frequency === "daily") {
    return n === 1 ? "Daily" : `Every ${n} days`;
  }
  if (frequency === "weekly") {
    return n === 1 ? "Weekly" : `Every ${n} weeks`;
  }
  if (frequency === "monthly") {
    return n === 1 ? "Monthly" : `Every ${n} months`;
  }
  if (frequency === "yearly") {
    return n === 1 ? "Yearly" : `Every ${n} years`;
  }
  if (frequency === "custom") {
    return n === 1 ? "Every day" : `Every ${n} days`;
  }
  return "";
}
