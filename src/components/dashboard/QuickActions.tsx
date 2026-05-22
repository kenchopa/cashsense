/**
 * <QuickActions /> — primary actions on the dashboard.
 *
 * On md+ we expand the grid to a single row. Icons are reused from
 * `@/components/layout/icons.tsx`. Scanning uses the auto-detect path
 * (Claude classifies expense vs. income), so there's a single "Scan
 * document" entry rather than separate receipt/income buttons.
 */

import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import type { ReactNode } from "react";

import {
  CameraIcon,
  TrendingDownIcon,
  TrendingUpIcon,
} from "@/components/layout/icons";
import { isMobilePlatform } from "@/lib/platform";

interface ActionDef {
  label: string;
  to: string;
  icon: ReactNode;
  testId: string;
}

const ACTIONS: ActionDef[] = [
  {
    label: "Add income",
    to: "/transactions/new?kind=income",
    icon: <TrendingUpIcon className="h-6 w-6 text-[var(--success)]" />,
    testId: "quick-add-income",
  },
  {
    label: "Add expense",
    to: "/transactions/new?kind=expense",
    icon: <TrendingDownIcon className="h-6 w-6 text-[var(--danger)]" />,
    testId: "quick-add-expense",
  },
  {
    label: "Scan document",
    to: "/scan",
    icon: <CameraIcon className="h-6 w-6 text-[var(--fg)]" />,
    testId: "quick-scan-document",
  },
];

export function QuickActions() {
  const navigate = useNavigate();
  // Scanner needs subprocess execution, which isn't available on iOS /
  // Android. Drop the scan buttons on mobile so users don't tap dead
  // entry points. See `src/lib/platform.ts`.
  const actions = useMemo(
    () =>
      isMobilePlatform()
        ? ACTIONS.filter((a) => !a.to.startsWith("/scan"))
        : ACTIONS,
    [],
  );

  return (
    <section
      aria-label="Quick actions"
      className="grid grid-cols-2 gap-3 md:grid-cols-4"
      data-testid="quick-actions"
    >
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          onClick={() => navigate(action.to)}
          data-testid={action.testId}
          className="flex flex-col items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-left text-sm font-medium hover:bg-[var(--bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          {action.icon}
          <span>{action.label}</span>
        </button>
      ))}
    </section>
  );
}
