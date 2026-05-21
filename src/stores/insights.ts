/**
 * Insights store — caches AI insight payloads keyed by period.
 *
 * For the MVP `generate(period)` will surface a `notConfigured` error
 * unless the user has opted in via Settings (per PRD §15). We don't
 * filter or transform that error — the calling screen decides whether
 * to show the "Enable AI" prompt.
 */

import { create } from "zustand";

import { insights as insightsApi } from "@/lib/tauri";
import type { AiInsight, InsightPeriodInput } from "@/lib/db-types";
import { isRpcError, type RpcError } from "@/lib/rpc-error";

export type InsightCacheKey = string;

export function insightCacheKey(period: InsightPeriodInput): InsightCacheKey {
  return `${period.periodType}|${period.periodStart}|${period.periodEnd}`;
}

export interface InsightsState {
  /** `null` = backend reports no cached insight for that period. */
  cache: Record<InsightCacheKey, AiInsight | null>;
  /** Per-key fetch state for the cached read. */
  loading: Record<InsightCacheKey, boolean>;
  /** Per-key error from the most recent `generate` or `loadCached` call. */
  errors: Record<InsightCacheKey, RpcError | null>;

  loadCached: (period: InsightPeriodInput) => Promise<AiInsight | null>;
  generate: (period: InsightPeriodInput) => Promise<AiInsight | null>;
  invalidate: (period?: InsightPeriodInput) => void;
}

function captureRpcError(err: unknown): RpcError {
  if (isRpcError(err)) return err;
  throw err;
}

export const useInsightsStore = create<InsightsState>((set, get) => ({
  cache: {},
  loading: {},
  errors: {},

  loadCached: async (period) => {
    const key = insightCacheKey(period);
    set((state) => ({
      loading: { ...state.loading, [key]: true },
      errors: { ...state.errors, [key]: null },
    }));
    try {
      const insight = await insightsApi.getCached(period);
      set((state) => ({
        cache: { ...state.cache, [key]: insight },
        loading: { ...state.loading, [key]: false },
      }));
      return insight;
    } catch (err) {
      const rpcError = captureRpcError(err);
      set((state) => ({
        loading: { ...state.loading, [key]: false },
        errors: { ...state.errors, [key]: rpcError },
      }));
      return null;
    }
  },

  generate: async (period) => {
    const key = insightCacheKey(period);
    set((state) => ({
      loading: { ...state.loading, [key]: true },
      errors: { ...state.errors, [key]: null },
    }));
    try {
      const insight = await insightsApi.generate(period);
      set((state) => ({
        cache: { ...state.cache, [key]: insight },
        loading: { ...state.loading, [key]: false },
      }));
      return insight;
    } catch (err) {
      const rpcError = captureRpcError(err);
      // Expected for the MVP path: rpcError.kind === "notConfigured".
      set((state) => ({
        loading: { ...state.loading, [key]: false },
        errors: { ...state.errors, [key]: rpcError },
      }));
      return null;
    }
  },

  invalidate: (period) => {
    if (!period) {
      set({ cache: {}, errors: {} });
      return;
    }
    const key = insightCacheKey(period);
    set((state) => {
      const cache = { ...state.cache };
      delete cache[key];
      const errors = { ...state.errors };
      delete errors[key];
      return { cache, errors };
    });
    // Re-fetch cached eagerly so the UI doesn't blink.
    void get().loadCached(period);
  },
}));
