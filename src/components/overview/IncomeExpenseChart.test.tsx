/**
 * Tests for <IncomeExpenseChart />.
 *
 * Validates the chart renders without crashing for both daily and
 * monthly series, and that the X-axis tick labels match the input.
 */

import { render, screen } from "@testing-library/react";
import { cloneElement, isValidElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      isValidElement(children)
        ? cloneElement(children, { width: 600, height: 300 } as Record<
            string,
            unknown
          >)
        : children,
  };
});

import type { DailyPoint, MonthlyPoint } from "@/lib/db-types";
import { IncomeExpenseChart } from "./IncomeExpenseChart";

const dailyPoints: DailyPoint[] = [
  { date: "2026-05-01", incomeCents: 1000, expenseCents: 200 },
  { date: "2026-05-02", incomeCents: 0, expenseCents: 800 },
  { date: "2026-05-03", incomeCents: 4000, expenseCents: 1200 },
];

const monthlyPoints: MonthlyPoint[] = [
  { year: 2026, month: 1, incomeCents: 5000, expenseCents: 2000 },
  { year: 2026, month: 2, incomeCents: 6000, expenseCents: 3000 },
  { year: 2026, month: 3, incomeCents: 4000, expenseCents: 1000 },
];

function tickLabels(): string[] {
  const chart = screen.getByTestId("income-expense-chart");
  // Recharts emits each X-axis tick as a `<text>` inside an
  // `.recharts-cartesian-axis-tick` group. The exact class names vary
  // by version — fall back to scanning every `<text>` inside the chart
  // svg and de-duplicating.
  const all = Array.from(chart.querySelectorAll("svg text"))
    .map((node) => node.textContent ?? "")
    .filter((s) => s.length > 0);
  return Array.from(new Set(all));
}

describe("<IncomeExpenseChart />", () => {
  it("renders daily series with one tick per day", () => {
    render(
      <IncomeExpenseChart
        series={{ kind: "daily", points: dailyPoints }}
        currency="EUR"
      />,
    );

    expect(screen.getByTestId("income-expense-chart")).toBeInTheDocument();
    const labels = tickLabels();
    expect(labels).toEqual(expect.arrayContaining(["01", "02", "03"]));
  });

  it("renders monthly series with one tick per month", () => {
    render(
      <IncomeExpenseChart
        series={{ kind: "monthly", points: monthlyPoints }}
        currency="EUR"
      />,
    );

    expect(screen.getByTestId("income-expense-chart")).toBeInTheDocument();
    const labels = tickLabels();
    expect(labels).toEqual(expect.arrayContaining(["Jan", "Feb", "Mar"]));
  });

  it("renders the empty state when there is no data", () => {
    render(
      <IncomeExpenseChart
        series={{ kind: "daily", points: [] }}
        currency="EUR"
      />,
    );
    expect(screen.getByTestId("income-expense-empty")).toBeInTheDocument();
  });
});
