/**
 * <CategoryBreakdownChart /> — Recharts donut chart for the category
 * breakdown returned by `tx.categoryBreakdown(period)`.
 *
 * The breakdown can mix income and expense rows, so this component
 * shows a small two-button toggle and renders one chart for the active
 * kind. We deliberately do NOT render both kinds at once — a single
 * donut keeps the slice colours unique per category and the legend
 * readable.
 *
 * Slice colours come from a hash of the category id mapped to an HSL
 * hue. This avoids a fixed palette that would repeat once we exceed
 * ~10 categories.
 */

import { useMemo, useState } from "react";
import {
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";

import type { CategoryBucket } from "@/lib/db-types";
import { formatCents } from "@/lib/format";

export interface CategoryBreakdownChartProps {
  buckets: CategoryBucket[];
  /** Display currency for tooltips and slice totals. */
  currency: string;
  /**
   * Optional initial kind — defaults to "expense" because most users
   * have more expense rows than income.
   */
  initialKind?: "expense" | "income";
}

const UNCATEGORISED_KEY = "__uncategorised__";

function hashStringToHue(input: string): number {
  // FNV-1a — small, deterministic, no deps.
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // Project the (signed) 32-bit hash into [0, 360).
  return Math.abs(hash) % 360;
}

function colourFor(key: string): string {
  const hue = hashStringToHue(key);
  // Pin saturation/lightness so the wheel doesn't fade out on dark mode.
  return `hsl(${hue} 65% 55%)`;
}

interface SliceDatum {
  key: string;
  name: string;
  value: number;
  count: number;
}

function bucketsForKind(
  buckets: CategoryBucket[],
  kind: "expense" | "income",
): SliceDatum[] {
  return buckets
    .filter((b) => b.kind === kind && b.totalCents > 0)
    .map((b) => ({
      key: b.categoryId ?? UNCATEGORISED_KEY,
      name: b.categoryName ?? "Uncategorised",
      value: b.totalCents,
      count: b.transactionCount,
    }))
    .sort((a, b) => b.value - a.value);
}

interface TooltipPayload {
  name?: string;
  value?: number;
  payload?: SliceDatum;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: TooltipPayload[];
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
      <div className="font-semibold">{datum.name}</div>
      <div className="tabular-nums">{formatCents(datum.value, currency)}</div>
      <div className="text-[var(--fg-muted)]">
        {datum.count} {datum.count === 1 ? "transaction" : "transactions"}
      </div>
    </div>
  );
}

export function CategoryBreakdownChart({
  buckets,
  currency,
  initialKind = "expense",
}: CategoryBreakdownChartProps) {
  const [kind, setKind] = useState<"expense" | "income">(initialKind);

  const slices = useMemo(() => bucketsForKind(buckets, kind), [buckets, kind]);

  const total = useMemo(
    () => slices.reduce((sum, s) => sum + s.value, 0),
    [slices],
  );

  return (
    <section
      aria-label={`${kind} breakdown by category`}
      data-testid="category-breakdown-chart"
      className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4"
    >
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">By category</h2>
        <div
          role="tablist"
          aria-label="Category breakdown kind"
          className="inline-flex overflow-hidden rounded-md border border-[var(--border)] text-xs"
        >
          <KindToggleButton
            label="Expense"
            active={kind === "expense"}
            onClick={() => setKind("expense")}
            testId="category-breakdown-kind-expense"
          />
          <KindToggleButton
            label="Income"
            active={kind === "income"}
            onClick={() => setKind("income")}
            testId="category-breakdown-kind-income"
          />
        </div>
      </header>

      {slices.length === 0 ? (
        <p
          role="status"
          data-testid="category-breakdown-empty"
          className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] px-3 py-6 text-center text-xs text-[var(--fg-muted)]"
        >
          No {kind} data for this period.
        </p>
      ) : (
        <>
          <div className="relative h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={slices}
                  dataKey="value"
                  nameKey="name"
                  innerRadius="60%"
                  outerRadius="90%"
                  paddingAngle={1}
                  stroke="var(--bg-elevated)"
                  isAnimationActive={false}
                >
                  {slices.map((entry) => (
                    <Cell key={entry.key} fill={colourFor(entry.key)} />
                  ))}
                </Pie>
                <Tooltip content={<ChartTooltip currency={currency} />} />
                <Legend
                  verticalAlign="bottom"
                  iconType="circle"
                  formatter={(value) => (
                    <span className="text-xs text-[var(--fg)]">{value}</span>
                  )}
                />
              </PieChart>
            </ResponsiveContainer>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"
            >
              <span className="text-[10px] uppercase tracking-wide text-[var(--fg-muted)]">
                Total
              </span>
              <span
                className="text-sm font-semibold tabular-nums"
                data-testid="category-breakdown-total"
              >
                {formatCents(total, currency)}
              </span>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

interface KindToggleButtonProps {
  label: string;
  active: boolean;
  onClick: () => void;
  testId: string;
}

function KindToggleButton({ label, active, onClick, testId }: KindToggleButtonProps) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      data-testid={testId}
      className={
        "px-2 py-1 font-medium transition-colors " +
        (active
          ? "bg-[var(--accent)] text-[var(--accent-fg)]"
          : "bg-[var(--bg)] text-[var(--fg)] hover:bg-[var(--bg-muted)]")
      }
    >
      {label}
    </button>
  );
}
