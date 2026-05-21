/**
 * Mirror of `RpcError` in `src-tauri/src/rpc_error.rs`.
 *
 * The Rust side serialises with `#[serde(tag = "kind", content = "detail")]`
 * so over IPC every error is an object like:
 *   `{ kind: "validation", detail: "title is empty" }`
 *
 * `NotFound` has no detail content — for it the serde output is
 * `{ kind: "notFound" }` (the inner serializer simply omits `detail`).
 */

export type RpcErrorPayload =
  | { kind: "notFound" }
  | { kind: "validation"; detail: string }
  | { kind: "conflict"; detail: string }
  | { kind: "notConfigured"; detail: string }
  | { kind: "internal"; detail: string };

/** Thrown by every wrapper in `tauri.ts`. */
export class RpcError extends Error {
  public readonly kind: RpcErrorPayload["kind"];
  public readonly detail: string;

  constructor(payload: RpcErrorPayload) {
    const detail = "detail" in payload ? payload.detail : "";
    const message = detail ? `${payload.kind}: ${detail}` : payload.kind;
    super(message);
    this.name = "RpcError";
    this.kind = payload.kind;
    this.detail = detail;
  }
}

/** Narrow helper for `catch (e) { if (isRpcError(e)) ... }`. */
export function isRpcError(e: unknown): e is RpcError {
  return e instanceof RpcError;
}

/**
 * Best-effort coercion of an `invoke` rejection value into an `RpcError`.
 *
 * Tauri rejects with whatever the Rust side returns. For our commands
 * that's always a `RpcErrorPayload` JSON object, but defensive parsing
 * keeps the contract honest if something else slips through.
 */
export function toRpcError(value: unknown): RpcError {
  if (isRpcError(value)) {
    return value;
  }
  if (value && typeof value === "object" && "kind" in value) {
    const raw = value as { kind: unknown; detail?: unknown };
    if (typeof raw.kind === "string") {
      const detail = typeof raw.detail === "string" ? raw.detail : "";
      switch (raw.kind) {
        case "notFound":
          return new RpcError({ kind: "notFound" });
        case "validation":
          return new RpcError({ kind: "validation", detail });
        case "conflict":
          return new RpcError({ kind: "conflict", detail });
        case "notConfigured":
          return new RpcError({ kind: "notConfigured", detail });
        case "internal":
          return new RpcError({ kind: "internal", detail });
        default:
          return new RpcError({
            kind: "internal",
            detail: `unknown rpc error kind: ${raw.kind}`,
          });
      }
    }
  }
  const message = value instanceof Error ? value.message : String(value);
  return new RpcError({ kind: "internal", detail: message });
}
