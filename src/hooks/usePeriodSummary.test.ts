/**
 * Tests for `usePeriodSummary`. Mocks the tauri layer and asserts:
 *   - Exactly the three expected backend calls fire on mount for each
 *     period type (summary_*, category_breakdown, insight_get_cached).
 *   - The `breakdown` field is the `tx.categoryBreakdown` result.
 *   - The period argument is translated to the Rust `Period` DTO shape.
 */

import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AiInsight,
  CategoryBucket,
  DaySummary,
  MonthSummary,
  YearSummary,
} from "@/lib/db-types";
import { RpcError } from "@/lib/rpc-error";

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

import { insights, tx } from "@/lib/tauri";
import { useInsightsStore } from "@/stores/insights";
import { usePeriodSummary, type Period } from "./usePeriodSummary";

const dayData: DaySummary = {
  date: "2026-05-18",
  incomeCents: 0,
  expenseCents: 450,
  netCents: -450,
  count: 1,
};

const monthData: MonthSummary = {
  year: 2026,
  month: 5,
  incomeCents: 5000,
  expenseCents: 2000,
  netCents: 3000,
  count: 4,
  dailyBreakdown: [
    { date: "2026-05-01", incomeCents: 1000, expenseCents: 200 },
    { date: "2026-05-02", incomeCents: 0, expenseCents: 800 },
  ],
};

const yearData: YearSummary = {
  year: 2026,
  incomeCents: 60000,
  expenseCents: 24000,
  netCents: 36000,
  count: 50,
  monthlyBreakdown: [
    { year: 2026, month: 1, incomeCents: 5000, expenseCents: 2000 },
    { year: 2026, month: 2, incomeCents: 6000, expenseCents: 3000 },
  ],
};

const breakdownData: CategoryBucket[] = [
  {
    categoryId: "c-food",
    categoryName: "Food",
    kind: "expense",
    currency: "EUR",
    totalCents: 1500,
    transactionCount: 3,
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

const cachedInsight: AiInsight = {
  id: "ins-1",
  userId: "u",
  periodType: "month",
  periodStart: "2026-05-01",
  periodEnd: "2026-05-31",
  payloadJson: "{}",
  provider: "anthropic",
  createdAt: "2026-05-18T00:00:00Z",
};

const RESET = useInsightsStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  useInsightsStore.setState(
    { ...RESET, cache: {}, loading: {}, errors: {} },
    true,
  );
});

describe("usePeriodSummary", () => {
  it("fires summary_day + category_breakdown + insight_get_cached for day periods", async () => {
    vi.mocked(tx.summaryDay).mockResolvedValueOnce(dayData);
    vi.mocked(tx.categoryBreakdown).mockResolvedValueOnce(breakdownData);
    vi.mocked(insights.getCached).mockResolvedValueOnce(null);

    const period: Period = { type: "day", date: "2026-05-18" };
    const { result } = renderHook(() => usePeriodSummary(period));

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(tx.summaryDay).toHaveBeenCalledOnce();
    expect(tx.summaryDay).toHaveBeenCalledWith("2026-05-18");

    expect(tx.categoryBreakdown).toHaveBeenCalledOnce();
    expect(tx.categoryBreakdown).toHaveBeenCalledWith({
      type: "day",
      date: "2026-05-18",
    });

    expect(insights.getCached).toHaveBeenCalledOnce();
    expect(insights.getCached).toHaveBeenCalledWith({
      periodType: "day",
      periodStart: "2026-05-18",
      periodEnd: "2026-05-18",
    });

    // Three IPC calls total — summary, breakdown, cached insight.
    const total =
      vi.mocked(tx.summaryDay).mock.calls.length +
      vi.mocked(tx.categoryBreakdown).mock.calls.length +
      vi.mocked(insights.getCached).mock.calls.length;
    expect(total).toBe(3);

    expect(result.current.summary).toEqual({ type: "day", data: dayData });
    expect(result.current.breakdown).toEqual(breakdownData);
  });

  it("fires summary_month + category_breakdown + insight_get_cached for month periods", async () => {
    vi.mocked(tx.summaryMonth).mockResolvedValueOnce(monthData);
    vi.mocked(tx.categoryBreakdown).mockResolvedValueOnce(breakdownData);
    vi.mocked(insights.getCached).mockResolvedValueOnce(cachedInsight);

    const period: Period = { type: "month", year: 2026, month: 5 };
    const { result } = renderHook(() => usePeriodSummary(period));

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(tx.summaryMonth).toHaveBeenCalledOnce();
    expect(tx.summaryMonth).toHaveBeenCalledWith(2026, 5);

    expect(tx.categoryBreakdown).toHaveBeenCalledOnce();
    expect(tx.categoryBreakdown).toHaveBeenCalledWith({
      type: "month",
      year: 2026,
      month: 5,
    });

    expect(insights.getCached).toHaveBeenCalledOnce();
    expect(result.current.breakdown).toEqual(breakdownData);
    expect(result.current.summary).toEqual({ type: "month", data: monthData });
    expect(result.current.cachedInsight).toEqual(cachedInsight);
  });

  it("fires summary_year + category_breakdown + insight_get_cached for year periods", async () => {
    vi.mocked(tx.summaryYear).mockResolvedValueOnce(yearData);
    vi.mocked(tx.categoryBreakdown).mockResolvedValueOnce(breakdownData);
    vi.mocked(insights.getCached).mockResolvedValueOnce(null);

    const period: Period = { type: "year", year: 2026 };
    const { result } = renderHook(() => usePeriodSummary(period));

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(tx.summaryYear).toHaveBeenCalledOnce();
    expect(tx.summaryYear).toHaveBeenCalledWith(2026);

    expect(tx.categoryBreakdown).toHaveBeenCalledOnce();
    expect(tx.categoryBreakdown).toHaveBeenCalledWith({
      type: "year",
      year: 2026,
    });

    expect(insights.getCached).toHaveBeenCalledOnce();
    expect(insights.getCached).toHaveBeenCalledWith({
      periodType: "year",
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
    });

    expect(result.current.summary).toEqual({ type: "year", data: yearData });
    expect(result.current.breakdown).toEqual(breakdownData);
  });

  it("captures RpcError into state when the breakdown call rejects", async () => {
    vi.mocked(tx.summaryMonth).mockResolvedValueOnce(monthData);
    vi.mocked(tx.categoryBreakdown).mockRejectedValueOnce(
      new RpcError({ kind: "validation", detail: "period invalid" }),
    );
    vi.mocked(insights.getCached).mockResolvedValueOnce(null);

    const { result } = renderHook(() =>
      usePeriodSummary({ type: "month", year: 2026, month: 5 }),
    );

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.kind).toBe("validation");
    expect(result.current.error?.detail).toBe("period invalid");
    expect(result.current.isLoading).toBe(false);
    // Summary stays null when any of the parallel calls fails — the hook
    // reduces the whole load as one transaction.
    expect(result.current.summary).toBeNull();
  });
});
