/**
 * BottomNav — visible only on `<md` screens.
 *
 * Includes a central "+" Quick-Actions button that opens a Sheet with
 * shortcuts to:
 *   - Add income     (→ /transactions/new?kind=income)
 *   - Add expense    (→ /transactions/new?kind=expense)
 *   - Scan receipt   (→ /scan?mode=expense)
 *   - Scan income    (→ /scan?mode=income)
 *
 * Tasks 6 (transactions) and 11/12 (scan) will honour those query
 * params when they implement the real screens; for now the routes
 * just navigate — the screens render placeholders.
 */

import { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";

import { PlusIcon, TrendingDownIcon, TrendingUpIcon, CameraIcon, FileTextIcon } from "./icons";
import type { NavItem } from "./nav";
import { Sheet } from "@/components/ui/Sheet";

export interface BottomNavProps {
  items: NavItem[];
}

interface QuickAction {
  label: string;
  description: string;
  to: string;
  icon: typeof PlusIcon;
}

const QUICK_ACTIONS: QuickAction[] = [
  {
    label: "Add income",
    description: "Manually log money in",
    to: "/transactions/new?kind=income",
    icon: TrendingUpIcon,
  },
  {
    label: "Add expense",
    description: "Manually log money out",
    to: "/transactions/new?kind=expense",
    icon: TrendingDownIcon,
  },
  {
    label: "Scan receipt",
    description: "Capture an expense from a photo",
    to: "/scan?mode=expense",
    icon: CameraIcon,
  },
  {
    label: "Scan income document",
    description: "Capture an income from a document",
    to: "/scan?mode=income",
    icon: FileTextIcon,
  },
];

export function BottomNav({ items }: BottomNavProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const navigate = useNavigate();

  // Split the nav items around the central FAB. We render the first
  // two on the left and the rest on the right so the FAB stays
  // visually centred regardless of item count (5 items → 2 + FAB + 3
  // tabs gives a fairly balanced split).
  const leftItems = items.slice(0, 2);
  const rightItems = items.slice(2);

  const onAction = (to: string) => {
    setSheetOpen(false);
    navigate(to);
  };

  return (
    <>
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--border)] bg-[var(--bg-elevated)] pb-safe md:hidden"
      >
        <ul className="mx-auto flex w-full max-w-md items-stretch justify-between">
          {leftItems.map((item) => (
            <NavTab key={item.path} item={item} />
          ))}
          <li className="relative flex items-center justify-center">
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              aria-label="Quick actions"
              className="-mt-6 inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-fg)] shadow-lg hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
            >
              <PlusIcon />
            </button>
          </li>
          {rightItems.map((item) => (
            <NavTab key={item.path} item={item} />
          ))}
        </ul>
      </nav>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen} title="Quick actions">
        <ul className="flex flex-col gap-2">
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            return (
              <li key={action.to}>
                <button
                  type="button"
                  onClick={() => onAction(action.to)}
                  className="flex w-full items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-left transition-colors hover:bg-[var(--bg-muted)]"
                >
                  <span className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-[var(--bg-muted)] text-[var(--fg)]">
                    <Icon />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-medium">{action.label}</span>
                    <span className="text-xs text-[var(--fg-muted)]">{action.description}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </>
  );
}

interface NavTabProps {
  item: NavItem;
}

function NavTab({ item }: NavTabProps) {
  const Icon = item.icon;
  return (
    <li className="flex-1">
      <NavLink
        to={item.path}
        end={item.exact}
        className={({ isActive }) =>
          [
            "flex h-14 flex-col items-center justify-center gap-1 text-[10px] transition-colors",
            isActive ? "text-[var(--primary)]" : "text-[var(--fg-muted)] hover:text-[var(--fg)]",
          ].join(" ")
        }
      >
        <Icon />
        <span>{item.label}</span>
      </NavLink>
    </li>
  );
}
