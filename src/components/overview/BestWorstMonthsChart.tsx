/**
 * <BestWorstMonthsChart /> — bar chart of monthly net (income − expense)
 * for the selected year. The "best" bar (largest positive net) is tinted
 * green, the "worst" (largest negative net) red. All others use a muted
 * grey so the eye snaps to the extremes.
 */

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { MonthlyPoint } from "@/lib/db-types";
import { formatCents } from "@/lib/format";

export interface BestWorstMonthsChartProps {
  points: MonthlyPoint[];
  currency: string;
}

interface Datum {
  month: number;
  label: string;
  netCents: number;
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function buildData(points: MonthlyPoint[]): Datum[] {
  return points
    .slice()
    .sort((a, b) => a.month - b.month)
    .map((p) => ({
      month: p.month,
      label: MONTH_NAMES[p.month - 1] ?? String(p.month),
      netCents: p.incomeCents - p.expenseCents,
    }));
}

function abbreviate(amountCents: number, currency: string): string {
  const major = amountCents / 100;
  const abs = Math.abs(major);
  if (abs >= 1_000_000) return `${(major / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(major / 1_000).toFixed(1)}k`;
  return formatCents(amountCents, currency);
}

interface TooltipPayloadEntry {
  value?: number;
  payload?: Datum;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadEntry[];
  currency: string;
}

function ChartTooltip({ active, payload, currency }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const datum = payload[0]?.payload;
  if (!datum) return null;
  return (
    <div
      role="tooltip"
      className="rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] p-2 text-xs shadow"
    >
      <div className="font-semibold">{datum.label}</div>
      <div className="tabular-nums">
        Net: {formatCents(datum.netCents, currency)}
      </div>
    </div>
  );
}

const POSITIVE_COLOUR = "var(--success)";
const NEGATIVE_COLOUR = "var(--danger)";
const NEUTRAL_COLOUR = "var(--fg-muted)";

export function BestWorstMonthsChart({
  points,
  currency,
}: BestWorstMonthsChartProps) {
  const data = useMemo(() => buildData(points), [points]);

  const { bestIndex, worstIndex } = useMemo(() => {
    let best = -1;
    let worst = -1;
    let bestVal = -Infinity;
    let worstVal = Infinity;
    for (let i = 0; i < data.length; i += 1) {
      const v = data[i]!.netCents;
      if (v > bestVal) {
        bestVal = v;
        best = i;
      }
      if (v < worstVal) {
        worstVal = v;
        worst = i;
      }
    }
    // If all months are zero, don't highlight anything.
    if (bestVal === 0 && worstVal === 0) {
      return { bestIndex: -1, worstIndex: -1 };
    }
    return { bestIndex: best, worstIndex: worst };
  }, [data]);

  return (
    <section
      aria-label="Best and worst months"
      data-testid="best-worst-months-chart"
      className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
    >
      <header>
        <h2 className="text-sm font-semibold">Best &amp; worst months</h2>
      </header>
      {data.length === 0 ? (
        <p
          role="status"
          data-testid="best-worst-months-empty"
          className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] px-3 py-6 text-center text-xs text-[var(--fg-muted)]"
        >
          No monthly data for this year.
        </p>
      ) : (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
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
              <Bar dataKey="netCents" isAnimationActive={false}>
                {data.map((_, idx) => {
                  const fill =
                    idx === bestIndex
                      ? POSITIVE_COLOUR
                      : idx === worstIndex
                        ? NEGATIVE_COLOUR
                        : NEUTRAL_COLOUR;
                  return (
                    <Cell
                      key={data[idx]!.month}
                      fill={fill}
                      data-testid={
                        idx === bestIndex
                          ? "best-month-cell"
                          : idx === worstIndex
                            ? "worst-month-cell"
                            : undefined
                      }
                    />
                  );
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
