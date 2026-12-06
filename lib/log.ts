/**
 * Server logging that never carries board material, questions or answers.
 *
 * An error's message is not safe to log: a database error quotes the row it failed on, a JSON
 * error quotes the text it could not read, and an AI error can echo part of the request. So an
 * error is logged by its kind, its codes and where it was thrown, never by its message. The one
 * exception is AppError, whose message the app writes itself.
 *
 * No "server-only" import here, so instrumentation.ts and the unit tests can load this file.
 */

/** An error whose message was written by the app and holds no user or report content. */
export class AppError extends Error {
  override name = "AppError";
}

type Fields = Record<string, unknown>;

/** Short identifiers only (SQLSTATE codes, table names, request ids), so nothing else slips through. */
const SAFE_VALUE = /^[\w.:/-]{1,80}$/;

/** The kind of error, its codes and the first places it was thrown from. Never the message. */
export function errorSummary(err: unknown, depth = 0): string {
  if (err === null || err === undefined) return String(err);
  if (typeof err !== "object") return typeof err;
  const e = err as Fields;
  const ctor = (err as { constructor?: { name?: unknown } }).constructor?.name;
  const name = typeof e.name === "string" && e.name !== "Error" ? e.name : typeof ctor === "string" ? ctor : "Error";
  const parts: string[] = [SAFE_VALUE.test(name) ? name : "Error"];
  if (err instanceof AppError) parts.push(JSON.stringify(err.message));

  const add = (label: string, value: unknown) => {
    if (typeof value === "number" && Number.isFinite(value)) parts.push(`${label}=${value}`);
    else if (typeof value === "string" && SAFE_VALUE.test(value)) parts.push(`${label}=${value}`);
  };
  add("status", e.status);
  add("code", e.code); // PostgreSQL SQLSTATE, or a Node network code such as ECONNREFUSED
  add("table", e.table);
  add("column", e.column);
  add("constraint", e.constraint);
  add("request", e.requestID ?? e.request_id); // Anthropic's request id, for support tickets
  // Anthropic API errors carry { type: "error", error: { type, message } }: keep the type only.
  const body = e.error as Fields | undefined;
  if (body && typeof body === "object" && body.error && typeof body.error === "object") {
    add("type", (body.error as Fields).type);
  }
  // Schema validation (zod): which fields failed and how, never the values.
  if (Array.isArray(e.issues)) {
    const issues = (e.issues as Array<{ path?: unknown; code?: unknown }>).slice(0, 5).map((i) => {
      const path = Array.isArray(i?.path) ? i.path.join(".") : "";
      return `${path || "(root)"}:${typeof i?.code === "string" ? i.code : "?"}`;
    });
    if (issues.every((i) => SAFE_VALUE.test(i))) parts.push(`issues=${issues.join(",")}`);
  }
  if (!(err instanceof AppError)) {
    const at = frames(e.stack);
    if (at) parts.push(`at ${at}`);
  }
  if (e.cause && depth < 2) parts.push(`cause=(${errorSummary(e.cause, depth + 1)})`);
  return parts.join(" ");
}

/** The first two stack frames ("at fn (file:line:col)"), which name code, not data. */
function frames(stack: unknown): string {
  if (typeof stack !== "string") return "";
  return stack
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .slice(0, 2)
    .map((line) => line.trim().replace(/^at /, ""))
    .join(" < ");
}

/** Logs that something failed, with the error's kind and codes only. */
export function logError(context: string, err?: unknown): void {
  console.error(err === undefined ? context : `${context}: ${errorSummary(err)}`);
}

function isErrorLike(value: unknown): boolean {
  return value instanceof Error || (!!value && typeof value === "object" && "stack" in value && "message" in value);
}

let installed = false;

/**
 * Safety net for errors the app does not log itself, such as an unhandled error in a route
 * that Next.js prints: any Error passed to console.error or console.warn is reduced to its
 * summary. Plain text the app writes is left as it is.
 */
export function installSafeConsole(target: Pick<Console, "error" | "warn"> = console): void {
  if (installed && target === console) return;
  if (target === console) installed = true;
  for (const level of ["error", "warn"] as const) {
    const original = target[level].bind(target);
    target[level] = (...args: unknown[]) => original(...args.map((a) => (isErrorLike(a) ? `[${errorSummary(a)}]` : a)));
  }
}
