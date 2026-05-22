/**
 * Tests for <ScanReview /> — behaviour-only.
 *
 * The critical assertion is PRD §8.4: Save is disabled until the user
 * ticks the "Reviewed" checkbox. The other assertions cover happy-path
 * data flow (pre-filled fields → store.confirm → navigation).
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { create } from "zustand";

import type { Category, Transaction } from "@/lib/db-types";

const navigateMock = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>(
    "react-router-dom",
  );
  return { ...actual, useNavigate: () => navigateMock };
});

const setReviewMock = vi.fn();
const confirmMock = vi.fn();
const cancelMock = vi.fn();

// Stateful mock store — the `reviewed` flag must be reactive so the
// component re-renders when the checkbox is ticked. We use a real
// zustand store here so the selector subscriptions used by
// <ScanReview /> work as in production.
type MockScanState = {
  state: string;
  mode: string;
  ocrResult: unknown;
  reviewValues: unknown;
  reviewed: boolean;
  setReview: (v: unknown) => void;
  acknowledgeReview: () => void;
  unacknowledgeReview: () => void;
  confirm: () => Promise<unknown>;
  cancel: () => void;
};

const mockScanStore = create<MockScanState>((set) => ({
  state: "reviewing",
  mode: "expense",
  ocrResult: {
    merchant: "Local Bakery",
    totalCents: 8_750,
    currency: "EUR",
    date: "2026-05-18",
    taxCents: 570,
    suggestedCategoryId: null,
    lineItems: null,
  },
  reviewValues: {
    kind: "expense",
    title: "Local Bakery",
    amountCents: 8_750,
    currency: "EUR",
    date: "2026-05-18",
    attachmentId: "att-1",
  },
  reviewed: false,
  // Mirror the real store's setReview, which clears the review
  // acknowledgement so that the component must re-ack before confirm()
  // will fire. The Save handler is the one legitimate caller that
  // re-acks immediately; this catches regressions in that flow.
  setReview: (v: unknown) => {
    setReviewMock(v);
    set({ reviewed: false });
  },
  acknowledgeReview: () => set({ reviewed: true }),
  unacknowledgeReview: () => set({ reviewed: false }),
  confirm: () => confirmMock(),
  cancel: () => cancelMock(),
}));

const INITIAL_MOCK_STATE = mockScanStore.getState();

vi.mock("@/stores/scan", () => ({
  useScanStore: <T,>(selector: (s: MockScanState) => T): T =>
    mockScanStore(selector),
}));

const loadCategoriesMock = vi.fn();
vi.mock("@/stores/categories", () => ({
  useCategoriesStore: (selector: (s: unknown) => unknown) =>
    selector({
      items: [] as Category[],
      load: loadCategoriesMock,
    }),
}));

vi.mock("@/components/ui/Toast", () => ({
  useToast: () => ({
    show: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

import { ScanReview } from "./ScanReview";

function renderReview() {
  return render(
    <MemoryRouter>
      <ScanReview />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mockScanStore.setState(INITIAL_MOCK_STATE, true);
});

describe("<ScanReview />", () => {
  it("pre-fills the form from the OCR result", () => {
    renderReview();
    expect(screen.getByLabelText(/Merchant/)).toHaveValue("Local Bakery");
    expect(screen.getByLabelText(/Total/i)).toHaveValue("87.50");
    expect(screen.getByLabelText(/Currency/)).toHaveValue("EUR");
    expect(screen.getByLabelText(/Date/)).toHaveValue("2026-05-18");
    expect(screen.getByLabelText(/Tax/i)).toHaveValue("5.70");
  });

  it("PRD §8.4: Save is disabled until the reviewed checkbox is ticked", async () => {
    renderReview();
    const saveBtn = screen.getByTestId("scan-review-save") as HTMLButtonElement;
    expect(saveBtn).toBeDisabled();

    // Clicking save while disabled must not call confirm.
    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(confirmMock).not.toHaveBeenCalled();
    });

    // Tick the checkbox → button becomes enabled → save works.
    const checkbox = screen.getByTestId("scan-review-checkbox");
    fireEvent.click(checkbox);
    expect(saveBtn).not.toBeDisabled();
  });

  it("on save, flows edited values into setReview + confirm + navigates", async () => {
    const created: Transaction = {
      id: "tx-99",
      userId: "u",
      kind: "expense",
      title: "Edited Title",
      amountCents: 9_999,
      currency: "EUR",
      date: "2026-05-18",
      categoryId: null,
      merchantOrSource: null,
      paymentMethod: null,
      notes: null,
      attachmentId: "att-1",
      isRecurring: false,
      recurringScheduleId: null,
      createdAt: "2026-05-18T00:00:00Z",
      updatedAt: "2026-05-18T00:00:00Z",
    };
    confirmMock.mockResolvedValueOnce(created);

    renderReview();

    // Edit the merchant field.
    const titleInput = screen.getByLabelText(/Merchant/) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "Edited Title" } });
    const amountInput = screen.getByLabelText(/Total/i) as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: "99.99" } });

    // Acknowledge review + save.
    fireEvent.click(screen.getByTestId("scan-review-checkbox"));
    fireEvent.click(screen.getByTestId("scan-review-save"));

    await waitFor(() => {
      expect(setReviewMock).toHaveBeenCalledTimes(1);
    });
    expect(setReviewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "expense",
        title: "Edited Title",
        amountCents: 9_999,
        currency: "EUR",
        date: "2026-05-18",
      }),
    );
    expect(confirmMock).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith("/transactions/tx-99");
    });
  });
});
