/**
 * Transactions store — the TanStack-Query replacement for transaction
 * reads/writes. See `src/stores/README.md` for the overall pattern.
 *
 * State shape:
 *   - `items`: canonical list ordered as returned by the backend.
 *   - `byId`: lookup index, kept in sync with `items`.
 *   - `status`: lifecycle of the last `load*` call.
 *   - `error`: most recent RPC error from any action.
 *
 * Mutations (`add`, `update`, `remove`) are *optimistic* — they patch
 * `items`/`byId` synchronously and roll back if the backend rejects.
 * Snappy UI on a local SQLite backend matters; rollback keeps the store
 * honest when validation fails server-side.
 */

import { create } from "zustand";

import { tx } from "@/lib/tauri";
import type {
  NewTransactionInput,
  Transaction,
  TransactionFilter,
  TransactionPatchInput,
} from "@/lib/db-types";
import { isRpcError, type RpcError } from "@/lib/rpc-error";

export type StoreStatus = "idle" | "loading" | "ready" | "error";

export interface PeriodArg {
  year: number;
  month?: number;
  /** YYYY-MM-DD when a single-day load is required. */
  day?: string;
}

export interface TransactionsState {
  items: Transaction[];
  byId: Record<string, Transaction>;
  status: StoreStatus;
  error: RpcError | null;
  /** Cached filter from the most recent `load`, used by `invalidate`. */
  lastFilter: TransactionFilter | null;

  load: (filter?: TransactionFilter) => Promise<void>;
  loadByPeriod: (period: PeriodArg) => Promise<void>;
  search: (filter: TransactionFilter) => Promise<Transaction[]>;
  add: (input: NewTransactionInput) => Promise<Transaction>;
  update: (id: string, patch: TransactionPatchInput) => Promise<Transaction>;
  remove: (id: string) => Promise<void>;
  /**
   * Delete several transactions in one user action. Optimistically removes
   * every id from the cache up front; if any backend delete rejects, the
   * cache is restored to its pre-call state and the first error is
   * re-thrown so the caller can surface it.
   */
  removeMany: (ids: string[]) => Promise<void>;
  invalidate: () => Promise<void>;
}

function indexById(items: Transaction[]): Record<string, Transaction> {
  const out: Record<string, Transaction> = {};
  for (const item of items) {
    out[item.id] = item;
  }
  return out;
}

function periodToFilter(period: PeriodArg): TransactionFilter {
  if (period.day) {
    return { dateFrom: period.day, dateTo: period.day };
  }
  if (period.month !== undefined) {
    const mm = String(period.month).padStart(2, "0");
    const start = `${period.year}-${mm}-01`;
    // Last day of month: use the JS Date trick.
    const lastDay = new Date(period.year, period.month, 0).getDate();
    const end = `${period.year}-${mm}-${String(lastDay).padStart(2, "0")}`;
    return { dateFrom: start, dateTo: end };
  }
  return {
    dateFrom: `${period.year}-01-01`,
    dateTo: `${period.year}-12-31`,
  };
}

function captureRpcError(err: unknown): RpcError {
  if (isRpcError(err)) return err;
  // Defensive fallback — wrappers in tauri.ts should always throw RpcError.
  throw err;
}

export const useTransactionsStore = create<TransactionsState>((set, get) => ({
  items: [],
  byId: {},
  status: "idle",
  error: null,
  lastFilter: null,

  load: async (filter) => {
    set({ status: "loading", error: null, lastFilter: filter ?? null });
    try {
      const items = await tx.list(filter);
      set({ items, byId: indexById(items), status: "ready" });
    } catch (err) {
      const rpcError = captureRpcError(err);
      set({ status: "error", error: rpcError });
    }
  },

  loadByPeriod: async (period) => {
    await get().load(periodToFilter(period));
  },

  /**
   * Pure read — does NOT mutate the canonical `items` list. Callers (e.g.
   * a filter screen) own the returned array.
   */
  search: async (filter) => {
    try {
      return await tx.search(filter);
    } catch (err) {
      const rpcError = captureRpcError(err);
      set({ error: rpcError });
      throw rpcError;
    }
  },

  add: async (input) => {
    // Optimistic insert with a temporary id; replaced on success.
    const tempId = `__optimistic_${Math.random().toString(36).slice(2)}`;
    const optimistic: Transaction = {
      id: tempId,
      userId: "",
      kind: input.kind,
      title: input.title,
      amountCents: input.amountCents,
      currency: input.currency,
      date: input.date,
      categoryId: input.categoryId ?? null,
      merchantOrSource: input.merchantOrSource ?? null,
      paymentMethod: input.paymentMethod ?? null,
      notes: input.notes ?? null,
      attachmentId: input.attachmentId ?? null,
      isRecurring: input.isRecurring ?? false,
      recurringScheduleId: input.recurringScheduleId ?? null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const prev = get();
    set({
      items: [optimistic, ...prev.items],
      byId: { ...prev.byId, [tempId]: optimistic },
      error: null,
    });

    try {
      const created = await tx.create(input);
      // Replace temp record with the canonical one.
      set((state) => {
        const items = state.items.map((t) => (t.id === tempId ? created : t));
        const nextById = { ...state.byId };
        delete nextById[tempId];
        nextById[created.id] = created;
        return { items, byId: nextById };
      });
      return created;
    } catch (err) {
      // Roll back.
      set({ items: prev.items, byId: prev.byId, error: captureRpcError(err) });
      throw err;
    }
  },

  update: async (id, patch) => {
    const prev = get();
    const existing = prev.byId[id];
    if (!existing) {
      // Nothing to optimistically update; just defer to the backend.
      try {
        const updated = await tx.update(id, patch);
        set((state) => ({
          items: state.items.map((t) => (t.id === id ? updated : t)),
          byId: { ...state.byId, [id]: updated },
        }));
        return updated;
      } catch (err) {
        set({ error: captureRpcError(err) });
        throw err;
      }
    }

    const optimistic: Transaction = {
      ...existing,
      ...patch,
      // Patch is a deep partial of the same shape; spread is enough.
      updatedAt: new Date().toISOString(),
    } as Transaction;

    set({
      items: prev.items.map((t) => (t.id === id ? optimistic : t)),
      byId: { ...prev.byId, [id]: optimistic },
      error: null,
    });

    try {
      const updated = await tx.update(id, patch);
      set((state) => ({
        items: state.items.map((t) => (t.id === id ? updated : t)),
        byId: { ...state.byId, [id]: updated },
      }));
      return updated;
    } catch (err) {
      set({ items: prev.items, byId: prev.byId, error: captureRpcError(err) });
      throw err;
    }
  },

  remove: async (id) => {
    const prev = get();
    const nextItems = prev.items.filter((t) => t.id !== id);
    const nextById = { ...prev.byId };
    delete nextById[id];
    set({ items: nextItems, byId: nextById, error: null });

    try {
      await tx.delete(id);
    } catch (err) {
      set({ items: prev.items, byId: prev.byId, error: captureRpcError(err) });
      throw err;
    }
  },

  removeMany: async (ids) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const prev = get();
    const nextItems = prev.items.filter((t) => !idSet.has(t.id));
    const nextById = { ...prev.byId };
    for (const id of ids) {
      delete nextById[id];
    }
    set({ items: nextItems, byId: nextById, error: null });

    // Sequential deletes — we want to know which one failed and to be
    // able to roll back to the exact pre-call snapshot. A Promise.all
    // would let later writes race the rollback.
    for (const id of ids) {
      try {
        await tx.delete(id);
      } catch (err) {
        set({ items: prev.items, byId: prev.byId, error: captureRpcError(err) });
        throw err;
      }
    }
  },

  invalidate: async () => {
    await get().load(get().lastFilter ?? undefined);
  },
}));
