/**
 * <CategoryManager /> — settings-embedded UI for browsing, creating,
 * renaming, and deleting categories.
 *
 * Layout
 * ------
 * Three accordion-style sections — Income / Expense / Both — each
 * listing default categories (sorted by name) above a "Custom"
 * subheader with custom categories.
 *
 * Mutations
 * ---------
 * All writes go through `useCategoriesStore`. No direct `invoke` calls.
 * Add / rename are straightforward. Delete is the interesting one:
 *
 *   - Default categories cannot be deleted at all (enforced UI-side by
 *     hiding the Delete menu item AND backend-side via a `conflict`
 *     RpcError if anyone tries anyway — we surface that error message
 *     via the toast if it ever fires).
 *
 *   - Custom categories: when the user opens the Delete sheet we make
 *     a best-effort transaction count via `tx.search({ categoryIds: [id] })`.
 *     If the count is > 0 we show a reassign select listing all OTHER
 *     same-kind categories (plus the universal `both` ones for income/
 *     expense rows). If the count is zero we call `store.remove(id)`;
 *     should the backend still refuse with `conflict` (race window where
 *     a transaction landed mid-flight, or some other constraint), we
 *     toast the error and fall through to the reassign flow.
 */

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";

import type {
  Category,
  CategoryKind,
  NewCategoryInput,
  Transaction,
} from "@/lib/db-types";
import { isRpcError } from "@/lib/rpc-error";
import { useCategoriesStore } from "@/stores/categories";
import { useTransactionsStore } from "@/stores/transactions";
import { Sheet } from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";

const SECTIONS: { kind: CategoryKind; label: string }[] = [
  { kind: "income", label: "Income" },
  { kind: "expense", label: "Expense" },
  { kind: "both", label: "Both" },
];

interface AddSheetState {
  open: boolean;
  kind: CategoryKind;
}

interface RenameSheetState {
  open: boolean;
  category: Category | null;
}

interface DeleteSheetState {
  open: boolean;
  category: Category | null;
}

interface MenuState {
  category: Category | null;
}

function compareByName(a: Category, b: Category): number {
  return a.name.localeCompare(b.name);
}

export function CategoryManager() {
  const toast = useToast();
  const items = useCategoriesStore((s) => s.items);
  const status = useCategoriesStore((s) => s.status);
  const loadCategories = useCategoriesStore((s) => s.load);

  const [addSheet, setAddSheet] = useState<AddSheetState>({
    open: false,
    kind: "expense",
  });
  const [renameSheet, setRenameSheet] = useState<RenameSheetState>({
    open: false,
    category: null,
  });
  const [deleteSheet, setDeleteSheet] = useState<DeleteSheetState>({
    open: false,
    category: null,
  });
  const [menu, setMenu] = useState<MenuState>({ category: null });

  useEffect(() => {
    if (status === "idle") {
      void loadCategories();
    }
  }, [status, loadCategories]);

  const grouped = useMemo(() => {
    const out: Record<CategoryKind, { defaults: Category[]; custom: Category[] }> =
      {
        income: { defaults: [], custom: [] },
        expense: { defaults: [], custom: [] },
        both: { defaults: [], custom: [] },
      };
    for (const c of items) {
      const bucket = out[c.kind];
      if (c.isDefault) bucket.defaults.push(c);
      else bucket.custom.push(c);
    }
    for (const kind of Object.keys(out) as CategoryKind[]) {
      out[kind].defaults.sort(compareByName);
      out[kind].custom.sort(compareByName);
    }
    return out;
  }, [items]);

  return (
    <section
      aria-labelledby="category-manager-heading"
      className="flex flex-col gap-4"
    >
      <header className="flex items-center justify-between">
        <h2
          id="category-manager-heading"
          className="text-base font-semibold text-[var(--fg)]"
        >
          Categories
        </h2>
      </header>

      <div className="flex flex-col gap-6">
        {SECTIONS.map((section) => {
          const bucket = grouped[section.kind];
          const empty = bucket.defaults.length + bucket.custom.length === 0;
          return (
            <div
              key={section.kind}
              data-testid={`category-section-${section.kind}`}
              className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--fg)]">
                  {section.label}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    setAddSheet({ open: true, kind: section.kind })
                  }
                  className="rounded-md border border-[var(--border)] px-3 py-1 text-xs hover:bg-[var(--bg-muted)]"
                  data-testid={`add-category-${section.kind}`}
                >
                  + Add category
                </button>
              </div>

              {empty ? (
                <p className="text-xs text-[var(--fg-muted)]">
                  No categories yet.
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-[var(--border)]">
                  {bucket.defaults.map((c) => (
                    <CategoryRow
                      key={c.id}
                      category={c}
                      onMenu={() => setMenu({ category: c })}
                    />
                  ))}
                  {bucket.custom.length > 0 ? (
                    <li className="px-1 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
                      Custom
                    </li>
                  ) : null}
                  {bucket.custom.map((c) => (
                    <CategoryRow
                      key={c.id}
                      category={c}
                      onMenu={() => setMenu({ category: c })}
                    />
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      <Sheet
        open={menu.category !== null}
        onOpenChange={(open) => {
          if (!open) setMenu({ category: null });
        }}
        title="Category actions"
      >
        {menu.category ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-[var(--fg-muted)]">{menu.category.name}</p>
            <button
              type="button"
              onClick={() => {
                const cat = menu.category;
                setMenu({ category: null });
                if (cat) setRenameSheet({ open: true, category: cat });
              }}
              className="rounded-md border border-[var(--border)] px-4 py-2 text-left text-sm hover:bg-[var(--bg-muted)]"
            >
              Edit
            </button>
            {menu.category.isDefault ? null : (
              <button
                type="button"
                onClick={() => {
                  const cat = menu.category;
                  setMenu({ category: null });
                  if (cat) setDeleteSheet({ open: true, category: cat });
                }}
                className="rounded-md border border-[var(--danger)] px-4 py-2 text-left text-sm text-[var(--danger)] hover:bg-[var(--danger)]/10"
                data-testid="menu-delete"
              >
                Delete
              </button>
            )}
          </div>
        ) : null}
      </Sheet>

      {addSheet.open ? (
        <AddCategorySheet
          initialKind={addSheet.kind}
          onClose={() => setAddSheet({ open: false, kind: addSheet.kind })}
          onCreated={() => {
            toast.success("Category added.");
            setAddSheet({ open: false, kind: addSheet.kind });
          }}
          onError={(message) => toast.error(message)}
        />
      ) : null}

      {renameSheet.open && renameSheet.category ? (
        <RenameCategorySheet
          category={renameSheet.category}
          onClose={() => setRenameSheet({ open: false, category: null })}
          onSaved={() => {
            toast.success("Category renamed.");
            setRenameSheet({ open: false, category: null });
          }}
          onError={(message) => toast.error(message)}
        />
      ) : null}

      {deleteSheet.open && deleteSheet.category ? (
        <DeleteCategorySheet
          category={deleteSheet.category}
          allCategories={items}
          onClose={() => setDeleteSheet({ open: false, category: null })}
          onSuccess={(message) => {
            toast.success(message);
            setDeleteSheet({ open: false, category: null });
          }}
          onError={(message) => toast.error(message)}
        />
      ) : null}
    </section>
  );
}

interface CategoryRowProps {
  category: Category;
  onMenu: () => void;
}

function CategoryRow({ category, onMenu }: CategoryRowProps) {
  return (
    <li
      data-testid={`category-row-${category.id}`}
      className="flex items-center justify-between gap-2 py-2"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-sm text-[var(--fg)]">{category.name}</span>
        {category.isDefault ? (
          <span
            className="rounded bg-[var(--bg-muted)] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[var(--fg-muted)]"
            data-testid="default-badge"
          >
            default
          </span>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onMenu}
        aria-label={`Actions for ${category.name}`}
        data-testid={`category-menu-${category.id}`}
        className="rounded-md p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="5" r="1.5" />
          <circle cx="12" cy="12" r="1.5" />
          <circle cx="12" cy="19" r="1.5" />
        </svg>
      </button>
    </li>
  );
}

// ---------- Add ----------

interface AddCategorySheetProps {
  initialKind: CategoryKind;
  onClose: () => void;
  onCreated: () => void;
  onError: (message: string) => void;
}

function AddCategorySheet({
  initialKind,
  onClose,
  onCreated,
  onError,
}: AddCategorySheetProps) {
  const addCategory = useCategoriesStore((s) => s.add);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<CategoryKind>(initialKind);
  const [submitting, setSubmitting] = useState(false);

  const trimmed = name.trim();
  const isValid = trimmed.length > 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isValid || submitting) return;
    setSubmitting(true);
    try {
      const input: NewCategoryInput = { name: trimmed, kind };
      // TODO: support icon + color picker in a follow-up — leave nulls
      // so the backend uses its defaults.
      await addCategory(input);
      onCreated();
    } catch (err) {
      onError(extractErrorMessage(err, "Failed to add category."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open onOpenChange={(open) => (!open ? onClose() : undefined)} title="New category">
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-4"
        data-testid="add-category-form"
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium text-[var(--fg-muted)]">
            Name<span className="ml-0.5 text-[var(--danger)]">*</span>
          </span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            className={inputClass}
            aria-label="Category name"
          />
        </label>

        <KindSelector value={kind} onChange={setKind} />

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!isValid || submitting}
            className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
          >
            {submitting ? "Saving…" : "Add category"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

// ---------- Rename ----------

interface RenameCategorySheetProps {
  category: Category;
  onClose: () => void;
  onSaved: () => void;
  onError: (message: string) => void;
}

function RenameCategorySheet({
  category,
  onClose,
  onSaved,
  onError,
}: RenameCategorySheetProps) {
  const updateCategory = useCategoriesStore((s) => s.update);
  const [name, setName] = useState(category.name);
  const [submitting, setSubmitting] = useState(false);

  const trimmed = name.trim();
  const isValid = trimmed.length > 0 && trimmed !== category.name;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isValid || submitting) return;
    setSubmitting(true);
    try {
      // TODO: allow changing `kind` once the migration story is clearer —
      // renaming a "both" to "income" might orphan transactions in the
      // wrong section.
      await updateCategory(category.id, { name: trimmed });
      onSaved();
    } catch (err) {
      onError(extractErrorMessage(err, "Failed to rename category."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open onOpenChange={(open) => (!open ? onClose() : undefined)} title="Rename category">
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-4"
        data-testid="rename-category-form"
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium text-[var(--fg-muted)]">
            Name<span className="ml-0.5 text-[var(--danger)]">*</span>
          </span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            className={inputClass}
            aria-label="Category name"
          />
        </label>

        <div className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium text-[var(--fg-muted)]">Kind</span>
          <span
            className="rounded-md border border-[var(--border)] bg-[var(--bg-muted)] px-3 py-2 text-sm text-[var(--fg-muted)]"
            aria-label="Category kind (read-only)"
          >
            {labelForKind(category.kind)}
          </span>
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!isValid || submitting}
            className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
          >
            {submitting ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

// ---------- Delete ----------

interface DeleteCategorySheetProps {
  category: Category;
  allCategories: Category[];
  onClose: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

type DeleteCheckState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; count: number };

function DeleteCategorySheet({
  category,
  allCategories,
  onClose,
  onSuccess,
  onError,
}: DeleteCategorySheetProps) {
  const removeCategory = useCategoriesStore((s) => s.remove);
  const reassignAndRemove = useCategoriesStore((s) => s.reassignAndRemove);
  const search = useTransactionsStore((s) => s.search);

  const [check, setCheck] = useState<DeleteCheckState>({ status: "loading" });
  // `forceReassign` flips on if a `remove()` attempt comes back with a
  // conflict — the backend is authoritative.
  const [forceReassign, setForceReassign] = useState(false);
  // `null` means "no explicit user pick yet" — we derive the effective
  // target lazily from `candidates` instead of writing it back into
  // state via an effect (which would trigger cascading renders).
  const [targetId, setTargetId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Same-kind candidates for reassignment, excluding the row being
  // deleted. For an income/expense category we also include "both"
  // categories since they accept either side. For a "both" category we
  // include income, expense, AND other "both" rows.
  const candidates = useMemo(() => {
    const accept = (c: Category) => {
      if (c.id === category.id) return false;
      if (category.kind === "both") return true;
      return c.kind === category.kind || c.kind === "both";
    };
    return allCategories.filter(accept).sort(compareByName);
  }, [allCategories, category]);

  useEffect(() => {
    // The initial `loading` state is set in `useState`; we don't reset
    // here because the sheet remounts for each `category.id` change,
    // which gives us a fresh useState too. The eslint rule would
    // otherwise flag a synchronous `setCheck({status:"loading"})` here.
    let cancelled = false;
    search({ categoryIds: [category.id] })
      .then((rows: Transaction[]) => {
        if (cancelled) return;
        setCheck({ status: "ready", count: rows.length });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCheck({
          status: "error",
          message: extractErrorMessage(err, "Failed to count transactions."),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [category.id, search]);

  const needsReassign =
    forceReassign || (check.status === "ready" && check.count > 0);

  // Derive the effective target id without writing back into state.
  // Falls through to the first candidate when the user hasn't picked one.
  const effectiveTargetId: string =
    targetId !== null && candidates.some((c) => c.id === targetId)
      ? targetId
      : candidates[0]?.id ?? "";

  async function handleConfirm() {
    if (submitting) return;
    setSubmitting(true);
    try {
      if (needsReassign) {
        if (!effectiveTargetId) {
          onError("Pick a category to move transactions into.");
          setSubmitting(false);
          return;
        }
        const moved = await reassignAndRemove(category.id, effectiveTargetId);
        await useTransactionsStore.getState().invalidate();
        onSuccess(
          moved === 1
            ? "Moved 1 transaction and deleted category."
            : `Moved ${moved} transactions and deleted category.`,
        );
      } else {
        try {
          await removeCategory(category.id);
          onSuccess("Category deleted.");
        } catch (err) {
          if (isRpcError(err) && err.kind === "conflict") {
            // Backend refused — surface a hint and switch to the
            // reassign path. The user can pick a destination and retry.
            onError(
              err.detail ||
                "This category still has transactions. Choose where to move them.",
            );
            setForceReassign(true);
            return;
          }
          throw err;
        }
      }
    } catch (err) {
      onError(extractErrorMessage(err, "Failed to delete category."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      title={`Delete '${category.name}'?`}
    >
      <div className="flex flex-col gap-4" data-testid="delete-category-sheet">
        {check.status === "loading" ? (
          <p className="text-sm text-[var(--fg-muted)]" role="status">
            Checking transactions…
          </p>
        ) : null}

        {check.status === "error" ? (
          <p className="text-sm text-[var(--danger)]" role="alert">
            {check.message}
          </p>
        ) : null}

        {check.status === "ready" && !needsReassign ? (
          <p className="text-sm text-[var(--fg)]">
            This category has no transactions. Delete it?
          </p>
        ) : null}

        {needsReassign ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-[var(--fg)]">
              {check.status === "ready" && check.count > 0
                ? `This category has ${check.count} transaction${check.count === 1 ? "" : "s"}. Choose where to move them, then delete:`
                : "Choose a category to move the existing transactions into:"}
            </p>
            {candidates.length === 0 ? (
              <p className="text-sm text-[var(--danger)]" role="alert">
                No other compatible categories — create one first.
              </p>
            ) : (
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-xs font-medium text-[var(--fg-muted)]">
                  Move transactions to
                </span>
                <select
                  value={effectiveTargetId}
                  onChange={(e) => setTargetId(e.target.value)}
                  className={inputClass}
                  data-testid="reassign-target"
                  aria-label="Move transactions to"
                >
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.isDefault ? " (default)" : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        ) : null}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={
              submitting ||
              check.status === "loading" ||
              (needsReassign && candidates.length === 0)
            }
            data-testid="confirm-delete"
            className="rounded-md bg-[var(--danger)] px-4 py-2 text-sm font-medium text-[var(--danger-fg)] disabled:opacity-50"
          >
            {submitting ? "Deleting…" : needsReassign ? "Move & delete" : "Delete"}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

// ---------- Shared bits ----------

interface KindSelectorProps {
  value: CategoryKind;
  onChange: (kind: CategoryKind) => void;
}

function KindSelector({ value, onChange }: KindSelectorProps) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="text-xs font-medium text-[var(--fg-muted)]">Kind</span>
      <div
        role="radiogroup"
        aria-label="Category kind"
        className="grid grid-cols-3 gap-1 rounded-md border border-[var(--border)] bg-[var(--bg)] p-1"
      >
        {(["income", "expense", "both"] as const).map((k) => {
          const selected = value === k;
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(k)}
              data-testid={`kind-option-${k}`}
              className={`rounded px-2 py-1 text-xs font-medium ${
                selected
                  ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                  : "text-[var(--fg-muted)] hover:bg-[var(--bg-muted)]"
              }`}
            >
              {labelForKind(k)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function labelForKind(kind: CategoryKind): string {
  switch (kind) {
    case "income":
      return "Income";
    case "expense":
      return "Expense";
    case "both":
      return "Both";
  }
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (isRpcError(err)) return err.detail || err.kind;
  if (err instanceof Error) return err.message;
  return fallback;
}

const inputClass =
  "w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30";
