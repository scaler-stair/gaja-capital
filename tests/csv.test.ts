import { test } from "node:test";
import assert from "node:assert/strict";
import { csvCell } from "../lib/csv";

test("plain values are quoted and quotes doubled", () => {
  assert.equal(csvCell("Cash handling"), '"Cash handling"');
  assert.equal(csvCell('He said "no"'), '"He said ""no"""');
  assert.equal(csvCell(12), '"12"');
  assert.equal(csvCell(null), '""');
});

test("anything a spreadsheet would run as a formula becomes text", () => {
  for (const value of [
    "=HYPERLINK(\"http://x\",\"y\")",
    "+1+1",
    "-2+3",
    "@SUM(A1)",
    "\t=1+1",
    "\r=1+1",
    "\n=1+1",
    "  =1+1",
    "＝1+1",
    "＋1",
    "－1",
    "＠SUM(A1)",
  ]) {
    assert.ok(csvCell(value).startsWith(`"'`), `not neutralised: ${JSON.stringify(value)}`);
  }
});

test("ordinary text that merely contains those characters is left alone", () => {
  assert.equal(csvCell("Rs 2,00,000 - pending"), '"Rs 2,00,000 - pending"');
  assert.equal(csvCell("owner@company"), '"owner@company"');
});
