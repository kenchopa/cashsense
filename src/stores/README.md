# Cashsense state — Zustand stores (no server-cache library)

## Why no TanStack Query?

The user explicitly banned the TanStack family of packages (Query,
Router, Table) due to recent security concerns. Beyond that, Cashsense's
data layer is local SQLite accessed via Tauri commands — there is no
remote server to cache, deduplicate, or revalidate against. The benefits
TanStack provides (stale-while-revalidate, query deduplication,
background refetch, mutation invalidation) are either unnecessary or
trivially handled by a few hundred lines of Zustand.

> **Hard rule:** do not add TanStack Query, SWR, React Query, or any
> server-state library to this repo. If you think you need one, raise
> it with the team — Zustand handles every case this codebase has.

The build pipeline enforces this with a grep over the package manifest
and source tree that fails if the banned package scope appears anywhere
(see the validation block in `specs/cashsense-tauri-finance-app.md`).

## The store pattern

Every domain store follows the same shape:

```ts
interface DomainState {
  items: DomainDto[];                 // canonical list
  byId: Record<string, DomainDto>;    // lookup index
  status: "idle" | "loading" | "ready" | "error";
  error: RpcError | null;

  load: (...args) => Promise<void>;
  add: (input) => Promise<DomainDto>;
  update: (id, patch) => Promise<DomainDto>;
  remove: (id) => Promise<void>;
  invalidate: () => Promise<void>;
}
```

- `load` is the *only* writer of `status`. After a successful `load` the
  store is `"ready"`. If it fails, `status: "error"` + `error` is set.
- Mutations (`add`/`update`/`remove`) do **not** touch `status`. They
  either succeed (state updated) or fail (state reverted, `error` set).
- `byId` is always kept in sync with `items`. Indexing happens in a
  single helper so we never drift.
- All backend calls go through `src/lib/tauri.ts`. **No direct Tauri
  IPC calls in stores or hooks.** A CI grep catches this — see the
  validation section of `specs/cashsense-tauri-finance-app.md`.

### `invalidate()` semantics

`invalidate()` replaces what a server-cache library would call query
invalidation: it tells the store "the canonical list is stale; refetch
it." Every mutation (`add`, `update`, `remove`) already does this
internally for its own slice — `invalidate()` is the *external* knob.

Cross-store invalidation is explicit, not magical: if a mutation in
store A invalidates store B, the caller imports store B and calls its
`invalidate()`. For example:

```ts
await categoriesStore.reassignAndRemove(fromId, toId);
await useTransactionsStore.getState().invalidate();
```

There is **no event bus**. Adding one would re-create the
implicit-graph problem the banned library is famous for and that
we're trying to avoid. Cross-store dependencies should be visible at
the call site.

### Optimistic updates with rollback

Used today by the transactions store. The pattern is straightforward:

```ts
add: async (input) => {
  const prev = get();
  set({ items: [optimistic, ...prev.items] });

  try {
    const created = await tx.create(input);
    set((s) => ({ items: s.items.map((t) => t.id === temp ? created : t) }));
    return created;
  } catch (err) {
    // Roll back to the exact pre-mutation state.
    set({ items: prev.items, byId: prev.byId, error: captureRpcError(err) });
    throw err;
  }
}
```

Two things to keep in mind:

1. Stash `prev` *before* the `set`, so the catch branch can restore
   it byte-for-byte. Don't try to diff your way back.
2. Re-throw the error after rolling back so callers can show a toast.
   The store's `error` field is a convenience for ambient banners; the
   thrown `RpcError` is the contract for per-action UX.

The transactions store uses optimism because typed input feels best
when the row appears immediately. Categories/settings do not — they're
either rare (categories) or already snappy (settings). Optimism is a
local choice per store.

### Derived hooks vs. selectors

- A **selector** reads a slice of *one* store. Use it directly:
  `const items = useTransactionsStore((s) => s.items)`. For composite
  slices use `useShallow` from `zustand/shallow` to avoid re-renders.
- A **derived hook** (e.g. `useDashboardData`, `usePeriodSummary`)
  composes *multiple* stores and/or fires its own backend calls. Hooks
  live in `src/hooks/`.

Use a selector when the data already lives in a store. Use a hook
when you're orchestrating reads across domains.

## File map

| File                              | Role                                         |
| ---                               | ---                                          |
| `transactions.ts`                 | List + optimistic CRUD + period loads        |
| `categories.ts`                   | List + CRUD + reassign-and-delete            |
| `insights.ts`                     | Per-period AI insight cache                  |
| `settings.ts`                     | Full server-mirrored settings + deep patch   |
| `scan.ts`                         | FSM for capture → review → save              |
| `README.md`                       | (you are here)                               |

## Anti-FAQ

**Q: Can I add SWR instead?**
A: No — see the hard rule above. We already have this pattern.

**Q: Can I subscribe to invalidation events with an event emitter?**
A: No. Cross-store invalidation is explicit at the call site for a reason.

**Q: My component renders too often — what do I do?**
A: Reach for `useShallow` first. If that's not enough, narrow the
selector — pick the exact slice you need, not the whole store.

**Q: The optimistic insert flickers when the backend reorders rows.**
A: That's expected. After the backend response we splice the canonical
row in place of the temp one. If the backend's ordering changed, we
refetch via `invalidate()` rather than try to merge.
