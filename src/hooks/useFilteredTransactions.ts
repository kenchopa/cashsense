/**
 * useFilteredTransactions — runs `tx.search(filter)` via the transactions
 * store and exposes the result + a stable `refresh()`.
 *
 * Why not use `store.items`? Because the canonical list reflects the
 * last `load()` call (usually "everything for the current period"),
 * and the filter screen wants a *separate* slice without overwriting
 * that state. The store's `search()` action is read-only by design.
 */

import { useCallback, useEffect, useMemo, useReducer } from "react";

import type { Transaction, TransactionFilter } from "@/lib/db-types";
import { isRpcError, type RpcError } from "@/lib/rpc-error";

import { useTransactionsStore } from "@/stores/transactions";

export interface FilteredTransactionsData {
  items: Transaction[];
  isLoading: boolean;
  error: RpcError | null;
  refresh: () => Promise<void>;
}

interface InternalState {
  items: Transaction[];
  isLoading: boolean;
  error: RpcError | null;
}

type InternalAction =
  | { type: "load_start" }
  | { type: "load_success"; items: Transaction[] }
  | { type: "load_failure"; error: RpcError };

function reducer(state: InternalState, action: InternalAction): InternalState {
  switch (action.type) {
    case "load_start":
      return { ...state, isLoading: true, error: null };
    case "load_success":
      return { items: action.items, isLoading: false, error: null };
    case "load_failure":
      return { ...state, isLoading: false, error: action.error };
    default:
      return state;
  }
}

const INITIAL_STATE: InternalState = {
  items: [],
  isLoading: false,
  error: null,
};

export function useFilteredTransactions(
  filter: TransactionFilter,
): FilteredTransactionsData {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const search = useTransactionsStore((s) => s.search);

  const filterKey = useMemo(() => JSON.stringify(filter), [filter]);

  const refresh = useCallback(async () => {
    dispatch({ type: "load_start" });
    try {
      const items = await search(filter);
      dispatch({ type: "load_success", items });
    } catch (err) {
      if (isRpcError(err)) {
        dispatch({ type: "load_failure", error: err });
      } else {
        throw err;
      }
    }
  }, [filterKey, search]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    items: state.items,
    isLoading: state.isLoading,
    error: state.error,
    refresh,
  };
}
