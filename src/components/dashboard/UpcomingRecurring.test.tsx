/**
 * Tests for <UpcomingRecurring />. Covers the three cases the dashboard
 * cares about:
 *   1. Hides itself when the upcoming list is empty (no DOM at all).
 *   2. Calls `recurring.upcoming(7)` on mount.
 *   3. Caps visible rows at 4 and shows "+ N more" → /settings when
 *      the list is longer.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  RecurringSchedule,
  Transaction,
  UpcomingRecurring as UpcomingRecurringRow,
} from "@/lib/db-types";

const navigate = vi.fn();
vi.mock("react-router-dom", () => ({
  useNavigate: () => navigate,
}));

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

import { recurring, tx } from "@/lib/tauri";
import { useRecurringStore } from "@/stores/recurring";
import { UpcomingRecurring } from "./UpcomingRecurring";

function makeSchedule(id: string): RecurringSchedule {
  return {
    id,
    userId: "u",
    transactionTemplateId: `tmpl-${id}`,
    frequency: "monthly",
    interval: 1,
    startDate: "2026-05-01",
    endDate: null,
    nextDueDate: "2026-05-20",
    createdAt: "2026-05-01T00:00:00Z",
  };
}

function makeRow(id: string, nextDueDate: string, amountCents = 1500): UpcomingRecurringRow {
  return {
    schedule: makeSchedule(id),
    nextDueDate,
    projectedAmountCents: amountCents,
  };
}

function makeTemplate(id: string, title: string): Transaction {
  return {
    id,
    userId: "u",
    kind: "expense",
    title,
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
  };
}

const RESET = useRecurringStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  navigate.mockReset();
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

describe("<UpcomingRecurring />", () => {
  it("loads upcoming(7) on mount", async () => {
    vi.mocked(recurring.upcoming).mockResolvedValueOnce([]);

    render(<UpcomingRecurring />);

    await waitFor(() => {
      expect(recurring.upcoming).toHaveBeenCalledOnce();
    });
    expect(recurring.upcoming).toHaveBeenCalledWith(7);
  });

  it("renders nothing when the list is empty", async () => {
    vi.mocked(recurring.upcoming).mockResolvedValueOnce([]);

    const { container } = render(<UpcomingRecurring />);

    await waitFor(() => {
      expect(recurring.upcoming).toHaveBeenCalledOnce();
    });
    expect(screen.queryByTestId("upcoming-recurring")).not.toBeInTheDocument();
    // Truly empty render — no markup at all.
    expect(container.firstChild).toBeNull();
  });

  it("caps visible rows at 4 and shows a '+N more' link to /settings", async () => {
    const rows: UpcomingRecurringRow[] = [
      makeRow("s1", "2026-05-18"),
      makeRow("s2", "2026-05-19"),
      makeRow("s3", "2026-05-20"),
      makeRow("s4", "2026-05-21"),
      makeRow("s5", "2026-05-22"),
      makeRow("s6", "2026-05-23"),
    ];
    // Seed the store so the cap is visible synchronously.
    useRecurringStore.setState({ upcoming: rows });
    vi.mocked(recurring.upcoming).mockResolvedValueOnce(rows);
    vi.mocked(tx.get).mockImplementation(async (id: string) =>
      makeTemplate(id, `Title ${id.replace("tmpl-", "")}`),
    );

    render(<UpcomingRecurring />);

    expect(screen.getByTestId("upcoming-recurring")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Title s1")).toBeInTheDocument();
    });

    // Exactly 4 rows visible — the rest collapse behind "+N more".
    expect(screen.getByText("Title s1")).toBeInTheDocument();
    expect(screen.getByText("Title s2")).toBeInTheDocument();
    expect(screen.getByText("Title s3")).toBeInTheDocument();
    expect(screen.getByText("Title s4")).toBeInTheDocument();
    expect(screen.queryByText("Title s5")).not.toBeInTheDocument();
    expect(screen.queryByText("Title s6")).not.toBeInTheDocument();

    const more = screen.getByTestId("upcoming-recurring-more");
    expect(more).toHaveTextContent("+ 2 more");

    fireEvent.click(more);
    expect(navigate).toHaveBeenCalledWith("/settings");
  });
});
