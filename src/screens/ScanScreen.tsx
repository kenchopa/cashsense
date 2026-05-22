/**
 * <ScanScreen /> — top-level route for the scan flow.
 *
 * Renders one of <ScanCapture /> or <ScanReview /> based on the FSM
 * state. On unmount we reset the store so the next visit starts in
 * `idle` — otherwise the user could land back on the review screen
 * for a stale extraction.
 *
 * The mandatory review gate (PRD §8.4) lives in <ScanReview />; this
 * screen just routes between the two phases.
 */

import { useEffect } from "react";

import { ScanCapture } from "@/components/scan/ScanCapture";
import { ScanReview } from "@/components/scan/ScanReview";
import { isMobilePlatform } from "@/lib/platform";
import { useScanStore } from "@/stores/scan";

export function ScanScreen() {
  const state = useScanStore((s) => s.state);
  const reset = useScanStore((s) => s.reset);

  useEffect(() => {
    return () => {
      reset();
    };
  }, [reset]);

  // Scanning relies on spawning the local `claude` CLI, which the iOS /
  // Android sandbox doesn't allow. Surface a clear message instead of
  // a confusing extraction error if the user deep-links here on mobile.
  if (isMobilePlatform()) {
    return (
      <section className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-elevated)] px-6 py-10 text-center">
        <h1 className="text-lg font-semibold">Scanning is desktop-only</h1>
        <p className="max-w-sm text-sm text-[var(--fg-muted)]">
          Receipt and income-document scanning uses your locally-installed
          Claude Code CLI, which isn't available on mobile. Use the
          Add income / Add expense flow to enter transactions manually.
        </p>
      </section>
    );
  }

  if (state === "reviewing" || state === "confirming" || state === "saved") {
    return <ScanReview />;
  }
  // idle | capturing | extracting | error — capture step handles all of these.
  return <ScanCapture />;
}
