/**
 * Tests for `useFilteredTransactions`. The hook delegates to the
 * transactions store's `search` action, so we mock that to a deterministic
 * implementation and assert:
 *   - the search runs on mount with the supplied filter,
 *   - re-renders with the *same* filter shape don't re-fetch (deep-equal
 *     dependency key),
 *   - a filter change re-fires the call,
 *   - rejection paths surface an RpcError and don't throw.
 */

import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Transaction, TransactionFilter } from "@/lib/db-types";
import { RpcError } from "@/lib/rpc-error";

const searchMock = vi.fn();

vi.mock("@/stores/transactions", () => ({
  useTransactionsStore: (selector: (s: unknown) => unknown) =>
    selector({ search: searchMock }),
}));

import { useFilteredTransactions } from "./useFilteredTransactions";

const sample: Transaction = {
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
};

beforeEach(() => {
  searchMock.mockReset();
});

describe("useFilteredTransactions", () => {
  it("calls search with the filter on mount", async () => {
    searchMock.mockResolvedValueOnce([sample]);

    const filter: TransactionFilter = { dateFrom: "2026-05-01", dateTo: "2026-05-31" };
    const { result } = renderHook(() => useFilteredTransactions(filter));

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(searchMock).toHaveBeenCalledOnce();
    expect(searchMock).toHaveBeenCalledWith(filter);
    expect(result.current.items).toEqual([sample]);
    expect(result.current.error).toBeNull();
  });

  it("does not re-fire when re-rendered with a structurally equal filter", async () => {
    searchMock.mockResolvedValue([sample]);

    const { rerender, result } = renderHook(
      ({ filter }) => useFilteredTransactions(filter),
      { initialProps: { filter: { dateFrom: "2026-05-01" } as TransactionFilter } },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(searchMock).toHaveBeenCalledTimes(1);

    // Same content, new object reference → no extra fetch.
    rerender({ filter: { dateFrom: "2026-05-01" } });
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it("re-fires when the filter changes", async () => {
    searchMock.mockResolvedValue([sample]);

    const { rerender, result } = renderHook(
      ({ filter }) => useFilteredTransactions(filter),
      { initialProps: { filter: { dateFrom: "2026-05-01" } as TransactionFilter } },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(searchMock).toHaveBeenCalledTimes(1);

    rerender({ filter: { dateFrom: "2026-06-01" } });
    await waitFor(() => expect(searchMock).toHaveBeenCalledTimes(2));
  });

  it("captures RpcError into state without rethrowing", async () => {
    const err = new RpcError({ kind: "internal", detail: "boom" });
    searchMock.mockRejectedValueOnce(err);

    const { result } = renderHook(() =>
      useFilteredTransactions({ dateFrom: "2026-05-01" }),
    );

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.kind).toBe("internal");
    expect(result.current.items).toEqual([]);
    expect(result.current.isLoading).toBe(false);
  });
});
