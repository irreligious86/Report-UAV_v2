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
      "Бортів:\n- Вирій 15\" День Радіо: 2",
      "Боєприпасів:\n- ТАБ-1500: 1\n- ПГ-7 М: 1",
      "Типів місій:\n- Укриття: 2",
    ].join("\n\n")
  );
});

test("result category module is removed", () => {
  assert.equal(existsSync(new URL("../../js/result-mapping.js", import.meta.url)), false);
});
