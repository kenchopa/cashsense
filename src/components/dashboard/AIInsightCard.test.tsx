/**
 * Tests for <AIInsightCard />. Covers the three branches:
 *   1. insight === null + AI disabled → "Enable AI in Settings" CTA.
 *   2. insight === null + AI enabled → "No insight cached yet" hint.
 *   3. insight populated → headline + body lines + relative time.
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AiInsight, Settings } from "@/lib/db-types";

const navigate = vi.fn();
vi.mock("react-router-dom", () => ({
  useNavigate: () => navigate,
}));

let settingsValue: Settings = {
  ai: { enabled: false, provider: "off", lastInsightAt: null },
  ocr: { enabled: false, provider: "off" },
  claudeBinaryPath: null,
  ui: { theme: "system", lastFilter: null, lastOverviewTab: "month" },
  privacy: { sendNotesToAi: false },
};

vi.mock("@/stores/settings", () => ({
  useSettingsStore: (selector: (s: unknown) => unknown) =>
    selector({ value: settingsValue }),
}));

import { AIInsightCard } from "./AIInsightCard";

const populated: AiInsight = {
  id: "ins-1",
  userId: "u",
  periodType: "month",
  periodStart: "2026-05-01",
  periodEnd: "2026-05-31",
  payloadJson: JSON.stringify({
    headline: "Spending up vs last month",
    body: ["Groceries grew 18%.", "Subscriptions stayed flat."],
  }),
  provider: "anthropic",
  createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
};

beforeEach(() => {
  navigate.mockReset();
  settingsValue = {
    ai: { enabled: false, provider: "off", lastInsightAt: null },
    ocr: { enabled: false, provider: "off" },
  claudeBinaryPath: null,
    ui: { theme: "system", lastFilter: null, lastOverviewTab: "month" },
    privacy: { sendNotesToAi: false },
  };
});

describe("<AIInsightCard />", () => {
  it("renders the Enable-AI CTA when no insight and AI is disabled", () => {
    render(<AIInsightCard insight={null} />);
    expect(screen.getByTestId("ai-insight-disabled")).toBeInTheDocument();
    expect(screen.getByText(/Enable AI in Settings/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("ai-insight-enable"));
    expect(navigate).toHaveBeenCalledWith("/settings");
  });

  it("renders the empty-cache state when AI is enabled but nothing is cached", () => {
    settingsValue = {
      ...settingsValue,
      ai: { ...settingsValue.ai, enabled: true },
    };
    render(<AIInsightCard insight={null} />);
    expect(screen.getByTestId("ai-insight-empty")).toBeInTheDocument();
    expect(screen.getByText(/No insight cached yet/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("ai-insight-open-overview"));
    expect(navigate).toHaveBeenCalledWith("/overview");
  });

  it("renders headline + body lines + relative time when populated", () => {
    settingsValue = {
      ...settingsValue,
      ai: { ...settingsValue.ai, enabled: true },
    };
    render(<AIInsightCard insight={populated} />);

    const card = screen.getByTestId("ai-insight-populated");
    expect(card.textContent).toMatch(/Spending up vs last month/);
    expect(card.textContent).toMatch(/Groceries grew 18%/);
    expect(card.textContent).toMatch(/Subscriptions stayed flat/);
    expect(card.textContent).toMatch(/generated 2 hours ago/i);

    fireEvent.click(card);
    expect(navigate).toHaveBeenCalledWith("/overview");
  });
});
