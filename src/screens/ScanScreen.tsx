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
import { useScanStore } from "@/stores/scan";

export function ScanScreen() {
  const state = useScanStore((s) => s.state);
  const reset = useScanStore((s) => s.reset);

  useEffect(() => {
    return () => {
      reset();
    };
  }, [reset]);

  if (state === "reviewing" || state === "confirming" || state === "saved") {
    return <ScanReview />;
  }
  // idle | capturing | extracting | error — capture step handles all of these.
  return <ScanCapture />;
}
