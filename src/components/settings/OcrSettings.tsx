/**
 * <OcrSettings /> — Scanning section of the Settings screen.
 *
 * Scanning is powered by the user's locally-installed Claude Code CLI.
 * There are no API keys to manage; the user's existing `claude` install
 * is the credential.
 *
 * Two controls:
 *   * On/Off toggle — persisted via `settings.set({ ocr: { ... } })`.
 *     When on, scanning uses the `"claudeCode"` provider; when off the
 *     Rust side rejects extract calls with `NotConfigured`.
 *   * Binary-path override — optional text field. Empty means
 *     "auto-discover" (Rust tries ~/.claude/local/claude,
 *     ~/.npm-global/bin/claude, /opt/homebrew/bin/claude, etc., then
 *     `which claude`). The override is only needed when the user has
 *     a non-standard install location.
 */

import { useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

import { isRpcError } from "@/lib/rpc-error";
import { useSettingsStore } from "@/stores/settings";
import { useToast } from "@/components/ui/Toast";

export function OcrSettings() {
  const toast = useToast();
  const ocr = useSettingsStore((s) => s.value.ocr);
  const binaryPath = useSettingsStore((s) => s.value.claudeBinaryPath);
  const patchSettings = useSettingsStore((s) => s.patch);

  const enabled = ocr.provider === "claudeCode";
  const [savingProvider, setSavingProvider] = useState(false);
  const [pathDraft, setPathDraft] = useState(binaryPath ?? "");
  const [savingPath, setSavingPath] = useState(false);

  async function handleToggle(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.checked ? "claudeCode" : "off";
    setSavingProvider(true);
    try {
      await patchSettings({
        ocr: { provider: next, enabled: next === "claudeCode" },
      });
      toast.success(
        next === "claudeCode" ? "Scanning enabled." : "Scanning disabled.",
      );
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to update scanning setting.");
    } finally {
      setSavingProvider(false);
    }
  }

  async function handleSavePath(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingPath(true);
    try {
      const trimmed = pathDraft.trim();
      // Top-level — shared with the AI insights pipeline.
      await patchSettings({
        claudeBinaryPath: trimmed === "" ? null : trimmed,
      });
      toast.success(
        trimmed === ""
          ? "Binary path cleared — will auto-discover."
          : "Binary path saved.",
      );
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to save binary path.");
    } finally {
      setSavingPath(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-[var(--border)] p-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Scanning</h2>
        <p className="text-sm text-[var(--fg-muted)]">
          Cashsense uses your local Claude Code install to extract data
          from receipts and income documents. No extra API keys or
          subscriptions — your existing Claude Code session is reused.
        </p>
        <p className="text-xs text-[var(--fg-muted)]">
          Don't have it? Install with{" "}
          <code className="rounded bg-[var(--bg-muted)] px-1 py-0.5">
            npm i -g @anthropic-ai/claude-code
          </code>
          .
        </p>
      </header>

      <label className="flex items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-sm">
        <span className="flex flex-col">
          <span className="font-medium">Enable Claude Code scanning</span>
          <span className="text-xs text-[var(--fg-muted)]">
            {enabled
              ? "Scanned data is reviewed before saving (always)."
              : "Off — scan buttons surface a configuration error."}
          </span>
        </span>
        <input
          type="checkbox"
          checked={enabled}
          onChange={handleToggle}
          disabled={savingProvider}
          className="h-4 w-4"
          data-testid="ocr-enable-toggle"
        />
      </label>

      <form onSubmit={handleSavePath} className="flex flex-col gap-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium text-[var(--fg-muted)]">
            Claude Code binary path (optional, shared with AI feedback)
          </span>
          <input
            type="text"
            value={pathDraft}
            onChange={(e) => setPathDraft(e.target.value)}
            placeholder="Leave blank to auto-discover"
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
            data-testid="ocr-binary-path"
          />
          <span className="text-xs text-[var(--fg-muted)]">
            Only needed if the binary lives somewhere unusual. Auto-discovery
            checks <code>~/.claude/local/claude</code>,{" "}
            <code>~/.npm-global/bin/claude</code>,{" "}
            <code>/opt/homebrew/bin/claude</code>, etc.
          </span>
        </label>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingPath}
            className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
          >
            {savingPath ? "Saving…" : "Save path"}
          </button>
        </div>
      </form>
    </section>
  );
}

const inputClass =
  "w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30";
