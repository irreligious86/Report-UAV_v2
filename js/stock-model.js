/**
 * EN: Pure stock logic — item names, ammo combo splitting and balances from
 *     the movement ledger. No DOM, no storage.
 * UA: Чиста логіка складу — назви позицій, розбиття комбінованих боєприпасів
 *     і залишки з журналу рухів. Без DOM і сховища.
 * @module stock-model
 */

/**
 * @typedef {Object} Movement
 * @property {string} id
 * @property {string} at — ISO time.
 * @property {"drone"|"ammo"} kind
 * @property {string} name
 * @property {string} itemKey
 * @property {"arrival"|"recount"|"correction"|"writeoff"|"reversal"|"offstock"} type
 * @property {number} qty — EN: signed delta; for recount — the counted number. UA: зміна зі знаком; для переобліку — пораховане число.
 * @property {string} [reportId]
 * @property {string} [reason]
 * @property {boolean} [undone]
 */

/** EN: Trim and collapse inner whitespace. UA: Обрізати й стиснути пробіли. */
export function normName(s) {
  return String(s ?? "").trim().replace(/\s+/g, " ");
}

/** EN: Stable key of a stock item. UA: Стабільний ключ позиції складу. */
export function itemKey(kind, name) {
  return `${kind}:${normName(name).toLowerCase()}`;
}

/** EN: "A + B" → ["A", "B"]. UA: «А + Б» → ["А", "Б"]. */
export function splitAmmo(value) {
  return String(value ?? "").split("+").map(normName).filter(Boolean);
}

function byTime(a, b) {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * EN: Balance per item: the latest active recount sets the base, later movements add up.
 * UA: Залишок по позиції: останній чинний переоблік задає базу, наступні рухи додаються.
 * @param {Movement[]} movements
 * @returns {Map<string, { kind: string, name: string, balance: number, lastRecountAt: string|null }>}
 */
export function computeBalances(movements) {
  const out = new Map();
  for (const m of [...movements].sort(byTime)) {
    if (m.undone || m.type === "offstock") continue;
    let it = out.get(m.itemKey);
    if (!it) {
      it = { kind: m.kind, name: m.name, balance: 0, lastRecountAt: null };
      out.set(m.itemKey, it);
    }
    if (m.type === "recount") {
      it.balance = m.qty;
      it.lastRecountAt = m.at;
    } else {
      it.balance += m.qty;
    }
  }
  return out;
}

/**
 * EN: Active off-stock usage grouped by item, most used first.
 * UA: Чинне використання поза складом, згруповане за позицією, найчастіші першими.
 * @param {Movement[]} movements
 * @returns {Array<{ kind: string, name: string, itemKey: string, count: number, reportIds: string[] }>}
 */
export function summarizeOffstock(movements) {
  const groups = new Map();
  for (const m of [...movements].sort(byTime)) {
    if (m.type !== "offstock" || m.undone) continue;
    let g = groups.get(m.itemKey);
    if (!g) {
      g = { kind: m.kind, name: m.name, itemKey: m.itemKey, count: 0, reportIds: [] };
      groups.set(m.itemKey, g);
    }
    g.count += m.qty;
    if (m.reportId) g.reportIds.push(m.reportId);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}
