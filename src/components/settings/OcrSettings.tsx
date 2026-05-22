/**
 * <OcrSettings /> — scanning feature flag.
 *
 * Configuration of the underlying provider + credentials lives in
 * `<AiProviderSettings />` (both AI feedback and Scanning share the
 * same model + API key). This section is just the on/off toggle for
 * the scanner UI.
 */

import { useState } from "react";
import type { ChangeEvent } from "react";

import { isRpcError } from "@/lib/rpc-error";
import { useSettingsStore } from "@/stores/settings";
import { useToast } from "@/components/ui/Toast";

export function OcrSettings() {
  const toast = useToast();
  const enabled = useSettingsStore((s) => s.value.ocr.enabled);
  const aiProvider = useSettingsStore((s) => s.value.ai.provider);
  const patchSettings = useSettingsStore((s) => s.patch);

  const [saving, setSaving] = useState(false);

  const providerLabel =
    aiProvider === "claudeCode"
      ? "Claude Code"
      : aiProvider === "anthropic"
        ? "Anthropic API"
        : aiProvider === "openai"
          ? "OpenAI API"
          : "the configured provider";

  async function handleToggle(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.checked;
    setSaving(true);
    try {
      await patchSettings({ ocr: { enabled: next } });
      toast.success(next ? "Scanning enabled." : "Scanning disabled.");
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to update scanning setting.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-label="Scanning settings"
      data-testid="ocr-settings"
      className="flex flex-col gap-3 rounded-lg border border-[var(--border)] p-4"
    >
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Scanning</h2>
        <p className="text-sm text-[var(--fg-muted)]">
          Extract receipt and income-document data from photos / PDFs.
          Uses {providerLabel} (set above). Every result is reviewed
          before saving.
        </p>
      </header>

      <label className="flex items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-sm">
        <span className="flex flex-col">
          <span className="font-medium">Enable scanning</span>
          <span className="text-xs text-[var(--fg-muted)]">
            {enabled
              ? "Scan buttons show up in the dashboard and bottom nav."
              : "Off — scan buttons are hidden."}
          </span>
        </span>
        <input
          type="checkbox"
          checked={enabled}
          onChange={handleToggle}
          disabled={saving}
          aria-label="Enable scanning"
          data-testid="ocr-enable-toggle"
          className="h-4 w-4 accent-[var(--primary)]"
        />
      </label>
    </section>
  );
}
