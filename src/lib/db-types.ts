/**
 * TypeScript mirror of the Rust DTO layer (`src-tauri/src/dto.rs`).
 *
 * Field names match the camelCase serde output exactly. Enums are
 * narrowed to string-literal unions so misuse fails at compile time.
 * Numbers stay as `number` — JS-safe integers cover all amounts we expect
 * (the largest signed 64-bit value SQLite can store is far past anything
 * realistic for a personal-finance app, so we accept the precision risk
 * for now; the boundary keeps `amountCents` as integer so there's no
 * float drift).
 */

// ---------- Enums ----------

export type CategoryKind = "income" | "expense" | "both";
export type TransactionKind = "income" | "expense";
export type Frequency = "daily" | "weekly" | "monthly" | "yearly" | "custom";
export type PeriodType = "day" | "month" | "year";

// ---------- Categories ----------

export interface Category {
  id: string;
  userId: string;
  name: string;
  kind: CategoryKind;
  isDefault: boolean;
  icon: string | null;
  color: string | null;
  createdAt: string;
}

export interface NewCategoryInput {
  name: string;
  kind: CategoryKind;
  icon?: string | null;
  color?: string | null;
}

export interface CategoryPatchInput {
  name?: string;
  kind?: CategoryKind;
  /** `null` clears the icon; omit the field to leave it alone. */
  icon?: string | null;
  color?: string | null;
}

// ---------- Transactions ----------

export interface Transaction {
  id: string;
  userId: string;
  kind: TransactionKind;
  title: string;
  amountCents: number;
  currency: string;
  /** YYYY-MM-DD */
  date: string;
  categoryId: string | null;
  merchantOrSource: string | null;
  paymentMethod: string | null;
  notes: string | null;
  attachmentId: string | null;
  isRecurring: boolean;
  recurringScheduleId: string | null;
  /** RFC-3339 timestamp. */
  createdAt: string;
  updatedAt: string;
}

export interface NewTransactionInput {
  kind: TransactionKind;
  title: string;
  amountCents: number;
  currency: string;
  /** YYYY-MM-DD */
  date: string;
  categoryId?: string | null;
  merchantOrSource?: string | null;
  paymentMethod?: string | null;
  notes?: string | null;
  attachmentId?: string | null;
  isRecurring?: boolean;
  recurringScheduleId?: string | null;
}

export interface TransactionPatchInput {
  kind?: TransactionKind;
  title?: string;
  amountCents?: number;
  currency?: string;
  /** YYYY-MM-DD */
  date?: string;
  categoryId?: string | null;
  merchantOrSource?: string | null;
  paymentMethod?: string | null;
  notes?: string | null;
  attachmentId?: string | null;
  isRecurring?: boolean;
  recurringScheduleId?: string | null;
}

export interface TransactionFilter {
  dateFrom?: string;
  dateTo?: string;
  amountMinCents?: number;
  amountMaxCents?: number;
  kind?: TransactionKind;
  categoryIds?: string[];
  merchantQuery?: string;
  paymentMethod?: string;
  hasAttachment?: boolean;
  isRecurring?: boolean;
  limit?: number;
  offset?: number;
}

// ---------- Attachments ----------

export interface Attachment {
  id: string;
  userId: string;
  relativePath: string;
  mimeType: string;
  bytes: number;
  createdAt: string;
}

export interface NewAttachmentInput {
  mimeType: string;
  /** Base64-encoded bytes (10 MiB max). */
  base64: string;
  fileExtension?: string | null;
}

export interface AttachmentBytes {
  id: string;
  mimeType: string;
  bytes: number;
  /** Base64-encoded bytes. */
  base64: string;
}

/**
 * Payload returned by `attachments.readPickedFile`. Used to ferry the
 * bytes of a user-picked file (via the dialog plugin) into the renderer
 * without granting the renderer raw file-system access. See I2 of the
 * security review and `attachments::read_picked_file` in Rust.
 */
export interface PickedFileBytes {
  /** Base64-encoded bytes. */
  bytesBase64: string;
  mimeType: string;
  byteCount: number;
}

// ---------- Recurring ----------

export interface RecurringSchedule {
  id: string;
  userId: string;
  transactionTemplateId: string;
  frequency: Frequency;
  interval: number;
  startDate: string;
  endDate: string | null;
  nextDueDate: string;
  createdAt: string;
}

export interface UpcomingRecurring {
  schedule: RecurringSchedule;
  nextDueDate: string;
  projectedAmountCents: number;
}

export interface NewRecurringScheduleInput {
  transactionTemplateId: string;
  frequency: Frequency;
  /** Every N units of `frequency`. For `custom`, N = days. */
  interval: number;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD, or `null` for "never". */
  endDate: string | null;
  /** YYYY-MM-DD — first occurrence date. */
  nextDueDate: string;
}

/**
 * Patch payload for `recurring.update`. Fields left undefined are
 * untouched; `endDate: null` explicitly clears the end-date column.
 *
 * Any shape change (frequency / interval / start / end) causes the
 * backend to drop strictly-future occurrences and re-materialise so
 * the calendar stays consistent. See `recurring_update` on Rust side.
 */
export interface RecurringSchedulePatchInput {
  frequency?: Frequency;
  interval?: number;
  /** YYYY-MM-DD */
  startDate?: string;
  /** YYYY-MM-DD, or `null` to clear. Omit to leave unchanged. */
  endDate?: string | null;
}

// ---------- Aggregations ----------

export interface DaySummary {
  date: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  count: number;
}

export interface DailyPoint {
  date: string;
  incomeCents: number;
  expenseCents: number;
}

export interface MonthSummary {
  year: number;
  month: number;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  count: number;
  dailyBreakdown: DailyPoint[];
}

export interface MonthlyPoint {
  year: number;
  month: number;
  incomeCents: number;
  expenseCents: number;
}

export interface YearSummary {
  year: number;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  count: number;
  monthlyBreakdown: MonthlyPoint[];
}

export interface CategoryBucket {
  categoryId: string | null;
  categoryName: string | null;
  /** Transaction kind (`"income" | "expense"`). Always present. */
  kind: TransactionKind;
  currency: string;
  totalCents: number;
  transactionCount: number;
}

/**
 * Discriminated union mirroring the Rust `PeriodInput` DTO. Serialises to
 * one of:
 *   * `{ type: "day",   date: "YYYY-MM-DD" }`
 *   * `{ type: "month", year: 2024, month: 5 }`
 *   * `{ type: "year",  year: 2024 }`
 *   * `{ type: "range", from: "YYYY-MM-DD", to: "YYYY-MM-DD" }`
 */
export type Period =
  | { type: "day"; date: string }
  | { type: "month"; year: number; month: number }
  | { type: "year"; year: number }
  | { type: "range"; from: string; to: string };

// ---------- Insights ----------

export interface AiInsight {
  id: string;
  userId: string;
  periodType: PeriodType;
  periodStart: string;
  periodEnd: string;
  payloadJson: string;
  provider: string;
  createdAt: string;
}

export interface InsightPeriodInput {
  periodType: PeriodType;
  periodStart: string;
  periodEnd: string;
}

// ---------- Settings ----------

/**
 * AI insight provider.
 *  - `"claudeCode"` — generates insights by shelling out to the user's
 *    local `claude` CLI. No API key needed.
 *  - `"anthropic"` — Anthropic Messages API; needs an API key.
 *  - `"openai"` — OpenAI Chat Completions API; needs an API key.
 *  - `"off"` — AI disabled; `insight_generate` rejects with
 *    `NotConfigured`.
 *  - `"stub"` — undocumented, used by tests.
 */
export type AiProvider =
  | "claudeCode"
  | "anthropic"
  | "openai"
  | "off"
  | "stub";
export type ThemePref = "system" | "light" | "dark";

export interface Settings {
  /**
   * Shared AI configuration. `provider` drives BOTH the insight
   * pipeline and the scanner — pick once, both features use the same
   * model + API key. `enabled` is the feature flag for AI feedback
   * (the dashboard insight card); the scanner has its own flag under
   * `ocr.enabled`.
   */
  ai: {
    enabled: boolean;
    provider: AiProvider;
    lastInsightAt: string | null;
  };
  /**
   * Scanner feature flag. The provider used to scan is read from
   * `ai.provider` — there's no separate provider setting here anymore.
   */
  ocr: {
    enabled: boolean;
  };
  /**
   * Optional override path to the `claude` CLI binary. Shared between
   * the AI insights pipeline and the scanner — both shell out to the
   * same binary. `null` means "auto-discover at use time": the Rust
   * side tries common install paths, then `which claude`.
   */
  claudeBinaryPath: string | null;
  ui: {
    theme: ThemePref;
    lastFilter: TransactionFilter | null;
    /** Persist the last-active tab on `/overview`. */
    lastOverviewTab: "day" | "month" | "year";
  };
  /** Hard-coded `sendNotesToAi = false` for the MVP — see PRD §15. */
  privacy: {
    sendNotesToAi: false;
  };
}

/** Deep-partial patch shape accepted by `settings.set`. */
export type SettingsPatch = {
  ai?: Partial<Settings["ai"]>;
  ocr?: Partial<Settings["ocr"]>;
  claudeBinaryPath?: string | null;
  ui?: Partial<Settings["ui"]>;
  privacy?: Partial<Settings["privacy"]>;
};

// ---------- Scan / OCR ----------

export interface ReceiptLineItem {
  description: string;
  totalCents: number;
  quantity: number | null;
}

export interface StructuredReceipt {
  merchant: string | null;
  totalCents: number | null;
  currency: string | null;
  /** YYYY-MM-DD */
  date: string | null;
  taxCents: number | null;
  suggestedCategoryId: string | null;
  lineItems: ReceiptLineItem[] | null;
}

export interface StructuredIncomeDoc {
  source: string | null;
  amountCents: number | null;
  currency: string | null;
  date: string | null;
  reference: string | null;
  suggestedCategoryId: string | null;
}

/**
 * Unified shape from the auto-detect extractor (`scan_extract_auto`).
 * Carries both the classification (`kind`) and the union of fields
 * from receipts + income docs. The review screen uses `kind` as the
 * default but lets the user override.
 */
export interface ScannedDocument {
  kind: TransactionKind;
  /** Merchant for expense, payer / issuer for income. */
  title: string | null;
  amountCents: number | null;
  currency: string | null;
  /** YYYY-MM-DD */
  date: string | null;
  /** Expense only. */
  taxCents: number | null;
  /** Income only — invoice / payslip number. */
  reference: string | null;
  /** Expense only. */
  lineItems: ReceiptLineItem[] | null;
  /** Model's self-reported confidence in the classification + fields. */
  confidence: "high" | "medium" | "low" | null;
}

// ---------- Health ----------

export interface HealthInfo {
  ok: boolean;
  schemaVersion: string;
}
