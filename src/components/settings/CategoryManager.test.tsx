/**
 * Tests for <CategoryManager />.
 *
 * Mocking strategy
 * ----------------
 * The categories store and transactions store are mocked module-level so
 * the component sees stable selectors. The `@/lib/tauri` layer is also
 * stubbed since the delete-flow's reassign path would otherwise reach
 * into `invoke`. We never call `invoke` from this component directly —
 * the mocks cover the store paths and the `tx.search` lookup the delete
 * sheet makes.
 *
 * NOTE: spec asked for `@testing-library/user-event` but that dependency
 * isn't installed and the task forbids adding new top-level deps. We
 * use `fireEvent`, matching the pattern used by the existing tests in
 * `transactions/`.
 */

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Category, Transaction } from "@/lib/db-types";

// ----- Store mocks -----

const addMock = vi.fn();
const updateMock = vi.fn();
const removeMock = vi.fn();
const reassignAndRemoveMock = vi.fn();
const loadCategoriesMock = vi.fn();

let categoriesState: {
  items: Category[];
  status: "idle" | "loading" | "ready" | "error";
  add: typeof addMock;
  update: typeof updateMock;
  remove: typeof removeMock;
  reassignAndRemove: typeof reassignAndRemoveMock;
  load: typeof loadCategoriesMock;
};

vi.mock("@/stores/categories", () => ({
  useCategoriesStore: Object.assign(
    (selector: (s: unknown) => unknown) => selector(categoriesState),
    {
      getState: () => categoriesState,
    },
  ),
}));

const searchMock = vi.fn();
const invalidateMock = vi.fn();

const transactionsState = {
  search: searchMock,
  invalidate: invalidateMock,
};

vi.mock("@/stores/transactions", () => ({
  useTransactionsStore: Object.assign(
    (selector: (s: unknown) => unknown) => selector(transactionsState),
    {
      getState: () => transactionsState,
    },
  ),
}));

vi.mock("@/lib/tauri", () => ({
  tx: {
    search: searchMock,
  },
  categories: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    reassignAndDelete: vi.fn(),
  },
}));

const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();

vi.mock("@/components/ui/Toast", () => ({
  useToast: () => ({
    show: vi.fn(),
    success: toastSuccessMock,
    error: toastErrorMock,
    dismiss: vi.fn(),
  }),
}));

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
});

import { CategoryManager } from "./CategoryManager";

// ----- Fixtures -----

const groceriesDefault: Category = {
  id: "cat-default-groceries",
  userId: "u",
  name: "Groceries",
  kind: "expense",
  isDefault: true,
  icon: null,
  color: null,
  createdAt: "2026-05-18T00:00:00Z",
};

const salaryDefault: Category = {
  id: "cat-default-salary",
  userId: "u",
  name: "Salary",
  kind: "income",
  isDefault: true,
  icon: null,
  color: null,
  createdAt: "2026-05-18T00:00:00Z",
};

const coffeeCustom: Category = {
  id: "cat-custom-coffee",
  userId: "u",
  name: "Coffee",
  kind: "expense",
  isDefault: false,
  icon: null,
  color: null,
  createdAt: "2026-05-18T00:00:00Z",
};

const sideHustleCustom: Category = {
  id: "cat-custom-side",
  userId: "u",
  name: "Side hustle",
  kind: "expense",
  isDefault: false,
  icon: null,
  color: null,
  createdAt: "2026-05-18T00:00:00Z",
};

function makeTx(id: string, categoryId: string): Transaction {
  return {
    id,
    userId: "u",
    kind: "expense",
    title: `Tx ${id}`,
    amountCents: 500,
    currency: "EUR",
    date: "2026-05-18",
    categoryId,
    merchantOrSource: null,
    paymentMethod: null,
    notes: null,
    attachmentId: null,
    isRecurring: false,
    recurringScheduleId: null,
    createdAt: "2026-05-18T00:00:00Z",
    updatedAt: "2026-05-18T00:00:00Z",
  };
}

beforeEach(() => {
  addMock.mockReset();
  updateMock.mockReset();
  removeMock.mockReset();
  reassignAndRemoveMock.mockReset();
  loadCategoriesMock.mockReset();
  searchMock.mockReset();
  invalidateMock.mockReset();
  toastSuccessMock.mockReset();
  toastErrorMock.mockReset();

  categoriesState = {
    items: [groceriesDefault, salaryDefault, coffeeCustom, sideHustleCustom],
    status: "ready",
    add: addMock,
    update: updateMock,
    remove: removeMock,
    reassignAndRemove: reassignAndRemoveMock,
    load: loadCategoriesMock,
  };
});

describe("<CategoryManager />", () => {
  it("renders default and custom rows; default rows have no Delete action", async () => {
    render(<CategoryManager />);

    // Default rows show the default badge.
    const groceriesRow = await screen.findByTestId(
      `category-row-${groceriesDefault.id}`,
    );
    expect(within(groceriesRow).getByText("Groceries")).toBeInTheDocument();
    expect(within(groceriesRow).getByTestId("default-badge")).toBeInTheDocument();

    // Open the kebab on a default row — only Edit, no Delete.
    fireEvent.click(
      screen.getByTestId(`category-menu-${groceriesDefault.id}`),
    );
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByTestId("menu-delete")).not.toBeInTheDocument();

    // Close menu by clicking the dialog's close button.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Custom row has the Delete action.
    fireEvent.click(screen.getByTestId(`category-menu-${coffeeCustom.id}`));
    expect(screen.getByTestId("menu-delete")).toBeInTheDocument();
  });

  it("add flow: typing a name + submit calls store.add with { name, kind }", async () => {
    addMock.mockResolvedValueOnce({ ...coffeeCustom, id: "cat-new", name: "Books" });

    render(<CategoryManager />);

    // Click the "+ Add category" button in the Expense section.
    fireEvent.click(screen.getByTestId("add-category-expense"));

    const form = await screen.findByTestId("add-category-form");
    fireEvent.change(within(form).getByLabelText("Category name"), {
      target: { value: "Books" },
    });

    fireEvent.submit(form);

    await waitFor(() => expect(addMock).toHaveBeenCalledTimes(1));
    expect(addMock).toHaveBeenCalledWith({ name: "Books", kind: "expense" });
    await waitFor(() => expect(toastSuccessMock).toHaveBeenCalled());
  });

  it("rename flow: opens sheet pre-filled, change + submit calls store.update", async () => {
    updateMock.mockResolvedValueOnce({ ...coffeeCustom, name: "Cafe" });

    render(<CategoryManager />);

    fireEvent.click(screen.getByTestId(`category-menu-${coffeeCustom.id}`));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const form = await screen.findByTestId("rename-category-form");
    const input = within(form).getByLabelText("Category name") as HTMLInputElement;
    expect(input.value).toBe("Coffee");

    fireEvent.change(input, { target: { value: "Cafe" } });
    fireEvent.submit(form);

    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(coffeeCustom.id, { name: "Cafe" });
    await waitFor(() => expect(toastSuccessMock).toHaveBeenCalled());
  });

  it("delete flow (zero transactions): no reassign UI, confirm calls store.remove", async () => {
    searchMock.mockResolvedValueOnce([]); // no transactions
    removeMock.mockResolvedValueOnce(undefined);

    render(<CategoryManager />);

    fireEvent.click(screen.getByTestId(`category-menu-${coffeeCustom.id}`));
    fireEvent.click(screen.getByTestId("menu-delete"));

    // Wait for the transaction count check to resolve.
    await screen.findByText(/has no transactions/i);
    expect(screen.queryByTestId("reassign-target")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("confirm-delete"));

    await waitFor(() => expect(removeMock).toHaveBeenCalledTimes(1));
    expect(removeMock).toHaveBeenCalledWith(coffeeCustom.id);
    await waitFor(() => expect(toastSuccessMock).toHaveBeenCalled());
  });

  it("delete flow (with transactions): reassign select appears, picks target, confirms calls reassignAndRemove + invalidate", async () => {
    searchMock.mockResolvedValueOnce([
      makeTx("t-1", coffeeCustom.id),
      makeTx("t-2", coffeeCustom.id),
      makeTx("t-3", coffeeCustom.id),
    ]);
    reassignAndRemoveMock.mockResolvedValueOnce(3);

    render(<CategoryManager />);

    fireEvent.click(screen.getByTestId(`category-menu-${coffeeCustom.id}`));
    fireEvent.click(screen.getByTestId("menu-delete"));

    // Reassign UI appears once the count check resolves.
    const select = (await screen.findByTestId("reassign-target")) as HTMLSelectElement;
    // Pick the "Side hustle" custom category (same kind, not the one
    // being deleted). Default of the select would be the first alpha
    // candidate ("Groceries"); we explicitly pick to exercise change.
    fireEvent.change(select, { target: { value: sideHustleCustom.id } });

    fireEvent.click(screen.getByTestId("confirm-delete"));

    await waitFor(() =>
      expect(reassignAndRemoveMock).toHaveBeenCalledTimes(1),
    );
    expect(reassignAndRemoveMock).toHaveBeenCalledWith(
      coffeeCustom.id,
      sideHustleCustom.id,
    );
    await waitFor(() => expect(invalidateMock).toHaveBeenCalled());
    await waitFor(() => expect(toastSuccessMock).toHaveBeenCalled());
  });
});
