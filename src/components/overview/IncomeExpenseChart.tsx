/**
 * <IncomeExpenseChart /> — line chart contrasting income and expense
 * over time for the Month and Year tabs.
 *
 * Month tab feeds `summary.dailyBreakdown` (one point per day).
 * Year tab feeds `summary.monthlyBreakdown` (one point per month).
 *
 * Y-axis ticks are abbreviated ("€1.2k") so a tall column doesn't crowd
 * the chart. Tooltip values use the full `formatCents` rendering.
 */

import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { DailyPoint, MonthlyPoint } from "@/lib/db-types";
import { formatCents } from "@/lib/format";

export type IncomeExpenseSeries =
  | { kind: "daily"; points: DailyPoint[] }
  | { kind: "monthly"; points: MonthlyPoint[] };

export interface IncomeExpenseChartProps {
  series: IncomeExpenseSeries;
  currency: string;
}

interface ChartDatum {
  label: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
}

function dailyLabel(iso: string): string {
  const [, , dStr] = iso.split("-");
  return dStr ?? iso;
}

function monthlyLabel(year: number, month: number): string {
  const date = new Date(year, month - 1, 1);
  return date.toLocaleDateString(undefined, { month: "short" });
}

function buildData(series: IncomeExpenseSeries): ChartDatum[] {
  if (series.kind === "daily") {
    return series.points.map((p) => ({
      label: dailyLabel(p.date),
      incomeCents: p.incomeCents,
      expenseCents: p.expenseCents,
      netCents: p.incomeCents - p.expenseCents,
    }));
  }
  return series.points.map((p) => ({
    label: monthlyLabel(p.year, p.month),
    incomeCents: p.incomeCents,
    expenseCents: p.expenseCents,
    netCents: p.incomeCents - p.expenseCents,
  }));
}

function abbreviate(amountCents: number, currency: string): string {
  const major = amountCents / 100;
  const abs = Math.abs(major);
  if (abs >= 1_000_000) {
    return `${(major / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${(major / 1_000).toFixed(1)}k`;
  }
  // Below 1k: still abbreviate as integer to avoid noise.
  return formatCents(amountCents, currency);
}

interface TooltipPayloadEntry {
  dataKey?: string;
  value?: number;
  color?: string;
  name?: string;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadEntry[];
  label?: string;
  currency: string;
}

function ChartTooltip({ active, payload, label, currency }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div
      role="tooltip"
      className="rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] p-2 text-xs shadow"
    >
      <div className="mb-1 font-semibold">{label}</div>
      <ul className="flex flex-col gap-0.5">
        {payload.map((entry, idx) => (
          <li
            key={entry.dataKey ?? idx}
            className="flex items-center gap-2 tabular-nums"
          >
            <span
              aria-hidden
              className="inline-block h-2 w-2 rounded-full"
              style={{ background: entry.color }}
            />
            <span className="text-[var(--fg-muted)]">{entry.name}</span>
            <span>{formatCents(entry.value ?? 0, currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function IncomeExpenseChart({ series, currency }: IncomeExpenseChartProps) {
  const data = useMemo(() => buildData(series), [series]);

  return (
    <section
      aria-label="Income and expense over time"
      data-testid="income-expense-chart"
      className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
    >
      <header>
        <h2 className="text-sm font-semibold">Income vs expense</h2>
      </header>
      {data.length === 0 ? (
        <p
          role="status"
          data-testid="income-expense-empty"
          className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] px-3 py-6 text-center text-xs text-[var(--fg-muted)]"
        >
          No data for this period.
        </p>
      ) : (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              margin={{ top: 8, right: 8, left: 8, bottom: 0 }}
            >
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tick={{ fill: "var(--fg-muted)", fontSize: 11 }}
                stroke="var(--border)"
              />
              <YAxis
                tick={{ fill: "var(--fg-muted)", fontSize: 11 }}
                stroke="var(--border)"
                tickFormatter={(value: number) => abbreviate(value, currency)}
                width={56}
              />
              <Tooltip content={<ChartTooltip currency={currency} />} />
              <Line
                type="monotone"
                dataKey="incomeCents"
                name="Income"
                stroke="var(--success)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="expenseCents"
                name="Expense"
                stroke="var(--danger)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="netCents"
                name="Net"
                stroke="var(--fg-muted)"
                strokeWidth={1}
                strokeDasharray="4 2"
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
