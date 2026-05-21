/**
 * Transactions screen — top-level list view.
 *
 * Layers a <FilterBar /> on top of the transaction list. The bar owns
 * its own draft state and only emits the final filter via `onApply`;
 * the screen then forwards that to `useTransactionsStore.load`, which
 * mutates `items` for the existing list to re-render against. There is
 * no client-side filtering anywhere — `load` calls `tx_list` which
 * pushes the whole filter to SQLite.
 *
 * Bulk delete
 * -----------
 * The screen also hosts the selection-mode UI for bulk delete. A
 * "Select" button in the top bar swaps the list into checkbox mode;
 * a sticky bottom bar shows the selection count and "Delete N", which
 * gates the irreversible delete behind a confirm Sheet. The Sheet
 * shows the count once more so the user can't bulk-delete with one
 * mis-tap. Deletion goes through `useTransactionsStore.removeMany`
 * which is optimistic + rollback-on-failure.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { FilterBar } from "@/components/transactions/FilterBar";
import { TransactionList } from "@/components/transactions/TransactionList";
import { useTopBarActions } from "@/components/layout/AppShell";
import { Sheet } from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { isRpcError } from "@/lib/rpc-error";
import type { TransactionFilter } from "@/lib/db-types";
import { useTransactionsStore } from "@/stores/transactions";
import { useCategoriesStore } from "@/stores/categories";
import { useSettingsStore } from "@/stores/settings";

export function TransactionsScreen() {
  const navigate = useNavigate();
  const toast = useToast();
  const items = useTransactionsStore((s) => s.items);
  const status = useTransactionsStore((s) => s.status);
  const error = useTransactionsStore((s) => s.error);
  const load = useTransactionsStore((s) => s.load);
  const invalidate = useTransactionsStore((s) => s.invalidate);
  const removeMany = useTransactionsStore((s) => s.removeMany);
  const loadCategories = useCategoriesStore((s) => s.load);
  const categoriesItems = useCategoriesStore((s) => s.items);
  const patchSettings = useSettingsStore((s) => s.patch);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmingBulkDelete, setConfirmingBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const applyFilter = useCallback(
    (filter: TransactionFilter) => {
      void load(filter);
      void patchSettings({ ui: { lastFilter: filter } });
    },
    [load, patchSettings],
  );

  useEffect(() => {
    if (status === "idle") void load();
  }, [status, load]);

  useEffect(() => {
    if (categoriesItems.length === 0) void loadCategories();
  }, [categoriesItems.length, loadCategories]);

  // Derive the *effective* selection — limited to ids that are still
  // present in the loaded list. Filter changes can drop rows we'd
  // previously selected; we keep the underlying state untouched but
  // never act on stale ids. (Deriving instead of syncing via effect
  // avoids the cascading-render pattern flagged by
  // react-hooks/set-state-in-effect.)
  const effectiveSelectedIds = useMemo(() => {
    if (selectedIds.size === 0) return selectedIds;
    const present = new Set(items.map((t) => t.id));
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (present.has(id)) next.add(id);
    }
    return next.size === selectedIds.size ? selectedIds : next;
  }, [items, selectedIds]);

  const enterSelection = useCallback(() => {
    setSelectionMode(true);
  }, []);

  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  const toggleId = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const allVisibleSelected =
    items.length > 0 && effectiveSelectedIds.size === items.length;

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      if (prev.size >= items.length) return new Set();
      return new Set(items.map((t) => t.id));
    });
  }, [items]);

  async function handleConfirmBulkDelete() {
    if (bulkDeleting || effectiveSelectedIds.size === 0) return;
    setBulkDeleting(true);
    const ids = Array.from(effectiveSelectedIds);
    try {
      await removeMany(ids);
      toast.success(
        ids.length === 1
          ? "1 transaction deleted."
          : `${ids.length} transactions deleted.`,
      );
      exitSelection();
    } catch (err) {
      if (isRpcError(err)) {
        toast.error(err.detail || err.kind);
      } else if (err instanceof Error) {
        toast.error(err.message);
      } else {
        toast.error("Failed to delete some transactions.");
      }
    } finally {
      setBulkDeleting(false);
      setConfirmingBulkDelete(false);
    }
  }

  const topBarActions = useMemo(() => {
    if (selectionMode) {
      return (
        <button
          type="button"
          onClick={exitSelection}
          className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium"
          data-testid="selection-done"
        >
          Done
        </button>
      );
    }
    return (
      <div className="flex items-center gap-2">
        {items.length > 0 ? (
          <button
            type="button"
            onClick={enterSelection}
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-muted)]"
            data-testid="enter-selection"
          >
            Select
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => navigate("/transactions/new")}
          className="rounded-md bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-fg)]"
        >
          New
        </button>
      </div>
    );
  }, [enterSelection, exitSelection, items.length, navigate, selectionMode]);

  useTopBarActions(topBarActions);

  return (
    <section className="flex flex-col gap-3 pb-20">
      <FilterBar onApply={applyFilter} />

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-md border border-[var(--danger)] bg-[var(--danger)]/10 px-3 py-2 text-sm text-[var(--danger)]"
        >
          <span>{error.detail || error.kind}</span>
          <button
            type="button"
            onClick={() => void invalidate()}
            className="rounded-md border border-[var(--danger)] px-2 py-1 text-xs"
          >
            Retry
          </button>
        </div>
      ) : null}

      {selectionMode && items.length > 0 ? (
        <div className="flex items-center justify-between rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
          <span>
            {effectiveSelectedIds.size} of {items.length} selected
          </span>
          <button
            type="button"
            onClick={toggleSelectAll}
            className="rounded-md border border-[var(--border)] px-2 py-1 text-xs hover:bg-[var(--bg-muted)]"
            data-testid="toggle-select-all"
          >
            {allVisibleSelected ? "Clear all" : "Select all"}
          </button>
        </div>
      ) : null}

      {status === "loading" && items.length === 0 ? (
        <ListSkeleton />
      ) : (
        <TransactionList
          items={items}
          onSelect={(id) => navigate(`/transactions/${id}`)}
          onEdit={(id) => navigate(`/transactions/${id}?edit=true`)}
          onDelete={(id) => navigate(`/transactions/${id}`)}
          selection={
            selectionMode
              ? { selectedIds: effectiveSelectedIds, onToggle: toggleId }
              : undefined
          }
        />
      )}

      {selectionMode && effectiveSelectedIds.size > 0 ? (
        <div
          className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--border)] bg-[var(--bg)] p-3"
          data-testid="bulk-action-bar"
        >
          <button
            type="button"
            onClick={() => setConfirmingBulkDelete(true)}
            className="w-full rounded-md bg-[var(--danger)] px-4 py-2 text-sm font-semibold text-white"
            data-testid="bulk-delete-button"
          >
            Delete {effectiveSelectedIds.size} selected
          </button>
        </div>
      ) : null}

      <Sheet
        open={confirmingBulkDelete}
        onOpenChange={(open) => {
          if (!open && !bulkDeleting) setConfirmingBulkDelete(false);
        }}
        title={
          effectiveSelectedIds.size === 1
            ? "Delete 1 transaction?"
            : `Delete ${effectiveSelectedIds.size} transactions?`
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-[var(--fg-muted)]">
            This action cannot be undone. Attachments will remain in your
            library — clean up from Settings later.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmingBulkDelete(false)}
              disabled={bulkDeleting}
              className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmBulkDelete()}
              disabled={bulkDeleting}
              data-testid="confirm-bulk-delete"
              className="rounded-md bg-[var(--danger)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {bulkDeleting ? "Deleting…" : "Delete"}
            </button>
          </div>
        </div>
      </Sheet>
    </section>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden>
      {Array.from({ length: 5 }).map((_, i) => (
        <div
          key={i}
          className="h-12 animate-pulse rounded-md bg-[var(--bg-muted)]"
        />
      ))}
    </div>
  );
}
