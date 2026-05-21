/**
 * <ScanCapture /> — capture step of the scan flow.
 *
 * Shown when the FSM is in `idle` or `capturing`. Lets the user pick
 * a file (the camera-direct path is a follow-up), preview it as a
 * thumbnail, and click "Extract" to invoke the OCR provider.
 *
 * Honours the `?mode=expense|income` query param: in `income` mode we
 * render a "Coming soon" hint instead of the Extract button, since
 * the income-doc branch is owned by Task 12.
 */

import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";

import { useScanStore } from "@/stores/scan";
import { CameraSheet } from "./CameraSheet";

export function ScanCapture() {
  const [params] = useSearchParams();
  const queryMode = params.get("mode") === "income" ? "income" : "expense";

  const state = useScanStore((s) => s.state);
  const mode = useScanStore((s) => s.mode);
  const image = useScanStore((s) => s.image);
  const start = useScanStore((s) => s.start);
  const extract = useScanStore((s) => s.extract);
  const cancel = useScanStore((s) => s.cancel);
  const error = useScanStore((s) => s.error);

  // Auto-bootstrap into capturing when arriving with mode set.
  useEffect(() => {
    if (state === "idle") {
      start(queryMode);
    }
  }, [state, start, queryMode]);

  const isExtracting = state === "extracting";
  const hasImage = image !== null;
  const isIncome = mode === "income";

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">
        {isIncome ? "Scan income document" : "Scan receipt"}
      </h1>
      <p className="text-sm text-[var(--fg-muted)]">
        {isIncome
          ? "Pick a payslip or invoice PDF / image; we'll extract the fields for review."
          : "Pick a receipt photo or PDF; we'll extract merchant, total, date, and tax for your review."}
      </p>

      <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-[var(--border)] p-4">
        <CameraSheet disabled={isExtracting} />
        {hasImage && image ? (
          <div className="flex flex-col gap-1">
            <span className="text-xs text-[var(--fg-muted)]">Selected</span>
            <span className="text-sm">{image.filename ?? "scan"}</span>
          </div>
        ) : null}
      </div>

      {isIncome ? (
        <div
          role="status"
          className="rounded-md border border-[var(--border)] bg-[var(--bg-muted)] p-3 text-sm text-[var(--fg-muted)]"
        >
          Income document extraction is coming soon. You can still scan
          receipts under <code>?mode=expense</code>.
        </div>
      ) : (
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={cancel}
            className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--bg-muted)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!hasImage || isExtracting}
            onClick={() => {
              void extract();
            }}
            className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
          >
            {isExtracting ? "Extracting…" : "Extract"}
          </button>
        </div>
      )}

      {error && state === "error" ? (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error.detail || error.kind}
        </p>
      ) : null}
    </section>
  );
}
