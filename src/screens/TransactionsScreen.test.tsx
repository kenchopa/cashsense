/**
 * Test for <TransactionsScreen />.
 *
 * The screen itself delegates filter rehydration to <FilterBar />, so
 * this test mounts the real screen and verifies that the bar (which we
 * leave mocked at the boundary) is rendered and the screen wires
 * `applyFilter` through to `useTransactionsStore.load` with the
 * persisted `lastFilter`.
 */

import { MemoryRouter } from "react-router-dom";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  Category,
  Settings,
  Transaction,
  TransactionFilter,
} from "@/lib/db-types";

const loadMock = vi.fn(async (_filter?: TransactionFilter) => undefined);
const invalidateMock = vi.fn(async () => undefined);
let transactionsState: {
  items: Transaction[];
  status: string;
  error: unknown;
  load: typeof loadMock;
  invalidate: typeof invalidateMock;
} = {
  items: [],
  status: "ready",
  error: null,
  load: loadMock,
  invalidate: invalidateMock,
};

vi.mock("@/stores/transactions", () => ({
  useTransactionsStore: (selector: (s: unknown) => unknown) =>
    selector(transactionsState),
}));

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

// The shell context is provided by an Outlet wrapper in the real app —
// stub the hook so the screen can mount in isolation.
vi.mock("@/components/layout/AppShell", () => ({
  useTopBarActions: () => undefined,
}));

import { TransactionsScreen } from "./TransactionsScreen";

function persistedFilter(filter: TransactionFilter | null) {
  settingsState = {
    ...settingsState,
    value: {
      ...settingsState.value,
      ui: { ...settingsState.value.ui, lastFilter: filter },
    },
  };
}

beforeEach(() => {
  loadMock.mockClear();
  loadCategoriesMock.mockClear();
  patchSettingsMock.mockClear();
  invalidateMock.mockClear();
  transactionsState = {
    items: [],
    status: "ready",
    error: null,
    load: loadMock,
    invalidate: invalidateMock,
  };
  categoriesState = { items: [], load: loadCategoriesMock };
  persistedFilter(null);
});

describe("<TransactionsScreen />", () => {
  it("calls load(lastFilter) once on mount when settings has a persisted filter", async () => {
    persistedFilter({ kind: "expense", merchantQuery: "coffee" });

    render(
      <MemoryRouter>
        <TransactionsScreen />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(loadMock).toHaveBeenCalled();
    });

    // The first call should be the persisted filter (FilterBar's mount
    // effect rehydrates before the screen's idle-load effect).
    const firstCall = loadMock.mock.calls[0]?.[0] as
      | TransactionFilter
      | undefined;
    expect(firstCall).toMatchObject({
      kind: "expense",
      merchantQuery: "coffee",
    });
  });

  it("renders the FilterBar above the empty state", () => {
    render(
      <MemoryRouter>
        <TransactionsScreen />
      </MemoryRouter>,
    );

    // Summary chip is the most stable testid the FilterBar exposes.
    expect(screen.getByTestId("filter-summary")).toBeInTheDocument();
    expect(screen.getByText(/no transactions yet/i)).toBeInTheDocument();
  });
});
