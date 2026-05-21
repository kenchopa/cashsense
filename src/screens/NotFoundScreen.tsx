// Scaffold: catch-all 404 route. Intentionally minimal.

import { Link } from "react-router-dom";

export function NotFoundScreen() {
  return (
    <section className="flex flex-col items-center justify-center gap-3 py-16 text-center">
      <p className="text-sm font-medium uppercase tracking-wide text-[var(--fg-muted)]">
        404
      </p>
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="max-w-sm text-sm text-[var(--fg-muted)]">
        The page you were looking for doesn't exist. Use the navigation to
        get back on track.
      </p>
      <Link
        to="/"
        className="inline-flex items-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-fg)] hover:opacity-90"
      >
        Go to Dashboard
      </Link>
    </section>
  );
}
