import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapResultToCategory, RESULT_CATEGORIES as C } from "../../js/result-mapping.js";

test("every default result maps to a known category, not OTHER", () => {
  const cfg = JSON.parse(readFileSync(new URL("../../config.json", import.meta.url)));
  for (const r of cfg.lists.results) {
    assert.notEqual(mapResultToCategory(r), C.OTHER, r);
  }
});

test("damage counts as a hit", () => {
  for (const r of ["Ушкодження цілі", "Ушкодження укриття", "Ушкодження о/с", "Ушкодження ЛАТ", "Ушкодження"]) {
    assert.equal(mapResultToCategory(r), C.HIT, r);
  }
});

test("losses and old names keep their categories", () => {
  assert.equal(mapResultToCategory("Втрата керування (подавлення)"), C.LOSS);
  assert.equal(mapResultToCategory("Втрата відео"), C.LOSS);
  assert.equal(mapResultToCategory("Обрив"), C.BREAK);
  assert.equal(mapResultToCategory("Ураження"), C.HIT);
  assert.equal(mapResultToCategory("Не уражено"), C.MISS);
  assert.equal(mapResultToCategory("Скасовано"), C.CANCELED);
});
