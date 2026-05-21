/**
 * Tests for <BestWorstMonthsChart />.
 *
 * Verifies that the highest-net month gets the success colour and the
 * lowest-net (most negative) gets the danger colour.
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

import type { MonthlyPoint } from "@/lib/db-types";
import { BestWorstMonthsChart } from "./BestWorstMonthsChart";

const points: MonthlyPoint[] = [
  { year: 2026, month: 1, incomeCents: 5000, expenseCents: 2000 }, // net +3000
  { year: 2026, month: 2, incomeCents: 1000, expenseCents: 4000 }, // net -3000 (worst)
  { year: 2026, month: 3, incomeCents: 9000, expenseCents: 2000 }, // net +7000 (best)
  { year: 2026, month: 4, incomeCents: 4000, expenseCents: 3000 }, // net +1000
];

describe("<BestWorstMonthsChart />", () => {
  it("paints the best month green and the worst month red", () => {
    render(<BestWorstMonthsChart points={points} currency="EUR" />);

    expect(screen.getByTestId("best-worst-months-chart")).toBeInTheDocument();

    // Recharts renders <Cell /> components as <path fill="..." /> inside
    // the <Bar /> group. We grab the rendered cells by data-testid.
    const best = screen.getByTestId("best-month-cell");
    const worst = screen.getByTestId("worst-month-cell");

    // The `fill` attribute on the rendered <path> reflects the colour
    // mapping — Recharts copies our Cell props onto the SVG path.
    expect(best.getAttribute("fill")).toBe("var(--success)");
    expect(worst.getAttribute("fill")).toBe("var(--danger)");
  });

  it("renders the empty state with no data", () => {
    render(<BestWorstMonthsChart points={[]} currency="EUR" />);
    expect(screen.getByTestId("best-worst-months-empty")).toBeInTheDocument();
  });
});
