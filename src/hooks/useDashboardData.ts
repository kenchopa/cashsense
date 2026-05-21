/**
 * useDashboardData — composes data for the Dashboard screen
 * (PRD §8.1). On mount it dispatches exactly five backend calls:
 *
 *   1. `summary_day(today)`
 *   2. `summary_month(currentYear, currentMonth)`
 *   3. `summary_year(currentYear)`
 *   4. `recent_transactions({ limit: 8 })`
 *   5. `insight_get_cached(currentMonth)` (only the month is shown on
 *      the dashboard — daily/yearly insights live on the overview
 *      screens to keep this call count small)
 *
 * No polling. There is no `visibilitychange` listener either — that
 * was considered but adds a refresh on every tab focus which is too
 * aggressive for local data. Manual pull-to-refresh is the planned UX.
 */

import { useCallback, useEffect, useReducer } from "react";

import { tx } from "@/lib/tauri";
import type {
  AiInsight,
  DaySummary,
  InsightPeriodInput,
  MonthSummary,
  Transaction,
  YearSummary,
} from "@/lib/db-types";
import { isRpcError, type RpcError } from "@/lib/rpc-error";

import { insightCacheKey, useInsightsStore } from "@/stores/insights";

interface DashboardSummary {
  day: DaySummary | null;
  month: MonthSummary | null;
  year: YearSummary | null;
}

export interface DashboardData {
  summary: DashboardSummary;
  recent: Transaction[];
  cachedInsight: AiInsight | null;
  isLoading: boolean;
  error: RpcError | null;
  /** Imperative refresh — re-fires the same five calls. */
  refresh: () => Promise<void>;
}

interface InternalState {
  summary: DashboardSummary;
  recent: Transaction[];
  cachedInsight: AiInsight | null;
  isLoading: boolean;
  error: RpcError | null;
}

type InternalAction =
  | { type: "load_start" }
  | {
      type: "load_success";
      summary: DashboardSummary;
      recent: Transaction[];
      cachedInsight: AiInsight | null;
    }
  | { type: "load_failure"; error: RpcError };

function reducer(state: InternalState, action: InternalAction): InternalState {
  switch (action.type) {
    case "load_start":
      return { ...state, isLoading: true, error: null };
    case "load_success":
      return {
        summary: action.summary,
        recent: action.recent,
        cachedInsight: action.cachedInsight,
        isLoading: false,
        error: null,
      };
    case "load_failure":
      return { ...state, isLoading: false, error: action.error };
    default:
      return state;
  }
}

const INITIAL_STATE: InternalState = {
  summary: { day: null, month: null, year: null },
  recent: [],
  cachedInsight: null,
  isLoading: true,
  error: null,
};

function todayISO(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function currentMonthPeriod(): InsightPeriodInput {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const mm = String(month).padStart(2, "0");
  const lastDay = String(new Date(year, month, 0).getDate()).padStart(2, "0");
  return {
    periodType: "month",
    periodStart: `${year}-${mm}-01`,
    periodEnd: `${year}-${mm}-${lastDay}`,
  };
}

export function useDashboardData(): DashboardData {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const loadCachedInsight = useInsightsStore((s) => s.loadCached);

  // Live selector — picks up `invalidate()` from elsewhere in the app
  // without re-running the dashboard fetch.
  const storedInsight = useInsightsStore((s) => {
    const key = insightCacheKey(currentMonthPeriod());
    return s.cache[key] ?? null;
  });

  const refresh = useCallback(async () => {
    dispatch({ type: "load_start" });
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = todayISO();
    const period = currentMonthPeriod();

    try {
      const [d, m, y, r, ins] = await Promise.all([
        tx.summaryDay(day),
        tx.summaryMonth(year, month),
        tx.summaryYear(year),
        tx.recent(8),
        loadCachedInsight(period),
      ]);
      dispatch({
        type: "load_success",
        summary: { day: d, month: m, year: y },
        recent: r,
        cachedInsight: ins,
      });
    } catch (err) {
      if (isRpcError(err)) {
        dispatch({ type: "load_failure", error: err });
      } else {
        throw err;
      }
    }
  }, [loadCachedInsight]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    summary: state.summary,
    recent: state.recent,
    cachedInsight: storedInsight ?? state.cachedInsight,
    isLoading: state.isLoading,
    error: state.error,
    refresh,
  };
}
