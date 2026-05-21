/**
 * <OcrSettings /> — Scanning section of the Settings screen.
 *
 * Two controls:
 *   * Provider dropdown — persisted via `settings.set({ ocr: { ... } })`.
 *     Only "off" and "mindee" are functional today; the other entries
 *     are present so the type stays aligned with the Rust DTO, but
 *     show "Not implemented" labels.
 *   * API-key input (masked) + Save button — calls `scan.setApiKey`,
 *     which writes the key to the on-disk secret store. The frontend
 *     never reads the key back; "Saved" toast is the only feedback.
 *
 * Hard rule (PRD §15-ish, security): the API key is NEVER kept in
 * frontend state any longer than this component lives. We don't show
 * it back, we don't log it, and we clear the input on success.
 */

import { useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

import { scan } from "@/lib/tauri";
import { isRpcError } from "@/lib/rpc-error";
import type { OcrProvider } from "@/lib/db-types";
import { useSettingsStore } from "@/stores/settings";
import { useToast } from "@/components/ui/Toast";

const PROVIDERS: { value: OcrProvider; label: string; available: boolean }[] = [
  { value: "off", label: "Off", available: true },
  { value: "mindee", label: "Mindee Expense Receipts", available: true },
  { value: "google", label: "Google Cloud Vision (not implemented)", available: false },
  { value: "textract", label: "AWS Textract (not implemented)", available: false },
];

export function OcrSettings() {
  const toast = useToast();
  const settingsValue = useSettingsStore((s) => s.value);
  const patchSettings = useSettingsStore((s) => s.patch);

  const provider = settingsValue.ocr.provider;
  const [apiKey, setApiKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [savingProvider, setSavingProvider] = useState(false);

  async function handleProviderChange(e: ChangeEvent<HTMLSelectElement>) {
    const next = e.target.value as OcrProvider;
    setSavingProvider(true);
    try {
      await patchSettings({
        ocr: { provider: next, enabled: next !== "off" },
      });
      toast.success("OCR provider updated.");
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to update OCR provider.");
    } finally {
      setSavingProvider(false);
    }
  }

  async function handleSaveKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!apiKey.trim()) {
      toast.error("Paste an API key first.");
      return;
    }
    if (provider === "off") {
      toast.error("Pick a provider before saving a key.");
      return;
    }
    setSavingKey(true);
    try {
      await scan.setApiKey(provider, apiKey.trim());
      toast.success("API key saved.");
      // Clear the input so the key doesn't linger in React state.
      setApiKey("");
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to save API key.");
    } finally {
      setSavingKey(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-[var(--border)] p-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Scanning</h2>
        <p className="text-sm text-[var(--fg-muted)]">
          Choose an OCR provider to extract receipt data. Without a
          provider Cashsense uses a deterministic stub so you can try
          the review flow without committing to a vendor.
        </p>
      </header>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-medium text-[var(--fg-muted)]">
          Provider
        </span>
        <select
          value={provider}
          onChange={handleProviderChange}
          disabled={savingProvider}
          className={inputClass}
        >
          {PROVIDERS.map((p) => (
            <option key={p.value} value={p.value} disabled={!p.available}>
              {p.label}
            </option>
          ))}
        </select>
      </label>

      <form onSubmit={handleSaveKey} className="flex flex-col gap-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium text-[var(--fg-muted)]">
            API key
          </span>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Paste your provider API key"
            autoComplete="off"
            className={inputClass}
          />
        </label>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingKey || provider === "off" || apiKey.trim() === ""}
            className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
          >
            {savingKey ? "Saving…" : "Save key"}
          </button>
        </div>
      </form>
    </section>
  );
}

const inputClass =
  "w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30";
