/**
 * Tests for <CategoryBreakdownChart />.
 *
 * Recharts uses `ResponsiveContainer` which needs a measurable parent.
 * In jsdom we mock it to render children directly with fixed dimensions
 * so the chart actually paints into the DOM.
 */

import { fireEvent, render, screen, within } from "@testing-library/react";
import { cloneElement, isValidElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  // Replace ResponsiveContainer with a passthrough that injects explicit
  // dimensions onto the chart child. Recharts in jsdom doesn't get a
  // measurable container otherwise (everything returns 0).
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      isValidElement(children)
        ? cloneElement(children, { width: 400, height: 300 } as Record<
            string,
            unknown
          >)
        : children,
  };
});

import type { CategoryBucket } from "@/lib/db-types";
import { CategoryBreakdownChart } from "./CategoryBreakdownChart";

const buckets: CategoryBucket[] = [
  {
    categoryId: "c-food",
    categoryName: "Food",
    kind: "expense",
    currency: "EUR",
    totalCents: 1500,
    transactionCount: 3,
  },
  {
    categoryId: "c-transport",
    categoryName: "Transport",
    kind: "expense",
    currency: "EUR",
    totalCents: 800,
    transactionCount: 2,
  },
  {
    categoryId: "c-salary",
    categoryName: "Salary",
    kind: "income",
    currency: "EUR",
    totalCents: 5000,
    transactionCount: 1,
  },
];

describe("<CategoryBreakdownChart />", () => {
  it("renders the donut with both expense category legend entries", () => {
    render(<CategoryBreakdownChart buckets={buckets} currency="EUR" />);

    const chart = screen.getByTestId("category-breakdown-chart");
    expect(chart).toBeInTheDocument();

    // Legend names appear for the active (expense) kind.
    expect(within(chart).getByText("Food")).toBeInTheDocument();
    expect(within(chart).getByText("Transport")).toBeInTheDocument();

    // Income legend entry should not be visible by default.
    expect(within(chart).queryByText("Salary")).not.toBeInTheDocument();

    // The donut SVG should have one <path> per slice (Recharts renders
    // pie slices as <path>s inside the chart svg).
    const paths = chart.querySelectorAll("svg path");
    expect(paths.length).toBeGreaterThan(0);
  });

  it("swaps the active kind when the toggle is clicked", () => {
    render(<CategoryBreakdownChart buckets={buckets} currency="EUR" />);

    fireEvent.click(screen.getByTestId("category-breakdown-kind-income"));

    const chart = screen.getByTestId("category-breakdown-chart");
    expect(within(chart).getByText("Salary")).toBeInTheDocument();
    expect(within(chart).queryByText("Food")).not.toBeInTheDocument();
  });

  it("renders an empty state when there is no data for the active kind", () => {
    render(<CategoryBreakdownChart buckets={[]} currency="EUR" />);
    expect(screen.getByTestId("category-breakdown-empty")).toBeInTheDocument();
  });
});
