/**
 * Tests for <DashboardScreen />.
 *
 * Asserts:
 *   1. The screen makes EXACTLY 6 IPC calls on mount — three summaries,
 *      one recent-transactions, one cached-insight read, and one
 *      recurring-upcoming read (Task 14 added the upcoming-recurring
 *      widget). No more, no less.
 *   2. All five sub-sections render: summary cards, quick actions, AI
 *      insight card, and the recent-transactions list. The upcoming-
 *      recurring widget hides itself when its list is empty (default
 *      mock state) — exercised separately in its own test file.
 *
 * We mock `@/lib/tauri` with the wrappers `useDashboardData` consumes,
 * plus the settings/categories stores so the leaf components don't try
 * to hit the network themselves.
 */

import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AiInsight,
  DaySummary,
  MonthSummary,
  Transaction,
  YearSummary,
} from "@/lib/db-types";

vi.mock("@/lib/tauri", () => ({
  tx: {
    summaryDay: vi.fn(),
    summaryMonth: vi.fn(),
    summaryYear: vi.fn(),
    recent: vi.fn(),
    get: vi.fn(),
  },
  insights: {
    getCached: vi.fn(),
    generate: vi.fn(),
  },
  recurring: {
    listActive: vi.fn(),
    upcoming: vi.fn(),
    create: vi.fn(),
    advance: vi.fn(),
  },
}));

vi.mock("@/stores/settings", () => ({
  useSettingsStore: (selector: (s: unknown) => unknown) =>
    selector({
      value: {
        ai: { enabled: false, provider: "off", lastInsightAt: null },
        ocr: { enabled: false, provider: "off" },
        ui: { theme: "system", lastFilter: null },
        privacy: { sendNotesToAi: false },
      },
    }),
}));

vi.mock("@/stores/categories", () => ({
  useCategoriesStore: (selector: (s: unknown) => unknown) =>
    selector({ items: [] }),
}));

import { insights, recurring, tx } from "@/lib/tauri";
import { useInsightsStore } from "@/stores/insights";
import { useRecurringStore } from "@/stores/recurring";
import { DashboardScreen } from "./DashboardScreen";

const day: DaySummary = {
  date: "2026-05-18",
  incomeCents: 0,
  expenseCents: 450,
  netCents: -450,
  count: 1,
};
const month: MonthSummary = {
  year: 2026,
  month: 5,
  incomeCents: 5000,
  expenseCents: 2000,
  netCents: 3000,
  count: 4,
  dailyBreakdown: [],
};
const year: YearSummary = {
  year: 2026,
  incomeCents: 60000,
  expenseCents: 24000,
  netCents: 36000,
  count: 50,
  monthlyBreakdown: [],
};
const recent: Transaction[] = [
  {
    id: "t1",
    userId: "u",
    kind: "expense",
    title: "Lunch",
    amountCents: 1200,
    currency: "EUR",
    date: "2026-05-18",
    categoryId: null,
    merchantOrSource: null,
    paymentMethod: null,
    notes: null,
    attachmentId: null,
    isRecurring: false,
    recurringScheduleId: null,
    createdAt: "2026-05-18T00:00:00Z",
    updatedAt: "2026-05-18T00:00:00Z",
  },
];
const cachedInsight: AiInsight | null = null;

const RESET_INSIGHTS = useInsightsStore.getState();
const RESET_RECURRING = useRecurringStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  useInsightsStore.setState(
    { ...RESET_INSIGHTS, cache: {}, loading: {}, errors: {} },
    true,
  );
  useRecurringStore.setState(
    {
      ...RESET_RECURRING,
      active: [],
      upcoming: [],
      upcomingWindowDays: 30,
      status: "idle",
      error: null,
    },
    true,
  );
  vi.setSystemTime(new Date("2026-05-18T12:00:00Z"));
});

describe("<DashboardScreen />", () => {
  it("issues exactly six IPC calls on mount and renders all four visible sections", async () => {
    vi.mocked(tx.summaryDay).mockResolvedValueOnce(day);
    vi.mocked(tx.summaryMonth).mockResolvedValueOnce(month);
    vi.mocked(tx.summaryYear).mockResolvedValueOnce(year);
    vi.mocked(tx.recent).mockResolvedValueOnce(recent);
    vi.mocked(insights.getCached).mockResolvedValueOnce(cachedInsight);
    vi.mocked(recurring.upcoming).mockResolvedValueOnce([]);

    render(
      <MemoryRouter>
        <DashboardScreen />
      </MemoryRouter>,
    );

    // Wait for the hook to settle.
    await waitFor(() => {
      expect(screen.getAllByTestId("summary-card").length).toBeGreaterThan(0);
    });

    // Exact call counts — five from the dashboard hook plus one for
    // the upcoming-recurring widget (which always loads its 7-day window
    // on mount, even when it ultimately hides itself).
    expect(tx.summaryDay).toHaveBeenCalledOnce();
    expect(tx.summaryMonth).toHaveBeenCalledOnce();
    expect(tx.summaryYear).toHaveBeenCalledOnce();
    expect(tx.recent).toHaveBeenCalledOnce();
    expect(tx.recent).toHaveBeenCalledWith(8);
    expect(insights.getCached).toHaveBeenCalledOnce();
    expect(recurring.upcoming).toHaveBeenCalledOnce();
    expect(recurring.upcoming).toHaveBeenCalledWith(7);

    const totalCalls =
      vi.mocked(tx.summaryDay).mock.calls.length +
      vi.mocked(tx.summaryMonth).mock.calls.length +
      vi.mocked(tx.summaryYear).mock.calls.length +
      vi.mocked(tx.recent).mock.calls.length +
      vi.mocked(insights.getCached).mock.calls.length +
      vi.mocked(recurring.upcoming).mock.calls.length;
    expect(totalCalls).toBe(6);

    // All four visible sections rendered. The upcoming-recurring widget
    // hides itself with an empty list, which is the default mock state.
    expect(screen.getByTestId("summary-cards")).toBeInTheDocument();
    expect(screen.getByTestId("quick-actions")).toBeInTheDocument();
    // No insight + AI off → the disabled-CTA variant.
    expect(screen.getByTestId("ai-insight-disabled")).toBeInTheDocument();
    expect(screen.getByTestId("recent-transactions")).toBeInTheDocument();
    expect(screen.queryByTestId("upcoming-recurring")).not.toBeInTheDocument();
  });
});
