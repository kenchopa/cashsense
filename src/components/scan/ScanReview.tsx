/**
 * <ScanReview /> — mandatory review screen after a successful extraction.
 *
 * PRD §8.4: scanned values must NEVER be saved without explicit user
 * review. The gate is STRUCTURAL — see `useScanStore.confirm()`. This
 * component drives that flag via `acknowledgeReview()` /
 * `unacknowledgeReview()` based on the checkbox. The Save button is
 * additionally disabled in the UI for accessibility, but the structural
 * gate is the source of truth.
 *
 * This component does NOT reuse `<TransactionForm />` — Task 14 owns
 * that file and we deliberately don't touch it. The review form here
 * is narrower (only the fields the OCR provider actually fills) and
 * has the additional review-gate that doesn't belong on a normal
 * create form.
 */

import { useEffect, useId, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { useCategoriesStore } from "@/stores/categories";
import { useScanStore } from "@/stores/scan";
import { useToast } from "@/components/ui/Toast";
import { isRpcError } from "@/lib/rpc-error";
import {
  centsToInputString,
  parseAmountToCents,
  todayIso,
} from "@/lib/format";
import type {
  Category,
  NewTransactionInput,
  TransactionKind,
} from "@/lib/db-types";

interface FormState {
  kind: TransactionKind;
  title: string;
  amount: string;
  taxAmount: string;
  currency: string;
  date: string;
  categoryId: string;
}

function seedForm(
  values: Partial<NewTransactionInput> | null,
  taxCents: number | null,
  fallbackKind: TransactionKind,
): FormState {
  const currency = values?.currency ?? "EUR";
  return {
    kind: values?.kind ?? fallbackKind,
    title: values?.title ?? "",
    amount:
      typeof values?.amountCents === "number"
        ? centsToInputString(values.amountCents, currency)
        : "",
    taxAmount:
      typeof taxCents === "number" ? centsToInputString(taxCents, currency) : "",
    currency,
    date: values?.date ?? todayIso(),
    categoryId: values?.categoryId ?? "",
  };
}

function filterCategoriesByKind(
  list: Category[],
  kind: TransactionKind,
): Category[] {
  return list.filter((c) => c.kind === kind || c.kind === "both");
}

export function ScanReview() {
  const fieldId = useId();
  const navigate = useNavigate();
  const toast = useToast();

  const ocrResult = useScanStore((s) => s.ocrResult);
  const reviewValues = useScanStore((s) => s.reviewValues);
  const mode = useScanStore((s) => s.mode);
  const detectedKind = useScanStore((s) => s.detectedKind);
  const confidence = useScanStore((s) => s.confidence);
  const state = useScanStore((s) => s.state);
  const reviewed = useScanStore((s) => s.reviewed);
  const setReview = useScanStore((s) => s.setReview);
  const acknowledgeReview = useScanStore((s) => s.acknowledgeReview);
  const unacknowledgeReview = useScanStore((s) => s.unacknowledgeReview);
  const confirm = useScanStore((s) => s.confirm);
  const cancel = useScanStore((s) => s.cancel);

  const categories = useCategoriesStore((s) => s.items);
  const loadCategories = useCategoriesStore((s) => s.load);

  // Seed the local form once from the OCR result. The kind picker is
  // sourced from the auto-detect classification (`detectedKind`) with
  // the legacy mode as the fallback for explicit-mode flows.
  const initialTaxCents =
    ocrResult && "taxCents" in ocrResult ? ocrResult.taxCents : null;
  const fallbackKind: TransactionKind =
    detectedKind ?? (mode === "income" ? "income" : "expense");
  const [form, setForm] = useState<FormState>(() =>
    seedForm(reviewValues, initialTaxCents, fallbackKind),
  );
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (categories.length === 0) {
      void loadCategories();
    }
  }, [categories.length, loadCategories]);

  const kind: TransactionKind = form.kind;
  const filteredCategories = useMemo(
    () => filterCategoriesByKind(categories, kind),
    [categories, kind],
  );

  // If the selected category isn't valid for the current kind (e.g.
  // user flipped expense→income with an expense-only category still
  // selected), fall through to "no category" rather than mismatching
  // the <select>. We don't mutate state — deriving keeps render pure.
  const effectiveCategoryId =
    form.categoryId === "" ||
    filteredCategories.some((c) => c.id === form.categoryId)
      ? form.categoryId
      : "";

  function patch<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((s) => ({ ...s, [key]: value }));
  }

  // Designed to show a one-line note above the form when auto-detect
  // was used. Empty for explicit-mode flows so we don't surface noise.
  const detectionHint =
    mode === "auto"
      ? `Detected as ${kind === "income" ? "income" : "expense"}` +
        (confidence ? ` (${confidence} confidence)` : "")
      : null;

  const amountCents = parseAmountToCents(form.amount, form.currency);
  const isFormValid =
    form.title.trim().length > 0 &&
    amountCents !== null &&
    amountCents > 0 &&
    form.currency.trim().length === 3 &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.date);
  const canSave = reviewed && isFormValid && !submitting;

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // PRD §8.4: Scanned values must never be saved without user review.
    // Save is gated behind the explicit `reviewed` flag; do not remove
    // without updating the PRD.
    if (!reviewed) return;
    if (!canSave) return;
    if (amountCents === null) return;

    setSubmitting(true);
    try {
      setReview({
        kind,
        title: form.title.trim(),
        amountCents,
        currency: form.currency.toUpperCase(),
        date: form.date,
        categoryId: form.categoryId || null,
      });
      // `setReview` defensively clears the review acknowledgement so
      // that *user* edits invalidate the gate. The Save path is the one
      // legitimate caller that needs to flush final values without
      // re-prompting the checkbox — re-ack immediately so `confirm()`
      // sees the user's still-valid acknowledgement.
      acknowledgeReview();
      const created = await confirm();
      if (created) {
        toast.success("Saved scanned transaction.");
        navigate(`/transactions/${created.id}`);
      }
    } catch (err) {
      if (isRpcError(err)) {
        toast.error(err.detail || err.kind);
      } else if (err instanceof Error) {
        toast.error(err.message);
      } else {
        toast.error("Failed to save transaction.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Review scanned values</h1>
        <p className="text-sm text-[var(--fg-muted)]">
          Double-check the extracted fields. Edit anything that looks off,
          then tick the "Reviewed" box below to enable Save.
        </p>
      </header>

      <form
        onSubmit={handleSave}
        className="flex flex-col gap-4"
        noValidate
        data-testid="scan-review-form"
      >
        <fieldset
          className="flex flex-col gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-3"
          data-testid="scan-kind-picker"
        >
          <legend className="px-1 text-xs uppercase tracking-wide text-[var(--fg-muted)]">
            Type
          </legend>
          <div className="flex gap-2">
            <KindPill
              label="Expense"
              checked={form.kind === "expense"}
              onClick={() => patch("kind", "expense")}
              testId="scan-kind-expense"
            />
            <KindPill
              label="Income"
              checked={form.kind === "income"}
              onClick={() => patch("kind", "income")}
              testId="scan-kind-income"
            />
          </div>
          {detectionHint ? (
            <p
              className="text-xs text-[var(--fg-muted)]"
              data-testid="scan-detection-hint"
            >
              {detectionHint}. Flip the type above if Claude got it wrong.
            </p>
          ) : null}
        </fieldset>

        <label
          htmlFor={`${fieldId}-title`}
          className="flex flex-col gap-1 text-sm"
        >
          <span className="text-xs font-medium text-[var(--fg-muted)]">
            {kind === "income" ? "Source" : "Merchant"}
          </span>
          <input
            id={`${fieldId}-title`}
            type="text"
            value={form.title}
            onChange={(e) => patch("title", e.target.value)}
            autoComplete="off"
            className={inputClass}
          />
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_8rem]">
          <label
            htmlFor={`${fieldId}-amount`}
            className="flex flex-col gap-1 text-sm"
          >
            <span className="text-xs font-medium text-[var(--fg-muted)]">
              Total
            </span>
            <input
              id={`${fieldId}-amount`}
              type="text"
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => patch("amount", e.target.value)}
              className={inputClass}
            />
          </label>
          <label
            htmlFor={`${fieldId}-currency`}
            className="flex flex-col gap-1 text-sm"
          >
            <span className="text-xs font-medium text-[var(--fg-muted)]">
              Currency
            </span>
            <input
              id={`${fieldId}-currency`}
              type="text"
              maxLength={3}
              value={form.currency}
              onChange={(e) =>
                patch("currency", e.target.value.toUpperCase())
              }
              className={`${inputClass} uppercase`}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label
            htmlFor={`${fieldId}-date`}
            className="flex flex-col gap-1 text-sm"
          >
            <span className="text-xs font-medium text-[var(--fg-muted)]">
              Date
            </span>
            <input
              id={`${fieldId}-date`}
              type="date"
              value={form.date}
              onChange={(e) => patch("date", e.target.value)}
              className={inputClass}
            />
          </label>
          <label
            htmlFor={`${fieldId}-tax`}
            className="flex flex-col gap-1 text-sm"
          >
            <span className="text-xs font-medium text-[var(--fg-muted)]">
              Tax (optional)
            </span>
            <input
              id={`${fieldId}-tax`}
              type="text"
              inputMode="decimal"
              value={form.taxAmount}
              onChange={(e) => patch("taxAmount", e.target.value)}
              className={inputClass}
            />
          </label>
        </div>

        <label
          htmlFor={`${fieldId}-category`}
          className="flex flex-col gap-1 text-sm"
        >
          <span className="text-xs font-medium text-[var(--fg-muted)]">
            Category
          </span>
          <select
            id={`${fieldId}-category`}
            value={effectiveCategoryId}
            onChange={(e) => patch("categoryId", e.target.value)}
            className={inputClass}
          >
            <option value="">No category</option>
            {filteredCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-start gap-2 rounded-md border border-[var(--border)] bg-[var(--bg-muted)] p-3 text-sm">
          <input
            type="checkbox"
            checked={reviewed}
            onChange={(e) =>
              e.target.checked ? acknowledgeReview() : unacknowledgeReview()
            }
            data-testid="scan-review-checkbox"
            className="mt-0.5 h-4 w-4 rounded border-[var(--border)]"
          />
          <span>
            I've reviewed the extracted values. Saving will create a
            transaction with these exact fields.
          </span>
        </label>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={cancel}
            className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSave}
            data-testid="scan-review-save"
            className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
          >
            {submitting || state === "confirming" ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </section>
  );
}

const inputClass =
  "w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30";

interface KindPillProps {
  label: string;
  checked: boolean;
  onClick: () => void;
  testId?: string;
}

function KindPill({ label, checked, onClick, testId }: KindPillProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={checked}
      data-testid={testId}
      className={[
        "flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors",
        checked
          ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-fg)]"
          : "border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] hover:bg-[var(--bg-muted)]",
      ].join(" ")}
    >
      {label}
    </button>
  );
}
