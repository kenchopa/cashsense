/**
 * <OverviewTabs /> — top-level orchestrator for the `/overview` screen.
 *
 * Three tabs (Day / Month / Year). Each tab owns its own period picker
 * inside the tab content; the picker + tab together feed a `Period`
 * down into `usePeriodSummary` which dispatches three IPC calls per
 * change.
 *
 * The active tab is persisted in the settings store under
 * `ui.lastOverviewTab` so a re-open lands on the most recently used
 * view. Persistence is best-effort — settings failures don't block
 * navigation, they just leave the default in place.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import { AIInsightCard } from "@/components/dashboard/AIInsightCard";
import { BestWorstMonthsChart } from "./BestWorstMonthsChart";
import { CategoryBreakdownChart } from "./CategoryBreakdownChart";
import { IncomeExpenseChart } from "./IncomeExpenseChart";
import { PeriodSummaryRow } from "./PeriodSummaryRow";
import { usePeriodSummary, type Period } from "@/hooks/usePeriodSummary";
import type {
  DailyPoint,
  InsightPeriodInput,
  MonthlyPoint,
  MonthSummary,
  YearSummary,
} from "@/lib/db-types";
import { todayIso } from "@/lib/format";
import { useSettingsStore } from "@/stores/settings";

type TabKey = "day" | "month" | "year";

const TAB_LABEL: Record<TabKey, string> = {
  day: "Day",
  month: "Month",
  year: "Year",
};

interface DayState {
  date: string;
}

interface MonthState {
  year: number;
  month: number;
}

interface YearState {
  year: number;
}

function defaultDayState(): DayState {
  return { date: todayIso() };
}

function defaultMonthState(): MonthState {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function defaultYearState(): YearState {
  return { year: new Date().getFullYear() };
}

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

function yearOptions(current: number): number[] {
  const opts: number[] = [];
  for (let y = current; y >= current - 5; y -= 1) opts.push(y);
  return opts;
}

const MONTH_LABELS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export interface OverviewTabsProps {
  /** Currency for chart formatting. Defaults to EUR (MVP). */
  currency?: string;
}

export function OverviewTabs({ currency = "EUR" }: OverviewTabsProps) {
  const lastTab = useSettingsStore((s) => s.value.ui.lastOverviewTab);
  const patchSettings = useSettingsStore((s) => s.patch);

  const [tab, setTab] = useState<TabKey>(lastTab);
  const [dayState, setDayState] = useState<DayState>(defaultDayState);
  const [monthState, setMonthState] = useState<MonthState>(defaultMonthState);
  const [yearState, setYearState] = useState<YearState>(defaultYearState);

  // Persist the tab on change — best-effort, swallow patch errors.
  const lastPersistedTab = useRef<TabKey>(lastTab);
  useEffect(() => {
    if (tab === lastPersistedTab.current) return;
    lastPersistedTab.current = tab;
    void patchSettings({ ui: { lastOverviewTab: tab } }).catch(() => {
      // The store records the error; UI keeps the new tab regardless.
    });
  }, [tab, patchSettings]);

  const period: Period = useMemo(() => {
    if (tab === "day") return { type: "day", date: dayState.date };
    if (tab === "month")
      return { type: "month", year: monthState.year, month: monthState.month };
    return { type: "year", year: yearState.year };
  }, [tab, dayState, monthState, yearState]);

  return (
    <div className="flex flex-col gap-4" data-testid="overview-tabs">
      <TabBar value={tab} onChange={setTab} />

      {tab === "day" ? (
        <DayPicker value={dayState} onChange={setDayState} />
      ) : tab === "month" ? (
        <MonthPicker value={monthState} onChange={setMonthState} />
      ) : (
        <YearPicker value={yearState} onChange={setYearState} />
      )}

      <OverviewContent period={period} currency={currency} />
    </div>
  );
}

interface TabBarProps {
  value: TabKey;
  onChange: (next: TabKey) => void;
}

function TabBar({ value, onChange }: TabBarProps) {
  return (
    <div
      role="tablist"
      aria-label="Overview period"
      className="inline-flex self-start overflow-hidden rounded-md border border-[var(--border)] text-sm"
      data-testid="overview-tabbar"
    >
      {(Object.keys(TAB_LABEL) as TabKey[]).map((key) => {
        const active = value === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={`overview-tab-${key}`}
            onClick={() => onChange(key)}
            className={
              "px-3 py-1.5 font-medium transition-colors " +
              (active
                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                : "bg-[var(--bg)] text-[var(--fg)] hover:bg-[var(--bg-muted)]")
            }
          >
            {TAB_LABEL[key]}
          </button>
        );
      })}
    </div>
  );
}

interface DayPickerProps {
  value: DayState;
  onChange: (next: DayState) => void;
}

function DayPicker({ value, onChange }: DayPickerProps) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-[var(--fg-muted)]">Date</span>
      <input
        type="date"
        value={value.date}
        onChange={(e) => onChange({ date: e.target.value })}
        data-testid="overview-day-input"
        className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-sm"
      />
    </label>
  );
}

interface MonthPickerProps {
  value: MonthState;
  onChange: (next: MonthState) => void;
}

function MonthPicker({ value, onChange }: MonthPickerProps) {
  const years = yearOptions(new Date().getFullYear());
  return (
    <div className="flex items-center gap-2 text-sm">
      <label className="flex items-center gap-2">
        <span className="text-[var(--fg-muted)]">Month</span>
        <select
          value={value.month}
          onChange={(e) =>
            onChange({ ...value, month: Number.parseInt(e.target.value, 10) })
          }
          data-testid="overview-month-select"
          className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-sm"
        >
          {MONTH_LABELS.map((name, idx) => (
            <option key={name} value={idx + 1}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2">
        <span className="text-[var(--fg-muted)]">Year</span>
        <select
          value={value.year}
          onChange={(e) =>
            onChange({ ...value, year: Number.parseInt(e.target.value, 10) })
          }
          data-testid="overview-month-year-select"
          className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-sm"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

interface YearPickerProps {
  value: YearState;
  onChange: (next: YearState) => void;
}

function YearPicker({ value, onChange }: YearPickerProps) {
  const years = yearOptions(new Date().getFullYear());
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-[var(--fg-muted)]">Year</span>
      <select
        value={value.year}
        onChange={(e) => onChange({ year: Number.parseInt(e.target.value, 10) })}
        data-testid="overview-year-select"
        className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-sm"
      >
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </label>
  );
}

interface OverviewContentProps {
  period: Period;
  currency: string;
}

function OverviewContent({ period, currency }: OverviewContentProps) {
  const { summary, breakdown, cachedInsight, isLoading, error, refresh } =
    usePeriodSummary(period);

  const insightPeriod = useMemo(() => periodToInsight(period), [period]);

  // Derive a label + numbers for the top summary row.
  const rowProps = useMemo(() => {
    if (!summary) {
      return {
        title: "—",
        incomeCents: 0,
        expenseCents: 0,
        netCents: 0,
        count: 0,
      };
    }
    if (summary.type === "day") {
      return {
        title: summary.data.date,
        incomeCents: summary.data.incomeCents,
        expenseCents: summary.data.expenseCents,
        netCents: summary.data.netCents,
        count: summary.data.count,
      };
    }
    if (summary.type === "month") {
      return {
        title: `${MONTH_LABELS[summary.data.month - 1] ?? summary.data.month} ${summary.data.year}`,
        incomeCents: summary.data.incomeCents,
        expenseCents: summary.data.expenseCents,
        netCents: summary.data.netCents,
        count: summary.data.count,
      };
    }
    return {
      title: String(summary.data.year),
      incomeCents: summary.data.incomeCents,
      expenseCents: summary.data.expenseCents,
      netCents: summary.data.netCents,
      count: summary.data.count,
    };
  }, [summary]);

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <div
          role="alert"
          data-testid="overview-error"
          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/5 px-4 py-3 text-sm"
        >
          <span className="text-[var(--fg-muted)]">
            Couldn&rsquo;t load this period: {error.detail || error.kind}.
          </span>
          <button
            type="button"
            onClick={() => {
              void refresh();
            }}
            className="rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-1 text-xs font-medium hover:bg-[var(--bg-muted)]"
          >
            Retry
          </button>
        </div>
      ) : null}

      <PeriodSummaryRow
        title={rowProps.title}
        incomeCents={rowProps.incomeCents}
        expenseCents={rowProps.expenseCents}
        netCents={rowProps.netCents}
        count={rowProps.count}
        currency={currency}
        isLoading={isLoading && !summary}
      />

      {/* Charts grid — varies by period type. */}
      {period.type === "month" && summary?.type === "month" ? (
        <IncomeExpenseChart
          series={{
            kind: "daily",
            points: (summary.data as MonthSummary).dailyBreakdown as DailyPoint[],
          }}
          currency={currency}
        />
      ) : null}

      {period.type === "year" && summary?.type === "year" ? (
        <>
          <IncomeExpenseChart
            series={{
              kind: "monthly",
              points: (summary.data as YearSummary).monthlyBreakdown as MonthlyPoint[],
            }}
            currency={currency}
          />
          <BestWorstMonthsChart
            points={(summary.data as YearSummary).monthlyBreakdown as MonthlyPoint[]}
            currency={currency}
          />
        </>
      ) : null}

      <CategoryBreakdownChart buckets={breakdown} currency={currency} />

      <AIInsightCard
        insight={cachedInsight}
        mode="overview"
        period={insightPeriod}
      />
    </div>
  );
}
