/**
 * <ScanCapture /> — capture step of the scan flow.
 *
 * Shown when the FSM is in `idle` or `capturing`. Lets the user pick a
 * file (the camera-direct path is a follow-up), preview it as a
 * thumbnail, and click "Extract" to invoke the scan provider.
 *
 * Mode is read from `?mode=` for backwards compatibility — `expense` /
 * `income` keep their legacy explicit-mode flows — but the default is
 * `"auto"`, where Claude classifies the document and the user
 * confirms (or flips) the detected kind on the review screen.
 */

import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";

import type { ScanMode } from "@/stores/scan";
import { useScanStore } from "@/stores/scan";
import { CameraSheet } from "./CameraSheet";

function parseMode(raw: string | null): ScanMode {
  if (raw === "expense") return "expense";
  if (raw === "income") return "income";
  return "auto";
}

export function ScanCapture() {
  const [params] = useSearchParams();
  const queryMode = parseMode(params.get("mode"));

  const state = useScanStore((s) => s.state);
  const image = useScanStore((s) => s.image);
  const start = useScanStore((s) => s.start);
  const extract = useScanStore((s) => s.extract);
  const cancel = useScanStore((s) => s.cancel);
  const error = useScanStore((s) => s.error);

  // Auto-bootstrap into capturing on arrival.
  useEffect(() => {
    if (state === "idle") {
      start(queryMode);
    }
  }, [state, start, queryMode]);

  const isExtracting = state === "extracting";
  const hasImage = image !== null;

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Scan document</h1>
      <p className="text-sm text-[var(--fg-muted)]">
        Pick a photo or PDF of a receipt, payslip, or invoice. Claude
        Code will figure out whether it's an expense or income and
        extract the fields for your review.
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

      {error && state === "error" ? (
        <p role="alert" className="text-sm text-[var(--danger)]">
          {error.detail || error.kind}
        </p>
      ) : null}
    </section>
  );
}
