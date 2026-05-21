/**
 * Money & date formatting helpers.
 *
 * The wire contract uses integer `amountCents`. The UI converts between
 * a user-friendly decimal string and cents at the form boundary so the
 * rest of the app can stay in integer arithmetic.
 *
 * For MVP we assume 2-decimal-minor-unit currencies (EUR, USD, GBP, etc.)
 * — the formatter still respects the currency's `Intl.NumberFormat`
 * default fraction digits so JPY etc. render correctly when the data
 * is read back. The PARSER, however, always treats the input as having
 * up to 2 decimals; that matches what the form's `<input>` accepts.
 */

const ISO_CURRENCY = /^[A-Za-z]{3}$/;

/** Half-up round to integer (positive inputs only — amounts are unsigned). */
function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}

/**
 * Convert a decimal user input (e.g. `"12.34"`, `"12,34"`, `"  7 "`) to
 * an integer cent amount. Returns `null` if the input is not a valid
 * non-negative decimal.
 *
 * - Accepts `.` or `,` as the decimal separator.
 * - Trims whitespace.
 * - Rejects negative values, NaN, and inputs with > 2 decimal digits in
 *   the sense that we round-half-up to 2 decimals rather than truncate.
 * - `currency` is currently advisory; we always use 2 fraction digits.
 */
export function parseAmountToCents(input: string, _currency: string): number | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;
  // Normalise comma decimal separator.
  const normalised = trimmed.replace(",", ".");
  // Reject anything that isn't a plain decimal.
  if (!/^\d+(\.\d+)?$/.test(normalised)) return null;
  const asNumber = Number.parseFloat(normalised);
  if (!Number.isFinite(asNumber) || asNumber < 0) return null;
  return roundHalfUp(asNumber * 100);
}

/**
 * Render an integer cent amount as a localised currency string.
 * Falls back to `${amount} ${currency}` if `Intl.NumberFormat` can't
 * handle the currency (e.g. invalid 3-letter code).
 */
export function formatCents(amountCents: number, currency: string): string {
  const code = currency.toUpperCase();
  if (!ISO_CURRENCY.test(code)) {
    return `${(amountCents / 100).toFixed(2)} ${currency}`;
  }
  try {
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
    });
    // Resolve minor-unit count from the formatter so JPY (0) etc. work.
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    const divisor = Math.pow(10, fractionDigits);
    return formatter.format(amountCents / divisor);
  } catch {
    return `${(amountCents / 100).toFixed(2)} ${currency}`;
  }
}

/**
 * Convert an integer cent amount to its decimal-string form for use in
 * a text `<input>` (no currency symbol, no thousand separators).
 */
export function centsToInputString(amountCents: number, _currency: string): string {
  // 2-decimal canonical for the input field.
  return (amountCents / 100).toFixed(2);
}

/** YYYY-MM-DD for today in the local timezone. */
export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Format a YYYY-MM-DD date for the section headers in the transaction
 * list. Renders "Today" / "Yesterday" / "Wed 6 May 2026".
 */
export function formatDateHeader(iso: string, reference: Date = new Date()): string {
  const [yStr, mStr, dStr] = iso.split("-");
  if (!yStr || !mStr || !dStr) return iso;
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const d = Number.parseInt(dStr, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return iso;

  const target = new Date(y, m - 1, d);
  const todayLocal = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate());
  const oneDayMs = 24 * 60 * 60 * 1000;
  const diffDays = Math.round((todayLocal.getTime() - target.getTime()) / oneDayMs);

  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return target.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: target.getFullYear() === todayLocal.getFullYear() ? undefined : "numeric",
  });
}
