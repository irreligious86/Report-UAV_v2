import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { computeStats, buildSummaryText } from "../../js/journal-stats.js";

const r = (fields) => ({ text: "", fields });
const period = { fromDate: "2026-12-01", toDate: "2026-12-24", fromTime: "", toTime: "" };

test("summary is plain counts, no success evaluation", () => {
  const s = computeStats([
    r({ drone: "Вирій 15\" День Радіо", ammo: "ТАБ-1500", missionType: "Укриття", result: "Ушкодження цілі" }),
    r({ drone: "Вирій 15\" День Радіо", ammo: "ПГ-7 М", missionType: "Укриття", result: "Обрив" }),
  ]);
  assert.equal(
    buildSummaryText(s, period),
    [
      "Період: 01.12.2026 → 24.12.2026",
      "Кількість вильотів: 2",
      "Відпрацьовано:\nБортів:\n- Вирій 15\" День Радіо: 2\nБоєприпасів:\n- ТАБ-1500: 1\n- ПГ-7 М: 1",
      "Типів місій:\n- Укриття: 2",
    ].join("\n\n")
  );
});

test("stock balances section, current, sorted, negatives with minus", () => {
  const s = computeStats([r({ drone: "Вирій", ammo: "ТАБ-1500", missionType: "Укриття" })]);
  const stock = [
    { kind: "ammo", name: "ТАБ-1500", balance: 4 },
    { kind: "drone", name: "Вирій", balance: 7 },
    { kind: "ammo", name: "ПГ-7 ВР", balance: -1 },
  ];
  const txt = buildSummaryText(s, period, stock);
  assert.ok(txt.endsWith("Залишки на складі (зараз):\nДрони:\n- Вирій: 7\nБоєприпаси:\n- ПГ-7 ВР: −1\n- ТАБ-1500: 4"), txt);
});

test("no stock → no balances section", () => {
  const s = computeStats([r({ drone: "Вирій" })]);
  assert.ok(!buildSummaryText(s, period, []).includes("Залишки"));
  assert.ok(!buildSummaryText(s, period).includes("Залишки"));
});

test("result category module is removed", () => {
  assert.equal(existsSync(new URL("../../js/result-mapping.js", import.meta.url)), false);
});
