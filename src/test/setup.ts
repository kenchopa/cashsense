/**
 * Vitest global setup.
 *
 * Loads `@testing-library/jest-dom` matchers (e.g. `toBeInTheDocument`)
 * so component/hook tests can use the extended assertions. The Vitest
 * config wires this file via `setupFiles`.
 */

import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  // RTL renderHook / render leave DOM nodes between tests; clean up.
  cleanup();
});
