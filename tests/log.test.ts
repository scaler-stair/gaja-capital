import { test } from "node:test";
import assert from "node:assert/strict";
import { AppError, errorSummary, installSafeConsole, logError } from "../lib/log";

const SECRET = "Board question about the CFO's expense claims";

test("a database error keeps its code and table but not the failing row", () => {
  const err = Object.assign(new Error(`null value in column "question" violates not-null constraint`), {
    name: "error",
    code: "23502",
    table: "ai_questions",
    column: "question",
    detail: `Failing row contains (1, 2, chat, ${SECRET}).`,
  });
  const summary = errorSummary(err);
  assert.match(summary, /code=23502/);
  assert.match(summary, /table=ai_questions/);
  assert.ok(!summary.includes(SECRET));
  assert.ok(!summary.includes("Failing row"));
  assert.ok(!summary.includes("null value"));
});

test("a JSON error does not quote the text it could not read", () => {
  let err: unknown;
  try {
    JSON.parse(`{"finding": "${SECRET}" oops`);
  } catch (e) {
    err = e;
  }
  const summary = errorSummary(err);
  assert.match(summary, /^SyntaxError/);
  assert.ok(!summary.includes(SECRET));
});

test("an Anthropic API error keeps status, type and request id only", () => {
  const err = Object.assign(new Error(`400 ${SECRET}`), {
    name: "BadRequestError",
    status: 400,
    requestID: "req_011CAbc",
    error: { type: "error", error: { type: "invalid_request_error", message: SECRET } },
  });
  const summary = errorSummary(err);
  assert.match(summary, /^BadRequestError status=400 request=req_011CAbc type=invalid_request_error/);
  assert.ok(!summary.includes(SECRET));
});

test("schema errors name the failing fields, not their values", () => {
  const err = Object.assign(new Error(SECRET), {
    name: "ZodError",
    issues: [{ path: ["observations", 3, "rating"], code: "invalid_value", input: SECRET }],
  });
  const summary = errorSummary(err);
  assert.match(summary, /issues=observations\.3\.rating:invalid_value/);
  assert.ok(!summary.includes(SECRET));
});

test("messages the app wrote itself are kept", () => {
  assert.match(errorSummary(new AppError("The AI declined to read this document.")), /declined to read this document/);
});

test("values that are not plain identifiers are dropped", () => {
  const summary = errorSummary(Object.assign(new Error("x"), { code: `bad value ${SECRET}` }));
  assert.ok(!summary.includes(SECRET));
});

test("the console safety net reduces Error arguments and leaves text alone", () => {
  const lines: unknown[][] = [];
  const fake = { error: (...a: unknown[]) => lines.push(a), warn: (...a: unknown[]) => lines.push(a) };
  installSafeConsole(fake);
  fake.error("Request failed", Object.assign(new Error(SECRET), { code: "57014" }));
  assert.equal(lines[0][0], "Request failed");
  assert.match(String(lines[0][1]), /code=57014/);
  assert.ok(!String(lines[0][1]).includes(SECRET));
});

test("logError writes one line with the context", () => {
  const original = console.error;
  const lines: string[] = [];
  console.error = (line: string) => lines.push(line);
  try {
    logError("Saving failed", Object.assign(new Error(SECRET), { code: "23505" }));
  } finally {
    console.error = original;
  }
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Saving failed: Error code=23505/);
  assert.ok(!lines[0].includes(SECRET));
});
