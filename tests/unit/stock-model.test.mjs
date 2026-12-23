import { test } from "node:test";
import assert from "node:assert/strict";
import { normName, itemKey, splitAmmo, computeBalances, summarizeOffstock } from "../../js/stock-model.js";

let n = 0;
const mv = (type, name, qty, extra = {}) => ({
  id: `m${++n}`, at: new Date(Date.UTC(2026, 11, 24, 0, n)).toISOString(),
  kind: "ammo", name, itemKey: itemKey("ammo", name), type, qty, ...extra,
});

test("normName trims and collapses spaces", () => {
  assert.equal(normName("  Напалм   1л "), "Напалм 1л");
});

test("itemKey ignores case and stray spaces", () => {
  assert.equal(itemKey("ammo", "Термобар "), itemKey("ammo", "термобар"));
  assert.notEqual(itemKey("ammo", "Термобар"), itemKey("drone", "Термобар"));
});

test("splitAmmo splits combos on +", () => {
  assert.deepEqual(splitAmmo("ЗБ Терміт (1200) + Напалм 1л"), ["ЗБ Терміт (1200)", "Напалм 1л"]);
  assert.deepEqual(splitAmmo("Дим"), ["Дим"]);
  assert.deepEqual(splitAmmo(" + "), []);
  assert.deepEqual(splitAmmo(""), []);
});

test("balances: arrivals, write-offs, recount, undone, offstock", () => {
  const ms = [mv("arrival", "ТАБ-1500", 10), mv("writeoff", "ТАБ-1500", -1), mv("writeoff", "ТАБ-1500", -1)];
  assert.equal(computeBalances(ms).get(itemKey("ammo", "ТАБ-1500")).balance, 8);

  ms.push(mv("recount", "ТАБ-1500", 5));
  assert.equal(computeBalances(ms).get(itemKey("ammo", "ТАБ-1500")).balance, 5);

  ms.push(mv("writeoff", "ТАБ-1500", -1));
  assert.equal(computeBalances(ms).get(itemKey("ammo", "ТАБ-1500")).balance, 4);

  ms.push(mv("arrival", "ТАБ-1500", 100, { undone: true }));
  ms.push(mv("offstock", "ТАБ-1500", 1));
  assert.equal(computeBalances(ms).get(itemKey("ammo", "ТАБ-1500")).balance, 4);

  const recount = ms.find((m) => m.type === "recount");
  recount.undone = true;
  assert.equal(computeBalances(ms).get(itemKey("ammo", "ТАБ-1500")).balance, 7);
});

test("summarizeOffstock groups by item with report ids", () => {
  const ms = [mv("offstock", "Термобарр", 1, { reportId: "a" }), mv("offstock", "термобарр ", 1, { reportId: "b" }),
    mv("offstock", "Дим", 1, { reportId: "c", undone: true })];
  const s = summarizeOffstock(ms);
  assert.equal(s.length, 1);
  assert.equal(s[0].count, 2);
  assert.deepEqual(s[0].reportIds, ["a", "b"]);
});
