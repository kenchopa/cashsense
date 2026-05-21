/**
 * SideNav — visible on `md` and up. Collapsed (icons only) on `md`,
 * expanded (icons + labels) on `lg`+. Active state mirrors BottomNav.
 */

import { NavLink } from "react-router-dom";

import type { NavItem } from "./nav";

export interface SideNavProps {
  items: NavItem[];
}

export function SideNav({ items }: SideNavProps) {
  return (
    <nav aria-label="Primary" className="flex h-full flex-col gap-1 px-2 py-4 pt-safe">
      <div className="px-2 pb-4 lg:px-3">
        <span className="text-sm font-semibold tracking-tight">Cashsense</span>
      </div>
      <ul className="flex flex-col gap-1">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.path}>
              <NavLink
                to={item.path}
                end={item.exact}
                className={({ isActive }) =>
                  [
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                    isActive
                      ? "bg-[var(--primary)] text-[var(--primary-fg)]"
                      : "text-[var(--fg-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]",
                  ].join(" ")
                }
              >
                <span className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center">
                  <Icon />
                </span>
                <span className="hidden lg:inline">{item.label}</span>
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
