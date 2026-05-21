/**
 * App root — mounts the React Router data router.
 *
 * Screen scaffolds live in `src/screens/*`; the shell + navigation are
 * in `src/components/layout/*`. See `src/router.tsx` for the full route
 * table.
 */

import { RouterProvider } from "react-router-dom";

import { router } from "./router";

export default function App() {
  return <RouterProvider router={router} />;
}
