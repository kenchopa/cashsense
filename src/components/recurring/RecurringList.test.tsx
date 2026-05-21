/**
 * Tests for <RecurringList /> and its colocated `nextOccurrenceAfter`
 * helper.
 *
 * Covered:
 *   1. Renders rows from `useRecurringStore.active`, grouped by frequency.
 *   2. Clicking a row opens the sheet and clicking "Skip this occurrence"
 *      calls `useRecurringStore.advance(id, computedNext)`.
 *   3. The pure helper handles weekly / monthly / yearly / custom cadence,
 *      including month-end day clamping and Feb 29 → Feb 28 yearly
 *      rollover (mirrors `repo::schedules::expand`).
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RecurringSchedule, Transaction } from "@/lib/db-types";

vi.mock("@/lib/tauri", () => ({
  tx: {
    get: vi.fn(),
  },
  recurring: {
    listActive: vi.fn(),
    upcoming: vi.fn(),
    create: vi.fn(),
    advance: vi.fn(),
  },
}));

// Toast is invoked on success; stub it so the test stays focused.
vi.mock("@/components/ui/Toast", () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

import { recurring, tx } from "@/lib/tauri";
import { useRecurringStore } from "@/stores/recurring";
import { RecurringList, nextOccurrenceAfter } from "./RecurringList";

function makeSchedule(
  id: string,
  overrides: Partial<RecurringSchedule> = {},
): RecurringSchedule {
  return {
    id,
    userId: "u",
    transactionTemplateId: `tmpl-${id}`,
    frequency: "monthly",
    interval: 1,
    startDate: "2026-05-01",
    endDate: null,
    nextDueDate: "2026-06-01",
    createdAt: "2026-05-01T00:00:00Z",
    ...overrides,
  };
}

function makeTemplate(
  id: string,
  overrides: Partial<Transaction> = {},
): Transaction {
  return {
    id,
    userId: "u",
    kind: "expense",
    title: `Template ${id}`,
    amountCents: 1500,
    currency: "EUR",
    date: "2026-05-01",
    categoryId: null,
    merchantOrSource: null,
    paymentMethod: null,
    notes: null,
    attachmentId: null,
    isRecurring: false,
    recurringScheduleId: null,
    createdAt: "2026-05-01T00:00:00Z",
    updatedAt: "2026-05-01T00:00:00Z",
    ...overrides,
  };
}

const RESET = useRecurringStore.getState();

// Native <dialog> is not implemented in jsdom — stub the imperative
// methods that <Sheet /> calls so it doesn't throw.
beforeEach(() => {
  if (
    typeof HTMLDialogElement !== "undefined" &&
    !HTMLDialogElement.prototype.showModal
  ) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
  vi.resetAllMocks();
  useRecurringStore.setState(
    {
      ...RESET,
      active: [],
      upcoming: [],
      upcomingWindowDays: 30,
      status: "idle",
      error: null,
    },
    true,
  );
});

describe("nextOccurrenceAfter", () => {
  it("weekly: adds interval * 7 days", () => {
    expect(
      nextOccurrenceAfter(
        { frequency: "weekly", interval: 1 },
        "2026-05-18",
      ),
    ).toBe("2026-05-25");
    expect(
      nextOccurrenceAfter(
        { frequency: "weekly", interval: 2 },
        "2026-05-18",
      ),
    ).toBe("2026-06-01");
  });

  it("monthly: clamps to last day of target month (Jan 31 + 1 month → Feb 28)", () => {
    expect(
      nextOccurrenceAfter(
        { frequency: "monthly", interval: 1 },
        "2026-01-31",
      ),
    ).toBe("2026-02-28");
    expect(
      nextOccurrenceAfter(
        { frequency: "monthly", interval: 1 },
        "2026-05-15",
      ),
    ).toBe("2026-06-15");
  });

  it("yearly: clamps Feb 29 on non-leap years", () => {
    // 2024-02-29 + 1 year (interval 1) → 2025-02-28
    expect(
      nextOccurrenceAfter(
        { frequency: "yearly", interval: 1 },
        "2024-02-29",
      ),
    ).toBe("2025-02-28");
    expect(
      nextOccurrenceAfter(
        { frequency: "yearly", interval: 2 },
        "2026-05-18",
      ),
    ).toBe("2028-05-18");
  });

  it("custom: adds interval days", () => {
    expect(
      nextOccurrenceAfter(
        { frequency: "custom", interval: 10 },
        "2026-05-18",
      ),
    ).toBe("2026-05-28");
  });

  it("treats interval <= 0 as 1", () => {
    expect(
      nextOccurrenceAfter(
        { frequency: "weekly", interval: 0 },
        "2026-05-18",
      ),
    ).toBe("2026-05-25");
  });
});

describe("<RecurringList />", () => {
  it("renders rows grouped by frequency with template title + amount", async () => {
    const monthly = makeSchedule("s1", {
      frequency: "monthly",
      interval: 1,
      nextDueDate: "2026-06-01",
    });
    const weekly = makeSchedule("s2", {
      frequency: "weekly",
      interval: 2,
      nextDueDate: "2026-05-25",
    });
    useRecurringStore.setState({
      active: [monthly, weekly],
      status: "ready",
    });

    vi.mocked(tx.get).mockImplementation(async (id: string) => {
      if (id === "tmpl-s1") return makeTemplate("tmpl-s1", { title: "Rent", amountCents: 90000 });
      if (id === "tmpl-s2") return makeTemplate("tmpl-s2", { title: "Gym", amountCents: 2500 });
      throw new Error(`unexpected id ${id}`);
    });

    render(<RecurringList />);

    // Group headers
    expect(screen.getByTestId("recurring-group-monthly")).toBeInTheDocument();
    expect(screen.getByTestId("recurring-group-weekly")).toBeInTheDocument();

    // Rows render with template title once tx.get resolves.
    await waitFor(() => {
      expect(screen.getByText("Rent")).toBeInTheDocument();
      expect(screen.getByText("Gym")).toBeInTheDocument();
    });

    // Cadence labels.
    expect(screen.getByText(/Every month/)).toBeInTheDocument();
    expect(screen.getByText(/Every 2 weeks/)).toBeInTheDocument();
  });

  it("skip flow calls advance(id, nextOccurrenceAfter(...))", async () => {
    const schedule = makeSchedule("s1", {
      frequency: "monthly",
      interval: 1,
      nextDueDate: "2026-06-01",
    });
    useRecurringStore.setState({
      active: [schedule],
      status: "ready",
    });

    vi.mocked(tx.get).mockResolvedValue(makeTemplate("tmpl-s1", { title: "Rent" }));
    vi.mocked(recurring.advance).mockResolvedValueOnce(undefined);
    // `advance` triggers `loadActive` + `loadUpcoming` refetches.
    vi.mocked(recurring.listActive).mockResolvedValueOnce([schedule]);
    vi.mocked(recurring.upcoming).mockResolvedValueOnce([]);

    render(<RecurringList />);

    // Open the sheet for the row.
    fireEvent.click(screen.getByTestId("recurring-row-s1"));

    expect(screen.getByTestId("schedule-details")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("skip-occurrence"));

    await waitFor(() => {
      expect(recurring.advance).toHaveBeenCalledTimes(1);
    });
    // 2026-06-01 + 1 month → 2026-07-01.
    expect(recurring.advance).toHaveBeenCalledWith("s1", "2026-07-01");
  });
});
