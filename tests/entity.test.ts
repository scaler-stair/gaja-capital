import { test } from "node:test";
import assert from "node:assert/strict";
import { entityMatches, normalizeEntity } from "../lib/entity";

const GAJA = ["Gaja Alternative Asset Management Limited", "Gaja Capital"];

test("names are compared without legal suffixes, case or punctuation", () => {
  assert.equal(normalizeEntity("Gaja Alternative Asset Management Ltd."), "gaja alternative asset management");
  assert.equal(normalizeEntity("GAJA CAPITAL (PVT) LTD"), "gaja capital");
});

test("the ways Gaja's name appears in reports all match", () => {
  for (const name of [
    "Gaja Alternative Asset Management Limited",
    "Gaja Alternative Asset Management Ltd.",
    "GAJA CAPITAL",
    "Gaja",
    "Gaja Capital Fund II",
    "Gaja Capital India Fund",
  ]) {
    assert.equal(entityMatches(name, GAJA), true, name);
  }
});

test("another company's report does not match", () => {
  for (const name of ["ABC Industries Private Limited", "Capital", "Asset Management Limited", "Kotak Alternate Asset Managers"]) {
    assert.equal(entityMatches(name, GAJA), false, name);
  }
});

test("a report that names no company cannot be checked", () => {
  assert.equal(entityMatches("", GAJA), null);
  assert.equal(entityMatches(null, GAJA), null);
  assert.equal(entityMatches(" Ltd. ", GAJA), null);
});
