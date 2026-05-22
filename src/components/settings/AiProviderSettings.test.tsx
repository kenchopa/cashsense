/**
 * Tests for <AiProviderSettings /> — the shared provider/credentials
 * configuration block.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Settings, SettingsPatch } from "@/lib/db-types";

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
    { getState: () => settingsState },
  ),
}));

const { setApiKeyMock } = vi.hoisted(() => ({ setApiKeyMock: vi.fn() }));

vi.mock("@/lib/tauri", () => ({
  ai: { setApiKey: setApiKeyMock },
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

import { AiProviderSettings } from "./AiProviderSettings";

function makeSettings(overrides: Partial<Settings["ai"]> = {}): Settings {
  return {
    ai: {
      enabled: false,
      provider: "claudeCode",
      lastInsightAt: null,
      ...overrides,
    },
    ocr: { enabled: false },
    claudeBinaryPath: null,
    ui: { theme: "system", lastFilter: null, lastOverviewTab: "month" },
    privacy: { sendNotesToAi: false },
  };
}

beforeEach(() => {
  patchMock.mockReset();
  patchMock.mockResolvedValue(makeSettings());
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

describe("<AiProviderSettings />", () => {
  it("dropdown lists Claude Code, Anthropic, and OpenAI in that order", () => {
    render(<AiProviderSettings />);
    const select = screen.getByTestId("ai-provider-select") as HTMLSelectElement;
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toEqual(["claudeCode", "anthropic", "openai"]);
  });

  it("shows the binary-path field but no API-key field when provider is claudeCode", () => {
    settingsState.value = makeSettings({ provider: "claudeCode" });
    render(<AiProviderSettings />);
    expect(screen.getByTestId("ai-binary-path")).toBeInTheDocument();
    expect(screen.queryByTestId("ai-api-key-input")).toBeNull();
  });

  it("shows the API-key field but no binary-path field when provider is Anthropic", () => {
    settingsState.value = makeSettings({ provider: "anthropic" });
    render(<AiProviderSettings />);
    expect(screen.getByTestId("ai-api-key-input")).toBeInTheDocument();
    expect(screen.queryByTestId("ai-binary-path")).toBeNull();
  });

  it("shows the API-key field when provider is OpenAI", () => {
    settingsState.value = makeSettings({ provider: "openai" });
    render(<AiProviderSettings />);
    expect(screen.getByTestId("ai-api-key-input")).toBeInTheDocument();
  });

  it("switching provider via the dropdown persists via settings.patch", () => {
    render(<AiProviderSettings />);
    fireEvent.change(screen.getByTestId("ai-provider-select"), {
      target: { value: "openai" },
    });
    expect(patchMock).toHaveBeenCalledWith({ ai: { provider: "openai" } });
  });

  it("saves API key via ai.setApiKey with the matching provider", async () => {
    settingsState.value = makeSettings({ provider: "anthropic" });
    render(<AiProviderSettings />);
    fireEvent.change(screen.getByTestId("ai-api-key-input"), {
      target: { value: "sk-ant-test" },
    });
    fireEvent.click(screen.getByTestId("ai-save-key-button"));
    await waitFor(() => expect(setApiKeyMock).toHaveBeenCalledTimes(1));
    expect(setApiKeyMock).toHaveBeenCalledWith("anthropic", "sk-ant-test");
    expect(toastSuccessMock).toHaveBeenCalledWith("API key saved.");
  });

  it("saves the binary path via patchSettings with the top-level field", async () => {
    settingsState.value = makeSettings({ provider: "claudeCode" });
    render(<AiProviderSettings />);
    const input = screen.getByTestId("ai-binary-path") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "/opt/homebrew/bin/claude" } });
    fireEvent.click(screen.getByRole("button", { name: /save path/i }));
    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
    expect(patchMock).toHaveBeenCalledWith({
      claudeBinaryPath: "/opt/homebrew/bin/claude",
    });
  });

  it("clears the binary path when the field is empty", async () => {
    settingsState.value = {
      ...makeSettings({ provider: "claudeCode" }),
      claudeBinaryPath: "/old/path",
    };
    render(<AiProviderSettings />);
    const input = screen.getByTestId("ai-binary-path") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /save path/i }));
    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
    expect(patchMock).toHaveBeenCalledWith({ claudeBinaryPath: null });
  });
});
