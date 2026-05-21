/**
 * <FilterBar /> — chip strip + filter sheet for the Transactions screen.
 *
 * Surface:
 *   - A horizontally scrollable chip strip (the visible "summary" of
 *     the active filter, a debounced merchant search input, a "Clear"
 *     pill when any filter is non-default, and a chevron pill that
 *     opens the detailed editor).
 *   - A <Sheet> hosting every filter dimension from PRD §8.10. The
 *     sheet edits a local *draft* — nothing changes until "Apply" is
 *     pressed.
 *
 * Filtering is server-authoritative: this component never inspects the
 * transaction items themselves. It just hands a `TransactionFilter`
 * back to its parent via `onApply` and lets the store / backend do the
 * work.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";

import type {
  Category,
  TransactionFilter,
  TransactionKind,
} from "@/lib/db-types";
import { centsToInputString, parseAmountToCents } from "@/lib/format";
import { useCategoriesStore } from "@/stores/categories";
import { useSettingsStore } from "@/stores/settings";
import { Sheet } from "@/components/ui/Sheet";

const PAYMENT_METHOD_SUGGESTIONS = [
  "Cash",
  "Card",
  "Bank transfer",
  "Other",
] as const;

const SEARCH_DEBOUNCE_MS = 250;

export interface FilterBarProps {
  onApply: (filter: TransactionFilter) => void;
}

type TriState = "any" | "yes" | "no";

interface DraftState {
  dateFrom: string;
  dateTo: string;
  amountMin: string;
  amountMax: string;
  kind: TransactionKind | "all";
  categoryIds: string[];
  paymentMethod: string;
  hasAttachment: TriState;
  isRecurring: TriState;
}

function emptyDraft(): DraftState {
  return {
    dateFrom: "",
    dateTo: "",
    amountMin: "",
    amountMax: "",
    kind: "all",
    categoryIds: [],
    paymentMethod: "",
    hasAttachment: "any",
    isRecurring: "any",
  };
}

function triToBool(value: TriState): boolean | undefined {
  if (value === "yes") return true;
  if (value === "no") return false;
  return undefined;
}

function boolToTri(value: boolean | undefined): TriState {
  if (value === true) return "yes";
  if (value === false) return "no";
  return "any";
}

/**
 * Build a clean `TransactionFilter` (omitting empty / "any" fields) from
 * a draft + the current merchant query. The returned object is what we
 * persist and what the parent forwards to `load`.
 */
function buildFilter(
  draft: DraftState,
  merchantQuery: string,
  currency: string,
): TransactionFilter {
  const filter: TransactionFilter = {};
  if (draft.dateFrom) filter.dateFrom = draft.dateFrom;
  if (draft.dateTo) filter.dateTo = draft.dateTo;

  const minCents = draft.amountMin
    ? parseAmountToCents(draft.amountMin, currency)
    : null;
  const maxCents = draft.amountMax
    ? parseAmountToCents(draft.amountMax, currency)
    : null;
  if (minCents !== null) filter.amountMinCents = minCents;
  if (maxCents !== null) filter.amountMaxCents = maxCents;

  if (draft.kind !== "all") filter.kind = draft.kind;
  if (draft.categoryIds.length > 0) filter.categoryIds = [...draft.categoryIds];
  if (draft.paymentMethod.trim().length > 0) {
    filter.paymentMethod = draft.paymentMethod.trim();
  }

  const hasAttachment = triToBool(draft.hasAttachment);
  if (hasAttachment !== undefined) filter.hasAttachment = hasAttachment;
  const isRecurring = triToBool(draft.isRecurring);
  if (isRecurring !== undefined) filter.isRecurring = isRecurring;

  const merchant = merchantQuery.trim();
  if (merchant.length > 0) filter.merchantQuery = merchant;

  return filter;
}

/**
 * Reconstruct a draft + merchant-query pair from a persisted filter.
 * Used on mount to rehydrate from `settings.ui.lastFilter`.
 */
function filterToDraft(
  filter: TransactionFilter | null,
  currency: string,
): { draft: DraftState; merchantQuery: string } {
  if (!filter) return { draft: emptyDraft(), merchantQuery: "" };
  return {
    draft: {
      dateFrom: filter.dateFrom ?? "",
      dateTo: filter.dateTo ?? "",
      amountMin:
        filter.amountMinCents !== undefined
          ? centsToInputString(filter.amountMinCents, currency)
          : "",
      amountMax:
        filter.amountMaxCents !== undefined
          ? centsToInputString(filter.amountMaxCents, currency)
          : "",
      kind: filter.kind ?? "all",
      categoryIds: filter.categoryIds ? [...filter.categoryIds] : [],
      paymentMethod: filter.paymentMethod ?? "",
      hasAttachment: boolToTri(filter.hasAttachment),
      isRecurring: boolToTri(filter.isRecurring),
    },
    merchantQuery: filter.merchantQuery ?? "",
  };
}

/** Does the filter object have any user-set value? */
function isFilterActive(filter: TransactionFilter): boolean {
  return Object.keys(filter).length > 0;
}

/** YYYY-MM-DD for a Date in the local timezone. */
function isoFromDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

interface DatePreset {
  id: string;
  label: string;
  compute: (today: Date) => { from: string; to: string };
}

const DATE_PRESETS: DatePreset[] = [
  {
    id: "last-7",
    label: "Last 7 days",
    compute: (today) => {
      const from = new Date(today);
      from.setDate(from.getDate() - 6);
      return { from: isoFromDate(from), to: isoFromDate(today) };
    },
  },
  {
    id: "this-month",
    label: "This month",
    compute: (today) => {
      const from = new Date(today.getFullYear(), today.getMonth(), 1);
      const to = new Date(today.getFullYear(), today.getMonth() + 1, 0);
      return { from: isoFromDate(from), to: isoFromDate(to) };
    },
  },
  {
    id: "last-30",
    label: "Last 30 days",
    compute: (today) => {
      const from = new Date(today);
      from.setDate(from.getDate() - 29);
      return { from: isoFromDate(from), to: isoFromDate(today) };
    },
  },
  {
    id: "this-year",
    label: "This year",
    compute: (today) => {
      const from = new Date(today.getFullYear(), 0, 1);
      const to = new Date(today.getFullYear(), 11, 31);
      return { from: isoFromDate(from), to: isoFromDate(to) };
    },
  },
];

/** Build a short label summarising the active filter for the chip. */
function summariseFilter(
  filter: TransactionFilter,
  categoryCount: number,
): string {
  if (!isFilterActive(filter)) return "All";
  const parts: string[] = [];

  if (filter.dateFrom && filter.dateTo) {
    parts.push(`${filter.dateFrom} → ${filter.dateTo}`);
  } else if (filter.dateFrom) {
    parts.push(`from ${filter.dateFrom}`);
  } else if (filter.dateTo) {
    parts.push(`to ${filter.dateTo}`);
  }

  if (filter.kind) parts.push(filter.kind);

  if (filter.categoryIds && filter.categoryIds.length > 0) {
    const n = filter.categoryIds.length;
    parts.push(`${n}/${Math.max(categoryCount, n)} cat${n === 1 ? "" : "s"}`);
  }
  if (filter.amountMinCents !== undefined || filter.amountMaxCents !== undefined) {
    parts.push("amount");
  }
  if (filter.paymentMethod) parts.push(filter.paymentMethod);
  if (filter.hasAttachment !== undefined) {
    parts.push(filter.hasAttachment ? "with file" : "no file");
  }
  if (filter.isRecurring !== undefined) {
    parts.push(filter.isRecurring ? "recurring" : "one-off");
  }
  if (filter.merchantQuery) parts.push(`"${filter.merchantQuery}"`);

  return parts.join(" · ");
}

function groupCategories(items: Category[]): {
  income: Category[];
  expense: Category[];
  both: Category[];
} {
  const out = { income: [] as Category[], expense: [] as Category[], both: [] as Category[] };
  for (const c of items) {
    if (c.kind === "income") out.income.push(c);
    else if (c.kind === "expense") out.expense.push(c);
    else out.both.push(c);
  }
  return out;
}

export function FilterBar({ onApply }: FilterBarProps) {
  const fieldId = useId();
  const categoriesItems = useCategoriesStore((s) => s.items);
  const loadCategories = useCategoriesStore((s) => s.load);
  const initialFilter = useSettingsStore((s) => s.value.ui.lastFilter);
  const patchSettings = useSettingsStore((s) => s.patch);

  // We freeze the initial filter at mount so prop / store changes don't
  // clobber the user's in-progress edits in the Sheet. Lazy state
  // initialisers run once and capture the value at mount — no ref reads
  // during render.
  const [initialFilterAtMount] = useState<TransactionFilter | null>(
    () => initialFilter,
  );
  const initial = useMemo(
    () => filterToDraft(initialFilterAtMount, "EUR"),
    [initialFilterAtMount],
  );

  /** The *applied* filter — what the parent has been told about. */
  const [applied, setApplied] = useState<TransactionFilter>(
    () => initialFilterAtMount ?? {},
  );
  /** The search input is part of the chip strip, not the sheet. */
  const [merchantQuery, setMerchantQuery] = useState<string>(initial.merchantQuery);
  /** The Sheet's draft state — only flushed on Apply. */
  const [draft, setDraft] = useState<DraftState>(initial.draft);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    if (categoriesItems.length === 0) void loadCategories();
  }, [categoriesItems.length, loadCategories]);

  // Re-open the Sheet on a stale draft? No — we always re-seed the
  // draft from the applied filter when opening, so the user sees what
  // they previously applied (not whatever half-edited state they left
  // behind by closing without applying).
  const openSheet = useCallback(() => {
    setDraft(filterToDraft(applied, "EUR").draft);
    setSheetOpen(true);
  }, [applied]);

  const applyAndPersist = useCallback(
    (filter: TransactionFilter) => {
      setApplied(filter);
      onApply(filter);
      // Fire-and-forget — settings patch failures shouldn't block the
      // filter from working. The store already toasts on errors.
      void patchSettings({ ui: { lastFilter: filter } });
    },
    [onApply, patchSettings],
  );

  // Apply the initial filter (if any) on mount.
  const appliedInitialRef = useRef(false);
  useEffect(() => {
    if (appliedInitialRef.current) return;
    appliedInitialRef.current = true;
    if (initialFilterAtMount && isFilterActive(initialFilterAtMount)) {
      onApply(initialFilterAtMount);
    }
  }, [onApply, initialFilterAtMount]);

  // Debounced merchant search — fires `onApply` 250ms after the last
  // keystroke. We do NOT debounce inside the Sheet (those updates only
  // matter when the user presses "Apply").
  const lastAppliedQueryRef = useRef(merchantQuery);
  useEffect(() => {
    if (merchantQuery === lastAppliedQueryRef.current) return;
    const handle = setTimeout(() => {
      lastAppliedQueryRef.current = merchantQuery;
      const next = buildFilter(draft, merchantQuery, "EUR");
      applyAndPersist(next);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [merchantQuery, draft, applyAndPersist]);

  function handleApplySheet() {
    const next = buildFilter(draft, merchantQuery, "EUR");
    lastAppliedQueryRef.current = merchantQuery;
    applyAndPersist(next);
    setSheetOpen(false);
  }

  function handleResetSheet() {
    setDraft(emptyDraft());
  }

  function handleClearAll() {
    setDraft(emptyDraft());
    setMerchantQuery("");
    lastAppliedQueryRef.current = "";
    applyAndPersist({});
  }

  function applyDatePreset(presetId: string) {
    const preset = DATE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const { from, to } = preset.compute(new Date());
    setDraft((d) => ({ ...d, dateFrom: from, dateTo: to }));
  }

  function toggleCategory(id: string) {
    setDraft((d) => {
      const has = d.categoryIds.includes(id);
      return {
        ...d,
        categoryIds: has
          ? d.categoryIds.filter((x) => x !== id)
          : [...d.categoryIds, id],
      };
    });
  }

  const groups = useMemo(() => groupCategories(categoriesItems), [categoriesItems]);
  const summary = summariseFilter(applied, categoriesItems.length);
  const anyActive = isFilterActive(applied);

  return (
    <>
      <div
        className="flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible"
        role="toolbar"
        aria-label="Filters"
      >
        <button
          type="button"
          onClick={openSheet}
          data-testid="filter-summary"
          className={`flex flex-shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
            anyActive
              ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]"
              : "border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--fg)]"
          }`}
        >
          <span className="truncate max-w-[14rem]">{summary}</span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>

        <label
          htmlFor={`${fieldId}-search`}
          className="flex flex-shrink-0 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            id={`${fieldId}-search`}
            type="search"
            value={merchantQuery}
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              setMerchantQuery(e.target.value)
            }
            placeholder="Search"
            aria-label="Search transactions"
            className="w-32 bg-transparent text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] focus:outline-none sm:w-40"
          />
        </label>

        {anyActive ? (
          <button
            type="button"
            onClick={handleClearAll}
            data-testid="filter-clear"
            className="flex-shrink-0 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-muted)]"
          >
            Clear
          </button>
        ) : null}
      </div>

      <Sheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title="Filter transactions"
        description="Refine the transaction list by date, amount, type, category, and more."
      >
        <div className="flex flex-col gap-5">
          <Section title="Date range">
            <div className="grid grid-cols-2 gap-2">
              <FieldLabel label="From">
                <input
                  type="date"
                  value={draft.dateFrom}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, dateFrom: e.target.value }))
                  }
                  className={inputClass}
                  data-testid="filter-date-from"
                />
              </FieldLabel>
              <FieldLabel label="To">
                <input
                  type="date"
                  value={draft.dateTo}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, dateTo: e.target.value }))
                  }
                  className={inputClass}
                  data-testid="filter-date-to"
                />
              </FieldLabel>
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              {DATE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyDatePreset(preset.id)}
                  data-testid={`filter-preset-${preset.id}`}
                  className="rounded-full border border-[var(--border)] px-3 py-1 text-xs hover:bg-[var(--bg-muted)]"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Amount range">
            <div className="grid grid-cols-2 gap-2">
              <FieldLabel label="Min">
                <input
                  type="text"
                  inputMode="decimal"
                  value={draft.amountMin}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, amountMin: e.target.value }))
                  }
                  placeholder="0.00"
                  className={inputClass}
                  data-testid="filter-amount-min"
                />
              </FieldLabel>
              <FieldLabel label="Max">
                <input
                  type="text"
                  inputMode="decimal"
                  value={draft.amountMax}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, amountMax: e.target.value }))
                  }
                  placeholder="0.00"
                  className={inputClass}
                  data-testid="filter-amount-max"
                />
              </FieldLabel>
            </div>
          </Section>

          <Section title="Type">
            <Segmented
              value={draft.kind}
              options={[
                { value: "all", label: "All" },
                { value: "income", label: "Income" },
                { value: "expense", label: "Expense" },
              ]}
              onChange={(value) =>
                setDraft((d) => ({ ...d, kind: value as DraftState["kind"] }))
              }
              testId="filter-kind"
            />
          </Section>

          <Section title="Categories">
            <CategoryGroup
              label="Income"
              items={groups.income}
              selected={draft.categoryIds}
              onToggle={toggleCategory}
            />
            <CategoryGroup
              label="Expense"
              items={groups.expense}
              selected={draft.categoryIds}
              onToggle={toggleCategory}
            />
            <CategoryGroup
              label="Both"
              items={groups.both}
              selected={draft.categoryIds}
              onToggle={toggleCategory}
            />
            {categoriesItems.length === 0 ? (
              <p className="text-xs text-[var(--fg-muted)]">
                No categories yet — add one from Settings.
              </p>
            ) : null}
          </Section>

          <Section title="Payment method">
            <input
              type="text"
              list={`${fieldId}-payment-suggestions`}
              value={draft.paymentMethod}
              onChange={(e) =>
                setDraft((d) => ({ ...d, paymentMethod: e.target.value }))
              }
              placeholder="Any"
              className={inputClass}
              data-testid="filter-payment"
            />
            <datalist id={`${fieldId}-payment-suggestions`}>
              {PAYMENT_METHOD_SUGGESTIONS.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </Section>

          <Section title="Has attachment">
            <Segmented
              value={draft.hasAttachment}
              options={[
                { value: "any", label: "Any" },
                { value: "yes", label: "Yes" },
                { value: "no", label: "No" },
              ]}
              onChange={(value) =>
                setDraft((d) => ({ ...d, hasAttachment: value as TriState }))
              }
              testId="filter-has-attachment"
            />
          </Section>

          <Section title="Recurring">
            <Segmented
              value={draft.isRecurring}
              options={[
                { value: "any", label: "Any" },
                { value: "yes", label: "Yes" },
                { value: "no", label: "No" },
              ]}
              onChange={(value) =>
                setDraft((d) => ({ ...d, isRecurring: value as TriState }))
              }
              testId="filter-is-recurring"
            />
          </Section>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={handleResetSheet}
              data-testid="filter-sheet-reset"
              className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)]"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={handleApplySheet}
              data-testid="filter-sheet-apply"
              className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)]"
            >
              Apply
            </button>
          </div>
        </div>
      </Sheet>
    </>
  );
}

// ---------- Sub-components ----------

interface SectionProps {
  title: string;
  children: ReactNode;
}

function Section({ title, children }: SectionProps) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
        {title}
      </h3>
      {children}
    </section>
  );
}

interface FieldLabelProps {
  label: string;
  children: ReactNode;
}

function FieldLabel({ label, children }: FieldLabelProps) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="text-[var(--fg-muted)]">{label}</span>
      {children}
    </label>
  );
}

interface SegmentedProps<T extends string> {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  testId?: string;
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  testId,
}: SegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      data-testid={testId}
      className="flex rounded-md border border-[var(--border)] bg-[var(--bg)] p-0.5"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={`flex-1 rounded px-2 py-1 text-xs font-medium transition ${
              active
                ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                : "text-[var(--fg-muted)] hover:bg-[var(--bg-muted)]"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface CategoryGroupProps {
  label: string;
  items: Category[];
  selected: string[];
  onToggle: (id: string) => void;
}

function CategoryGroup({ label, items, selected, onToggle }: CategoryGroupProps) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wide text-[var(--fg-muted)]">
        {label}
      </span>
      <div className="flex flex-wrap gap-1.5">
        {items.map((c) => {
          const active = selected.includes(c.id);
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onToggle(c.id)}
              aria-pressed={active}
              className={`rounded-full border px-2.5 py-1 text-xs transition ${
                active
                  ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]"
                  : "border-[var(--border)] text-[var(--fg)] hover:bg-[var(--bg-muted)]"
              }`}
            >
              {c.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30";
