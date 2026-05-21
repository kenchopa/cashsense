/**
 * Tests for `format.ts` — money / date formatting helpers.
 *
 * `formatCents` is exercised against EUR (2 decimals) and JPY (0 decimals)
 * to lock in `Intl.NumberFormat`'s minor-unit handling. `parseAmountToCents`
 * is verified for separators, rounding, and rejection of invalid input.
 * `formatDateHeader` is verified with a fixed `reference` date — passing
 * the reference explicitly keeps the assertion timezone-stable.
 */

import { describe, expect, it } from "vitest";

import {
  centsToInputString,
  formatCents,
  formatDateHeader,
  parseAmountToCents,
  todayIso,
} from "./format";

describe("parseAmountToCents", () => {
  it("parses a plain decimal", () => {
    expect(parseAmountToCents("12.34", "EUR")).toBe(1234);
  });

  it("accepts a comma decimal separator", () => {
    expect(parseAmountToCents("12,34", "EUR")).toBe(1234);
  });

  it("trims whitespace", () => {
    expect(parseAmountToCents("  7  ", "EUR")).toBe(700);
  });

  it("rounds half-up to 2 decimals", () => {
    // 12.345 * 100 = 1234.5 → 1235 (half-up).
    expect(parseAmountToCents("12.345", "EUR")).toBe(1235);
    // 12.344 * 100 = 1234.4 → 1234.
    expect(parseAmountToCents("12.344", "EUR")).toBe(1234);
  });

  it("returns null on empty input", () => {
    expect(parseAmountToCents("", "EUR")).toBeNull();
    expect(parseAmountToCents("   ", "EUR")).toBeNull();
  });

  it("returns null on non-numeric input", () => {
    expect(parseAmountToCents("abc", "EUR")).toBeNull();
    expect(parseAmountToCents("1.2.3", "EUR")).toBeNull();
    expect(parseAmountToCents("NaN", "EUR")).toBeNull();
  });

  it("rejects a leading sign", () => {
    expect(parseAmountToCents("-1.23", "EUR")).toBeNull();
    expect(parseAmountToCents("+1.23", "EUR")).toBeNull();
  });

  it("accepts zero", () => {
    expect(parseAmountToCents("0", "EUR")).toBe(0);
    expect(parseAmountToCents("0.00", "EUR")).toBe(0);
  });
});

describe("formatCents", () => {
  // We assert by structure (must contain the integer + decimal part)
  // rather than the literal symbol/spacing, which depends on the host
  // ICU locale and is not part of the API contract.
  it("uses 2 fraction digits for EUR", () => {
    const out = formatCents(1234, "EUR");
    expect(out).toMatch(/12[.,]34/);
  });

  it("uses 0 fraction digits for JPY (minor unit = 1)", () => {
    // For JPY Intl resolves maximumFractionDigits = 0 → amount/1 = 1234.
    const out = formatCents(1234, "JPY");
    expect(out).toMatch(/1[.,\s]?234/);
    // No trailing decimal portion — last char must be a digit, and the
    // string must not end with two digits after a separator.
    expect(out).not.toMatch(/[.,]\d{2}$/);
  });

  it("accepts case-insensitive ISO currency codes", () => {
    expect(formatCents(100, "eur")).toMatch(/1[.,]00/);
  });

  it("falls back when the currency code is not 3 letters", () => {
    // Non-ISO → "<x.xx> <currency>" fallback.
    expect(formatCents(1234, "XX")).toBe("12.34 XX");
    expect(formatCents(1234, "1234")).toBe("12.34 1234");
  });
});

describe("centsToInputString", () => {
  it("renders 2 decimals for editable input", () => {
    expect(centsToInputString(1234, "EUR")).toBe("12.34");
    expect(centsToInputString(0, "EUR")).toBe("0.00");
    expect(centsToInputString(100, "EUR")).toBe("1.00");
  });

  it("ignores the currency hint (canonical 2-decimal for the form)", () => {
    expect(centsToInputString(1234, "JPY")).toBe("12.34");
  });
});

describe("todayIso", () => {
  it("returns a YYYY-MM-DD string", () => {
    const s = todayIso();
    expect(s).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("matches the current local date", () => {
    const s = todayIso();
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    expect(s).toBe(`${yyyy}-${mm}-${dd}`);
  });
});

describe("formatDateHeader", () => {
  // Use an explicit reference Date so the assertions are deterministic.
  const reference = new Date(2026, 4, 18); // 18 May 2026, local time.

  it("renders 'Today' for the same calendar day", () => {
    expect(formatDateHeader("2026-05-18", reference)).toBe("Today");
  });

  it("renders 'Yesterday' for the prior day", () => {
    expect(formatDateHeader("2026-05-17", reference)).toBe("Yesterday");
  });

  it("renders a long form for older dates in the same year", () => {
    const out = formatDateHeader("2026-01-15", reference);
    // Localised label, but the day number "15" + month abbreviation
    // ("Jan") are the stable parts.
    expect(out).toMatch(/Jan/);
    expect(out).toMatch(/15/);
    // No year is included when the year matches the reference.
    expect(out).not.toContain("2026");
  });

  it("includes the year for cross-year dates", () => {
    const out = formatDateHeader("2024-12-31", reference);
    expect(out).toContain("2024");
  });

  it("returns the raw ISO string for malformed input", () => {
    expect(formatDateHeader("bogus", reference)).toBe("bogus");
    expect(formatDateHeader("2026-13-40", reference)).not.toBe("Today");
  });
});
