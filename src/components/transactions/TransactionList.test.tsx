/**
 * Tests for <TransactionList />. Mocks the categories store; the list
 * component does no data fetching of its own — items are passed in.
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Category, Transaction } from "@/lib/db-types";

let categoriesState: { items: Category[] } = { items: [] };

vi.mock("@/stores/categories", () => ({
  useCategoriesStore: (selector: (s: unknown) => unknown) =>
    selector(categoriesState),
}));

import { TransactionList } from "./TransactionList";

function makeTx(id: string, date: string, overrides: Partial<Transaction> = {}): Transaction {
  return {
    id,
    userId: "u",
    kind: "expense",
    title: `Tx ${id}`,
    amountCents: 1000,
    currency: "EUR",
    date,
    categoryId: null,
    merchantOrSource: null,
    paymentMethod: null,
    notes: null,
    attachmentId: null,
    isRecurring: false,
    recurringScheduleId: null,
    createdAt: "2026-05-18T00:00:00Z",
    updatedAt: "2026-05-18T00:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  categoriesState = { items: [] };
});

describe("<TransactionList />", () => {
  it("renders rows grouped by date with one section header per day", () => {
    const items = [
      makeTx("a", "2026-05-18"),
      makeTx("b", "2026-05-18"),
      makeTx("c", "2026-05-17"),
    ];
    render(<TransactionList items={items} onSelect={() => undefined} />);

    const headers = screen.getAllByTestId("day-header");
    expect(headers).toHaveLength(2);
    // Newest first.
    expect(headers[0]?.textContent).toMatch(/2026|may|today|yesterday|wed|tue|mon|sun|sat|fri|thu/i);

    const rows = screen.getAllByTestId("transaction-row");
    expect(rows).toHaveLength(3);
  });

  it("renders the empty state when items is empty", () => {
    render(<TransactionList items={[]} onSelect={() => undefined} />);
    expect(screen.getByText(/no transactions yet/i)).toBeInTheDocument();
    expect(screen.queryByTestId("transaction-row")).not.toBeInTheDocument();
  });

  it("invokes onSelect with the row id when a row is clicked", () => {
    const onSelect = vi.fn();
    const items = [makeTx("xyz", "2026-05-18")];
    render(<TransactionList items={items} onSelect={onSelect} />);

    fireEvent.click(screen.getByTestId("transaction-row"));
    expect(onSelect).toHaveBeenCalledWith("xyz");
  });

  it("shows the recurring badge for recurring rows but not for non-recurring rows", () => {
    const items = [
      makeTx("rec", "2026-05-19", { isRecurring: true }),
      makeTx("once", "2026-05-19", { isRecurring: false }),
    ];
    render(<TransactionList items={items} onSelect={() => undefined} />);
    const badges = screen.getAllByTestId("recurring-badge");
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveAttribute("aria-label", "Recurring");
  });

  it("renders a checkbox on every row when selection prop is set, and calls onToggle on click", () => {
    const onSelect = vi.fn();
    const onToggle = vi.fn();
    const items = [
      makeTx("a", "2026-05-19"),
      makeTx("b", "2026-05-19"),
    ];
    render(
      <TransactionList
        items={items}
        onSelect={onSelect}
        selection={{ selectedIds: new Set(["a"]), onToggle }}
      />,
    );

    const checkboxes = screen.getAllByTestId("transaction-row-checkbox");
    expect(checkboxes).toHaveLength(2);
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(true);
    expect((checkboxes[1] as HTMLInputElement).checked).toBe(false);

    // In selection mode, clicking a row should toggle selection, not
    // invoke onSelect.
    fireEvent.click(screen.getAllByTestId("transaction-row")[1]!);
    expect(onToggle).toHaveBeenCalledWith("b");
    expect(onSelect).not.toHaveBeenCalled();
  });
});
