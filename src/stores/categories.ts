/**
 * Categories store — simple list with non-optimistic mutations.
 * See `src/stores/README.md` for the pattern.
 */

import { create } from "zustand";

import { categories as categoriesApi } from "@/lib/tauri";
import type {
  Category,
  CategoryPatchInput,
  NewCategoryInput,
} from "@/lib/db-types";
import { isRpcError, type RpcError } from "@/lib/rpc-error";

import type { StoreStatus } from "./transactions";

export interface CategoriesState {
  items: Category[];
  byId: Record<string, Category>;
  status: StoreStatus;
  error: RpcError | null;

  load: () => Promise<void>;
  add: (input: NewCategoryInput) => Promise<Category>;
  update: (id: string, patch: CategoryPatchInput) => Promise<Category>;
  remove: (id: string) => Promise<void>;
  /**
   * Bulk-reassigns every transaction from `fromId` to `toId` and then
   * deletes the old category. Used by the "Reassign to…" UX in
   * `CategoryManager.tsx`. Returns the number of transactions touched.
   */
  reassignAndRemove: (fromId: string, toId: string) => Promise<number>;
  invalidate: () => Promise<void>;
}

function indexById(items: Category[]): Record<string, Category> {
  const out: Record<string, Category> = {};
  for (const item of items) {
    out[item.id] = item;
  }
  return out;
}

function captureRpcError(err: unknown): RpcError {
  if (isRpcError(err)) return err;
  throw err;
}

export const useCategoriesStore = create<CategoriesState>((set, get) => ({
  items: [],
  byId: {},
  status: "idle",
  error: null,

  load: async () => {
    set({ status: "loading", error: null });
    try {
      const items = await categoriesApi.list();
      set({ items, byId: indexById(items), status: "ready" });
    } catch (err) {
      set({ status: "error", error: captureRpcError(err) });
    }
  },

  add: async (input) => {
    try {
      const created = await categoriesApi.create(input);
      // Re-fetch to honour the server's canonical ordering.
      await get().load();
      return created;
    } catch (err) {
      set({ error: captureRpcError(err) });
      throw err;
    }
  },

  update: async (id, patch) => {
    try {
      const updated = await categoriesApi.update(id, patch);
      set((state) => ({
        items: state.items.map((c) => (c.id === id ? updated : c)),
        byId: { ...state.byId, [id]: updated },
      }));
      return updated;
    } catch (err) {
      set({ error: captureRpcError(err) });
      throw err;
    }
  },

  remove: async (id) => {
    try {
      await categoriesApi.delete(id);
      set((state) => {
        const nextById = { ...state.byId };
        delete nextById[id];
        return {
          items: state.items.filter((c) => c.id !== id),
          byId: nextById,
        };
      });
    } catch (err) {
      set({ error: captureRpcError(err) });
      throw err;
    }
  },

  reassignAndRemove: async (fromId, toId) => {
    try {
      const moved = await categoriesApi.reassignAndDelete(fromId, toId);
      // Re-fetch — both this store and the transactions store reference
      // the moved rows. Callers should also call
      // `useTransactionsStore.getState().invalidate()` to refresh local
      // transaction state. We don't reach into other stores here to keep
      // dependencies one-way.
      await get().load();
      return moved;
    } catch (err) {
      set({ error: captureRpcError(err) });
      throw err;
    }
  },

  invalidate: async () => {
    await get().load();
  },
}));
