/**
 * <TransactionForm /> — reusable income / expense create + edit form.
 *
 * The `kind` prop drives the form's variant:
 *   - The submit-button label and merchant/source label flip on it.
 *   - The category options are filtered to categories whose `kind`
 *     matches (`income` or `expense`) plus the universal `both` ones.
 *
 * Recurring is a **create-time-only** decision. The host screen
 * (`NewTransactionScreen`) collects the choice up-front and passes
 * `isRecurring` as a prop; this form renders the schedule fields when
 * it's true and skips them otherwise. In edit mode (`initial` set) the
 * recurring controls are not rendered at all — managing an existing
 * schedule lives in a future "Manage recurring" UI.
 *
 * All mutations go through the Zustand stores; this component never
 * calls `tx.create` / `tx.update` directly so the optimistic-update
 * behaviour stays centralised. Attachments are the one exception —
 * they call `attachments.save` directly because that's a one-shot
 * write that doesn't need a store.
 */

import { useEffect, useId, useMemo, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

import { attachments } from "@/lib/tauri";
import { isRpcError } from "@/lib/rpc-error";
import type {
  Category,
  Frequency,
  NewTransactionInput,
  Transaction,
  TransactionKind,
  TransactionPatchInput,
} from "@/lib/db-types";
import {
  centsToInputString,
  formatDateHeader,
  parseAmountToCents,
  todayIso,
} from "@/lib/format";
import { nextOccurrence, previewHorizon } from "@/lib/recurring";
import { useCategoriesStore } from "@/stores/categories";
import { useRecurringStore } from "@/stores/recurring";
import { useSettingsStore } from "@/stores/settings";
import { useTransactionsStore } from "@/stores/transactions";
import { useToast } from "@/components/ui/Toast";

const PAYMENT_METHOD_SUGGESTIONS = [
  "Cash",
  "Card",
  "Bank transfer",
  "Other",
] as const;

const ALLOWED_ATTACHMENT_EXTENSIONS = [
  "png",
  "jpg",
  "jpeg",
  "webp",
  "pdf",
  "heic",
];

export interface TransactionFormProps {
  /** Edit existing transaction; omit for a fresh create. */
  initial?: Transaction;
  /** Form variant — drives copy and category filtering. */
  kind: TransactionKind;
  /**
   * Whether this create flow is for a recurring transaction.
   * Ignored in edit mode (we never let the form change `isRecurring`).
   * Defaults to `false`.
   */
  isRecurring?: boolean;
  onSaved: (tx: Transaction) => void;
  onCancel: () => void;
}

interface FormState {
  title: string;
  amount: string;
  currency: string;
  date: string;
  merchantOrSource: string;
  categoryId: string;
  paymentMethod: string;
  notes: string;
  /** Recurring picker — only consulted when the form is in create-recurring mode. */
  recurringFrequency: Frequency;
  recurringInterval: string;
  /** "" means "use the transaction's `date`". */
  recurringStartDate: string;
  /** "" means "Never". */
  recurringEndDate: string;
  attachmentId: string | null;
  attachmentName: string | null;
}

interface FieldErrors {
  title?: string;
  amount?: string;
  currency?: string;
  date?: string;
}

/** Singular noun for a frequency, used by the preview hint. */
function describeUnit(frequency: Frequency): string {
  switch (frequency) {
    case "daily":
      return "daily";
    case "weekly":
      return "weekly";
    case "monthly":
      return "monthly";
    case "yearly":
      return "yearly";
    case "custom":
      return "recurring";
  }
}

function initialFormState(
  initial: Transaction | undefined,
  defaultCurrency: string,
): FormState {
  if (initial) {
    return {
      title: initial.title,
      amount: centsToInputString(initial.amountCents, initial.currency),
      currency: initial.currency,
      date: initial.date,
      merchantOrSource: initial.merchantOrSource ?? "",
      categoryId: initial.categoryId ?? "",
      paymentMethod: initial.paymentMethod ?? "",
      notes: initial.notes ?? "",
      recurringFrequency: "monthly",
      recurringInterval: "1",
      recurringStartDate: "",
      recurringEndDate: "",
      attachmentId: initial.attachmentId,
      attachmentName: initial.attachmentId ? "attachment" : null,
    };
  }
  return {
    title: "",
    amount: "",
    currency: defaultCurrency,
    date: todayIso(),
    merchantOrSource: "",
    categoryId: "",
    paymentMethod: "",
    notes: "",
    recurringFrequency: "monthly",
    recurringInterval: "1",
    recurringStartDate: "",
    recurringEndDate: "",
    attachmentId: null,
    attachmentName: null,
  };
}

function validate(state: FormState): FieldErrors {
  const errors: FieldErrors = {};
  if (state.title.trim().length === 0) {
    errors.title = "Title is required.";
  }
  const cents = parseAmountToCents(state.amount, state.currency);
  if (state.amount.trim().length === 0) {
    errors.amount = "Amount is required.";
  } else if (cents === null) {
    errors.amount = "Enter a valid amount (numbers only).";
  } else if (cents <= 0) {
    errors.amount = "Amount must be greater than zero.";
  }
  if (state.currency.trim().length !== 3) {
    errors.currency = "Use a 3-letter currency code (e.g. EUR).";
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(state.date)) {
    errors.date = "Pick a valid date.";
  }
  return errors;
}

function filterCategoriesByKind(
  list: Category[],
  kind: TransactionKind,
): Category[] {
  return list.filter((c) => c.kind === kind || c.kind === "both");
}

export function TransactionForm({
  initial,
  kind,
  isRecurring = false,
  onSaved,
  onCancel,
}: TransactionFormProps) {
  const fieldId = useId();
  const toast = useToast();

  const defaultCurrency = useSettingsStore((s) => {
    // The settings store doesn't expose a "preferred currency" today;
    // PRD §15 keeps EUR as the MVP default. This indirection lets a
    // future setting hook in without touching the component API.
    void s.value.ui;
    return "EUR";
  });

  const categoriesItems = useCategoriesStore((s) => s.items);
  const loadCategories = useCategoriesStore((s) => s.load);

  const addTransaction = useTransactionsStore((s) => s.add);
  const updateTransaction = useTransactionsStore((s) => s.update);
  const createRecurringSchedule = useRecurringStore((s) => s.create);

  const isEdit = Boolean(initial);
  // The schedule picker only renders in create mode. In edit mode we
  // leave the existing schedule untouched, so the picker would have no
  // effect even if we showed it.
  const showRecurringPicker = !isEdit && isRecurring;

  const [state, setState] = useState<FormState>(() =>
    initialFormState(initial, defaultCurrency),
  );
  const [submitting, setSubmitting] = useState(false);
  const [attachmentBusy, setAttachmentBusy] = useState(false);

  // Lazy load categories on mount if the store is empty. We don't
  // gate the form on the request — categories are optional anyway.
  useEffect(() => {
    if (categoriesItems.length === 0) {
      void loadCategories();
    }
  }, [categoriesItems.length, loadCategories]);

  const filteredCategories = useMemo(
    () => filterCategoriesByKind(categoriesItems, kind),
    [categoriesItems, kind],
  );

  // Derive the effective category id: if the persisted selection isn't
  // valid for this kind (e.g. an income form was given an expense-only
  // category), fall through to "no category" rather than mismatching
  // the <select>. Avoiding `setState` in an effect keeps render
  // deterministic and side-effect-free.
  const effectiveCategoryId =
    state.categoryId === "" ||
    filteredCategories.some((c) => c.id === state.categoryId)
      ? state.categoryId
      : "";

  const errors = useMemo(() => validate(state), [state]);
  const isValid = Object.keys(errors).length === 0;

  const isExpense = kind === "expense";
  const submitLabel = isExpense ? "Save expense" : "Save income";
  const sourceLabel = isExpense ? "Merchant" : "Source";

  function patchState<K extends keyof FormState>(key: K, value: FormState[K]) {
    setState((s) => ({ ...s, [key]: value }));
  }

  async function handleAttach() {
    if (attachmentBusy) return;
    setAttachmentBusy(true);
    try {
      const picked = await openDialog({
        multiple: false,
        directory: false,
        filters: [
          {
            name: "Receipt or document",
            extensions: ALLOWED_ATTACHMENT_EXTENSIONS,
          },
        ],
      });
      if (typeof picked !== "string") {
        return;
      }
      const result = await attachments.readPickedFile(picked);
      const ext = picked.split(".").pop()?.toLowerCase() ?? "";
      const saved = await attachments.save({
        base64: result.bytesBase64,
        mimeType: result.mimeType,
        fileExtension: ext || null,
      });
      setState((s) => ({
        ...s,
        attachmentId: saved.id,
        attachmentName: picked.split(/[/\\]/).pop() ?? "attachment",
      }));
      toast.success("Attachment added.");
    } catch (err) {
      if (isRpcError(err)) {
        toast.error(err.detail || err.kind);
      } else if (err instanceof Error) {
        toast.error(err.message);
      } else {
        toast.error("Failed to attach file.");
      }
    } finally {
      setAttachmentBusy(false);
    }
  }

  function handleRemoveAttachment() {
    setState((s) => ({ ...s, attachmentId: null, attachmentName: null }));
  }

  /**
   * Read the picker fields into a normalised shape for `recurring.create`.
   * Only used in create-recurring mode.
   */
  function readScheduleShape(): {
    frequency: Frequency;
    interval: number;
    startDate: string;
    endDate: string | null;
  } {
    const interval = Math.max(
      1,
      Math.floor(Number.parseInt(state.recurringInterval, 10) || 1),
    );
    const startDate =
      state.recurringStartDate.trim() === ""
        ? state.date
        : state.recurringStartDate;
    const endDate =
      state.recurringEndDate.trim() === "" ? null : state.recurringEndDate;
    return {
      frequency: state.recurringFrequency,
      interval,
      startDate,
      endDate,
    };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isValid || submitting) return;

    const cents = parseAmountToCents(state.amount, state.currency);
    if (cents === null) return;

    if (initial) {
      // Edit mode: metadata-only patch. We deliberately do not touch
      // `isRecurring` or the schedule from here — that lives in a
      // dedicated "Manage recurring" flow.
      const patch: TransactionPatchInput = {
        kind,
        title: state.title.trim(),
        amountCents: cents,
        currency: state.currency.toUpperCase(),
        date: state.date,
        merchantOrSource: state.merchantOrSource.trim() || null,
        categoryId: state.categoryId || null,
        paymentMethod: state.paymentMethod.trim() || null,
        notes: state.notes.trim() || null,
        attachmentId: state.attachmentId,
      };

      setSubmitting(true);
      try {
        const saved = await updateTransaction(initial.id, patch);
        toast.success("Transaction updated.");
        onSaved(saved);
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
      return;
    }

    // Create mode.
    setSubmitting(true);
    try {
      const input: NewTransactionInput = {
        kind,
        title: state.title.trim(),
        amountCents: cents,
        currency: state.currency.toUpperCase(),
        date: state.date,
        merchantOrSource: state.merchantOrSource.trim() || null,
        categoryId: state.categoryId || null,
        paymentMethod: state.paymentMethod.trim() || null,
        notes: state.notes.trim() || null,
        attachmentId: state.attachmentId,
        isRecurring,
      };
      const saved = await addTransaction(input);

      if (isRecurring) {
        // Chain a `recurring.create` to attach a schedule. If this
        // second call fails we leave the transaction in place — the
        // user can re-attach a schedule later via the recurring UI —
        // and surface a warning toast.
        const shape = readScheduleShape();
        const computedNext =
          nextOccurrence(
            shape.startDate,
            shape.frequency,
            shape.interval,
            state.date,
          ) ?? shape.startDate;
        try {
          await createRecurringSchedule({
            transactionTemplateId: saved.id,
            frequency: shape.frequency,
            interval: shape.interval,
            startDate: shape.startDate,
            endDate: shape.endDate,
            nextDueDate: computedNext,
          });
          toast.success(isExpense ? "Expense saved." : "Income saved.");
        } catch (recurringErr) {
          const detail = isRpcError(recurringErr)
            ? recurringErr.detail || recurringErr.kind
            : recurringErr instanceof Error
              ? recurringErr.message
              : "unknown error";
          toast.error(
            `Recurring schedule was not created; the transaction was still saved. (${detail})`,
          );
        }
      } else {
        toast.success(isExpense ? "Expense saved." : "Income saved.");
      }
      onSaved(saved);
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

  function recurringPreviewHint(): string | null {
    if (!showRecurringPicker) return null;
    const shape = readScheduleShape();
    const preview = previewHorizon(
      shape.frequency,
      shape.interval,
      shape.startDate,
    );
    if (!preview) return null;
    const unit = describeUnit(shape.frequency);
    return `This will create ~${preview.count} ${unit} entries through ${formatDateHeader(preview.throughDate)}.`;
  }
  const previewHint = recurringPreviewHint();

  function handleAmountBlur(event: ChangeEvent<HTMLInputElement>) {
    const cents = parseAmountToCents(event.target.value, state.currency);
    if (cents === null) return;
    patchState("amount", centsToInputString(cents, state.currency));
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-4"
      noValidate
      data-testid="transaction-form"
    >
      <Field
        id={`${fieldId}-title`}
        label="Title"
        required
        error={errors.title}
      >
        <input
          id={`${fieldId}-title`}
          type="text"
          value={state.title}
          onChange={(e) => patchState("title", e.target.value)}
          autoComplete="off"
          className={inputClass}
          aria-invalid={Boolean(errors.title) || undefined}
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_8rem]">
        <Field
          id={`${fieldId}-amount`}
          label="Amount"
          required
          error={errors.amount}
        >
          <input
            id={`${fieldId}-amount`}
            type="text"
            inputMode="decimal"
            value={state.amount}
            onChange={(e) => patchState("amount", e.target.value)}
            onBlur={handleAmountBlur}
            placeholder="0.00"
            className={inputClass}
            aria-invalid={Boolean(errors.amount) || undefined}
          />
        </Field>
        <Field
          id={`${fieldId}-currency`}
          label="Currency"
          required
          error={errors.currency}
        >
          <input
            id={`${fieldId}-currency`}
            type="text"
            value={state.currency}
            maxLength={3}
            onChange={(e) =>
              patchState("currency", e.target.value.toUpperCase())
            }
            className={`${inputClass} uppercase`}
            aria-invalid={Boolean(errors.currency) || undefined}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          id={`${fieldId}-date`}
          label="Date"
          required
          error={errors.date}
        >
          <input
            id={`${fieldId}-date`}
            type="date"
            value={state.date}
            onChange={(e) => patchState("date", e.target.value)}
            className={inputClass}
            aria-invalid={Boolean(errors.date) || undefined}
          />
        </Field>
        <Field id={`${fieldId}-source`} label={sourceLabel}>
          <input
            id={`${fieldId}-source`}
            type="text"
            value={state.merchantOrSource}
            onChange={(e) => patchState("merchantOrSource", e.target.value)}
            autoComplete="off"
            className={inputClass}
          />
        </Field>
      </div>

      <Field id={`${fieldId}-category`} label="Category">
        <select
          id={`${fieldId}-category`}
          value={effectiveCategoryId}
          onChange={(e) => patchState("categoryId", e.target.value)}
          className={inputClass}
        >
          <option value="">No category</option>
          {filteredCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>

      <Field id={`${fieldId}-payment`} label="Payment method">
        <input
          id={`${fieldId}-payment`}
          type="text"
          list={`${fieldId}-payment-suggestions`}
          value={state.paymentMethod}
          onChange={(e) => patchState("paymentMethod", e.target.value)}
          autoComplete="off"
          className={inputClass}
        />
        <datalist id={`${fieldId}-payment-suggestions`}>
          {PAYMENT_METHOD_SUGGESTIONS.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </Field>

      <Field id={`${fieldId}-notes`} label="Notes">
        <textarea
          id={`${fieldId}-notes`}
          value={state.notes}
          onChange={(e) => patchState("notes", e.target.value)}
          rows={3}
          className={inputClass}
        />
      </Field>

      {showRecurringPicker ? (
        <fieldset
          data-testid="recurring-fields"
          className="flex flex-col gap-3 rounded-lg border border-[var(--border)] p-3"
        >
          <legend className="px-1 text-xs uppercase tracking-wide text-[var(--fg-muted)]">
            Recurring schedule
          </legend>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field id={`${fieldId}-frequency`} label="Frequency">
              <select
                id={`${fieldId}-frequency`}
                value={state.recurringFrequency}
                onChange={(e) =>
                  patchState(
                    "recurringFrequency",
                    e.target.value as Frequency,
                  )
                }
                className={inputClass}
                data-testid="recurring-frequency"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
                <option value="custom">Custom</option>
              </select>
            </Field>
            <Field id={`${fieldId}-interval`} label="Every">
              <input
                id={`${fieldId}-interval`}
                type="number"
                min={1}
                step={1}
                value={state.recurringInterval}
                onChange={(e) => patchState("recurringInterval", e.target.value)}
                className={inputClass}
              />
            </Field>
          </div>

          {state.recurringFrequency === "custom" ? (
            <p className="text-xs text-[var(--fg-muted)]">
              Custom = every N days.
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field id={`${fieldId}-rec-start`} label="Starts">
              <input
                id={`${fieldId}-rec-start`}
                type="date"
                value={state.recurringStartDate}
                onChange={(e) =>
                  patchState("recurringStartDate", e.target.value)
                }
                placeholder={state.date}
                className={inputClass}
              />
            </Field>
            <Field
              id={`${fieldId}-rec-end`}
              label="Ends (optional)"
            >
              <input
                id={`${fieldId}-rec-end`}
                type="date"
                value={state.recurringEndDate}
                onChange={(e) =>
                  patchState("recurringEndDate", e.target.value)
                }
                className={inputClass}
              />
            </Field>
          </div>

          {previewHint ? (
            <p
              className="text-xs italic text-[var(--fg-muted)]"
              data-testid="recurring-preview-hint"
            >
              {previewHint}
            </p>
          ) : null}
        </fieldset>
      ) : null}

      <fieldset className="flex flex-col gap-2 rounded-lg border border-[var(--border)] p-3">
        <legend className="px-1 text-xs uppercase tracking-wide text-[var(--fg-muted)]">
          Attachment
        </legend>
        {state.attachmentId ? (
          <div className="flex items-center justify-between gap-3">
            <span className="truncate text-sm">{state.attachmentName}</span>
            <button
              type="button"
              onClick={handleRemoveAttachment}
              className="rounded-md border border-[var(--border)] px-3 py-1 text-xs hover:bg-[var(--bg-muted)]"
            >
              Remove
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleAttach}
            disabled={attachmentBusy}
            className="self-start rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--bg-muted)] disabled:opacity-50"
          >
            {attachmentBusy ? "Attaching…" : "Attach file…"}
          </button>
        )}
      </fieldset>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)]"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!isValid || submitting}
          className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
        >
          {submitting ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

const inputClass =
  "w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30";

interface FieldProps {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  children: ReactNode;
}

function Field({ id, label, required, error, children }: FieldProps) {
  return (
    <label htmlFor={id} className="flex flex-col gap-1 text-sm">
      <span className="text-xs font-medium text-[var(--fg-muted)]">
        {label}
        {required ? <span className="ml-0.5 text-[var(--danger)]">*</span> : null}
      </span>
      {children}
      {error ? (
        <span role="alert" className="text-xs text-[var(--danger)]">
          {error}
        </span>
      ) : null}
    </label>
  );
}
