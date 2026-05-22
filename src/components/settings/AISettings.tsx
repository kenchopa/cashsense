/**
 * <AISettings /> — AI feedback feature flag.
 *
 * The provider + credentials live in `<AiProviderSettings />` above
 * this section. Here we just gate the dashboard insight card on the
 * `settings.ai.enabled` flag and expose the privacy disclosure + a
 * Test button to verify the wiring without leaving Settings.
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
  const aiEnabled = useSettingsStore((s) => s.value.ai.enabled);
  const aiProvider = useSettingsStore((s) => s.value.ai.provider);
  const patchSettings = useSettingsStore((s) => s.patch);

  const [savingEnabled, setSavingEnabled] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testHeadline, setTestHeadline] = useState<string | null>(null);
  const [disclosureOpen, setDisclosureOpen] = useState(false);

  // When flipping ON without a configured provider, default to
  // claudeCode so the user lands on a usable state instead of "off".
  async function handleEnabledChange(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.checked;
    setSavingEnabled(true);
    try {
      const needsProviderBootstrap =
        next && (aiProvider === "off" || aiProvider === "stub");
      await patchSettings({
        ai: needsProviderBootstrap
          ? { enabled: true, provider: "claudeCode" }
          : { enabled: next },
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
          "Couldn't generate an insight. Check the AI provider section above.",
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
          Get a short, friendly summary of each period on the dashboard.
          Uses the provider configured above. Only aggregated period
          summaries leave the app — see the disclosure for the exact
          list.
        </p>
      </header>

      <label className="flex items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-sm">
        <span className="flex flex-col">
          <span className="font-medium">Enable AI feedback</span>
          <span className="text-xs text-[var(--fg-muted)]">
            {aiEnabled
              ? "Insights appear on the dashboard for each period you view."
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
        description="The exact list of fields shipped to the AI provider for insights."
      >
        <div data-testid="ai-disclosure-content" className="flex flex-col gap-3 text-sm">
          <p>
            When AI feedback is enabled, Cashsense sends ONLY the following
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
          <p className="font-medium">We NEVER send (for AI feedback):</p>
          <ul className="list-disc pl-5">
            <li>Individual transactions.</li>
            <li>Transaction titles or notes.</li>
            <li>Merchant or source names.</li>
            <li>Payment methods.</li>
            <li>Attachments or receipt images.</li>
          </ul>
          <p className="text-xs text-[var(--fg-muted)]">
            (Scanning is a different pipeline — it does send the image
            you choose, that&rsquo;s the point. AI feedback never does.)
          </p>
          <p className="text-xs text-[var(--fg-muted)]">
            PRD &sect;15: only aggregates leave the app for insights.
            This list is enforced both by the type system and by a unit
            test that checks the serialised request never contains a
            sentinel raw value.
          </p>
        </div>
      </Sheet>
    </section>
  );
}
