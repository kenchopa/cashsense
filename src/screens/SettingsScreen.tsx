/**
 * <SettingsScreen /> — top-level settings layout.
 *
 * Task 7 wires the Categories section. Task 14 adds the "Recurring"
 * entry point (a button that opens a sheet hosting `<RecurringList />`).
 * Subsequent tasks add more sections (see TODOs below).
 */

import { useState } from "react";

import { AiProviderSettings } from "@/components/settings/AiProviderSettings";
import { AISettings } from "@/components/settings/AISettings";
import { CategoryManager } from "@/components/settings/CategoryManager";
import { OcrSettings } from "@/components/settings/OcrSettings";
import { RecurringList } from "@/components/recurring/RecurringList";
import { Sheet } from "@/components/ui/Sheet";

export function SettingsScreen() {
  const [recurringOpen, setRecurringOpen] = useState(false);

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="text-sm text-[var(--fg-muted)]">
          Manage categories, preferences, and integrations.
        </p>
      </header>

      <CategoryManager />

      <section
        aria-labelledby="recurring-section-heading"
        className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
      >
        <header className="flex items-center justify-between gap-2">
          <h2
            id="recurring-section-heading"
            className="text-base font-semibold text-[var(--fg)]"
          >
            Recurring
          </h2>
          <button
            type="button"
            onClick={() => setRecurringOpen(true)}
            data-testid="settings-open-recurring"
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            Manage
          </button>
        </header>
        <p className="text-xs text-[var(--fg-muted)]">
          Review and skip occurrences of your active recurring schedules.
        </p>
      </section>

      {/* Shared AI provider + credentials. Configured once; used by
          both AI feedback and Scanning below. */}
      <AiProviderSettings />

      <AISettings />

      <OcrSettings />

      <Sheet
        open={recurringOpen}
        onOpenChange={setRecurringOpen}
        title="Recurring schedules"
      >
        <RecurringList />
      </Sheet>

      {/* TODO: Task 13 follow-up — Privacy section (sendNotesToAi toggle is
          hard-coded off for the MVP per PRD §15; UI surface deferred). */}
      {/* TODO(frontend-shell): Theme override (Settings.ui.theme).
          Default is the system preference via prefers-color-scheme. */}
    </section>
  );
}
