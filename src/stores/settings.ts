/**
 * Settings store — full mirror of the server-side `Settings` object.
 *
 * The default state below intentionally matches the server's
 * default-merged shape so the UI can render before `load()` returns
 * (avoids a layout flash on app open).
 */

import { create } from "zustand";

import { settings as settingsApi } from "@/lib/tauri";
import type { Settings, SettingsPatch } from "@/lib/db-types";
import { isRpcError, type RpcError } from "@/lib/rpc-error";

import type { StoreStatus } from "./transactions";

export const DEFAULT_SETTINGS: Settings = {
  ai: {
    enabled: false,
    provider: "off",
    lastInsightAt: null,
  },
  ocr: {
    enabled: false,
    provider: "off",
  },
  claudeBinaryPath: null,
  ui: {
    theme: "system",
    lastFilter: null,
    lastOverviewTab: "month",
  },
  privacy: {
    sendNotesToAi: false,
  },
};

export interface SettingsState {
  value: Settings;
  status: StoreStatus;
  error: RpcError | null;

  load: () => Promise<void>;
  patch: (partial: SettingsPatch) => Promise<Settings>;
  invalidate: () => Promise<void>;
}

function captureRpcError(err: unknown): RpcError {
  if (isRpcError(err)) return err;
  throw err;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  value: DEFAULT_SETTINGS,
  status: "idle",
  error: null,

  load: async () => {
    set({ status: "loading", error: null });
    try {
      const value = await settingsApi.get();
      set({ value, status: "ready" });
    } catch (err) {
      set({ status: "error", error: captureRpcError(err) });
    }
  },

  patch: async (partial) => {
    try {
      const value = await settingsApi.set(partial);
      // Replace state with the server-merged canonical object.
      set({ value, error: null });
      return value;
    } catch (err) {
      set({ error: captureRpcError(err) });
      throw err;
    }
  },

  invalidate: async () => {
    await get().load();
  },
}));
