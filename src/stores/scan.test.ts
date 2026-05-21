/**
 * Tests for the scan FSM. Covers allowed and disallowed transitions
 * and the real extract() path with mocked tauri bindings.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { RpcError } from "@/lib/rpc-error";
import type {
  Attachment,
  StructuredIncomeDoc,
  StructuredReceipt,
  Transaction,
} from "@/lib/db-types";

vi.mock("@/lib/tauri", () => ({
  tx: {
    create: vi.fn(),
  },
  attachments: {
    save: vi.fn(),
  },
  scan: {
    extractReceipt: vi.fn(),
    extractIncomeDoc: vi.fn(),
  },
}));

import { attachments, scan, tx } from "@/lib/tauri";
import { useScanStore } from "./scan";

const RESET = useScanStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  useScanStore.setState(
    {
      ...RESET,
      state: "idle",
      mode: null,
      image: null,
      attachmentId: null,
      ocrResult: null,
      reviewValues: null,
      savedTransactionId: null,
      error: null,
    },
    true,
  );
});

const ATTACHMENT_FIXTURE: Attachment = {
  id: "att-1",
  userId: "user-1",
  relativePath: "attachments/att-1.png",
  mimeType: "image/png",
  bytes: 3,
  createdAt: "2026-05-18T00:00:00Z",
};

const RECEIPT_FIXTURE: StructuredReceipt = {
  merchant: "Local Bakery",
  totalCents: 8_750,
  currency: "EUR",
  date: "2026-05-18",
  taxCents: 570,
  suggestedCategoryId: null,
  lineItems: [
    { description: "Bread", totalCents: 350, quantity: 1 },
    { description: "Croissant", totalCents: 400, quantity: 1 },
  ],
};

describe("scan store FSM", () => {
  it("idle → start(expense) transitions to capturing", () => {
    useScanStore.getState().start("expense");
    const s = useScanStore.getState();
    expect(s.state).toBe("capturing");
    expect(s.mode).toBe("expense");
    expect(s.error).toBeNull();
  });

  it("capturing → setImage stores the image payload", () => {
    useScanStore.getState().start("expense");
    useScanStore.getState().setImage({
      base64: "AAA",
      mimeType: "image/png",
      filename: "test.png",
    });
    const s = useScanStore.getState();
    expect(s.image).toEqual({
      base64: "AAA",
      mimeType: "image/png",
      filename: "test.png",
    });
    expect(s.state).toBe("capturing");
  });

  it("rejects setImage when not in capturing state", () => {
    useScanStore.getState().setImage({
      base64: "AAA",
      mimeType: "image/png",
      filename: null,
    });
    const s = useScanStore.getState();
    expect(s.image).toBeNull();
    expect(s.error).toBeInstanceOf(RpcError);
    expect(s.error?.kind).toBe("validation");
  });

  it("extract() without an image fails with validation error", async () => {
    useScanStore.getState().start("expense");
    await useScanStore.getState().extract();
    const s = useScanStore.getState();
    expect(s.error?.kind).toBe("validation");
    expect(s.state).toBe("capturing");
  });

  it("extract() happy path: capturing → extracting → reviewing", async () => {
    vi.mocked(attachments.save).mockResolvedValueOnce(ATTACHMENT_FIXTURE);
    vi.mocked(scan.extractReceipt).mockResolvedValueOnce(RECEIPT_FIXTURE);

    useScanStore.getState().start("expense");
    useScanStore.getState().setImage({
      base64: "AAA",
      mimeType: "image/png",
      filename: "test.png",
    });
    await useScanStore.getState().extract();

    const s = useScanStore.getState();
    expect(s.state).toBe("reviewing");
    expect(s.attachmentId).toBe("att-1");
    expect(s.ocrResult).toEqual(RECEIPT_FIXTURE);
    // Review values are seeded from the OCR result.
    expect(s.reviewValues).toMatchObject({
      kind: "expense",
      title: "Local Bakery",
      amountCents: 8_750,
      currency: "EUR",
      date: "2026-05-18",
      attachmentId: "att-1",
    });
    expect(s.error).toBeNull();
    expect(attachments.save).toHaveBeenCalledTimes(1);
    expect(scan.extractReceipt).toHaveBeenCalledWith("att-1");
  });

  it("extract() preserves RpcError when scan.extractReceipt rejects", async () => {
    vi.mocked(attachments.save).mockResolvedValueOnce(ATTACHMENT_FIXTURE);
    const err = new RpcError({
      kind: "notConfigured",
      detail: "no api key configured",
    });
    vi.mocked(scan.extractReceipt).mockRejectedValueOnce(err);

    useScanStore.getState().start("expense");
    useScanStore.getState().setImage({
      base64: "AAA",
      mimeType: "image/png",
      filename: null,
    });
    await useScanStore.getState().extract();

    const s = useScanStore.getState();
    expect(s.state).toBe("error");
    expect(s.error).toBe(err);
    expect(s.error?.kind).toBe("notConfigured");
  });

  it("extract() in income mode calls extractIncomeDoc and seeds review values", async () => {
    const incomeDoc: StructuredIncomeDoc = {
      source: "Acme Corp Payroll",
      amountCents: 250_000,
      currency: "EUR",
      date: "2026-05-01",
      reference: "PAYSLIP-0001",
      suggestedCategoryId: null,
    };
    vi.mocked(attachments.save).mockResolvedValueOnce(ATTACHMENT_FIXTURE);
    vi.mocked(scan.extractIncomeDoc).mockResolvedValueOnce(incomeDoc);

    useScanStore.getState().start("income");
    useScanStore.getState().setImage({
      base64: "AAA",
      mimeType: "image/png",
      filename: null,
    });
    await useScanStore.getState().extract();

    const s = useScanStore.getState();
    expect(s.state).toBe("reviewing");
    expect(s.attachmentId).toBe("att-1");
    expect(s.ocrResult).toEqual(incomeDoc);
    expect(s.reviewValues).toMatchObject({
      kind: "income",
      title: "Acme Corp Payroll",
      amountCents: 250_000,
      currency: "EUR",
      date: "2026-05-01",
      merchantOrSource: "Acme Corp Payroll",
      notes: "PAYSLIP-0001",
      attachmentId: "att-1",
    });
    expect(s.error).toBeNull();
    expect(scan.extractIncomeDoc).toHaveBeenCalledWith("att-1");
    expect(scan.extractReceipt).not.toHaveBeenCalled();
  });

  it("extract() income mode surfaces RpcError from the provider", async () => {
    vi.mocked(attachments.save).mockResolvedValueOnce(ATTACHMENT_FIXTURE);
    const err = new RpcError({
      kind: "notConfigured",
      detail: "no api key configured",
    });
    vi.mocked(scan.extractIncomeDoc).mockRejectedValueOnce(err);

    useScanStore.getState().start("income");
    useScanStore.getState().setImage({
      base64: "AAA",
      mimeType: "image/png",
      filename: null,
    });
    await useScanStore.getState().extract();

    const s = useScanStore.getState();
    expect(s.state).toBe("error");
    expect(s.error).toBe(err);
  });

  it("confirm() requires reviewing state", async () => {
    await useScanStore.getState().confirm();
    const s = useScanStore.getState();
    expect(s.error?.kind).toBe("validation");
    expect(tx.create).not.toHaveBeenCalled();
  });

  it("confirm() refuses to save without acknowledged review (PRD §8.4 structural gate)", async () => {
    // Directly forcing the store into `reviewing` with valid fields —
    // simulating a future call site or compromised renderer trying to
    // bypass the UI review checkbox. The structural gate MUST refuse.
    useScanStore.setState({
      state: "reviewing",
      mode: "expense",
      reviewValues: {
        kind: "expense",
        title: "Sneaky",
        amountCents: 999,
        currency: "EUR",
        date: "2026-05-18",
      },
      reviewed: false,
    });

    const result = await useScanStore.getState().confirm();
    expect(result).toBeNull();
    const s = useScanStore.getState();
    expect(s.state).toBe("error");
    expect(s.error?.kind).toBe("validation");
    expect(s.error?.detail).toMatch(/explicit user review/i);
    expect(tx.create).not.toHaveBeenCalled();
  });

  it("confirm() with required fields creates a transaction and transitions to saved", async () => {
    useScanStore.setState({
      state: "reviewing",
      mode: "expense",
      reviewValues: {
        kind: "expense",
        title: "Lunch",
        amountCents: 1200,
        currency: "EUR",
        date: "2026-05-18",
      },
      reviewed: true,
    });
    const created: Transaction = {
      id: "tx-1",
      userId: "user-1",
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
    };
    vi.mocked(tx.create).mockResolvedValueOnce(created);

    const result = await useScanStore.getState().confirm();
    expect(result).toEqual(created);
    const s = useScanStore.getState();
    expect(s.state).toBe("saved");
    expect(s.savedTransactionId).toBe("tx-1");
  });

  it("confirm() with missing fields returns validation error", async () => {
    useScanStore.setState({
      state: "reviewing",
      mode: "expense",
      reviewValues: { kind: "expense", title: "Incomplete" },
      reviewed: true,
    });

    const result = await useScanStore.getState().confirm();
    expect(result).toBeNull();
    const s = useScanStore.getState();
    expect(s.error?.kind).toBe("validation");
    expect(s.state).toBe("reviewing");
  });

  it("acknowledgeReview() is a no-op outside the reviewing state", () => {
    // Default state is `idle`; acknowledging here must not flip the flag.
    useScanStore.getState().acknowledgeReview();
    expect(useScanStore.getState().reviewed).toBe(false);

    useScanStore.setState({ state: "reviewing" });
    useScanStore.getState().acknowledgeReview();
    expect(useScanStore.getState().reviewed).toBe(true);

    useScanStore.getState().unacknowledgeReview();
    expect(useScanStore.getState().reviewed).toBe(false);
  });

  it("setReview() clears a prior acknowledgement (force re-tick after edits)", () => {
    useScanStore.setState({
      state: "reviewing",
      reviewed: true,
      reviewValues: { kind: "expense", title: "Original" },
    });
    useScanStore.getState().setReview({ title: "Edited" });
    expect(useScanStore.getState().reviewed).toBe(false);
  });

  it("start() from a stale `saved` state resets `reviewed` to false", () => {
    // Simulate a prior successful scan that left `reviewed: true`.
    useScanStore.setState({
      state: "saved",
      reviewed: true,
      savedTransactionId: "tx-prev",
    });
    useScanStore.getState().start("expense");
    const s = useScanStore.getState();
    expect(s.state).toBe("capturing");
    expect(s.reviewed).toBe(false);
    expect(s.savedTransactionId).toBeNull();
  });

  it("cancel() resets `reviewed` to false", () => {
    useScanStore.setState({ state: "reviewing", reviewed: true });
    useScanStore.getState().cancel();
    expect(useScanStore.getState().reviewed).toBe(false);
  });

  it("reset() returns to idle from any state", () => {
    useScanStore.setState({
      state: "error",
      error: new RpcError({ kind: "internal", detail: "x" }),
    });
    useScanStore.getState().reset();
    const s = useScanStore.getState();
    expect(s.state).toBe("idle");
    expect(s.error).toBeNull();
  });
});
