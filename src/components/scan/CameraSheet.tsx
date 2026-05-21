/**
 * <CameraSheet /> — file-picker entry-point for the scan flow.
 *
 * MVP: uses `@tauri-apps/plugin-dialog`'s `open` to pick a single
 * image/PDF from disk on every target (desktop + mobile). The
 * native camera capture path on Android/iOS is a follow-up:
 *   TODO(task-15-followup): wire `navigator.mediaDevices.getUserMedia`
 *   for direct in-app capture on mobile. The file-picker path covers
 *   "Photos" on iOS / "Gallery" on Android in the meantime.
 *
 * Bytes are read via the typed Rust command `attachments.readPickedFile`
 * (see I2 in `specs/security-review.md`). `@tauri-apps/plugin-fs` would
 * reject paths outside the app data dir at runtime, so we route the
 * read through Rust which is allowed to touch user-picked paths.
 * This component never calls `invoke` directly.
 */

import { useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

import { attachments } from "@/lib/tauri";
import { useScanStore } from "@/stores/scan";
import { useToast } from "@/components/ui/Toast";
import { isRpcError } from "@/lib/rpc-error";

const ALLOWED_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "pdf", "heic"];

export interface CameraSheetProps {
  disabled?: boolean;
}

export function CameraSheet({ disabled = false }: CameraSheetProps) {
  const setImage = useScanStore((s) => s.setImage);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function handlePick() {
    if (busy || disabled) return;
    setBusy(true);
    try {
      const picked = await openDialog({
        multiple: false,
        directory: false,
        filters: [
          {
            name: "Receipt / document",
            extensions: ALLOWED_EXTENSIONS,
          },
        ],
      });
      if (typeof picked !== "string") return; // user cancelled

      const result = await attachments.readPickedFile(picked);
      const filename = picked.split(/[/\\]/).pop() ?? "scan";
      setImage({
        base64: result.bytesBase64,
        mimeType: result.mimeType,
        filename,
      });
    } catch (err) {
      if (isRpcError(err)) {
        toast.error(err.detail || err.kind);
      } else if (err instanceof Error) {
        toast.error(err.message);
      } else {
        toast.error("Failed to read file.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handlePick}
      disabled={busy || disabled}
      className="rounded-md bg-[var(--primary)] px-4 py-3 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
    >
      {busy ? "Reading…" : "Take a photo / Choose file"}
    </button>
  );
}
