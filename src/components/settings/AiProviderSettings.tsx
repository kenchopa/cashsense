/**
 * <AiProviderSettings /> — the shared AI configuration block.
 *
 * Both AI feedback and Scanning use the same provider + credentials —
 * this section is the one place users pick a model and (when relevant)
 * paste a key. Once configured, each feature has its own toggle.
 *
 * Provider options:
 *   - Claude Code (local CLI; no key; binary path field shown).
 *   - Anthropic API (paid; API key field shown).
 *   - OpenAI API     (paid; API key field shown).
 *
 * The toggle for AI feedback and Scanning are on their own sections
 * — see `<AISettings />` and `<OcrSettings />`.
 */

import { useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

import { ai } from "@/lib/tauri";
import { isRpcError } from "@/lib/rpc-error";
import type { AiProvider } from "@/lib/db-types";
import { useSettingsStore } from "@/stores/settings";
import { useToast } from "@/components/ui/Toast";

interface ProviderOption {
  value: Extract<AiProvider, "claudeCode" | "anthropic" | "openai">;
  label: string;
  description: string;
  needsKey: boolean;
}

const PROVIDERS: ProviderOption[] = [
  {
    value: "claudeCode",
    label: "Claude Code (local)",
    description:
      "Uses your locally-installed `claude` CLI. No API key needed — reuses your Claude Code session.",
    needsKey: false,
  },
  {
    value: "anthropic",
    label: "Anthropic API",
    description: "Direct Anthropic Messages API. Paid; needs an API key.",
    needsKey: true,
  },
  {
    value: "openai",
    label: "OpenAI API",
    description: "OpenAI Chat Completions API. Paid; needs an API key.",
    needsKey: true,
  },
];

function isHttpProvider(p: AiProvider): p is "anthropic" | "openai" {
  return p === "anthropic" || p === "openai";
}

function isPickable(
  p: AiProvider,
): p is "claudeCode" | "anthropic" | "openai" {
  return p === "claudeCode" || p === "anthropic" || p === "openai";
}

export function AiProviderSettings() {
  const toast = useToast();
  const settingsValue = useSettingsStore((s) => s.value);
  const patchSettings = useSettingsStore((s) => s.patch);

  // The dropdown is always usable — switching providers doesn't depend
  // on either feature being enabled. We default to claudeCode when
  // the persisted provider isn't one of the picker values.
  const provider: ProviderOption["value"] = isPickable(settingsValue.ai.provider)
    ? settingsValue.ai.provider
    : "claudeCode";
  const activeOption = PROVIDERS.find((p) => p.value === provider) ?? PROVIDERS[0]!;

  const [savingProvider, setSavingProvider] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [pathDraft, setPathDraft] = useState(settingsValue.claudeBinaryPath ?? "");
  const [savingPath, setSavingPath] = useState(false);

  async function handleProviderChange(e: ChangeEvent<HTMLSelectElement>) {
    const next = e.target.value as ProviderOption["value"];
    setSavingProvider(true);
    try {
      await patchSettings({ ai: { provider: next } });
      // Avoid POSTing the previous provider's key by accident if the
      // user types one in but then switches.
      setApiKey("");
      toast.success(
        `AI provider set to ${PROVIDERS.find((p) => p.value === next)?.label ?? next}.`,
      );
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to update AI provider.");
    } finally {
      setSavingProvider(false);
    }
  }

  async function handleSaveKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isHttpProvider(provider)) return;
    const trimmed = apiKey.trim();
    if (!trimmed) {
      toast.error("Paste an API key first.");
      return;
    }
    setSavingKey(true);
    try {
      await ai.setApiKey(provider, trimmed);
      toast.success("API key saved.");
      setApiKey("");
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to save API key.");
    } finally {
      setSavingKey(false);
    }
  }

  async function handleSavePath(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingPath(true);
    try {
      const trimmed = pathDraft.trim();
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
    <section
      aria-label="AI provider"
      data-testid="ai-provider-settings"
      className="flex flex-col gap-3 rounded-lg border border-[var(--border)] p-4"
    >
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">AI provider</h2>
        <p className="text-sm text-[var(--fg-muted)]">
          Configure the model and credentials once — both AI feedback
          and Scanning will use this provider. Toggle each feature on
          or off in its own section below.
        </p>
      </header>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-medium text-[var(--fg-muted)]">Provider</span>
        <select
          value={provider}
          onChange={handleProviderChange}
          disabled={savingProvider}
          data-testid="ai-provider-select"
          className={inputClass}
        >
          {PROVIDERS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
        <span className="text-xs text-[var(--fg-muted)]">
          {activeOption.description}
        </span>
      </label>

      {isHttpProvider(provider) ? (
        <form onSubmit={handleSaveKey} className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs font-medium text-[var(--fg-muted)]">
              {provider === "anthropic" ? "Anthropic API key" : "OpenAI API key"}
            </span>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste your API key (saved locally, never returned to the UI)"
              autoComplete="off"
              data-testid="ai-api-key-input"
              className={inputClass}
            />
          </label>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingKey || apiKey.trim() === ""}
              data-testid="ai-save-key-button"
              className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
            >
              {savingKey ? "Saving…" : "Save key"}
            </button>
          </div>
        </form>
      ) : null}

      {provider === "claudeCode" ? (
        <form onSubmit={handleSavePath} className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs font-medium text-[var(--fg-muted)]">
              Claude Code binary path (optional)
            </span>
            <input
              type="text"
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              placeholder="Leave blank to auto-discover"
              autoComplete="off"
              spellCheck={false}
              data-testid="ai-binary-path"
              className={inputClass}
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
      ) : null}
    </section>
  );
}

const inputClass =
  "w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30 disabled:opacity-50";
