/**
 * Tests for <AISettings />.
 *
 * AI feedback now runs through the local Claude Code CLI — there's no
 * API key flow anymore. The toggle flips `ai.enabled` + `ai.provider`
 * together (off ↔ claudeCode), the Test button generates an insight,
 * and the disclosure sheet shows what aggregates leave the app.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AiInsight, Settings, SettingsPatch } from "@/lib/db-types";

// ----- Store mocks -----

const patchMock = vi.fn();

let settingsState: {
  value: Settings;
  status: "idle" | "loading" | "ready" | "error";
  error: null;
  load: () => Promise<void>;
  patch: (p: SettingsPatch) => Promise<Settings>;
  invalidate: () => Promise<void>;
};

vi.mock("@/stores/settings", () => ({
  useSettingsStore: Object.assign(
    (selector: (s: unknown) => unknown) => selector(settingsState),
    {
      getState: () => settingsState,
    },
  ),
}));

const generateMock = vi.fn();

const insightsState = {
  cache: {},
  loading: {},
  errors: {},
  loadCached: vi.fn(),
  generate: generateMock,
  invalidate: vi.fn(),
};

vi.mock("@/stores/insights", () => ({
  useInsightsStore: Object.assign(
    (selector: (s: unknown) => unknown) => selector(insightsState),
    {
      getState: () => insightsState,
    },
  ),
}));

vi.mock("@/lib/tauri", () => ({
  // No AI surface left on the IPC layer — kept as an empty object so
  // any accidental imports surface as `undefined.method` rather than a
  // module-load error.
  ai: {},
}));

const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();

vi.mock("@/components/ui/Toast", () => ({
  useToast: () => ({
    show: vi.fn(),
    success: toastSuccessMock,
    error: toastErrorMock,
    dismiss: vi.fn(),
  }),
}));

// jsdom doesn't implement <dialog> imperative methods.
beforeEach(() => {
  if (
    typeof HTMLDialogElement !== "undefined" &&
    !HTMLDialogElement.prototype.showModal
  ) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
});

import { AISettings } from "./AISettings";

function makeSettings(overrides: Partial<Settings["ai"]> = {}): Settings {
  return {
    ai: {
      enabled: false,
      provider: "off",
      lastInsightAt: null,
      ...overrides,
    },
    ocr: { enabled: false, provider: "off" },
    claudeBinaryPath: null,
    ui: { theme: "system", lastFilter: null, lastOverviewTab: "month" },
    privacy: { sendNotesToAi: false },
  };
}

beforeEach(() => {
  patchMock.mockReset();
  patchMock.mockResolvedValue(makeSettings());
  generateMock.mockReset();
  toastSuccessMock.mockReset();
  toastErrorMock.mockReset();

  settingsState = {
    value: makeSettings(),
    status: "ready",
    error: null,
    load: vi.fn(),
    patch: patchMock,
    invalidate: vi.fn(),
  };
});

describe("<AISettings />", () => {
  it("renders the disabled state by default with the test button hidden", () => {
    render(<AISettings />);
    const toggle = screen.getByTestId("ai-enabled-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.queryByTestId("ai-test-button")).toBeNull();
    // Old API-key UI must not return.
    expect(screen.queryByTestId("ai-api-key-input")).toBeNull();
    expect(screen.queryByTestId("ai-save-key-button")).toBeNull();
    expect(screen.queryByTestId("ai-provider-select")).toBeNull();
  });

  it("flips ai.enabled and ai.provider together when the toggle is clicked on", () => {
    render(<AISettings />);
    fireEvent.click(screen.getByTestId("ai-enabled-toggle"));
    expect(patchMock).toHaveBeenCalledWith({
      ai: { enabled: true, provider: "claudeCode" },
    });
  });

  it("flips ai.enabled and ai.provider together when the toggle is clicked off", () => {
    settingsState.value = makeSettings({ enabled: true, provider: "claudeCode" });
    render(<AISettings />);
    fireEvent.click(screen.getByTestId("ai-enabled-toggle"));
    expect(patchMock).toHaveBeenCalledWith({
      ai: { enabled: false, provider: "off" },
    });
  });

  it("shows the Test button only when AI is on AND provider is claudeCode", () => {
    settingsState.value = makeSettings({ enabled: true, provider: "claudeCode" });
    render(<AISettings />);
    expect(screen.getByTestId("ai-test-button")).toBeInTheDocument();
  });

  it("hides the Test button when AI is enabled but provider is 'off' (inconsistent legacy state)", () => {
    settingsState.value = makeSettings({ enabled: true, provider: "off" });
    render(<AISettings />);
    expect(screen.queryByTestId("ai-test-button")).toBeNull();
  });

  it("calls insights.generate when the Test button is clicked and surfaces the headline", async () => {
    settingsState.value = makeSettings({ enabled: true, provider: "claudeCode" });
    const insight: AiInsight = {
      id: "ins-1",
      userId: "u",
      periodType: "month",
      periodStart: "2026-05-01",
      periodEnd: "2026-05-31",
      payloadJson: JSON.stringify({
        headline: "You're doing great this month.",
        body: "Income held steady.",
        tone: "celebratory",
        suggestions: [],
        flags: [],
      }),
      provider: "claudeCode",
      createdAt: "2026-05-22T00:00:00Z",
    };
    generateMock.mockResolvedValueOnce(insight);

    render(<AISettings />);
    fireEvent.click(screen.getByTestId("ai-test-button"));

    await waitFor(() => expect(generateMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("ai-test-headline")).toHaveTextContent(
        "You're doing great this month.",
      ),
    );
  });

  it("opens the disclosure sheet and renders the 'what we send' list", () => {
    render(<AISettings />);
    fireEvent.click(screen.getByTestId("ai-disclosure-open"));
    const content = screen.getByTestId("ai-disclosure-content");
    expect(content).toBeInTheDocument();
    expect(content.textContent).toMatch(/Period type/);
    expect(content.textContent).toMatch(/Category breakdown/);
    expect(content.textContent).toMatch(/We NEVER send/);
    expect(content.textContent).toMatch(/Transaction titles or notes/);
  });
});
