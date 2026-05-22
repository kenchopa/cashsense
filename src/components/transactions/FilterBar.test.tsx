/**
 * Tests for <FilterBar />.
 *
 * The store, settings, and Tauri layers are mocked — we only care about
 * the bar's local behaviour: that it builds the right
 * `TransactionFilter` objects, persists to settings, and forwards
 * tri-state toggles correctly.
 */

import type { ReactNode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Category, Settings, TransactionFilter } from "@/lib/db-types";

const loadCategoriesMock = vi.fn();
let categoriesState: { items: Category[]; load: typeof loadCategoriesMock } = {
  items: [],
  load: loadCategoriesMock,
};

vi.mock("@/stores/categories", () => ({
  useCategoriesStore: (selector: (s: unknown) => unknown) =>
    selector(categoriesState),
}));

const patchSettingsMock = vi.fn(async () => undefined);
let settingsState: { value: Settings; patch: typeof patchSettingsMock } = {
  value: {
    ai: { enabled: false, provider: "off", lastInsightAt: null },
    ocr: { enabled: false, provider: "off" },
    claudeBinaryPath: null,
    ui: { theme: "system", lastFilter: null, lastOverviewTab: "month" },
    privacy: { sendNotesToAi: false },
  },
  patch: patchSettingsMock,
};

vi.mock("@/stores/settings", () => ({
  useSettingsStore: (selector: (s: unknown) => unknown) => selector(settingsState),
}));

// `Sheet` uses the native <dialog> showModal / close API, which jsdom
// only partially implements. Mock it to a simple conditional block.
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({
    open,
    children,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title?: string;
    description?: string;
    children: ReactNode;
  }) => (open ? <div data-testid="sheet">{children}</div> : null),
}));

import { FilterBar } from "./FilterBar";

function makeCategory(id: string, name: string, kind: Category["kind"]): Category {
  return {
    id,
    userId: "u",
    name,
    kind,
    isDefault: false,
    icon: null,
    color: null,
    createdAt: "2026-05-18T00:00:00Z",
  };
}

function resetState() {
  loadCategoriesMock.mockClear();
  patchSettingsMock.mockClear();
  categoriesState = { items: [], load: loadCategoriesMock };
  settingsState = {
    value: {
      ai: { enabled: false, provider: "off", lastInsightAt: null },
      ocr: { enabled: false, provider: "off" },
    claudeBinaryPath: null,
      ui: { theme: "system", lastFilter: null, lastOverviewTab: "month" },
      privacy: { sendNotesToAi: false },
    },
    patch: patchSettingsMock,
  };
}

beforeEach(() => {
  resetState();
});

describe("<FilterBar />", () => {
  it("renders the 'All' summary chip and search input when no filter is active", () => {
    render(<FilterBar onApply={() => undefined} />);
    expect(screen.getByTestId("filter-summary")).toHaveTextContent("All");
    expect(screen.getByLabelText("Search transactions")).toBeInTheDocument();
    expect(screen.queryByTestId("filter-clear")).not.toBeInTheDocument();
  });

  it("opens the Sheet with every filter dimension visible", () => {
    categoriesState = {
      items: [
        makeCategory("c1", "Food", "expense"),
        makeCategory("c2", "Salary", "income"),
      ],
      load: loadCategoriesMock,
    };
    render(<FilterBar onApply={() => undefined} />);
    fireEvent.click(screen.getByTestId("filter-summary"));

    expect(screen.getByTestId("sheet")).toBeInTheDocument();
    expect(screen.getByTestId("filter-date-from")).toBeInTheDocument();
    expect(screen.getByTestId("filter-date-to")).toBeInTheDocument();
    expect(screen.getByTestId("filter-amount-min")).toBeInTheDocument();
    expect(screen.getByTestId("filter-amount-max")).toBeInTheDocument();
    expect(screen.getByTestId("filter-kind")).toBeInTheDocument();
    expect(screen.getByTestId("filter-payment")).toBeInTheDocument();
    expect(screen.getByTestId("filter-has-attachment")).toBeInTheDocument();
    expect(screen.getByTestId("filter-is-recurring")).toBeInTheDocument();
    expect(screen.getByText("Food")).toBeInTheDocument();
    expect(screen.getByText("Salary")).toBeInTheDocument();
  });

  it("fills dateFrom/dateTo when 'Last 7 days' preset is pressed", () => {
    render(<FilterBar onApply={() => undefined} />);
    fireEvent.click(screen.getByTestId("filter-summary"));

    fireEvent.click(screen.getByTestId("filter-preset-last-7"));
    const from = screen.getByTestId("filter-date-from") as HTMLInputElement;
    const to = screen.getByTestId("filter-date-to") as HTMLInputElement;

    // Both filled with ISO dates.
    expect(from.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(to.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // `to` is today; `from` is 6 days earlier — the gap should be 6 days.
    const fromDate = new Date(from.value);
    const toDate = new Date(to.value);
    const days = Math.round(
      (toDate.getTime() - fromDate.getTime()) / (24 * 60 * 60 * 1000),
    );
    expect(days).toBe(6);
  });

  it("converts decimal amount inputs to cents on apply", () => {
    const onApply = vi.fn();
    render(<FilterBar onApply={onApply} />);
    fireEvent.click(screen.getByTestId("filter-summary"));

    fireEvent.change(screen.getByTestId("filter-amount-min"), {
      target: { value: "1.23" },
    });
    fireEvent.change(screen.getByTestId("filter-amount-max"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByTestId("filter-sheet-apply"));

    expect(onApply).toHaveBeenCalledTimes(1);
    const filter = onApply.mock.calls[0]?.[0] as TransactionFilter;
    expect(filter.amountMinCents).toBe(123);
    expect(filter.amountMaxCents).toBe(1000);
  });

  it("Clear button resets to defaults and calls onApply with an empty filter", () => {
    // Pre-seed with an active filter so the Clear button renders.
    settingsState = {
      ...settingsState,
      value: {
        ...settingsState.value,
        ui: {
          ...settingsState.value.ui,
          lastFilter: { kind: "expense", merchantQuery: "coffee" },
        },
      },
    };
    const onApply = vi.fn();
    render(<FilterBar onApply={onApply} />);

    // Initial onApply call from the rehydrated filter.
    expect(onApply).toHaveBeenCalledTimes(1);
    onApply.mockClear();

    fireEvent.click(screen.getByTestId("filter-clear"));

    expect(onApply).toHaveBeenCalledWith({});
    expect(patchSettingsMock).toHaveBeenCalledWith({
      ui: { lastFilter: {} },
    });
  });

  it("tri-state 'any' maps to undefined (not boolean)", () => {
    const onApply = vi.fn();
    render(<FilterBar onApply={onApply} />);
    fireEvent.click(screen.getByTestId("filter-summary"));

    // Defaults are "any" — apply without touching the toggles.
    fireEvent.click(screen.getByTestId("filter-sheet-apply"));
    const filter = onApply.mock.calls[0]?.[0] as TransactionFilter;
    expect(filter.hasAttachment).toBeUndefined();
    expect(filter.isRecurring).toBeUndefined();
    expect("hasAttachment" in filter).toBe(false);
    expect("isRecurring" in filter).toBe(false);
  });

  it("tri-state 'yes' / 'no' map to true / false", () => {
    const onApply = vi.fn();
    render(<FilterBar onApply={onApply} />);
    fireEvent.click(screen.getByTestId("filter-summary"));

    const attachmentGroup = screen.getByTestId("filter-has-attachment");
    fireEvent.click(attachmentGroup.querySelectorAll("button")[1]!); // "Yes"

    const recurringGroup = screen.getByTestId("filter-is-recurring");
    fireEvent.click(recurringGroup.querySelectorAll("button")[2]!); // "No"

    fireEvent.click(screen.getByTestId("filter-sheet-apply"));
    const filter = onApply.mock.calls.at(-1)?.[0] as TransactionFilter;
    expect(filter.hasAttachment).toBe(true);
    expect(filter.isRecurring).toBe(false);
  });

  it("persists applied filters via useSettingsStore.patch", () => {
    render(<FilterBar onApply={() => undefined} />);
    fireEvent.click(screen.getByTestId("filter-summary"));

    const kindGroup = screen.getByTestId("filter-kind");
    fireEvent.click(kindGroup.querySelectorAll("button")[2]!); // "Expense"
    fireEvent.click(screen.getByTestId("filter-sheet-apply"));

    expect(patchSettingsMock).toHaveBeenCalledTimes(1);
    expect(patchSettingsMock).toHaveBeenCalledWith({
      ui: { lastFilter: { kind: "expense" } },
    });
  });

  it("debounces the merchant search input and applies it after the delay", () => {
    vi.useFakeTimers();
    const onApply = vi.fn();
    render(<FilterBar onApply={onApply} />);

    fireEvent.change(screen.getByLabelText("Search transactions"), {
      target: { value: "coffee" },
    });
    expect(onApply).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(260);
    });

    expect(onApply).toHaveBeenCalledTimes(1);
    const filter = onApply.mock.calls[0]?.[0] as TransactionFilter;
    expect(filter.merchantQuery).toBe("coffee");
    vi.useRealTimers();
  });
});
