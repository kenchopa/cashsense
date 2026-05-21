/**
 * Tests for the recurring schedules store. Covers `loadActive`,
 * `loadUpcoming`, `create` (with refetch), and `advance` (with refetch).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { RpcError } from "@/lib/rpc-error";
import type {
  NewRecurringScheduleInput,
  RecurringSchedule,
  UpcomingRecurring,
} from "@/lib/db-types";

vi.mock("@/lib/tauri", () => ({
  recurring: {
    listActive: vi.fn(),
    upcoming: vi.fn(),
    create: vi.fn(),
    advance: vi.fn(),
  },
}));

import { recurring } from "@/lib/tauri";
import { useRecurringStore } from "./recurring";

function makeSchedule(
  id: string,
  overrides: Partial<RecurringSchedule> = {},
): RecurringSchedule {
  return {
    id,
    userId: "user-1",
    transactionTemplateId: "tx-1",
    frequency: "monthly",
    interval: 1,
    startDate: "2026-05-18",
    endDate: null,
    nextDueDate: "2026-06-18",
    createdAt: "2026-05-18T00:00:00Z",
    ...overrides,
  };
}

function makeUpcoming(
  id: string,
  nextDueDate: string,
  amountCents: number,
): UpcomingRecurring {
  return {
    schedule: makeSchedule(id),
    nextDueDate,
    projectedAmountCents: amountCents,
  };
}

const RESET = useRecurringStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  useRecurringStore.setState(
    {
      ...RESET,
      active: [],
      upcoming: [],
      upcomingWindowDays: 30,
      status: "idle",
      error: null,
    },
    true,
  );
});

describe("useRecurringStore.loadActive", () => {
  it("populates `active` and sets status to ready", async () => {
    const row = makeSchedule("s1");
    vi.mocked(recurring.listActive).mockResolvedValueOnce([row]);

    await useRecurringStore.getState().loadActive();

    const s = useRecurringStore.getState();
    expect(s.active).toEqual([row]);
    expect(s.status).toBe("ready");
    expect(s.error).toBeNull();
  });

  it("captures errors and sets status to error", async () => {
    const err = new RpcError({ kind: "internal", detail: "boom" });
    vi.mocked(recurring.listActive).mockRejectedValueOnce(err);

    await useRecurringStore.getState().loadActive();

    const s = useRecurringStore.getState();
    expect(s.status).toBe("error");
    expect(s.error).toBe(err);
  });
});

describe("useRecurringStore.loadUpcoming", () => {
  it("populates `upcoming` and records the window", async () => {
    const items = [makeUpcoming("s1", "2026-05-20", 1500)];
    vi.mocked(recurring.upcoming).mockResolvedValueOnce(items);

    await useRecurringStore.getState().loadUpcoming(7);

    const s = useRecurringStore.getState();
    expect(s.upcoming).toEqual(items);
    expect(s.upcomingWindowDays).toBe(7);
    expect(recurring.upcoming).toHaveBeenCalledWith(7);
  });

  it("defaults the window to 30 days when omitted", async () => {
    vi.mocked(recurring.upcoming).mockResolvedValueOnce([]);
    await useRecurringStore.getState().loadUpcoming();
    expect(recurring.upcoming).toHaveBeenCalledWith(30);
  });
});

describe("useRecurringStore.create", () => {
  it("creates a schedule and triggers an active refetch", async () => {
    const created = makeSchedule("s-new");
    const fresh = [created];
    vi.mocked(recurring.create).mockResolvedValueOnce(created);
    vi.mocked(recurring.listActive).mockResolvedValueOnce(fresh);

    const input: NewRecurringScheduleInput = {
      transactionTemplateId: "tx-1",
      frequency: "monthly",
      interval: 1,
      startDate: "2026-05-18",
      endDate: null,
      nextDueDate: "2026-06-18",
    };

    const result = await useRecurringStore.getState().create(input);

    expect(result).toEqual(created);
    // `loadActive` is fired but not awaited; wait a tick for it to land.
    await Promise.resolve();
    await Promise.resolve();
    expect(useRecurringStore.getState().active).toEqual(fresh);
  });

  it("captures errors when the backend rejects", async () => {
    const err = new RpcError({ kind: "validation", detail: "bad interval" });
    vi.mocked(recurring.create).mockRejectedValueOnce(err);

    const input: NewRecurringScheduleInput = {
      transactionTemplateId: "tx-1",
      frequency: "monthly",
      interval: 0,
      startDate: "2026-05-18",
      endDate: null,
      nextDueDate: "2026-06-18",
    };

    await expect(useRecurringStore.getState().create(input)).rejects.toBe(err);
    expect(useRecurringStore.getState().error).toBe(err);
  });
});

describe("useRecurringStore.advance", () => {
  it("advances the schedule and refetches both slices", async () => {
    const advanced = makeSchedule("s1", { nextDueDate: "2026-07-18" });
    vi.mocked(recurring.advance).mockResolvedValueOnce(undefined);
    vi.mocked(recurring.listActive).mockResolvedValueOnce([advanced]);
    vi.mocked(recurring.upcoming).mockResolvedValueOnce([]);

    await useRecurringStore.getState().advance("s1", "2026-07-18");

    expect(recurring.advance).toHaveBeenCalledWith("s1", "2026-07-18");
    const s = useRecurringStore.getState();
    expect(s.active).toEqual([advanced]);
    expect(s.upcoming).toEqual([]);
  });

  it("captures errors when the backend rejects", async () => {
    const err = new RpcError({ kind: "notFound" });
    vi.mocked(recurring.advance).mockRejectedValueOnce(err);

    await expect(
      useRecurringStore.getState().advance("missing", "2026-07-18"),
    ).rejects.toBe(err);
    expect(useRecurringStore.getState().error).toBe(err);
  });
});
