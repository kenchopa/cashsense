/**
 * Recurring schedules store.
 *
 * Mirrors the pattern of the other Cashsense stores (see
 * `src/stores/README.md`):
 *   - `active`   — every active schedule (today onwards) for the user.
 *   - `upcoming` — expanded occurrences over a rolling window.
 *   - `status`/`error` — last load lifecycle.
 *
 * Mutations are non-optimistic: schedule create/advance happens server
 * side and we refetch the affected slice on success. The lists are
 * small enough that the round-trip is invisible, and rollback logic
 * isn't worth the complexity for a low-frequency surface.
 */

import { create } from "zustand";

import { recurring as recurringApi } from "@/lib/tauri";
import type {
  NewRecurringScheduleInput,
  RecurringSchedule,
  RecurringSchedulePatchInput,
  UpcomingRecurring,
} from "@/lib/db-types";
import { isRpcError, type RpcError } from "@/lib/rpc-error";

import { useTransactionsStore } from "./transactions";
import type { StoreStatus } from "./transactions";

export interface RecurringState {
  active: RecurringSchedule[];
  upcoming: UpcomingRecurring[];
  /** Window (days) used by the most recent `loadUpcoming`, for refetches. */
  upcomingWindowDays: number;
  status: StoreStatus;
  error: RpcError | null;

  loadActive: () => Promise<void>;
  loadUpcoming: (days?: number) => Promise<void>;
  create: (input: NewRecurringScheduleInput) => Promise<RecurringSchedule>;
  advance: (id: string, nextDueDate: string) => Promise<void>;
  /**
   * Stop a schedule. `deleteFuture` mirrors the backend flag — when true,
   * strictly-future materialised rows are removed; past entries remain.
   * Invalidates the active + upcoming slices on success.
   */
  remove: (scheduleId: string, deleteFuture: boolean) => Promise<void>;
  /**
   * Patch a schedule's shape. Any shape change re-materialises the future
   * window server-side; the store then refreshes the active and upcoming
   * lists.
   */
  update: (
    scheduleId: string,
    patch: RecurringSchedulePatchInput,
  ) => Promise<RecurringSchedule>;
  invalidate: () => Promise<void>;
}

const DEFAULT_UPCOMING_DAYS = 30;

function captureRpcError(err: unknown): RpcError {
  if (isRpcError(err)) return err;
  throw err;
}

export const useRecurringStore = create<RecurringState>((set, get) => ({
  active: [],
  upcoming: [],
  upcomingWindowDays: DEFAULT_UPCOMING_DAYS,
  status: "idle",
  error: null,

  loadActive: async () => {
    set({ status: "loading", error: null });
    try {
      const active = await recurringApi.listActive();
      set({ active, status: "ready" });
    } catch (err) {
      set({ status: "error", error: captureRpcError(err) });
    }
  },

  loadUpcoming: async (days = DEFAULT_UPCOMING_DAYS) => {
    set({ status: "loading", error: null, upcomingWindowDays: days });
    try {
      const upcoming = await recurringApi.upcoming(days);
      set({ upcoming, status: "ready" });
    } catch (err) {
      set({ status: "error", error: captureRpcError(err) });
    }
  },

  create: async (input) => {
    try {
      const created = await recurringApi.create(input);
      // Refresh `active` so callers see the new schedule without a
      // manual reload. We deliberately don't refresh `upcoming` here:
      // `recurring_upcoming` expands the schedule via the server side
      // expander, which is the source of truth; callers that show
      // upcoming widgets call `loadUpcoming` themselves on mount.
      void get().loadActive();
      return created;
    } catch (err) {
      set({ error: captureRpcError(err) });
      throw err;
    }
  },

  advance: async (id, nextDueDate) => {
    try {
      await recurringApi.advance(id, nextDueDate);
      // Reload both slices — `active` to pick up the new nextDueDate,
      // and `upcoming` (over the last-used window) to drop the now-
      // recorded occurrence.
      await Promise.all([get().loadActive(), get().loadUpcoming(get().upcomingWindowDays)]);
    } catch (err) {
      set({ error: captureRpcError(err) });
      throw err;
    }
  },

  remove: async (scheduleId, deleteFuture) => {
    try {
      await recurringApi.remove(scheduleId, deleteFuture);
      // Future occurrences may have been wiped — refresh the transactions
      // store so list views drop the deleted rows. The recurring slices
      // also need a refresh to expel the now-gone schedule.
      await Promise.all([
        get().loadActive(),
        get().loadUpcoming(get().upcomingWindowDays),
        useTransactionsStore.getState().invalidate(),
      ]);
    } catch (err) {
      set({ error: captureRpcError(err) });
      throw err;
    }
  },

  update: async (scheduleId, patch) => {
    try {
      const updated = await recurringApi.update(scheduleId, patch);
      // A shape change re-materialises future rows server-side. Refetch
      // the transactions store too so the list view picks up the new
      // dates / dropped old ones.
      await Promise.all([
        get().loadActive(),
        get().loadUpcoming(get().upcomingWindowDays),
        useTransactionsStore.getState().invalidate(),
      ]);
      return updated;
    } catch (err) {
      set({ error: captureRpcError(err) });
      throw err;
    }
  },

  invalidate: async () => {
    await Promise.all([get().loadActive(), get().loadUpcoming(get().upcomingWindowDays)]);
  },
}));
