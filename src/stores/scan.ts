/**
 * Scan workflow store — finite state machine (FSM).
 *
 * States:
 *   idle        → start(mode) ............... → capturing
 *   capturing   → setImage(payload) ......... → capturing (image set)
 *               → cancel() .................. → idle
 *               → extract() ................. → extracting
 *   extracting  → (OCR success) ............. → reviewing
 *               → (OCR failure / disabled) .. → error
 *   reviewing   → setReview(values) ......... → reviewing (values set)
 *               → confirm() ................. → confirming
 *               → cancel() .................. → idle
 *   confirming  → (tx.create success) ....... → saved
 *               → (tx.create failure) ....... → error
 *   saved       → reset() ................... → idle
 *   error       → reset() ................... → idle
 *               → cancel() .................. → idle
 *
 * Disallowed transitions are no-ops (we set an `error` field with a
 * `validation` RpcError describing the attempted-but-invalid action,
 * so devs see the misuse during integration).
 *
 * PRD §8.4: scanned values are NEVER saved without explicit user
 * review. The gate is STRUCTURAL — `confirm()` refuses unless the
 * `reviewed` flag in the store is `true`. The flag is flipped via the
 * `acknowledgeReview()` action (called by `<ScanReview />` when the
 * user ticks the review checkbox). A direct call to
 * `useScanStore.getState().confirm()` from any code path (test, future
 * feature, compromised renderer) without first acknowledging the
 * review will transition to `error` and never call `tx.create`.
 */

import { create } from "zustand";

import { attachments, scan as scanApi, tx } from "@/lib/tauri";
import type {
  NewTransactionInput,
  ScannedDocument,
  StructuredIncomeDoc,
  StructuredReceipt,
  TransactionKind,
  Transaction,
} from "@/lib/db-types";
import { isRpcError, RpcError, type RpcErrorPayload } from "@/lib/rpc-error";

/**
 * Scan mode.
 *  - `"auto"` (default): the provider classifies the document and we
 *    show a kind toggle in the review screen.
 *  - `"expense"` / `"income"`: legacy explicit-mode paths kept for
 *    callers that already know what the user is scanning.
 */
export type ScanMode = "auto" | "expense" | "income";

export type ScanState =
  | "idle"
  | "capturing"
  | "extracting"
  | "reviewing"
  | "confirming"
  | "saved"
  | "error";

export type ScanImagePayload = {
  /** Base64-encoded raw bytes. */
  base64: string;
  mimeType: string;
  /** Display name only; never used to read the file back. */
  filename: string | null;
};

export type ScanExtraction =
  | StructuredReceipt
  | StructuredIncomeDoc
  | ScannedDocument
  | null;

export interface ScanStoreState {
  state: ScanState;
  mode: ScanMode | null;
  image: ScanImagePayload | null;
  /** Saved attachment id once the image is persisted via `attachments.save`. */
  attachmentId: string | null;
  /**
   * Provider output. One of `StructuredReceipt`, `StructuredIncomeDoc`,
   * or `ScannedDocument` depending on which extract path was used.
   */
  ocrResult: ScanExtraction;
  /**
   * Auto-detected document kind, set during `extract()` when running
   * in `"auto"` mode. The review screen seeds its kind picker from
   * this value (with override allowed). `null` for explicit modes.
   */
  detectedKind: TransactionKind | null;
  /**
   * Confidence band reported by the model alongside the kind. Surfaced
   * on the review screen so users know when to look twice. `null`
   * when not running auto-detect or when the model didn't report one.
   */
  confidence: ScannedDocument["confidence"] | null;
  /** Editable review values, seeded from `ocrResult` then user-edited. */
  reviewValues: Partial<NewTransactionInput> | null;
  savedTransactionId: string | null;
  /**
   * Structural review gate (PRD §8.4). `confirm()` refuses unless this
   * is `true`. Flipped via [`acknowledgeReview`]; cleared back to false
   * on `setReview` and on every state reset.
   */
  reviewed: boolean;
  error: RpcError | null;

  start: (mode: ScanMode) => void;
  setImage: (payload: ScanImagePayload) => void;
  extract: () => Promise<void>;
  setReview: (values: Partial<NewTransactionInput>) => void;
  /** Acknowledge the user-review gate. No-op outside the reviewing state. */
  acknowledgeReview: () => void;
  /** Revoke a previously-granted acknowledgement (e.g. user unticks). */
  unacknowledgeReview: () => void;
  confirm: () => Promise<Transaction | null>;
  cancel: () => void;
  reset: () => void;
}

const INITIAL: Pick<
  ScanStoreState,
  | "state"
  | "mode"
  | "image"
  | "attachmentId"
  | "ocrResult"
  | "detectedKind"
  | "confidence"
  | "reviewValues"
  | "savedTransactionId"
  | "reviewed"
  | "error"
> = {
  state: "idle",
  mode: null,
  image: null,
  attachmentId: null,
  ocrResult: null,
  detectedKind: null,
  confidence: null,
  reviewValues: null,
  savedTransactionId: null,
  reviewed: false,
  error: null,
};

function invalidTransition(from: ScanState, action: string): RpcError {
  const payload: RpcErrorPayload = {
    kind: "validation",
    detail: `cannot ${action} while scan store is in state "${from}"`,
  };
  return new RpcError(payload);
}

function captureRpcError(err: unknown): RpcError {
  if (isRpcError(err)) return err;
  throw err;
}

/** Convert a scanned receipt into a pre-filled NewTransactionInput. */
function receiptToReview(
  r: StructuredReceipt,
  kind: TransactionKind,
): Partial<NewTransactionInput> {
  return {
    kind,
    title: r.merchant ?? "",
    amountCents: r.totalCents ?? undefined,
    currency: r.currency ?? "EUR",
    date: r.date ?? undefined,
    merchantOrSource: r.merchant ?? null,
    categoryId: r.suggestedCategoryId ?? null,
  };
}

/**
 * Convert a unified `ScannedDocument` (auto-detect path) into a
 * pre-filled NewTransactionInput. `kind` comes from the model — the
 * review screen lets the user flip it. Reference (income-only) and
 * line-items (expense-only) are dropped here because the review form
 * doesn't expose them; reference falls into `notes` for visibility.
 */
function documentToReview(
  d: ScannedDocument,
): Partial<NewTransactionInput> {
  return {
    kind: d.kind,
    title: d.title ?? "",
    amountCents: d.amountCents ?? undefined,
    currency: d.currency ?? "EUR",
    date: d.date ?? undefined,
    merchantOrSource: d.title ?? null,
    notes: d.kind === "income" ? d.reference ?? null : null,
  };
}

/**
 * Convert a scanned income document into a pre-filled
 * NewTransactionInput. The income doc's `source` maps to both the
 * transaction `title` and `merchantOrSource` (UX-wise, that's the
 * payer's name — same string in both fields). `reference` (e.g.
 * invoice number, payslip id) lands in `notes` so it shows up on the
 * detail screen but doesn't pollute the merchant column.
 */
function incomeDocToReview(
  d: StructuredIncomeDoc,
): Partial<NewTransactionInput> {
  return {
    kind: "income",
    title: d.source ?? "",
    amountCents: d.amountCents ?? undefined,
    currency: d.currency ?? "EUR",
    date: d.date ?? undefined,
    merchantOrSource: d.source ?? null,
    categoryId: d.suggestedCategoryId ?? null,
    notes: d.reference ?? null,
  };
}

export const useScanStore = create<ScanStoreState>((set, get) => ({
  ...INITIAL,

  start: (mode) => {
    const { state } = get();
    if (state !== "idle" && state !== "saved" && state !== "error") {
      set({ error: invalidTransition(state, "start") });
      return;
    }
    set({ ...INITIAL, mode, state: "capturing" });
  },

  setImage: (payload) => {
    const { state } = get();
    if (state !== "capturing") {
      set({ error: invalidTransition(state, "setImage") });
      return;
    }
    set({ image: payload });
  },

  extract: async () => {
    const { state, image, mode } = get();
    if (state !== "capturing") {
      set({ error: invalidTransition(state, "extract") });
      return;
    }
    if (!image) {
      set({
        error: new RpcError({
          kind: "validation",
          detail: "no image set; call setImage before extract",
        }),
      });
      return;
    }
    if (mode === null) {
      set({
        error: new RpcError({
          kind: "validation",
          detail: "no mode set; call start(mode) before extract",
        }),
      });
      return;
    }
    set({ state: "extracting", error: null });
    try {
      const saved = await attachments.save({
        base64: image.base64,
        mimeType: image.mimeType,
        fileExtension: extensionFromMime(image.mimeType),
      });
      if (mode === "auto") {
        const doc = await scanApi.extractAuto(saved.id);
        const seeded = documentToReview(doc);
        seeded.attachmentId = saved.id;
        set({
          state: "reviewing",
          attachmentId: saved.id,
          ocrResult: doc,
          detectedKind: doc.kind,
          confidence: doc.confidence ?? null,
          reviewValues: seeded,
          error: null,
        });
      } else if (mode === "income") {
        const incomeDoc = await scanApi.extractIncomeDoc(saved.id);
        const seeded = incomeDocToReview(incomeDoc);
        // Stamp the attachmentId onto the review values so the eventual
        // `tx.create` links the source document to the transaction.
        seeded.attachmentId = saved.id;
        set({
          state: "reviewing",
          attachmentId: saved.id,
          ocrResult: incomeDoc,
          detectedKind: "income",
          reviewValues: seeded,
          error: null,
        });
      } else {
        const receipt = await scanApi.extractReceipt(saved.id);
        const seeded = receiptToReview(receipt, "expense");
        // Stamp the attachmentId onto the review values so the eventual
        // `tx.create` links the receipt to the transaction.
        seeded.attachmentId = saved.id;
        set({
          state: "reviewing",
          attachmentId: saved.id,
          ocrResult: receipt,
          detectedKind: "expense",
          reviewValues: seeded,
          error: null,
        });
      }
    } catch (err) {
      set({ state: "error", error: captureRpcError(err) });
    }
  },

  setReview: (values) => {
    const { state } = get();
    if (state !== "reviewing") {
      set({ error: invalidTransition(state, "setReview") });
      return;
    }
    // Edits invalidate any prior acknowledgement — the user must
    // re-acknowledge after modifying the pre-filled values. This keeps
    // the gate honest if the UI mutates `reviewValues` after the
    // checkbox was ticked.
    set((prev) => ({
      reviewValues: { ...(prev.reviewValues ?? {}), ...values },
      reviewed: false,
    }));
  },

  acknowledgeReview: () => {
    const { state } = get();
    if (state !== "reviewing") {
      // No-op outside the reviewing state — we don't want random call
      // sites to flip the gate before the FSM is ready for review.
      return;
    }
    set({ reviewed: true });
  },

  unacknowledgeReview: () => {
    set({ reviewed: false });
  },

  confirm: async () => {
    const { state, reviewValues, reviewed } = get();
    if (state !== "reviewing") {
      set({ error: invalidTransition(state, "confirm") });
      return null;
    }
    // PRD §8.4 — structural enforcement of the review gate. A direct
    // call to `confirm()` without first acknowledging the review
    // transitions to `error` and never calls `tx.create`.
    if (!reviewed) {
      set({
        state: "error",
        error: new RpcError({
          kind: "validation",
          detail:
            "Cannot save scanned values without explicit user review (PRD §8.4)",
        }),
      });
      return null;
    }
    if (!reviewValues) {
      set({
        error: new RpcError({
          kind: "validation",
          detail: "reviewValues is empty; call setReview before confirm",
        }),
      });
      return null;
    }
    // Caller is responsible for filling required fields. We type-check
    // the minimum set the backend insists on.
    const required: (keyof NewTransactionInput)[] = [
      "kind",
      "title",
      "amountCents",
      "currency",
      "date",
    ];
    const missing = required.filter((k) => reviewValues[k] === undefined);
    if (missing.length > 0) {
      set({
        error: new RpcError({
          kind: "validation",
          detail: `missing required fields: ${missing.join(", ")}`,
        }),
      });
      return null;
    }

    set({ state: "confirming", error: null });
    try {
      const created = await tx.create(reviewValues as NewTransactionInput);
      set({ state: "saved", savedTransactionId: created.id });
      return created;
    } catch (err) {
      set({ state: "error", error: captureRpcError(err) });
      return null;
    }
  },

  cancel: () => {
    set({ ...INITIAL });
  },

  reset: () => {
    set({ ...INITIAL });
  },
}));

function extensionFromMime(mime: string): string | null {
  switch (mime) {
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/heic":
      return "heic";
    case "application/pdf":
      return "pdf";
    default:
      return null;
  }
}
