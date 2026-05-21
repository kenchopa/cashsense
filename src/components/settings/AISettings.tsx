/**
 * <AISettings /> — AI feedback section of the Settings screen.
 *
 * Mirrors <OcrSettings /> in structure. The differences:
 *   * AI is OFF by default (PRD §15) — there's an explicit enabled
 *     toggle in addition to the provider dropdown.
 *   * A "What we send" disclosure sheet shows the exact list of
 *     aggregate fields we ship to the provider, so the user can verify
 *     no raw transaction data leaves the device.
 *   * A "Test" button generates an insight for the current month
 *     against the active provider so the user can confirm the wiring
 *     works without leaving the settings screen.
 *
 * Hard rules (PRD §15 / security):
 *   * The API key is NEVER kept in frontend state any longer than this
 *     component lives — we never echo it back, never log it, and clear
 *     the input on save.
 *   * The provider is wired via `ai.setApiKey`, which writes to a
 *     chmod-0600 secrets file on disk.
 *   * The disclosure copy lists exactly what is sent (totals, category
 *     breakdown, deltas, recurring summary) — keep it in sync with
 *     `src-tauri/src/ai/types.rs::InsightRequest`.
 */

import { useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

import { ai } from "@/lib/tauri";
import { isRpcError } from "@/lib/rpc-error";
import type { AiProvider } from "@/lib/db-types";
import { useSettingsStore } from "@/stores/settings";
import { useInsightsStore } from "@/stores/insights";
import { useToast } from "@/components/ui/Toast";
import { Sheet } from "@/components/ui/Sheet";

const PROVIDERS: { value: AiProvider; label: string; available: boolean }[] = [
  { value: "off", label: "Off", available: true },
  { value: "anthropic", label: "Anthropic Claude", available: true },
  { value: "openai", label: "OpenAI (not implemented)", available: false },
];

function currentMonthPeriod(): { periodStart: string; periodEnd: string } {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const firstOfNext = new Date(year, month, 1);
  const lastOfThis = new Date(firstOfNext.getTime() - 86_400_000);
  const pad = (n: number): string => n.toString().padStart(2, "0");
  return {
    periodStart: `${year}-${pad(month)}-01`,
    periodEnd: `${lastOfThis.getFullYear()}-${pad(lastOfThis.getMonth() + 1)}-${pad(lastOfThis.getDate())}`,
  };
}

export function AISettings() {
  const toast = useToast();
  const settingsValue = useSettingsStore((s) => s.value);
  const patchSettings = useSettingsStore((s) => s.patch);

  const aiEnabled = settingsValue.ai.enabled;
  const provider = settingsValue.ai.provider;

  const [apiKey, setApiKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [savingProvider, setSavingProvider] = useState(false);
  const [savingEnabled, setSavingEnabled] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testHeadline, setTestHeadline] = useState<string | null>(null);
  const [disclosureOpen, setDisclosureOpen] = useState(false);

  async function handleEnabledChange(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.checked;
    setSavingEnabled(true);
    try {
      await patchSettings({ ai: { enabled: next } });
      toast.success(next ? "AI enabled." : "AI disabled.");
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to update AI toggle.");
    } finally {
      setSavingEnabled(false);
    }
  }

  async function handleProviderChange(e: ChangeEvent<HTMLSelectElement>) {
    const next = e.target.value as AiProvider;
    setSavingProvider(true);
    try {
      await patchSettings({ ai: { provider: next } });
      toast.success("AI provider updated.");
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to update AI provider.");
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
      await ai.setApiKey(provider, apiKey.trim());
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

  async function handleTest() {
    if (!aiEnabled || provider === "off") return;
    setTesting(true);
    setTestHeadline(null);
    try {
      const { periodStart, periodEnd } = currentMonthPeriod();
      const insight = await useInsightsStore.getState().generate({
        periodType: "month",
        periodStart,
        periodEnd,
      });
      if (insight) {
        try {
          const parsed: unknown = JSON.parse(insight.payloadJson);
          const headline =
            parsed && typeof parsed === "object" && parsed !== null && "headline" in parsed
              ? String((parsed as Record<string, unknown>).headline ?? "")
              : "";
          setTestHeadline(headline || "Insight generated.");
          toast.success("Insight generated.");
        } catch {
          setTestHeadline("Insight generated.");
          toast.success("Insight generated.");
        }
      } else {
        toast.error("Couldn't generate an insight. Check the AI provider settings.");
      }
    } finally {
      setTesting(false);
    }
  }

  return (
    <section
      aria-label="AI feedback settings"
      data-testid="ai-settings"
      className="flex flex-col gap-3 rounded-lg border border-[var(--border)] p-4"
    >
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">AI feedback</h2>
        <p className="text-sm text-[var(--fg-muted)]">
          AI is off by default. When enabled, only aggregated period
          summaries are sent &mdash; never individual transactions or
          notes. See the disclosure below for the exact list.
        </p>
      </header>

      <label className="flex items-center justify-between gap-2 text-sm">
        <span>
          <span className="font-medium">Enable AI feedback</span>
          <span className="block text-xs text-[var(--fg-muted)]">
            Turn on to allow Cashsense to call the configured provider.
          </span>
        </span>
        <input
          type="checkbox"
          checked={aiEnabled}
          onChange={handleEnabledChange}
          disabled={savingEnabled}
          aria-label="Enable AI feedback"
          data-testid="ai-enabled-toggle"
          className="h-4 w-4 accent-[var(--primary)]"
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs font-medium text-[var(--fg-muted)]">Provider</span>
        <select
          value={provider}
          onChange={handleProviderChange}
          disabled={savingProvider || !aiEnabled}
          data-testid="ai-provider-select"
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
          <span className="text-xs font-medium text-[var(--fg-muted)]">API key</span>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Paste your provider API key"
            autoComplete="off"
            disabled={!aiEnabled || provider === "off"}
            data-testid="ai-api-key-input"
            className={inputClass}
          />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setDisclosureOpen(true)}
            data-testid="ai-disclosure-open"
            className="text-xs font-medium text-[var(--primary)] underline-offset-2 hover:underline"
          >
            What we send
          </button>
          <div className="flex gap-2">
            {aiEnabled && provider !== "off" ? (
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                data-testid="ai-test-button"
                className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm font-medium hover:bg-[var(--bg-muted)] disabled:opacity-50"
              >
                {testing ? "Testing…" : "Test"}
              </button>
            ) : null}
            <button
              type="submit"
              disabled={
                savingKey || !aiEnabled || provider === "off" || apiKey.trim() === ""
              }
              data-testid="ai-save-key-button"
              className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] disabled:opacity-50"
            >
              {savingKey ? "Saving…" : "Save key"}
            </button>
          </div>
        </div>
      </form>

      {testHeadline ? (
        <p
          role="status"
          data-testid="ai-test-headline"
          className="rounded-md border border-[var(--border)] bg-[var(--bg-muted)] px-3 py-2 text-sm"
        >
          {testHeadline}
        </p>
      ) : null}

      <Sheet
        open={disclosureOpen}
        onOpenChange={setDisclosureOpen}
        title="What we send"
        description="The exact list of fields shipped to the AI provider when AI is enabled."
      >
        <div data-testid="ai-disclosure-content" className="flex flex-col gap-3 text-sm">
          <p>
            When AI is enabled, Cashsense sends ONLY the following
            aggregates for the period you&rsquo;re viewing:
          </p>
          <ul className="list-disc pl-5">
            <li>Period type, start, and end dates.</li>
            <li>Default currency.</li>
            <li>
              Totals: income, expense, net (all in cents), and
              transaction count.
            </li>
            <li>
              Category breakdown: category name + kind + total cents
              per category.
            </li>
            <li>Previous-period totals (for delta context).</li>
            <li>
              Recurring summary: count and total of upcoming recurring
              costs in the next 30 days.
            </li>
          </ul>
          <p className="font-medium">We NEVER send:</p>
          <ul className="list-disc pl-5">
            <li>Individual transactions.</li>
            <li>Transaction titles or notes.</li>
            <li>Merchant or source names.</li>
            <li>Payment methods.</li>
            <li>Attachments or receipt images.</li>
          </ul>
          <p className="text-xs text-[var(--fg-muted)]">
            PRD &sect;15: only aggregates leave the app. This list is
            enforced both by the type system and by a unit test that
            checks the serialised request never contains a sentinel raw
            value.
          </p>
        </div>
      </Sheet>
    </section>
  );
}

const inputClass =
  "w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30 disabled:opacity-50";
