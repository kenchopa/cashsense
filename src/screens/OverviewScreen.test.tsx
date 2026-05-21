/**
 * Tests for <OverviewScreen />.
 *
 * Asserts:
 *   - Switching tabs updates the active aria-selected state and the
 *     period picker visible on screen.
 *   - The selected tab change reaches the underlying IPC layer (the
 *     `category_breakdown` argument shape flips between day / month /
 *     year).
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { cloneElement, isValidElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

import type {
  CategoryBucket,
  DaySummary,
  MonthSummary,
  YearSummary,
} from "@/lib/db-types";

vi.mock("@/lib/tauri", () => ({
  tx: {
    summaryDay: vi.fn(),
    summaryMonth: vi.fn(),
    summaryYear: vi.fn(),
    categoryBreakdown: vi.fn(),
  },
  insights: {
    getCached: vi.fn(),
    generate: vi.fn(),
  },
}));

// Mock ResponsiveContainer so Recharts paints into jsdom.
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

import { insights, tx } from "@/lib/tauri";
import { useInsightsStore } from "@/stores/insights";
import { OverviewScreen } from "./OverviewScreen";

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
  incomeCents: 5000,
  expenseCents: 2000,
  netCents: 3000,
  count: 4,
  dailyBreakdown: [],
};
const year: YearSummary = {
  year: 2026,
  incomeCents: 60000,
  expenseCents: 24000,
  netCents: 36000,
  count: 50,
  monthlyBreakdown: [],
};
const breakdown: CategoryBucket[] = [];

const RESET = useInsightsStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  useInsightsStore.setState(
    { ...RESET, cache: {}, loading: {}, errors: {} },
    true,
  );
  vi.setSystemTime(new Date("2026-05-18T12:00:00Z"));

  // Default mock returns — every test starts with these ready.
  vi.mocked(tx.summaryDay).mockResolvedValue(day);
  vi.mocked(tx.summaryMonth).mockResolvedValue(month);
  vi.mocked(tx.summaryYear).mockResolvedValue(year);
  vi.mocked(tx.categoryBreakdown).mockResolvedValue(breakdown);
  vi.mocked(insights.getCached).mockResolvedValue(null);
});

describe("<OverviewScreen />", () => {
  it("defaults to the Month tab and shows the month picker", async () => {
    render(
      <MemoryRouter>
        <OverviewScreen />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(tx.summaryMonth).toHaveBeenCalled();
    });

    const monthTab = screen.getByTestId("overview-tab-month");
    expect(monthTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("overview-month-select")).toBeInTheDocument();
  });

  it("switches to the Year tab and fires summary_year + category_breakdown(year)", async () => {
    render(
      <MemoryRouter>
        <OverviewScreen />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(tx.summaryMonth).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByTestId("overview-tab-year"));

    await waitFor(() => {
      expect(tx.summaryYear).toHaveBeenCalled();
    });

    expect(screen.getByTestId("overview-year-select")).toBeInTheDocument();
    expect(screen.getByTestId("overview-tab-year").getAttribute("aria-selected")).toBe("true");

    // The category breakdown should have been called with a year-shaped
    // period at least once after the tab switch.
    const yearCall = vi
      .mocked(tx.categoryBreakdown)
      .mock.calls.find(([arg]) => (arg as { type: string }).type === "year");
    expect(yearCall).toBeDefined();
  });

  it("switches to the Day tab and shows the date input", async () => {
    render(
      <MemoryRouter>
        <OverviewScreen />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(tx.summaryMonth).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByTestId("overview-tab-day"));

    await waitFor(() => {
      expect(tx.summaryDay).toHaveBeenCalled();
    });

    expect(screen.getByTestId("overview-day-input")).toBeInTheDocument();

    const dayCall = vi
      .mocked(tx.categoryBreakdown)
      .mock.calls.find(([arg]) => (arg as { type: string }).type === "day");
    expect(dayCall).toBeDefined();
  });
});
