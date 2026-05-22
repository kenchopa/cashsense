/**
 * Tests for the settings store. Covers initial defaults, load merge,
 * and `patch` returning the server-merged shape.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Settings } from "@/lib/db-types";

vi.mock("@/lib/tauri", () => ({
  settings: {
    get: vi.fn(),
    set: vi.fn(),
  },
}));

import { settings } from "@/lib/tauri";
import { DEFAULT_SETTINGS, useSettingsStore } from "./settings";

const RESET = useSettingsStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  useSettingsStore.setState(
    { ...RESET, value: DEFAULT_SETTINGS, status: "idle", error: null },
    true,
  );
});

describe("useSettingsStore", () => {
  it("starts with the default-merged shape so UI can render immediately", () => {
    const s = useSettingsStore.getState();
    expect(s.value).toEqual(DEFAULT_SETTINGS);
    expect(s.status).toBe("idle");
  });

  it("load() replaces value with the server response", async () => {
    const server: Settings = {
      ai: { enabled: true, provider: "claudeCode", lastInsightAt: null },
      ocr: { enabled: false, provider: "off" },
      claudeBinaryPath: null,
      ui: { theme: "dark", lastFilter: null, lastOverviewTab: "month" },
      privacy: { sendNotesToAi: false },
    };
    vi.mocked(settings.get).mockResolvedValueOnce(server);

    await useSettingsStore.getState().load();

    const s = useSettingsStore.getState();
    expect(s.value).toEqual(server);
    expect(s.status).toBe("ready");
  });

  it("patch() applies the server-merged result", async () => {
    const merged: Settings = {
      ...DEFAULT_SETTINGS,
      ai: { enabled: true, provider: "claudeCode", lastInsightAt: null },
      ui: { theme: "dark", lastFilter: null, lastOverviewTab: "month" },
    };
    vi.mocked(settings.set).mockResolvedValueOnce(merged);

    const result = await useSettingsStore.getState().patch({
      ai: { enabled: true, provider: "claudeCode" },
      ui: { theme: "dark" },
    });

    expect(result).toEqual(merged);
    expect(useSettingsStore.getState().value).toEqual(merged);
    expect(settings.set).toHaveBeenCalledWith({
      ai: { enabled: true, provider: "claudeCode" },
      ui: { theme: "dark" },
    });
  });
});
