/**
 * usePeriodSummary — fetches the matching `summary_*` aggregation,
 * the category breakdown for the same period, and the cached AI
 * insight for that period. Used by the Daily/Monthly/Yearly overview
 * screens.
 *
 * The hook issues three IPC calls in parallel per period:
 *   1. `summary_day` / `summary_month` / `summary_year` (matching the
 *      tab the user is on)
 *   2. `category_breakdown(period)` for the donut chart
 *   3. `insight_get_cached(period)` via the insights store
 *
 * Re-fetches when `period` shape changes (deep equality via JSON key).
 */

import { useCallback, useEffect, useMemo, useReducer } from "react";

import { tx } from "@/lib/tauri";
import type {
  AiInsight,
  CategoryBucket,
  DaySummary,
  InsightPeriodInput,
  MonthSummary,
  Period as TauriPeriod,
  YearSummary,
} from "@/lib/db-types";
import { isRpcError, type RpcError } from "@/lib/rpc-error";

import { insightCacheKey, useInsightsStore } from "@/stores/insights";

export type Period =
  | { type: "day"; date: string } // YYYY-MM-DD
  | { type: "month"; year: number; month: number }
  | { type: "year"; year: number };

export type SummaryForPeriod =
  | { type: "day"; data: DaySummary }
  | { type: "month"; data: MonthSummary }
  | { type: "year"; data: YearSummary };

export interface PeriodSummaryData {
  summary: SummaryForPeriod | null;
  /**
   * Category breakdown for the same period — what powers the donut on
   * the overview screen. Always reflects the result of
   * `tx.categoryBreakdown(period)`.
   */
  breakdown: CategoryBucket[];
  cachedInsight: AiInsight | null;
  isLoading: boolean;
  error: RpcError | null;
  refresh: () => Promise<void>;
}

interface InternalState {
  summary: SummaryForPeriod | null;
  breakdown: CategoryBucket[];
  cachedInsight: AiInsight | null;
  isLoading: boolean;
  error: RpcError | null;
}

type InternalAction =
  | { type: "load_start" }
  | {
      type: "load_success";
      summary: SummaryForPeriod;
      breakdown: CategoryBucket[];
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
        breakdown: action.breakdown,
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
  summary: null,
  breakdown: [],
  cachedInsight: null,
  isLoading: true,
  error: null,
};

function periodToInsight(period: Period): InsightPeriodInput {
  if (period.type === "day") {
    return {
      periodType: "day",
      periodStart: period.date,
      periodEnd: period.date,
    };
  }
  if (period.type === "month") {
    const mm = String(period.month).padStart(2, "0");
    const lastDay = String(
      new Date(period.year, period.month, 0).getDate(),
    ).padStart(2, "0");
    return {
      periodType: "month",
      periodStart: `${period.year}-${mm}-01`,
      periodEnd: `${period.year}-${mm}-${lastDay}`,
    };
  }
  return {
    periodType: "year",
    periodStart: `${period.year}-01-01`,
    periodEnd: `${period.year}-12-31`,
  };
}

/**
 * Convert the hook's lightweight `Period` view-model into the Tauri DTO
 * shape (`PeriodInput` on the Rust side) for `tx.categoryBreakdown`.
 */
function periodToTauri(period: Period): TauriPeriod {
  if (period.type === "day") {
    return { type: "day", date: period.date };
  }
  if (period.type === "month") {
    return { type: "month", year: period.year, month: period.month };
  }
  return { type: "year", year: period.year };
}

export function usePeriodSummary(period: Period): PeriodSummaryData {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const loadCachedInsight = useInsightsStore((s) => s.loadCached);

  // Stable identity for the period — re-fetch only when fields change.
  const periodKey = useMemo(() => JSON.stringify(period), [period]);

  const insightPeriod = useMemo(() => periodToInsight(period), [periodKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const tauriPeriod = useMemo(() => periodToTauri(period), [periodKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const storedInsight = useInsightsStore((s) => {
    const key = insightCacheKey(insightPeriod);
    return s.cache[key] ?? null;
  });

  const refresh = useCallback(async () => {
    dispatch({ type: "load_start" });
    try {
      // Fire the three reads in parallel — they're independent.
      const summaryPromise: Promise<SummaryForPeriod> =
        period.type === "day"
          ? tx
              .summaryDay(period.date)
              .then((data) => ({ type: "day", data }) as SummaryForPeriod)
          : period.type === "month"
            ? tx
                .summaryMonth(period.year, period.month)
                .then((data) => ({ type: "month", data }) as SummaryForPeriod)
            : tx
                .summaryYear(period.year)
                .then((data) => ({ type: "year", data }) as SummaryForPeriod);

      const [summary, breakdown, ins] = await Promise.all([
        summaryPromise,
        tx.categoryBreakdown(tauriPeriod),
        loadCachedInsight(insightPeriod),
      ]);

      dispatch({
        type: "load_success",
        summary,
        breakdown,
        cachedInsight: ins,
      });
    } catch (err) {
      if (isRpcError(err)) {
        dispatch({ type: "load_failure", error: err });
      } else {
        throw err;
      }
    }
  }, [periodKey, tauriPeriod, insightPeriod, loadCachedInsight]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    summary: state.summary,
    breakdown: state.breakdown,
    cachedInsight: storedInsight ?? state.cachedInsight,
    isLoading: state.isLoading,
    error: state.error,
    refresh,
  };
}
