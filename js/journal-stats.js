/**
 * EN: Statistics computation for the journal screen — counting and summary text.
 *     Extracted from `screens/journal.js` to keep the screen module focused on UI.
 * UA: Обчислення статистики для екрану журналу — підрахунки і текст зведення.
 *     Виокремлено з `screens/journal.js`, щоб UI-модуль не розростався.
 * @module journal-stats
 */

import { normalizeFields } from "./report-format.js";
import { isoToDdMmYyyy } from "./date-utils.js";

/**
 * EN: Increment a Map<string, number> counter for the given key.
 * UA: Збільшити лічильник у Map<string, number> для даного ключа.
 * @param {Map<string, number>} map
 * @param {string} key
 */
function inc(map, key) {
  map.set(key, (map.get(key) || 0) + 1);
}

/**
 * EN: Compute aggregated statistics from a list of reports.
 * UA: Обчислити агреговану статистику зі списку звітів.
 * @param {import("./report-model.js").Report[]} reports
 * @returns {{ total: number, drones: Map<string,number>, ammo: Map<string,number>, missionTypes: Map<string,number>, allTexts: string[] }}
 */
export function computeStats(reports) {
  const drones = new Map();
  const ammo = new Map();
  const missionTypes = new Map();
  const allTexts = [];

  for (const item of reports) {
    const f = normalizeFields(item.fields);
    allTexts.push(item.text);

    if (f.drone) inc(drones, f.drone);
    if (f.ammo) inc(ammo, f.ammo);
    if (f.missionType) inc(missionTypes, f.missionType);
  }

  return { total: reports.length, drones, ammo, missionTypes, allTexts };
}

/**
 * EN: Build human-readable summary text from computed stats and period info.
 * UA: Побудувати читабельний текст зведення з обчисленої статистики та періоду.
 * @param {{ total: number, drones: Map<string,number>, ammo: Map<string,number>, missionTypes: Map<string,number> }} stats
 * @param {{ fromDate: string, toDate: string, fromTime: string, toTime: string }} period
 * @param {Array<{ kind: "drone"|"ammo", name: string, balance: number }>} [stockItems]
 *   EN: current stock balances (not tied to the period). UA: поточні залишки складу (не за період).
 * @returns {string}
 */
export function buildSummaryText(stats, period, stockItems = []) {
  const fmtDate = (d) =>
    d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? isoToDdMmYyyy(d) : d || "";
  const fmtPeriod = (d, t) => {
    const datePart = fmtDate(d);
    return datePart ? (t ? `${datePart} ${t}` : datePart) : "";
  };
  const parts = [];
  parts.push(`Період: ${fmtPeriod(period.fromDate, period.fromTime)} → ${fmtPeriod(period.toDate, period.toTime)}`);
  parts.push(`Кількість вильотів: ${stats.total}`);

  const lines = (map) =>
    Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => `- ${name}: ${count}`)
      .join("\n");
  const sub = (label, map) => (map.size ? `${label}:\n${lines(map)}` : "");

  // EN: What was used in the period. UA: Що відпрацьовано за період.
  const used = [sub("Бортів", stats.drones), sub("Боєприпасів", stats.ammo)].filter(Boolean);
  if (used.length) parts.push(`Відпрацьовано:\n${used.join("\n")}`);
  if (stats.missionTypes.size) parts.push(sub("Типів місій", stats.missionTypes));

  // EN: Current stock, computed automatically. UA: Поточні залишки, пораховані автоматично.
  const fmtBal = (n) => (n < 0 ? `−${Math.abs(n)}` : String(n));
  const stockSub = (label, kind) => {
    const it = stockItems.filter((i) => i.kind === kind).sort((a, b) => a.name.localeCompare(b.name, "uk"));
    return it.length ? `${label}:\n${it.map((i) => `- ${i.name}: ${fmtBal(i.balance)}`).join("\n")}` : "";
  };
  const stock = [stockSub("Дрони", "drone"), stockSub("Боєприпаси", "ammo")].filter(Boolean);
  if (stock.length) parts.push(`Залишки на складі (зараз):\n${stock.join("\n")}`);

  return parts.join("\n\n");
}
