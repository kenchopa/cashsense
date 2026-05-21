/**
 * Tests for <TransactionForm />. The store & tauri layers are mocked —
 * we only care about the form's local behaviour:
 *   - empty title disables submit
 *   - non-numeric amount surfaces an inline error and disables submit
 *   - amount = 0 disables submit
 *   - a successful create calls the store with INTEGER cents
 *   - the category dropdown filters by the form's kind
 *   - the recurring picker is shown when `isRecurring` prop is true
 *     (create mode only) and never shown in edit mode
 */

import type { ComponentProps } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Category, Transaction } from "@/lib/db-types";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readFile: vi.fn(),
}));

const {
  addMock,
  updateMock,
  createRecurringMock,
} = vi.hoisted(() => ({
  addMock: vi.fn(),
  updateMock: vi.fn(),
  createRecurringMock: vi.fn(),
}));

vi.mock("@/stores/transactions", () => ({
  useTransactionsStore: (selector: (s: unknown) => unknown) =>
    selector({
      add: addMock,
      update: updateMock,
    }),
}));

vi.mock("@/stores/recurring", () => ({
  useRecurringStore: (selector: (s: unknown) => unknown) =>
    selector({
      create: createRecurringMock,
    }),
}));

vi.mock("@/lib/tauri", () => ({
  attachments: {
    readPickedFile: vi.fn(),
    save: vi.fn(),
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();

const loadCategoriesMock = vi.fn();
let categoriesState: { items: Category[]; load: typeof loadCategoriesMock } = {
  items: [],
  load: loadCategoriesMock,
};

vi.mock("@/stores/categories", () => ({
  useCategoriesStore: (selector: (s: unknown) => unknown) =>
    selector(categoriesState),
}));

vi.mock("@/stores/settings", () => ({
  useSettingsStore: (selector: (s: unknown) => unknown) =>
    selector({ value: { ui: {} } }),
}));

vi.mock("@/components/ui/Toast", () => ({
  useToast: () => ({
    show: vi.fn(),
    success: toastSuccess,
    error: toastError,
    dismiss: vi.fn(),
  }),
}));

import { TransactionForm } from "./TransactionForm";

const incomeCategory: Category = {
  id: "cat-income",
  userId: "u",
  name: "Salary",
  kind: "income",
  isDefault: false,
  icon: null,
  color: null,
  createdAt: "2026-05-18T00:00:00Z",
};

const expenseCategory: Category = {
  id: "cat-expense",
  userId: "u",
  name: "Groceries",
  kind: "expense",
  isDefault: false,
  icon: null,
  color: null,
  createdAt: "2026-05-18T00:00:00Z",
};

const bothCategory: Category = {
  id: "cat-both",
  userId: "u",
  name: "Refunds",
  kind: "both",
  isDefault: false,
  icon: null,
  color: null,
  createdAt: "2026-05-18T00:00:00Z",
};

beforeEach(() => {
  addMock.mockReset();
  updateMock.mockReset();
  createRecurringMock.mockReset();
  loadCategoriesMock.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
  categoriesState = {
    items: [incomeCategory, expenseCategory, bothCategory],
    load: loadCategoriesMock,
  };
});

function renderForm(
  overrides: Partial<ComponentProps<typeof TransactionForm>> = {},
) {
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  const utils = render(
    <TransactionForm
      kind={overrides.kind ?? "expense"}
      isRecurring={overrides.isRecurring}
      onSaved={onSaved}
      onCancel={onCancel}
      initial={overrides.initial}
    />,
  );
  return { ...utils, onSaved, onCancel };
}

describe("<TransactionForm />", () => {
  it("disables submit when the title is empty", () => {
    renderForm();
    const submit = screen.getByRole("button", { name: /save expense/i });
    expect(submit).toBeDisabled();
  });

  it("disables submit and surfaces an inline error for non-numeric amount", () => {
    renderForm();
    fireEvent.change(screen.getByLabelText(/title/i), {
      target: { value: "Coffee" },
    });
    fireEvent.change(screen.getByLabelText(/amount/i), {
      target: { value: "abc" },
    });
    expect(
      screen.getByText(/enter a valid amount/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /save expense/i }),
    ).toBeDisabled();
  });

  it("disables submit when amount is zero", () => {
    renderForm();
    fireEvent.change(screen.getByLabelText(/title/i), {
      target: { value: "Coffee" },
    });
    fireEvent.change(screen.getByLabelText(/amount/i), {
      target: { value: "0" },
    });
    expect(
      screen.getByRole("button", { name: /save expense/i }),
    ).toBeDisabled();
    expect(
      screen.getByText(/greater than zero/i),
    ).toBeInTheDocument();
  });

  it("submits with INTEGER cents (not decimals)", async () => {
    const created: Transaction = {
      id: "t-1",
      userId: "u",
      kind: "expense",
      title: "Lunch",
      amountCents: 1234,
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
    };
    addMock.mockResolvedValueOnce(created);

    const { onSaved } = renderForm();
    fireEvent.change(screen.getByLabelText(/title/i), {
      target: { value: "Lunch" },
    });
    fireEvent.change(screen.getByLabelText(/amount/i), {
      target: { value: "12.34" },
    });
    fireEvent.change(screen.getByLabelText(/date/i), {
      target: { value: "2026-05-18" },
    });

    fireEvent.submit(screen.getByTestId("transaction-form"));

    await waitFor(() => expect(addMock).toHaveBeenCalledTimes(1));
    const arg = addMock.mock.calls[0]?.[0];
    expect(arg).toMatchObject({
      kind: "expense",
      title: "Lunch",
      amountCents: 1234,
      currency: "EUR",
      date: "2026-05-18",
      isRecurring: false,
    });
    expect(typeof arg.amountCents).toBe("number");
    expect(Number.isInteger(arg.amountCents)).toBe(true);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(created));
  });

  it("filters category options by kind — income form omits expense-only categories", () => {
    renderForm({ kind: "income" });
    const select = screen.getByLabelText(/category/i);
    const options = within(select as HTMLSelectElement).getAllByRole("option");
    const names = options.map((o) => o.textContent?.trim());
    expect(names).toContain("Salary");
    expect(names).toContain("Refunds");
    expect(names).not.toContain("Groceries");
  });

  it("filters category options by kind — expense form omits income-only categories", () => {
    renderForm({ kind: "expense" });
    const select = screen.getByLabelText(/category/i);
    const options = within(select as HTMLSelectElement).getAllByRole("option");
    const names = options.map((o) => o.textContent?.trim());
    expect(names).toContain("Groceries");
    expect(names).toContain("Refunds");
    expect(names).not.toContain("Salary");
  });

  it("does not render the recurring checkbox anywhere (the choice is made before the form)", () => {
    renderForm();
    expect(screen.queryByLabelText(/mark as recurring/i)).not.toBeInTheDocument();
  });

  it("does not show the schedule picker when isRecurring prop is false", () => {
    renderForm({ isRecurring: false });
    expect(screen.queryByTestId("recurring-fields")).not.toBeInTheDocument();
  });

  it("shows the schedule picker when isRecurring prop is true (create mode)", () => {
    renderForm({ isRecurring: true });
    expect(screen.getByTestId("recurring-fields")).toBeInTheDocument();
  });

  it("chains recurring.create after a successful add when isRecurring is true", async () => {
    const created: Transaction = {
      id: "t-2",
      userId: "u",
      kind: "expense",
      title: "Netflix",
      amountCents: 1599,
      currency: "EUR",
      date: "2026-05-18",
      categoryId: null,
      merchantOrSource: null,
      paymentMethod: null,
      notes: null,
      attachmentId: null,
      isRecurring: true,
      recurringScheduleId: null,
      createdAt: "2026-05-18T00:00:00Z",
      updatedAt: "2026-05-18T00:00:00Z",
    };
    addMock.mockResolvedValueOnce(created);
    createRecurringMock.mockResolvedValueOnce({
      id: "sched-1",
      transactionTemplateId: created.id,
    });

    const { onSaved } = renderForm({ isRecurring: true });
    fireEvent.change(screen.getByLabelText(/title/i), {
      target: { value: "Netflix" },
    });
    fireEvent.change(screen.getByLabelText(/amount/i), {
      target: { value: "15.99" },
    });
    fireEvent.change(screen.getByLabelText(/date/i), {
      target: { value: "2026-05-18" },
    });

    fireEvent.submit(screen.getByTestId("transaction-form"));

    await waitFor(() => expect(addMock).toHaveBeenCalledTimes(1));
    expect(addMock.mock.calls[0]?.[0]).toMatchObject({
      isRecurring: true,
    });

    await waitFor(() => expect(createRecurringMock).toHaveBeenCalledTimes(1));
    const recurringArg = createRecurringMock.mock.calls[0]?.[0];
    expect(recurringArg).toMatchObject({
      transactionTemplateId: created.id,
      // Default frequency = monthly, interval coerced to >=1 integer.
      frequency: "monthly",
      interval: 1,
      startDate: "2026-05-18",
      endDate: null,
    });
    expect(typeof recurringArg.nextDueDate).toBe("string");

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(created));
  });

  it("offers five frequency options including Daily, and submits with frequency: daily when picked", async () => {
    const created: Transaction = {
      id: "t-daily",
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
      isRecurring: true,
      recurringScheduleId: null,
      createdAt: "2026-05-19T00:00:00Z",
      updatedAt: "2026-05-19T00:00:00Z",
    };
    addMock.mockResolvedValueOnce(created);
    createRecurringMock.mockResolvedValueOnce({
      id: "sched-d",
      transactionTemplateId: created.id,
    });

    renderForm({ isRecurring: true });
    fireEvent.change(screen.getByLabelText(/title/i), {
      target: { value: "Coffee" },
    });
    fireEvent.change(screen.getByLabelText(/amount/i), {
      target: { value: "3.00" },
    });
    fireEvent.change(screen.getByLabelText(/date/i), {
      target: { value: "2026-05-19" },
    });

    const select = screen.getByTestId("recurring-frequency") as HTMLSelectElement;
    const optionValues = within(select).getAllByRole("option").map(
      (o) => (o as HTMLOptionElement).value,
    );
    expect(optionValues).toEqual(["daily", "weekly", "monthly", "yearly", "custom"]);

    fireEvent.change(select, { target: { value: "daily" } });
    fireEvent.submit(screen.getByTestId("transaction-form"));

    await waitFor(() => expect(createRecurringMock).toHaveBeenCalledTimes(1));
    const recurringArg = createRecurringMock.mock.calls[0]?.[0];
    expect(recurringArg).toMatchObject({
      frequency: "daily",
      interval: 1,
      startDate: "2026-05-19",
    });
  });

  it("renders a preview hint with a sensible count when the recurring picker is on (create mode)", () => {
    renderForm({ isRecurring: true });
    fireEvent.change(screen.getByLabelText(/title/i), {
      target: { value: "Rent" },
    });
    fireEvent.change(screen.getByLabelText(/amount/i), {
      target: { value: "1000" },
    });
    fireEvent.change(screen.getByLabelText(/date/i), {
      target: { value: "2026-05-19" },
    });

    const hint = screen.getByTestId("recurring-preview-hint");
    // Default frequency is "monthly", interval 1 → 24 entries.
    expect(hint).toHaveTextContent(/24 monthly entries/i);
    expect(hint).toHaveTextContent(/2028/i);
  });

  it("edit mode never renders recurring controls, even for an already-recurring transaction", () => {
    const existing: Transaction = {
      id: "t-edit",
      userId: "u",
      kind: "expense",
      title: "Gym",
      amountCents: 2500,
      currency: "EUR",
      date: "2026-05-01",
      categoryId: null,
      merchantOrSource: null,
      paymentMethod: null,
      notes: null,
      attachmentId: null,
      isRecurring: true,
      recurringScheduleId: "sched-existing",
      createdAt: "2026-05-01T00:00:00Z",
      updatedAt: "2026-05-01T00:00:00Z",
    };
    // `isRecurring` prop ignored in edit mode — even with it true the
    // picker stays hidden.
    renderForm({ initial: existing, isRecurring: true });
    expect(screen.queryByTestId("recurring-fields")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/mark as recurring/i)).not.toBeInTheDocument();
  });

  it("edit mode patches metadata only — does not touch the schedule store", async () => {
    const existing: Transaction = {
      id: "t-edit-meta",
      userId: "u",
      kind: "expense",
      title: "Subscription",
      amountCents: 999,
      currency: "EUR",
      date: "2026-05-19",
      categoryId: null,
      merchantOrSource: null,
      paymentMethod: null,
      notes: null,
      attachmentId: null,
      isRecurring: true,
      recurringScheduleId: "sched-existing",
      createdAt: "2026-05-19T00:00:00Z",
      updatedAt: "2026-05-19T00:00:00Z",
    };
    const updated: Transaction = { ...existing, title: "Subscription PLUS" };
    updateMock.mockResolvedValueOnce(updated);

    const { onSaved } = renderForm({ initial: existing });
    fireEvent.change(screen.getByLabelText(/title/i), {
      target: { value: "Subscription PLUS" },
    });
    fireEvent.submit(screen.getByTestId("transaction-form"));

    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    const [id, patch] = updateMock.mock.calls[0] ?? [];
    expect(id).toBe(existing.id);
    expect(patch).not.toHaveProperty("isRecurring");
    expect(patch).not.toHaveProperty("recurringScheduleId");
    expect(createRecurringMock).not.toHaveBeenCalled();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(updated));
  });

  it("surfaces a warning toast when recurring.create rejects but transaction succeeded", async () => {
    const created: Transaction = {
      id: "t-3",
      userId: "u",
      kind: "expense",
      title: "Gym",
      amountCents: 2500,
      currency: "EUR",
      date: "2026-05-18",
      categoryId: null,
      merchantOrSource: null,
      paymentMethod: null,
      notes: null,
      attachmentId: null,
      isRecurring: true,
      recurringScheduleId: null,
      createdAt: "2026-05-18T00:00:00Z",
      updatedAt: "2026-05-18T00:00:00Z",
    };
    addMock.mockResolvedValueOnce(created);
    createRecurringMock.mockRejectedValueOnce(new Error("schedule write failed"));

    const { onSaved } = renderForm({ isRecurring: true });
    fireEvent.change(screen.getByLabelText(/title/i), {
      target: { value: "Gym" },
    });
    fireEvent.change(screen.getByLabelText(/amount/i), {
      target: { value: "25.00" },
    });
    fireEvent.submit(screen.getByTestId("transaction-form"));

    await waitFor(() => expect(createRecurringMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        expect.stringMatching(/recurring schedule was not created/i),
      ),
    );
    expect(onSaved).toHaveBeenCalledWith(created);
  });
});
