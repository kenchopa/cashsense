/**
 * Tests for `useDashboardData`. Mocks the tauri layer and asserts:
 *   - Exactly the five expected backend calls fire on mount.
 *   - The returned shape matches.
 */

import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AiInsight,
  DaySummary,
  MonthSummary,
  Transaction,
  YearSummary,
} from "@/lib/db-types";
import { RpcError } from "@/lib/rpc-error";

vi.mock("@/lib/tauri", () => ({
  tx: {
    summaryDay: vi.fn(),
    summaryMonth: vi.fn(),
    summaryYear: vi.fn(),
    recent: vi.fn(),
  },
  insights: {
    getCached: vi.fn(),
    generate: vi.fn(),
  },
}));

import { insights, tx } from "@/lib/tauri";
import { useInsightsStore } from "@/stores/insights";
import { useDashboardData } from "./useDashboardData";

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

const recentTxs: Transaction[] = [
  {
    id: "t1",
    userId: "u",
    kind: "expense",
    title: "Lunch",
    amountCents: 1200,
    currency: "EUR",
    date: "2026-05-18",
    categoryId: null,
    merchantOrSource: null,
    paymentMethod: null,
    notes: null,
    attachmentId: null,
    isRecurring: false,
    recurringScheduleId: null,
    createdAt: "2026-05-18T00:00:00Z",
    updatedAt: "2026-05-18T00:00:00Z",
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
  vi.setSystemTime(new Date("2026-05-18T12:00:00Z"));
});

describe("useDashboardData", () => {
  it("fires the five expected wrapper calls and returns the composed shape", async () => {
    vi.mocked(tx.summaryDay).mockResolvedValueOnce(day);
    vi.mocked(tx.summaryMonth).mockResolvedValueOnce(month);
    vi.mocked(tx.summaryYear).mockResolvedValueOnce(year);
    vi.mocked(tx.recent).mockResolvedValueOnce(recentTxs);
    vi.mocked(insights.getCached).mockResolvedValueOnce(cachedInsight);

    const { result } = renderHook(() => useDashboardData());

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // Note: system time is set in beforeEach. The date used by the hook
    // is the LOCAL date — we assert the call count and shapes rather
    // than the exact YYYY-MM-DD string to avoid TZ flakiness.
    expect(tx.summaryDay).toHaveBeenCalledOnce();
    expect(tx.summaryMonth).toHaveBeenCalledOnce();
    expect(tx.summaryYear).toHaveBeenCalledOnce();
    expect(tx.recent).toHaveBeenCalledOnce();
    expect(tx.recent).toHaveBeenCalledWith(8);
    expect(insights.getCached).toHaveBeenCalledOnce();

    expect(result.current.summary.day).toEqual(day);
    expect(result.current.summary.month).toEqual(month);
    expect(result.current.summary.year).toEqual(year);
    expect(result.current.recent).toEqual(recentTxs);
    expect(result.current.cachedInsight).toEqual(cachedInsight);
    expect(result.current.error).toBeNull();
  });

  it("captures RpcError when one of the five IPC calls rejects", async () => {
    vi.mocked(tx.summaryDay).mockResolvedValueOnce(day);
    vi.mocked(tx.summaryMonth).mockRejectedValueOnce(
      new RpcError({ kind: "internal", detail: "db locked" }),
    );
    vi.mocked(tx.summaryYear).mockResolvedValueOnce(year);
    vi.mocked(tx.recent).mockResolvedValueOnce(recentTxs);
    vi.mocked(insights.getCached).mockResolvedValueOnce(null);

    const { result } = renderHook(() => useDashboardData());

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.kind).toBe("internal");
    expect(result.current.error?.detail).toBe("db locked");
    expect(result.current.isLoading).toBe(false);
  });

});
