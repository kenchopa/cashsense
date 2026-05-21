/**
 * Tests for <SummaryCards />. Covers:
 *   - Loading state renders skeleton placeholders.
 *   - Error state renders a banner with a working Retry button.
 *   - Populated state formats numbers using the user's default currency
 *     and shows income / expense / net / count.
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DaySummary, MonthSummary, YearSummary } from "@/lib/db-types";
import { RpcError } from "@/lib/rpc-error";

import { SummaryCards } from "./SummaryCards";

// The settings store selector returns the default currency. The
// component subscribes to `s.value.ui` purely so updates trigger
// re-renders — the test mock honours the same selector contract.
vi.mock("@/stores/settings", () => ({
  useSettingsStore: (selector: (s: unknown) => unknown) =>
    selector({ value: { ui: {} } }),
}));

const day: DaySummary = {
  date: "2026-05-18",
  incomeCents: 0,
  expenseCents: 450,
  netCents: -450,
  count: 1,
};

const month: MonthSummary = {
  year: 2026,
  month: 5,
  incomeCents: 500000,
  expenseCents: 200000,
  netCents: 300000,
  count: 12,
  dailyBreakdown: [],
};

const year: YearSummary = {
  year: 2026,
  incomeCents: 6000000,
  expenseCents: 2400000,
  netCents: 3600000,
  count: 134,
  monthlyBreakdown: [],
};

describe("<SummaryCards />", () => {
  it("renders skeleton placeholders while loading with no data", () => {
    render(
      <SummaryCards
        summary={{ day: null, month: null, year: null }}
        isLoading
        error={null}
        onRetry={() => undefined}
      />,
    );
    expect(screen.getAllByTestId("summary-skeleton")).toHaveLength(3);
    expect(screen.queryByTestId("summary-card")).not.toBeInTheDocument();
  });

  it("renders an error banner with a retry button", () => {
    const onRetry = vi.fn();
    const err = new RpcError({ kind: "internal", detail: "boom" });
    render(
      <SummaryCards
        summary={{ day, month, year }}
        isLoading={false}
        error={err}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Retry"));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("renders three populated cards with formatted numbers", () => {
    render(
      <SummaryCards
        summary={{ day, month, year }}
        isLoading={false}
        error={null}
        onRetry={() => undefined}
      />,
    );

    const cards = screen.getAllByTestId("summary-card");
    expect(cards).toHaveLength(3);
    expect(cards[0]?.textContent).toMatch(/Today/i);
    expect(cards[1]?.textContent).toMatch(/This month/i);
    expect(cards[2]?.textContent).toMatch(/This year/i);

    // Today has 1 transaction (singular).
    expect(cards[0]?.textContent).toMatch(/1 transaction\b/);
    expect(cards[1]?.textContent).toMatch(/12 transactions/);
    expect(cards[2]?.textContent).toMatch(/134 transactions/);

    // Income for "This month" formats with the EUR currency code.
    const incomeEls = screen.getAllByTestId("summary-income");
    expect(incomeEls[1]?.textContent).toMatch(/5,?000|5\.000/);
    expect(incomeEls[1]?.textContent).toMatch(/€|EUR/);

    // Net for "This year" is positive → leading + sign.
    const netEls = screen.getAllByTestId("summary-net");
    expect(netEls[2]?.textContent?.trim().startsWith("+")).toBe(true);
  });
});
