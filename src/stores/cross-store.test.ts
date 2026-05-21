/**
 * Cross-store interaction smoke test.
 *
 * The categories store deliberately doesn't reach into the transactions
 * store from `reassignAndRemove` (one-way dependencies). It's the
 * caller's job to invalidate transactions after a reassign.
 *
 * This test wires both stores against a mocked tauri layer and proves:
 *
 *   1. `categories.reassignAndRemove(from, to)` fires the IPC and reloads
 *      the categories list.
 *   2. A subsequent `transactions.invalidate()` re-fetches with the last
 *      filter — surfacing the reassigned category on transaction rows.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Category, Transaction, TransactionFilter } from "@/lib/db-types";

vi.mock("@/lib/tauri", () => ({
  categories: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    reassignAndDelete: vi.fn(),
  },
  tx: {
    list: vi.fn(),
    search: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

import { categories, tx } from "@/lib/tauri";
import { useCategoriesStore } from "./categories";
import { useTransactionsStore } from "./transactions";

function makeCat(id: string, name: string): Category {
  return {
    id,
    userId: "u",
    name,
    kind: "expense",
    isDefault: false,
    icon: null,
    color: null,
    createdAt: "2026-01-01T00:00:00Z",
  };
}

function makeTx(id: string, categoryId: string | null): Transaction {
  return {
    id,
    userId: "u",
    kind: "expense",
    title: "Groceries",
    amountCents: 1000,
    currency: "EUR",
    date: "2026-05-01",
    categoryId,
    merchantOrSource: null,
    paymentMethod: null,
    notes: null,
    attachmentId: null,
    isRecurring: false,
    recurringScheduleId: null,
    createdAt: "2026-05-01T00:00:00Z",
    updatedAt: "2026-05-01T00:00:00Z",
  };
}

const CAT_RESET = useCategoriesStore.getState();
const TX_RESET = useTransactionsStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  useCategoriesStore.setState(
    { ...CAT_RESET, items: [], byId: {}, status: "idle", error: null },
    true,
  );
  useTransactionsStore.setState(
    {
      ...TX_RESET,
      items: [],
      byId: {},
      status: "idle",
      error: null,
      lastFilter: null,
    },
    true,
  );
});

describe("categories.reassignAndRemove followed by transactions.invalidate", () => {
  it("re-fetches transactions with the cached filter and reflects the new category id", async () => {
    const filter: TransactionFilter = { dateFrom: "2026-05-01", dateTo: "2026-05-31" };
    const before = [makeTx("t1", "old-cat"), makeTx("t2", "old-cat")];
    const after = [makeTx("t1", "new-cat"), makeTx("t2", "new-cat")];

    vi.mocked(tx.list).mockResolvedValueOnce(before);
    await useTransactionsStore.getState().load(filter);
    expect(useTransactionsStore.getState().items).toEqual(before);
    expect(useTransactionsStore.getState().lastFilter).toEqual(filter);

    // Pre-load categories so the reassign refetch has something to swap.
    vi.mocked(categories.list).mockResolvedValueOnce([makeCat("old-cat", "Old")]);
    await useCategoriesStore.getState().load();
    expect(useCategoriesStore.getState().items.map((c) => c.id)).toEqual([
      "old-cat",
    ]);

    // Reassign: backend returns the affected row count, then the store
    // re-fetches the category list.
    vi.mocked(categories.reassignAndDelete).mockResolvedValueOnce(2);
    vi.mocked(categories.list).mockResolvedValueOnce([makeCat("new-cat", "New")]);
    const moved = await useCategoriesStore
      .getState()
      .reassignAndRemove("old-cat", "new-cat");
    expect(moved).toBe(2);
    expect(categories.reassignAndDelete).toHaveBeenCalledWith(
      "old-cat",
      "new-cat",
    );
    expect(useCategoriesStore.getState().items.map((c) => c.id)).toEqual([
      "new-cat",
    ]);

    // Invalidate from outside the component tree — transactions store
    // replays the cached filter and picks up the reassigned rows.
    vi.mocked(tx.list).mockResolvedValueOnce(after);
    await useTransactionsStore.getState().invalidate();
    expect(tx.list).toHaveBeenCalledWith(filter);
    expect(useTransactionsStore.getState().items).toEqual(after);
    expect(
      useTransactionsStore.getState().items.every((t) => t.categoryId === "new-cat"),
    ).toBe(true);
  });

  it("invalidate without a prior load uses an undefined filter", async () => {
    vi.mocked(tx.list).mockResolvedValueOnce([]);
    await useTransactionsStore.getState().invalidate();
    expect(tx.list).toHaveBeenCalledWith(undefined);
  });
});
