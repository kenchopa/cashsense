/**
 * Tests for the transactions Zustand store.
 *
 * Validates:
 *   - `load` populates `items`/`byId` and sets status to `ready`.
 *   - `add` performs an optimistic insert and replaces it on success.
 *   - `add` rolls back to the pre-mutation state on failure.
 *   - `remove` optimistically removes the row and restores on failure.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { RpcError } from "@/lib/rpc-error";
import type {
  NewTransactionInput,
  Transaction,
} from "@/lib/db-types";

vi.mock("@/lib/tauri", () => ({
  tx: {
    list: vi.fn(),
    create: vi.fn(),
    delete: vi.fn(),
    update: vi.fn(),
    search: vi.fn(),
    get: vi.fn(),
    summaryDay: vi.fn(),
    summaryMonth: vi.fn(),
    summaryYear: vi.fn(),
    recent: vi.fn(),
  },
}));

import { tx } from "@/lib/tauri";
import { useTransactionsStore } from "./transactions";

function makeTx(id: string, overrides: Partial<Transaction> = {}): Transaction {
  return {
    id,
    userId: "user-1",
    kind: "expense",
    title: "Coffee",
    amountCents: 450,
    currency: "EUR",
    date: "2026-05-18",
    categoryId: null,
    merchantOrSource: null,
    paymentMethod: null,
    notes: null,
    attachmentId: null,
    isRecurring: false,
    recurringScheduleId: null,
    createdAt: "2026-05-18T08:00:00Z",
    updatedAt: "2026-05-18T08:00:00Z",
    ...overrides,
  };
}

const RESET_STATE = useTransactionsStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  // Reset the store between tests so state doesn't leak.
  useTransactionsStore.setState(
    {
      ...RESET_STATE,
      items: [],
      byId: {},
      status: "idle",
      error: null,
      lastFilter: null,
    },
    true,
  );
});

describe("useTransactionsStore.load", () => {
  it("populates items, byId, and sets status to ready", async () => {
    const row = makeTx("t1");
    vi.mocked(tx.list).mockResolvedValueOnce([row]);

    await useTransactionsStore.getState().load();

    const s = useTransactionsStore.getState();
    expect(s.items).toEqual([row]);
    expect(s.byId).toEqual({ t1: row });
    expect(s.status).toBe("ready");
    expect(s.error).toBeNull();
    expect(tx.list).toHaveBeenCalledWith(undefined);
  });

  it("captures errors and sets status to error", async () => {
    const err = new RpcError({ kind: "internal", detail: "boom" });
    vi.mocked(tx.list).mockRejectedValueOnce(err);

    await useTransactionsStore.getState().load();

    const s = useTransactionsStore.getState();
    expect(s.status).toBe("error");
    expect(s.error).toBe(err);
  });
});

describe("useTransactionsStore.add", () => {
  it("optimistically inserts then replaces with the canonical row", async () => {
    const created = makeTx("server-1", { title: "Lunch" });
    vi.mocked(tx.create).mockImplementationOnce(async (input) => {
      // While the create call is pending, the temp row should be in items.
      const mid = useTransactionsStore.getState();
      expect(mid.items.length).toBe(1);
      expect(mid.items[0]?.title).toBe(input.title);
      expect(mid.items[0]?.id.startsWith("__optimistic_")).toBe(true);
      return created;
    });

    const input: NewTransactionInput = {
      kind: "expense",
      title: "Lunch",
      amountCents: 1200,
      currency: "EUR",
      date: "2026-05-18",
    };

    const result = await useTransactionsStore.getState().add(input);

    expect(result).toEqual(created);
    const s = useTransactionsStore.getState();
    expect(s.items).toEqual([created]);
    expect(s.byId).toEqual({ "server-1": created });
    expect(s.error).toBeNull();
  });

  it("rolls back when the backend rejects", async () => {
    const initial = [makeTx("t1")];
    useTransactionsStore.setState({
      items: initial,
      byId: { t1: initial[0]! },
    });
    const err = new RpcError({ kind: "validation", detail: "bad" });
    vi.mocked(tx.create).mockRejectedValueOnce(err);

    const input: NewTransactionInput = {
      kind: "expense",
      title: "Lunch",
      amountCents: 1200,
      currency: "EUR",
      date: "2026-05-18",
    };

    await expect(useTransactionsStore.getState().add(input)).rejects.toBe(err);

    const s = useTransactionsStore.getState();
    expect(s.items).toEqual(initial);
    expect(s.byId).toEqual({ t1: initial[0]! });
    expect(s.error).toBe(err);
  });
});

describe("useTransactionsStore.remove", () => {
  it("optimistically removes the row and resolves on success", async () => {
    const row = makeTx("t1");
    useTransactionsStore.setState({ items: [row], byId: { t1: row } });
    vi.mocked(tx.delete).mockResolvedValueOnce(undefined);

    await useTransactionsStore.getState().remove("t1");

    const s = useTransactionsStore.getState();
    expect(s.items).toEqual([]);
    expect(s.byId).toEqual({});
  });

  it("rolls back when the backend rejects", async () => {
    const row = makeTx("t1");
    useTransactionsStore.setState({ items: [row], byId: { t1: row } });
    const err = new RpcError({ kind: "conflict", detail: "in use" });
    vi.mocked(tx.delete).mockRejectedValueOnce(err);

    await expect(useTransactionsStore.getState().remove("t1")).rejects.toBe(err);

    const s = useTransactionsStore.getState();
    expect(s.items).toEqual([row]);
    expect(s.byId).toEqual({ t1: row });
    expect(s.error).toBe(err);
  });
});

describe("useTransactionsStore.removeMany", () => {
  it("optimistically removes all rows and calls tx.delete once per id", async () => {
    const a = makeTx("a");
    const b = makeTx("b");
    const c = makeTx("c");
    useTransactionsStore.setState({
      items: [a, b, c],
      byId: { a, b, c },
    });
    vi.mocked(tx.delete).mockResolvedValue(undefined);

    await useTransactionsStore.getState().removeMany(["a", "c"]);

    const s = useTransactionsStore.getState();
    expect(s.items).toEqual([b]);
    expect(s.byId).toEqual({ b });
    expect(tx.delete).toHaveBeenCalledTimes(2);
    expect(tx.delete).toHaveBeenNthCalledWith(1, "a");
    expect(tx.delete).toHaveBeenNthCalledWith(2, "c");
  });

  it("is a no-op when called with an empty array", async () => {
    const a = makeTx("a");
    useTransactionsStore.setState({ items: [a], byId: { a } });

    await useTransactionsStore.getState().removeMany([]);

    expect(tx.delete).not.toHaveBeenCalled();
    const s = useTransactionsStore.getState();
    expect(s.items).toEqual([a]);
  });

  it("rolls back the full batch when any delete fails", async () => {
    const a = makeTx("a");
    const b = makeTx("b");
    const c = makeTx("c");
    useTransactionsStore.setState({
      items: [a, b, c],
      byId: { a, b, c },
    });
    const err = new RpcError({ kind: "conflict", detail: "locked" });
    vi.mocked(tx.delete)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(err);

    await expect(
      useTransactionsStore.getState().removeMany(["a", "b"]),
    ).rejects.toBe(err);

    const s = useTransactionsStore.getState();
    // Snapshot restored even though `a` was already deleted server-side.
    expect(s.items).toEqual([a, b, c]);
    expect(s.byId).toEqual({ a, b, c });
    expect(s.error).toBe(err);
  });
});
