/**
 * Tests for the categories store. Covers load, add (with refetch),
 * remove (success + error path).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { RpcError } from "@/lib/rpc-error";
import type { Category, NewCategoryInput } from "@/lib/db-types";

vi.mock("@/lib/tauri", () => ({
  categories: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    reassignAndDelete: vi.fn(),
  },
}));

import { categories } from "@/lib/tauri";
import { useCategoriesStore } from "./categories";

function makeCat(id: string, overrides: Partial<Category> = {}): Category {
  return {
    id,
    userId: "user-1",
    name: "Groceries",
    kind: "expense",
    isDefault: false,
    icon: null,
    color: null,
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

const RESET = useCategoriesStore.getState();

beforeEach(() => {
  vi.resetAllMocks();
  useCategoriesStore.setState(
    { ...RESET, items: [], byId: {}, status: "idle", error: null },
    true,
  );
});

describe("useCategoriesStore.load", () => {
  it("populates items and indexes them by id", async () => {
    const rows = [makeCat("c1"), makeCat("c2", { name: "Rent" })];
    vi.mocked(categories.list).mockResolvedValueOnce(rows);

    await useCategoriesStore.getState().load();

    const s = useCategoriesStore.getState();
    expect(s.items).toEqual(rows);
    expect(s.byId).toEqual({ c1: rows[0]!, c2: rows[1]! });
    expect(s.status).toBe("ready");
  });
});

describe("useCategoriesStore.add", () => {
  it("creates a category and triggers a refetch via load()", async () => {
    const created = makeCat("c-new", { name: "Custom" });
    const fresh = [makeCat("c1"), created];
    vi.mocked(categories.create).mockResolvedValueOnce(created);
    vi.mocked(categories.list).mockResolvedValueOnce(fresh);

    const input: NewCategoryInput = { name: "Custom", kind: "expense" };
    const result = await useCategoriesStore.getState().add(input);

    expect(result).toEqual(created);
    expect(categories.list).toHaveBeenCalledOnce();
    expect(useCategoriesStore.getState().items).toEqual(fresh);
  });
});

describe("useCategoriesStore.remove", () => {
  it("removes the row from state on success", async () => {
    const a = makeCat("c1");
    const b = makeCat("c2");
    useCategoriesStore.setState({ items: [a, b], byId: { c1: a, c2: b } });
    vi.mocked(categories.delete).mockResolvedValueOnce(undefined);

    await useCategoriesStore.getState().remove("c2");

    const s = useCategoriesStore.getState();
    expect(s.items).toEqual([a]);
    expect(s.byId).toEqual({ c1: a });
  });

  it("captures errors when removing a protected default", async () => {
    const def = makeCat("c1", { isDefault: true });
    useCategoriesStore.setState({ items: [def], byId: { c1: def } });
    const err = new RpcError({ kind: "validation", detail: "cannot delete default" });
    vi.mocked(categories.delete).mockRejectedValueOnce(err);

    await expect(useCategoriesStore.getState().remove("c1")).rejects.toBe(err);

    const s = useCategoriesStore.getState();
    expect(s.error).toBe(err);
    expect(s.items).toEqual([def]); // unchanged
  });
});
