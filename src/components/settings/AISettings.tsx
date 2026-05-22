/**
 * <AISettings /> — AI feedback section of the Settings screen.
 *
 * AI insights are powered by the user's locally-installed Claude Code
 * CLI — the same binary the scanner uses. There are no API keys to
 * manage; the user's existing `claude` install is the credential.
 *
 * The PRD §15 privacy contract is unchanged: only aggregated period
 * summaries leave the app. The "What we send" disclosure below lists
 * exactly what the AI sees so the user can audit it.
 *
 * The Claude Code binary path is a *shared* setting (top-level
 * `claudeBinaryPath`) configured in the Scanning section. We don't
 * duplicate the input here — we just point users at it.
 */

import { useState } from "react";
import type { ChangeEvent } from "react";

import { isRpcError } from "@/lib/rpc-error";
import { useSettingsStore } from "@/stores/settings";
import { useInsightsStore } from "@/stores/insights";
import { useToast } from "@/components/ui/Toast";
import { Sheet } from "@/components/ui/Sheet";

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

  const aiEnabled = settingsValue.ai.enabled && settingsValue.ai.provider === "claudeCode";
  const [savingEnabled, setSavingEnabled] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testHeadline, setTestHeadline] = useState<string | null>(null);
  const [disclosureOpen, setDisclosureOpen] = useState(false);

  async function handleEnabledChange(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.checked;
    setSavingEnabled(true);
    try {
      // Flip both `enabled` and `provider` together — they're really
      // the same boolean to the user. Off → provider=off,enabled=false;
      // on → provider=claudeCode,enabled=true.
      await patchSettings({
        ai: {
          enabled: next,
          provider: next ? "claudeCode" : "off",
        },
      });
      toast.success(next ? "AI feedback enabled." : "AI feedback disabled.");
    } catch (err) {
      if (isRpcError(err)) toast.error(err.detail || err.kind);
      else toast.error("Failed to update AI feedback setting.");
    } finally {
      setSavingEnabled(false);
    }
  }

  async function handleTest() {
    if (!aiEnabled) return;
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
        toast.error(
          "Couldn't generate an insight. Check that Claude Code is installed and that the binary path in Scanning is correct.",
        );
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
          When enabled, Cashsense uses your local Claude Code CLI to
          generate short, friendly feedback about each period — no extra
          API keys or subscriptions. Only aggregated period summaries
          leave the app (never individual transactions or notes).
        </p>
        <p className="text-xs text-[var(--fg-muted)]">
          The Claude Code binary is shared with Scanning. If
          auto-discovery isn&rsquo;t finding it, set the path in the
          Scanning section.
        </p>
      </header>

      <label className="flex items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-sm">
        <span className="flex flex-col">
          <span className="font-medium">Enable AI feedback</span>
          <span className="text-xs text-[var(--fg-muted)]">
            {aiEnabled
              ? "Insights run through your local Claude Code install."
              : "Off — the dashboard insight card stays empty."}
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

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setDisclosureOpen(true)}
          data-testid="ai-disclosure-open"
          className="text-xs font-medium text-[var(--primary)] underline-offset-2 hover:underline"
        >
          What we send
        </button>
        {aiEnabled ? (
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
      </div>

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
        description="The exact list of fields shipped to Claude Code when AI is enabled."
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
            value. Switching to the local Claude Code CLI does not
            change this contract &mdash; only the transport.
          </p>
        </div>
      </Sheet>
    </section>
  );
}
