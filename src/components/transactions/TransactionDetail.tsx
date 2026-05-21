/**
 * <TransactionDetail /> — read-only view of a single transaction with
 * Edit / Delete affordances. Hosting screen drives the route changes;
 * this component only emits intent.
 *
 * Edit-mode toggle: when `?edit=true` is on the query string we render
 * the form inline. We deliberately stayed on the same route (rather
 * than `/transactions/:id/edit`) — back-button behaviour is simpler
 * and the URL is still shareable.
 *
 * Attachments: images are inlined via `data:` URLs because the backend
 * returns base64. PDFs ship in Task 11 — here we just show "PDF
 * attached" with the filename. Anything else displays a generic chip.
 */

import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import {
  attachments as attachmentsApi,
  recurring as recurringApi,
  tx as txApi,
} from "@/lib/tauri";
import { isRpcError } from "@/lib/rpc-error";
import type {
  AttachmentBytes,
  RecurringSchedule,
  Transaction,
} from "@/lib/db-types";
import { describeCadence } from "@/lib/recurring";
import { formatCents, formatDateHeader } from "@/lib/format";
import { useCategoriesStore } from "@/stores/categories";
import { useTransactionsStore } from "@/stores/transactions";
import { Sheet } from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";

import { TransactionForm } from "./TransactionForm";

export function TransactionDetail() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();

  const isEditing = searchParams.get("edit") === "true";

  const fromStore = useTransactionsStore((s) => (id ? s.byId[id] ?? null : null));
  const removeTx = useTransactionsStore((s) => s.remove);
  const categories = useCategoriesStore((s) => s.items);
  const categoryById = useMemo(
    () =>
      categories.reduce<Record<string, string>>((acc, c) => {
        acc[c.id] = c.name;
        return acc;
      }, {}),
    [categories],
  );

  const [fetched, setFetched] = useState<Transaction | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [attachment, setAttachment] = useState<AttachmentBytes | null>(null);
  const [schedule, setSchedule] = useState<RecurringSchedule | null>(null);

  // If the row isn't in the store (e.g. user deep-linked to the URL),
  // fall back to a direct tauri call. This bypasses the store on purpose
  // — we just want a one-shot read; it doesn't belong in `items`.
  useEffect(() => {
    if (!id || fromStore) return;
    let cancelled = false;
    (async () => {
      try {
        const t = await txApi.get(id);
        if (!cancelled) setFetched(t);
      } catch (err) {
        if (cancelled) return;
        if (isRpcError(err)) {
          setLoadError(err.detail || err.kind);
        } else {
          setLoadError(err instanceof Error ? err.message : "Failed to load");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, fromStore]);

  const transaction = fromStore ?? fetched;

  // Fetch the recurring schedule when this transaction is part of one.
  // We use `recurring.listActive()` + find-by-id rather than a dedicated
  // `recurring.get` to keep the IPC surface small — the active list is
  // already cheap to fetch and is paged by the renderer's filter.
  const scheduleId = transaction?.recurringScheduleId ?? null;
  const isRecurring = transaction?.isRecurring ?? false;
  useEffect(() => {
    if (!scheduleId || !isRecurring) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const all = await recurringApi.listActive();
        if (cancelled) return;
        const match = all.find((s) => s.id === scheduleId) ?? null;
        setSchedule(match);
      } catch {
        // Non-fatal — the card stays hidden if we can't load the schedule.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [scheduleId, isRecurring]);

  // Fetch the attachment bytes when needed. We keep the previous bytes
  // around if we transition to "no attachment" — the conditional render
  // hides them anyway, so we avoid a sync setState in the effect body.
  const attachmentId = transaction?.attachmentId ?? null;
  useEffect(() => {
    if (!attachmentId) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await attachmentsApi.get(attachmentId);
        if (!cancelled) setAttachment(data);
      } catch {
        // Non-fatal — the row stays usable without the preview.
        if (!cancelled) setAttachment(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attachmentId]);

  if (!id) {
    return <p className="text-sm text-[var(--fg-muted)]">Missing id.</p>;
  }

  if (loadError && !transaction) {
    return (
      <div role="alert" className="rounded-md border border-[var(--danger)] bg-[var(--danger)]/10 p-3 text-sm text-[var(--danger)]">
        Could not load transaction: {loadError}
      </div>
    );
  }

  if (!transaction) {
    return <DetailSkeleton />;
  }

  function startEdit() {
    setSearchParams({ edit: "true" });
  }

  function stopEdit() {
    setSearchParams({});
  }

  async function handleConfirmDelete() {
    if (deleting || !transaction) return;
    setDeleting(true);
    try {
      await removeTx(transaction.id);
      toast.success("Transaction deleted.");
      navigate("/transactions");
    } catch (err) {
      if (isRpcError(err)) {
        toast.error(err.detail || err.kind);
      } else {
        toast.error("Failed to delete.");
      }
    } finally {
      setDeleting(false);
      setConfirmingDelete(false);
    }
  }

  if (isEditing) {
    return (
      <TransactionForm
        initial={transaction}
        kind={transaction.kind}
        onSaved={() => {
          stopEdit();
        }}
        onCancel={stopEdit}
      />
    );
  }

  const categoryName = transaction.categoryId
    ? categoryById[transaction.categoryId]
    : null;

  return (
    <section className="flex flex-col gap-4" aria-label="Transaction detail">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-[var(--fg-muted)]">
            {transaction.kind === "expense" ? "Expense" : "Income"}
          </p>
          <h1 className="text-xl font-semibold">{transaction.title}</h1>
          <p className="text-sm text-[var(--fg-muted)]">
            {formatDateHeader(transaction.date)}
          </p>
        </div>
        <p
          className={`text-2xl font-semibold tabular-nums ${
            transaction.kind === "expense"
              ? "text-[var(--danger)]"
              : "text-[var(--success)]"
          }`}
        >
          {transaction.kind === "expense" ? "-" : "+"}
          {formatCents(transaction.amountCents, transaction.currency)}
        </p>
      </header>

      {transaction.isRecurring && schedule ? (
        <section
          aria-label="Recurring schedule"
          data-testid="recurring-schedule-card"
          className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-sm"
        >
          <p className="mb-2 text-xs uppercase tracking-wide text-[var(--fg-muted)]">
            Recurring schedule
          </p>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2">
            <dt className="text-xs text-[var(--fg-muted)]">Frequency</dt>
            <dd className="text-sm" data-testid="recurring-schedule-cadence">
              {describeCadence(schedule.frequency, schedule.interval)}
            </dd>
            <dt className="text-xs text-[var(--fg-muted)]">Starts</dt>
            <dd className="text-sm">{formatDateHeader(schedule.startDate)}</dd>
            <dt className="text-xs text-[var(--fg-muted)]">Ends</dt>
            <dd className="text-sm">
              {schedule.endDate ? (
                formatDateHeader(schedule.endDate)
              ) : (
                <span className="text-[var(--fg-muted)]">—</span>
              )}
            </dd>
            <dt className="text-xs text-[var(--fg-muted)]">Next due</dt>
            <dd className="text-sm">{formatDateHeader(schedule.nextDueDate)}</dd>
          </dl>
        </section>
      ) : null}

      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-sm">
        <DetailRow
          label={transaction.kind === "expense" ? "Merchant" : "Source"}
          value={transaction.merchantOrSource}
        />
        <DetailRow label="Category" value={categoryName} />
        <DetailRow label="Payment method" value={transaction.paymentMethod} />
        <DetailRow
          label="Recurring"
          value={transaction.isRecurring ? "Yes" : "No"}
        />
        <DetailRow label="Notes" value={transaction.notes} />
      </dl>

      {transaction.attachmentId ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 text-sm">
          <p className="mb-2 text-xs uppercase tracking-wide text-[var(--fg-muted)]">
            Attachment
          </p>
          <AttachmentPreview attachment={attachment} />
        </div>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={() => setConfirmingDelete(true)}
          className="rounded-md border border-[var(--danger)] px-4 py-2 text-sm text-[var(--danger)] hover:bg-[var(--danger)]/10"
        >
          Delete
        </button>
        <button
          type="button"
          onClick={startEdit}
          className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)]"
        >
          Edit
        </button>
      </div>

      <Sheet
        open={confirmingDelete}
        onOpenChange={(open) => {
          if (!open) setConfirmingDelete(false);
        }}
        title="Delete this transaction?"
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-[var(--fg-muted)]">
            This action cannot be undone. The attachment, if any, will remain
            in your library — clean up from Settings later.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              disabled={deleting}
              className="rounded-md bg-[var(--danger)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {deleting ? "Deleting…" : "Delete"}
            </button>
          </div>
        </div>
      </Sheet>
    </section>
  );
}

interface DetailRowProps {
  label: string;
  value: string | null | undefined;
}

function DetailRow({ label, value }: DetailRowProps) {
  return (
    <>
      <dt className="text-xs text-[var(--fg-muted)]">{label}</dt>
      <dd className="text-sm">
        {value && value.length > 0 ? value : (
          <span className="text-[var(--fg-muted)]">—</span>
        )}
      </dd>
    </>
  );
}

interface AttachmentPreviewProps {
  attachment: AttachmentBytes | null;
}

function AttachmentPreview({ attachment }: AttachmentPreviewProps) {
  if (!attachment) {
    return (
      <p className="text-sm text-[var(--fg-muted)]">Loading attachment…</p>
    );
  }
  if (attachment.mimeType.startsWith("image/")) {
    return (
      <img
        src={`data:${attachment.mimeType};base64,${attachment.base64}`}
        alt="Receipt"
        className="max-h-80 w-full rounded-md object-contain"
      />
    );
  }
  if (attachment.mimeType === "application/pdf") {
    return <p className="text-sm">PDF attached.</p>;
  }
  return (
    <p className="text-sm text-[var(--fg-muted)]">
      {attachment.mimeType} ({attachment.bytes} bytes)
    </p>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="h-6 w-1/3 animate-pulse rounded bg-[var(--bg-muted)]" />
      <div className="h-32 animate-pulse rounded-xl bg-[var(--bg-muted)]" />
      <div className="h-10 w-32 animate-pulse self-end rounded bg-[var(--bg-muted)]" />
    </div>
  );
}
