/**
 * Top-level router.
 *
 * `<AppShell />` is the layout wrapper for every route — it renders the
 * top bar, the side/bottom navigation, the toast region, and an
 * `<Outlet />` where the per-route screen lands.
 *
 * Routes:
 *   /                       → DashboardScreen
 *   /transactions           → TransactionsScreen
 *   /transactions/new       → NewTransactionScreen
 *   /transactions/:id       → TransactionDetailScreen
 *   /scan                   → ScanScreen
 *   /overview               → OverviewScreen
 *   /settings               → SettingsScreen
 *   *                       → NotFoundScreen
 *
 * NOTE: Detail and "new" routes are pages, not modal routes. The plan
 * said to pick one and stay consistent; pages keep the URL shareable
 * and the back-button behaviour obvious, which is more important on
 * mobile than the modal-route polish.
 */

import { createBrowserRouter } from "react-router-dom";

import { AppShell } from "@/components/layout/AppShell";
import { DashboardScreen } from "@/screens/DashboardScreen";
import { NewTransactionScreen } from "@/screens/NewTransactionScreen";
import { NotFoundScreen } from "@/screens/NotFoundScreen";
import { OverviewScreen } from "@/screens/OverviewScreen";
import { ScanScreen } from "@/screens/ScanScreen";
import { SettingsScreen } from "@/screens/SettingsScreen";
import { TransactionDetailScreen } from "@/screens/TransactionDetailScreen";
import { TransactionsScreen } from "@/screens/TransactionsScreen";

export const router = createBrowserRouter([
  {
    path: "/",
    element: <AppShell />,
    children: [
      { index: true, element: <DashboardScreen /> },
      { path: "transactions", element: <TransactionsScreen /> },
      { path: "transactions/new", element: <NewTransactionScreen /> },
      { path: "transactions/:id", element: <TransactionDetailScreen /> },
      { path: "scan", element: <ScanScreen /> },
      { path: "overview", element: <OverviewScreen /> },
      { path: "settings", element: <SettingsScreen /> },
      { path: "*", element: <NotFoundScreen /> },
    ],
  },
]);
