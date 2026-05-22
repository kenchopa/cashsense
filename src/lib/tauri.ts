/**
 * Typed wrappers around `@tauri-apps/api/core#invoke` for every Cashsense
 * Tauri command. The frontend should NEVER call `invoke` directly.
 *
 * Conventions:
 *   * Each wrapper translates its Rust command name (snake_case) to a
 *     namespaced TS function (camelCase).
 *   * Wrappers throw `RpcError` instances on rejection — never raw
 *     unknown errors.
 *   * No `any`, no `unknown` leakage in public signatures.
 */

import { invoke } from "@tauri-apps/api/core";

import { RpcError, type RpcErrorPayload } from "./rpc-error";

function toRpcErrorPayload(value: unknown): RpcErrorPayload {
  if (value && typeof value === "object" && "kind" in (value as object)) {
    const v = value as { kind: string; detail?: string };
    switch (v.kind) {
      case "notFound":
        return { kind: "notFound" };
      case "validation":
        return { kind: "validation", detail: v.detail ?? "" };
      case "conflict":
        return { kind: "conflict", detail: v.detail ?? "" };
      case "notConfigured":
        return { kind: "notConfigured", detail: v.detail ?? "" };
      default:
        return { kind: "internal", detail: v.detail ?? v.kind };
    }
  }
  return { kind: "internal", detail: String(value) };
}

/**
 * Detect whether we're running inside the Tauri desktop shell or in a
 * regular browser (the Docker / web deployment path). When `false` we
 * route IPC calls through HTTP to the bundled `cashsense-server`.
 */
function isTauriRuntime(): boolean {
  if (typeof window === "undefined") return false;
  // `window.__TAURI_INTERNALS__` is set by Tauri v2's pre-load script.
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown };
  return Boolean(w.__TAURI_INTERNALS__);
}

const RUNTIME_IS_TAURI = isTauriRuntime();

/**
 * Browser-side fallback: POST the args body to `/api/<command>`. The
 * server's `dispatch` handler in `src-tauri/src/bin/server.rs` matches
 * on the command name and returns JSON. Errors land here as `RpcError`
 * with the same `kind`/`detail` shape Tauri rejections use.
 */
async function callHttp<TResult>(
  command: string,
  args?: Record<string, unknown>,
): Promise<TResult> {
  const response = await fetch(`/api/${command}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args ?? {}),
  });
  // Successful responses always have a JSON body (possibly `null` for
  // unit returns); errors are RpcError-shaped { kind, detail? }.
  const text = await response.text();
  const data = text.length > 0 ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    throw new RpcError(toRpcErrorPayload(data ?? { kind: "internal", detail: `HTTP ${response.status}` }));
  }
  return data as TResult;
}

import type {
  AiInsight,
  Attachment,
  AttachmentBytes,
  Category,
  CategoryBucket,
  CategoryPatchInput,
  DaySummary,
  HealthInfo,
  InsightPeriodInput,
  MonthSummary,
  NewAttachmentInput,
  NewCategoryInput,
  NewRecurringScheduleInput,
  NewTransactionInput,
  Period,
  PickedFileBytes,
  RecurringSchedule,
  RecurringSchedulePatchInput,
  Settings,
  SettingsPatch,
  ScannedDocument,
  StructuredIncomeDoc,
  StructuredReceipt,
  Transaction,
  TransactionFilter,
  TransactionPatchInput,
  UpcomingRecurring,
  YearSummary,
} from "./db-types";
import { toRpcError } from "./rpc-error";

/**
 * `invoke` shim that normalises rejections into `RpcError`s. Every
 * wrapper goes through this — the frontend never sees a raw Tauri
 * rejection value.
 */
async function call<TResult>(
  command: string,
  args?: Record<string, unknown>,
): Promise<TResult> {
  if (!RUNTIME_IS_TAURI) {
    return callHttp<TResult>(command, args);
  }
  try {
    return (await invoke(command, args)) as TResult;
  } catch (err) {
    throw toRpcError(err);
  }
}

// ---------- Health ----------

export const health = {
  check: (): Promise<HealthInfo> => call<HealthInfo>("health_check"),
};

// ---------- Transactions ----------

export const tx = {
  list: (filter?: TransactionFilter): Promise<Transaction[]> =>
    call<Transaction[]>("tx_list", { filter: filter ?? null }),

  get: (id: string): Promise<Transaction> => call<Transaction>("tx_get", { id }),

  create: (input: NewTransactionInput): Promise<Transaction> =>
    call<Transaction>("tx_create", { input }),

  update: (id: string, patch: TransactionPatchInput): Promise<Transaction> =>
    call<Transaction>("tx_update", { id, patch }),

  delete: (id: string): Promise<void> => call<void>("tx_delete", { id }),

  search: (filter: TransactionFilter): Promise<Transaction[]> =>
    call<Transaction[]>("tx_search", { filter }),

  summaryDay: (date: string): Promise<DaySummary> =>
    call<DaySummary>("summary_day", { date }),

  summaryMonth: (year: number, month: number): Promise<MonthSummary> =>
    call<MonthSummary>("summary_month", { year, month }),

  summaryYear: (year: number): Promise<YearSummary> =>
    call<YearSummary>("summary_year", { year }),

  recent: (limit?: number): Promise<Transaction[]> =>
    call<Transaction[]>("recent_transactions", { limit: limit ?? null }),

  categoryBreakdown: (period: Period): Promise<CategoryBucket[]> =>
    call<CategoryBucket[]>("category_breakdown", { period }),
};

// ---------- Categories ----------

export const categories = {
  list: (): Promise<Category[]> => call<Category[]>("category_list"),

  create: (input: NewCategoryInput): Promise<Category> =>
    call<Category>("category_create", { input }),

  update: (id: string, patch: CategoryPatchInput): Promise<Category> =>
    call<Category>("category_update", { id, patch }),

  delete: (id: string): Promise<void> => call<void>("category_delete", { id }),

  reassignAndDelete: (fromId: string, toId: string): Promise<number> =>
    call<number>("category_reassign_and_delete", { fromId, toId }),
};

// ---------- Attachments ----------

export const attachments = {
  save: (input: NewAttachmentInput): Promise<Attachment> =>
    call<Attachment>("attachment_save", { input }),

  get: (id: string): Promise<AttachmentBytes> =>
    call<AttachmentBytes>("attachment_get", { id }),

  list: (): Promise<Attachment[]> => call<Attachment[]>("attachment_list"),

  /**
   * Read the bytes of a user-picked file (path obtained from
   * `@tauri-apps/plugin-dialog#open`). The Rust side enforces the same
   * 10 MiB cap + extension allowlist as `attachment_save`, and refuses
   * to read paths under the app data dir so this command cannot be used
   * to ex-filtrate the secrets file. See `attachments::read_picked_file`.
   */
  readPickedFile: (path: string): Promise<PickedFileBytes> =>
    call<PickedFileBytes>("read_picked_file", { path }),
};

// ---------- Insights ----------

export const insights = {
  generate: (period: InsightPeriodInput): Promise<AiInsight> =>
    call<AiInsight>("insight_generate", { period }),

  getCached: (period: InsightPeriodInput): Promise<AiInsight | null> =>
    call<AiInsight | null>("insight_get_cached", { period }),
};

// ---------- AI ----------

export const ai = {
  /**
   * Store an AI provider API key. Used by the Anthropic / OpenAI
   * branches of the AI settings — the Claude Code branch doesn't need
   * a key. The key is written to a chmod-0600 secrets file and is
   * NEVER returned to the frontend; there's no getter on purpose.
   */
  setApiKey: (provider: "anthropic" | "openai", apiKey: string): Promise<void> =>
    call<void>("ai_set_api_key", { provider, apiKey }),
};

// ---------- Settings ----------

export const settings = {
  get: (): Promise<Settings> => call<Settings>("settings_get"),

  set: (patch: SettingsPatch): Promise<Settings> =>
    call<Settings>("settings_set", { patch }),
};

// ---------- Recurring ----------

export const recurring = {
  listActive: (): Promise<RecurringSchedule[]> =>
    call<RecurringSchedule[]>("recurring_list_active"),

  upcoming: (windowDays?: number): Promise<UpcomingRecurring[]> =>
    call<UpcomingRecurring[]>("recurring_upcoming", {
      windowDays: windowDays ?? null,
    }),

  advance: (id: string, nextDueDate: string): Promise<void> =>
    call<void>("recurring_advance", { id, nextDueDate }),

  create: (input: NewRecurringScheduleInput): Promise<RecurringSchedule> =>
    call<RecurringSchedule>("recurring_create", { input }),

  /**
   * Stop a recurring schedule. When `deleteFutureOccurrences` is true,
   * the strictly-future materialised rows are removed; past entries are
   * always kept. The template transaction stays in the table with
   * `isRecurring = false` and a cleared `recurringScheduleId`.
   */
  remove: (scheduleId: string, deleteFutureOccurrences: boolean): Promise<void> =>
    call<void>("recurring_delete", { scheduleId, deleteFutureOccurrences }),

  /**
   * Update a recurring schedule's shape. Any shape change drops the
   * strictly-future occurrences and re-materialises them. Returns the
   * refreshed schedule (with the up-to-date `nextDueDate`).
   */
  update: (
    scheduleId: string,
    patch: RecurringSchedulePatchInput,
  ): Promise<RecurringSchedule> =>
    call<RecurringSchedule>("recurring_update", { scheduleId, patch }),
};

// ---------- Scan / OCR ----------

export const scan = {
  extractReceipt: (attachmentId: string): Promise<StructuredReceipt> =>
    call<StructuredReceipt>("scan_extract_receipt", { attachmentId }),

  /**
   * Income-document counterpart to `extractReceipt`. Pairs with
   * `scan_extract_income_doc` on the Rust side; returns a sparse
   * `StructuredIncomeDoc` whose fields the user reviews before saving
   * (PRD §8.4).
   */
  extractIncomeDoc: (attachmentId: string): Promise<StructuredIncomeDoc> =>
    call<StructuredIncomeDoc>("scan_extract_income_doc", { attachmentId }),

  /**
   * Auto-detect path — asks the provider to classify the document as
   * expense vs. income AND extract the fields in one call. Used by the
   * unified scan flow; the receipt/income-doc commands above remain
   * for callers that already know the kind.
   */
  extractAuto: (attachmentId: string): Promise<ScannedDocument> =>
    call<ScannedDocument>("scan_extract_auto", { attachmentId }),
};
