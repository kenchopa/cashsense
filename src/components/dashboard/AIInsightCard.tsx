/**
 * <AIInsightCard /> — surfaces the latest cached AI insight.
 *
 * Two modes:
 *   - `"dashboard"` (default) — the original card on `/`. Click the card
 *     to navigate to `/overview`. When no insight is cached, the variant
 *     depends on whether AI is enabled in Settings.
 *   - `"overview"` — per-period card on the `/overview` screen. Exposes
 *     a "Refresh" button that calls `useInsightsStore.generate(period)`
 *     directly. On `notConfigured` errors it shows inline guidance
 *     instead of routing to Settings.
 *
 * The cached row stores its payload as JSON in `payloadJson`. PRD §21
 * specifies the canonical shape (headline, body, etc.) but Task 13 is
 * what actually populates it. We therefore parse defensively: any
 * missing field becomes "—" rather than throwing.
 */

import { useMemo } from "react";
import { useNavigate } from "react-router-dom";

import type { AiInsight, InsightPeriodInput, PeriodType } from "@/lib/db-types";
import type { RpcError } from "@/lib/rpc-error";
import { useInsightsStore } from "@/stores/insights";
import { useSettingsStore } from "@/stores/settings";

export interface AIInsightCardProps {
  insight: AiInsight | null;
  /** See file comment for the difference between the two modes. */
  mode?: "dashboard" | "overview";
  /**
   * Required when `mode === "overview"` — the canonical period this
   * card represents. Drives the "Refresh" button and the cache lookup
   * for generate-time loading/error state.
   */
  period?: InsightPeriodInput;
}

interface ParsedPayload {
  headline: string;
  bodyLines: string[];
}

const PLACEHOLDER = "—";

function parsePayload(json: string): ParsedPayload {
  if (!json) return { headline: PLACEHOLDER, bodyLines: [] };
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== "object") {
      return { headline: PLACEHOLDER, bodyLines: [] };
    }
    const obj = parsed as Record<string, unknown>;
    const headline = typeof obj.headline === "string" ? obj.headline : PLACEHOLDER;

    // Body is flexible: prefer `body` as string or array. Fall back to
    // `summary`. Any other shape collapses to an empty array.
    const bodyRaw = obj.body ?? obj.summary;
    let bodyLines: string[];
    if (Array.isArray(bodyRaw)) {
      bodyLines = bodyRaw
        .filter((line): line is string => typeof line === "string")
        .slice(0, 2);
    } else if (typeof bodyRaw === "string") {
      bodyLines = bodyRaw
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 2);
    } else {
      bodyLines = [];
    }

    return { headline, bodyLines };
  } catch {
    return { headline: PLACEHOLDER, bodyLines: [] };
  }
}

function formatPeriod(insight: AiInsight): string {
  switch (insight.periodType as PeriodType) {
    case "day":
      return insight.periodStart;
    case "month": {
      const [yStr, mStr] = insight.periodStart.split("-");
      const y = Number.parseInt(yStr ?? "", 10);
      const m = Number.parseInt(mStr ?? "", 10);
      if (Number.isFinite(y) && Number.isFinite(m)) {
        const d = new Date(y, m - 1, 1);
        return d.toLocaleDateString(undefined, {
          month: "long",
          year: "numeric",
        });
      }
      return `${insight.periodStart} – ${insight.periodEnd}`;
    }
    case "year": {
      const [yStr] = insight.periodStart.split("-");
      return yStr ?? insight.periodStart;
    }
    default:
      return `${insight.periodStart} – ${insight.periodEnd}`;
  }
}

function relativeTime(iso: string, now: Date = new Date()): string {
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return PLACEHOLDER;
  const deltaMs = now.getTime() - target.getTime();
  if (deltaMs < 0) return "just now";
  const seconds = Math.floor(deltaMs / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(months / 12);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

interface RefreshButtonProps {
  onClick: () => void;
  loading: boolean;
  disabled?: boolean;
}

function RefreshButton({ onClick, loading, disabled }: RefreshButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading || disabled}
      aria-label="Refresh insight"
      data-testid="ai-insight-refresh"
      className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs font-medium hover:bg-[var(--bg-muted)] disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={loading ? "animate-spin" : undefined}
      >
        <polyline points="23 4 23 10 17 10" />
        <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
      </svg>
      {loading ? "Refreshing…" : "Refresh"}
    </button>
  );
}

export function AIInsightCard({
  insight,
  mode = "dashboard",
  period,
}: AIInsightCardProps) {
  const navigate = useNavigate();
  const aiEnabled = useSettingsStore((s) => s.value.ai.enabled);
  const generate = useInsightsStore((s) => s.generate);
  const cacheKeyForPeriod = period
    ? `${period.periodType}|${period.periodStart}|${period.periodEnd}`
    : null;
  const generateLoading = useInsightsStore((s) =>
    cacheKeyForPeriod ? Boolean(s.loading[cacheKeyForPeriod]) : false,
  );
  const generateError: RpcError | null = useInsightsStore((s) =>
    cacheKeyForPeriod ? s.errors[cacheKeyForPeriod] ?? null : null,
  );

  const parsed = useMemo(
    () => (insight ? parsePayload(insight.payloadJson) : null),
    [insight],
  );

  const handleRefresh = () => {
    if (!period) return;
    void generate(period);
  };

  const isOverview = mode === "overview" && period !== undefined;

  if (insight === null) {
    if (isOverview) {
      return (
        <section
          aria-label="AI insight"
          data-testid="ai-insight-overview-empty"
          className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
        >
          <header className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">AI insights</h2>
            <RefreshButton
              onClick={handleRefresh}
              loading={generateLoading}
              disabled={!aiEnabled}
            />
          </header>
          {generateError && generateError.kind === "notConfigured" ? (
            <p
              role="alert"
              data-testid="ai-insight-not-configured"
              className="text-sm text-[var(--fg-muted)]"
            >
              Enable AI in Settings to generate insights for this period.
            </p>
          ) : generateError ? (
            <p
              role="alert"
              data-testid="ai-insight-error"
              className="text-sm text-[var(--danger)]"
            >
              Couldn&rsquo;t generate insight: {generateError.detail || generateError.kind}.
            </p>
          ) : (
            <p className="text-sm text-[var(--fg-muted)]">
              {aiEnabled
                ? "No insight cached yet. Tap Refresh to generate one."
                : "Enable AI in Settings to generate insights for this period."}
            </p>
          )}
        </section>
      );
    }
    if (!aiEnabled) {
      return (
        <section
          aria-label="AI insight"
          data-testid="ai-insight-disabled"
          className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
        >
          <h2 className="text-sm font-semibold">AI insights</h2>
          <p className="text-sm text-[var(--fg-muted)]">
            Get constructive feedback about your money. Enable AI in Settings.
          </p>
          <button
            type="button"
            onClick={() => navigate("/settings")}
            data-testid="ai-insight-enable"
            className="self-start rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            Open settings
          </button>
        </section>
      );
    }
    return (
      <section
        aria-label="AI insight"
        data-testid="ai-insight-empty"
        className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
      >
        <h2 className="text-sm font-semibold">AI insights</h2>
        <p className="text-sm text-[var(--fg-muted)]">
          No insight cached yet. Insights run from the Overview screen.
        </p>
        <button
          type="button"
          onClick={() => navigate("/overview")}
          data-testid="ai-insight-open-overview"
          className="self-start rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          Go to Overview
        </button>
      </section>
    );
  }

  if (isOverview) {
    // Populated overview variant — non-navigable container, Refresh
    // button in the header.
    return (
      <section
        aria-label="AI insight"
        data-testid="ai-insight-overview-populated"
        className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
      >
        <header className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{parsed?.headline ?? PLACEHOLDER}</h2>
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-wide text-[var(--fg-muted)]">
              {formatPeriod(insight)}
            </span>
            <RefreshButton
              onClick={handleRefresh}
              loading={generateLoading}
              disabled={!aiEnabled}
            />
          </div>
        </header>
        {parsed && parsed.bodyLines.length > 0 ? (
          <ul className="flex flex-col gap-1 text-sm text-[var(--fg-muted)]">
            {parsed.bodyLines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--fg-muted)]">{PLACEHOLDER}</p>
        )}
        {generateError && generateError.kind === "notConfigured" ? (
          <p
            role="alert"
            data-testid="ai-insight-not-configured"
            className="text-xs text-[var(--fg-muted)]"
          >
            Enable AI in Settings to refresh this insight.
          </p>
        ) : generateError ? (
          <p
            role="alert"
            data-testid="ai-insight-error"
            className="text-xs text-[var(--danger)]"
          >
            Couldn&rsquo;t generate insight: {generateError.detail || generateError.kind}.
          </p>
        ) : null}
        <p className="text-[11px] text-[var(--fg-muted)]">
          generated {relativeTime(insight.createdAt)}
        </p>
      </section>
    );
  }

  return (
    <button
      type="button"
      onClick={() => navigate("/overview")}
      aria-label="AI insight, open Overview"
      data-testid="ai-insight-populated"
      className="flex w-full flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-left hover:bg-[var(--bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{parsed?.headline ?? PLACEHOLDER}</h2>
        <span className="text-[10px] uppercase tracking-wide text-[var(--fg-muted)]">
          {formatPeriod(insight)}
        </span>
      </div>
      {parsed && parsed.bodyLines.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm text-[var(--fg-muted)]">
          {parsed.bodyLines.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--fg-muted)]">{PLACEHOLDER}</p>
      )}
      <p className="text-[11px] text-[var(--fg-muted)]">
        generated {relativeTime(insight.createdAt)}
      </p>
    </button>
  );
}
