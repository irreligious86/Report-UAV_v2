import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { computeStats } from "../../js/journal-stats.js";

const r = (result) => ({ text: "", fields: { result } });

test("results are counted by their own text, no categories", () => {
  const s = computeStats([r("Ушкодження цілі"), r("Ушкодження цілі"), r("Втрата відео"), r("Обрив")]);
  assert.deepEqual(Object.fromEntries(s.results), { "Ушкодження цілі": 2, "Втрата відео": 1, "Обрив": 1 });
});

test("result category module is removed", () => {
  assert.equal(existsSync(new URL("../../js/result-mapping.js", import.meta.url)), false);
});
