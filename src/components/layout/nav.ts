/**
 * Shared navigation config used by both `SideNav` and `BottomNav`.
 *
 * Keeping this in one place ensures the two navigators never drift —
 * if we add a new top-level screen we update one array.
 */

import type { ComponentType, SVGProps } from "react";

import {
  BarChartIcon,
  CameraIcon,
  GearIcon,
  HomeIcon,
  ListIcon,
} from "./icons";

export type IconComponent = ComponentType<SVGProps<SVGSVGElement>>;

export interface NavItem {
  label: string;
  path: string;
  icon: IconComponent;
  /** When true, the item matches via exact path equality (not prefix). */
  exact?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", path: "/", icon: HomeIcon, exact: true },
  { label: "Transactions", path: "/transactions", icon: ListIcon },
  { label: "Scan", path: "/scan", icon: CameraIcon },
  { label: "Overview", path: "/overview", icon: BarChartIcon },
  { label: "Settings", path: "/settings", icon: GearIcon },
];

/**
 * Resolve a human-readable title for the top bar based on the
 * current pathname. Falls back to "Cashsense" if no nav item matches.
 */
export function titleFor(pathname: string): string {
  // Detail routes get a sensible parent-based title.
  if (pathname.startsWith("/transactions/new")) return "New transaction";
  if (pathname.startsWith("/transactions/")) return "Transaction";

  for (const item of NAV_ITEMS) {
    if (item.exact ? pathname === item.path : pathname.startsWith(item.path)) {
      return item.label;
    }
  }
  return "Cashsense";
}

/**
 * Whether a nav item should appear "active" for a given pathname.
 * Exact items match only equality; prefix items match `startsWith`.
 */
export function isActive(item: NavItem, pathname: string): boolean {
  return item.exact ? pathname === item.path : pathname.startsWith(item.path);
}
