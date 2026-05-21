/**
 * Tests for <TransactionDetail />. We mock the stores + the tauri layer.
 * The interesting cases here are recurring-related: when a transaction
 * is recurring + linked to a schedule, the detail view should render a
 * "Recurring schedule" card with the cadence label.
 */

import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Category, RecurringSchedule, Transaction } from "@/lib/db-types";

const removeMock = vi.fn();

let txInStore: Transaction | null = null;
vi.mock("@/stores/transactions", () => ({
  useTransactionsStore: (selector: (s: unknown) => unknown) =>
    selector({
      byId: txInStore ? { [txInStore.id]: txInStore } : {},
      remove: removeMock,
    }),
}));

let categoriesState: { items: Category[] } = { items: [] };
vi.mock("@/stores/categories", () => ({
  useCategoriesStore: (selector: (s: unknown) => unknown) =>
    selector(categoriesState),
}));

vi.mock("@/components/ui/Toast", () => ({
  useToast: () => ({
    show: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

const listActiveMock = vi.fn();
const txGetMock = vi.fn();
const attachmentGetMock = vi.fn();
vi.mock("@/lib/tauri", () => ({
  recurring: {
    listActive: () => listActiveMock(),
  },
  tx: {
    get: (...args: unknown[]) => txGetMock(...args),
  },
  attachments: {
    get: (...args: unknown[]) => attachmentGetMock(...args),
  },
}));

import { TransactionDetail } from "./TransactionDetail";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/transactions/:id" element={<TransactionDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  removeMock.mockReset();
  listActiveMock.mockReset();
  txGetMock.mockReset();
  attachmentGetMock.mockReset();
  categoriesState = { items: [] };
  txInStore = null;
});

describe("<TransactionDetail />", () => {
  it("renders the recurring-schedule card with the cadence label for a recurring transaction", async () => {
    const tx: Transaction = {
      id: "t-rec",
      userId: "u",
      kind: "expense",
      title: "Netflix",
      amountCents: 1599,
      currency: "EUR",
      date: "2026-05-19",
      categoryId: null,
      merchantOrSource: null,
      paymentMethod: null,
      notes: null,
      attachmentId: null,
      isRecurring: true,
      recurringScheduleId: "sched-1",
      createdAt: "2026-05-19T00:00:00Z",
      updatedAt: "2026-05-19T00:00:00Z",
    };
    txInStore = tx;
    const schedule: RecurringSchedule = {
      id: "sched-1",
      userId: "u",
      transactionTemplateId: tx.id,
      frequency: "monthly",
      interval: 1,
      startDate: "2026-05-19",
      endDate: null,
      nextDueDate: "2026-06-19",
      createdAt: "2026-05-19T00:00:00Z",
    };
    listActiveMock.mockResolvedValueOnce([schedule]);

    renderAt("/transactions/t-rec");

    await waitFor(() =>
      expect(screen.getByTestId("recurring-schedule-card")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("recurring-schedule-cadence")).toHaveTextContent(
      /monthly/i,
    );
  });

  it("does not render the recurring-schedule card when the transaction isn't recurring", () => {
    const tx: Transaction = {
      id: "t-one",
      userId: "u",
      kind: "expense",
      title: "Coffee",
      amountCents: 300,
      currency: "EUR",
      date: "2026-05-19",
      categoryId: null,
      merchantOrSource: null,
      paymentMethod: null,
      notes: null,
      attachmentId: null,
      isRecurring: false,
      recurringScheduleId: null,
      createdAt: "2026-05-19T00:00:00Z",
      updatedAt: "2026-05-19T00:00:00Z",
    };
    txInStore = tx;

    renderAt("/transactions/t-one");

    expect(screen.queryByTestId("recurring-schedule-card")).not.toBeInTheDocument();
  });

  it("renders Daily cadence label when the schedule uses daily frequency", async () => {
    const tx: Transaction = {
      id: "t-d",
      userId: "u",
      kind: "expense",
      title: "Lunch",
      amountCents: 1000,
      currency: "EUR",
      date: "2026-05-19",
      categoryId: null,
      merchantOrSource: null,
      paymentMethod: null,
      notes: null,
      attachmentId: null,
      isRecurring: true,
      recurringScheduleId: "sched-d",
      createdAt: "2026-05-19T00:00:00Z",
      updatedAt: "2026-05-19T00:00:00Z",
    };
    txInStore = tx;
    listActiveMock.mockResolvedValueOnce([
      {
        id: "sched-d",
        userId: "u",
        transactionTemplateId: tx.id,
        frequency: "daily",
        interval: 1,
        startDate: "2026-05-19",
        endDate: null,
        nextDueDate: "2026-05-20",
        createdAt: "2026-05-19T00:00:00Z",
      } satisfies RecurringSchedule,
    ]);

    renderAt("/transactions/t-d");

    await waitFor(() =>
      expect(screen.getByTestId("recurring-schedule-cadence")).toHaveTextContent(
        /daily/i,
      ),
    );
  });
});
