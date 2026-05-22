/**
 * Transport-aware file picker.
 *
 * In Tauri (desktop) we use the native dialog + the typed Rust
 * `attachments.readPickedFile` command (the renderer can't read arbitrary
 * filesystem paths via `@tauri-apps/plugin-fs` — see I2 in
 * `specs/security-review.md`).
 *
 * In the browser (Docker deployment), we render a hidden `<input
 * type="file">`, await the change event, and read bytes via FileReader.
 * Result shape matches the Tauri path so call sites don't branch.
 */

import { attachments } from "@/lib/tauri";

const ALLOWED_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "pdf", "heic"];

export interface PickedFile {
  base64: string;
  mimeType: string;
  filename: string;
}

function isTauriRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown };
  return Boolean(w.__TAURI_INTERNALS__);
}

/**
 * Pick a single file. Returns `null` if the user cancelled, or throws
 * on read errors.
 */
export async function pickFile(): Promise<PickedFile | null> {
  if (isTauriRuntime()) {
    return pickFileTauri();
  }
  return pickFileBrowser();
}

async function pickFileTauri(): Promise<PickedFile | null> {
  // Imported lazily so the browser bundle doesn't try to resolve the
  // Tauri plugin at module-load time.
  const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
  const picked = await openDialog({
    multiple: false,
    directory: false,
    filters: [{ name: "Receipt / document", extensions: ALLOWED_EXTENSIONS }],
  });
  if (typeof picked !== "string") return null;
  const result = await attachments.readPickedFile(picked);
  const filename = picked.split(/[/\\]/).pop() ?? "file";
  return { base64: result.bytesBase64, mimeType: result.mimeType, filename };
}

async function pickFileBrowser(): Promise<PickedFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ALLOWED_EXTENSIONS.map((ext) => `.${ext}`).join(",");
    // Off-screen rather than `display: none` — some browsers refuse to
    // open a dialog for a fully-hidden input.
    input.style.position = "fixed";
    input.style.left = "-9999px";
    input.style.opacity = "0";
    document.body.appendChild(input);

    let settled = false;
    const cleanup = () => {
      if (input.parentNode) input.parentNode.removeChild(input);
    };

    // Modern Chrome / Firefox / Safari fire a native `cancel` event
    // when the user dismisses the file dialog. This is the right
    // signal — `window.focus` is unreliable (it can fire before the
    // change event, racing the file selection).
    input.addEventListener("cancel", () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(null);
    });

    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(reader.error ?? new Error("FileReader error"));
      };
      reader.onload = () => {
        if (settled) return;
        settled = true;
        // result is a data URL: "data:<mime>;base64,<...>"
        const dataUrl = String(reader.result ?? "");
        const commaIdx = dataUrl.indexOf(",");
        const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : "";
        cleanup();
        resolve({
          base64,
          mimeType: file.type || "application/octet-stream",
          filename: file.name,
        });
      };
      reader.readAsDataURL(file);
    });

    input.click();
  });
}
