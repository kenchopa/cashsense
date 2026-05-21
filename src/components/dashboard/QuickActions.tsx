/**
 * <QuickActions /> — 2x2 grid of primary actions on the dashboard.
 *
 * On md+ we expand the grid to a single 4-column row. Icons are reused
 * from `@/components/layout/icons.tsx`; we picked `TrendingUpIcon`,
 * `TrendingDownIcon` and `CameraIcon` (plus `FileTextIcon` for "scan
 * income document") to stay consistent with the bottom-nav language.
 */

import { useNavigate } from "react-router-dom";
import type { ReactNode } from "react";

import {
  CameraIcon,
  FileTextIcon,
  TrendingDownIcon,
  TrendingUpIcon,
} from "@/components/layout/icons";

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
    label: "Scan receipt",
    to: "/scan?mode=expense",
    icon: <CameraIcon className="h-6 w-6 text-[var(--fg)]" />,
    testId: "quick-scan-receipt",
  },
  {
    label: "Scan income document",
    to: "/scan?mode=income",
    icon: <FileTextIcon className="h-6 w-6 text-[var(--fg)]" />,
    testId: "quick-scan-income",
  },
];

export function QuickActions() {
  const navigate = useNavigate();

  return (
    <section
      aria-label="Quick actions"
      className="grid grid-cols-2 gap-3 md:grid-cols-4"
      data-testid="quick-actions"
    >
      {ACTIONS.map((action) => (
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
