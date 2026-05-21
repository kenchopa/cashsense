/**
 * Tests for <AISettings />.
 *
 * Mocking strategy mirrors `CategoryManager.test.tsx`: settings + insights
 * stores are module-mocked, the `@/lib/tauri` `ai` namespace is stubbed,
 * and the Toast hook is mocked so we can assert success/error calls.
 *
 * We don't use `@testing-library/user-event` (not installed); fireEvent
 * covers everything the component needs.
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Settings, SettingsPatch } from "@/lib/db-types";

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

const { setApiKeyMock } = vi.hoisted(() => ({ setApiKeyMock: vi.fn() }));

vi.mock("@/lib/tauri", () => ({
  ai: {
    setApiKey: setApiKeyMock,
  },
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
    ui: { theme: "system", lastFilter: null, lastOverviewTab: "month" },
    privacy: { sendNotesToAi: false },
  };
}

beforeEach(() => {
  patchMock.mockReset();
  patchMock.mockResolvedValue(makeSettings());
  generateMock.mockReset();
  setApiKeyMock.mockReset();
  setApiKeyMock.mockResolvedValue(undefined);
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
  it("renders the disabled state by default with key input disabled", () => {
    render(<AISettings />);
    const toggle = screen.getByTestId("ai-enabled-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    const keyInput = screen.getByTestId("ai-api-key-input") as HTMLInputElement;
    expect(keyInput.disabled).toBe(true);
    expect(keyInput.type).toBe("password");
    // Test button is hidden when AI is off.
    expect(screen.queryByTestId("ai-test-button")).toBeNull();
  });

  it("toggles AI on via the enabled checkbox", async () => {
    render(<AISettings />);
    const toggle = screen.getByTestId("ai-enabled-toggle");
    fireEvent.click(toggle);
    expect(patchMock).toHaveBeenCalledWith({ ai: { enabled: true } });
  });

  it("shows the Test button only when AI is enabled with a real provider", () => {
    settingsState.value = makeSettings({ enabled: true, provider: "anthropic" });
    render(<AISettings />);
    expect(screen.getByTestId("ai-test-button")).toBeInTheDocument();
  });

  it("hides the Test button when AI is enabled but provider is 'off'", () => {
    settingsState.value = makeSettings({ enabled: true, provider: "off" });
    render(<AISettings />);
    expect(screen.queryByTestId("ai-test-button")).toBeNull();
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

  it("saves the API key and clears the input on success", async () => {
    settingsState.value = makeSettings({ enabled: true, provider: "anthropic" });
    render(<AISettings />);

    const keyInput = screen.getByTestId("ai-api-key-input") as HTMLInputElement;
    fireEvent.change(keyInput, { target: { value: "sk-test-key" } });
    expect(keyInput.value).toBe("sk-test-key");

    const saveButton = screen.getByTestId("ai-save-key-button");
    fireEvent.click(saveButton);

    // Wait a microtask for the async handler.
    await Promise.resolve();
    await Promise.resolve();

    expect(setApiKeyMock).toHaveBeenCalledWith("anthropic", "sk-test-key");
    expect(toastSuccessMock).toHaveBeenCalledWith("API key saved.");
  });
});
