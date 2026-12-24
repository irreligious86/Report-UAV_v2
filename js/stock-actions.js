/**
 * EN: Stock operations: arrival, manual write-off and recount, and write-offs
 *     that follow reports. Emits `stockChanged` on window.
 * UA: Операції складу: прихід, ручне списання й переоблік, і списання, що
 *     йдуть за звітами. Шле `stockChanged` у window.
 * @module stock-actions
 */

import { normName, itemKey, splitAmmo, computeBalances } from "./stock-model.js";
import * as store from "./stock-store.js";

const MANUAL_TYPES = new Set(["arrival", "recount", "correction"]);

/** EN: Reason used when none is typed. UA: Причина, якщо не вказано іншу. */
export const DEFAULT_WRITEOFF_REASON = "Використано за призначенням";

function newId() {
  return `mv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function movement(kind, name, type, qty, extra = {}) {
  const n = normName(name);
  return { id: newId(), at: new Date().toISOString(), kind, name: n, itemKey: itemKey(kind, n), type, qty, ...extra };
}

/**
 * @param {{ removed?: Array<{kind:string,name:string}> }} [detail]
 *   EN: `removed` — positions that vanished from the stock (merge / report fix).
 *   UA: `removed` — позиції, що зникли зі складу (об'єднання / виправлення звіту).
 */
function emit(detail = {}) {
  try {
    window.dispatchEvent(new CustomEvent("stockChanged", { detail }));
  } catch {
    /* non-browser */
  }
}

function assertKind(kind) {
  if (kind !== "drone" && kind !== "ammo") throw new Error(`Bad stock kind: ${kind}`);
}

function assertName(name) {
  if (!normName(name)) throw new Error("Empty stock item name");
}

export function listAllMovements() {
  return store.listMovements();
}

/**
 * @returns {Promise<{ items: Array<{kind:string,name:string,itemKey:string,balance:number,lastRecountAt:string|null}> }>}
 */
export async function getStockView() {
  const ms = await store.listMovements();
  const items = [...computeBalances(ms).entries()].map(([key, v]) => ({ itemKey: key, ...v }));
  items.sort((a, b) => a.name.localeCompare(b.name, "uk"));
  return { items };
}

async function balanceOf(kind, name) {
  return computeBalances(await store.listMovements()).get(itemKey(kind, name))?.balance ?? 0;
}

export async function addArrival(kind, name, qty) {
  assertKind(kind);
  assertName(name);
  if (!Number.isInteger(qty) || qty <= 0) throw new Error("Arrival must be a positive integer");
  await store.putMovements([movement(kind, name, "arrival", qty)]);
  emit();
}

/** @returns {Promise<{ expected: number, counted: number, diff: number }>} */
export async function recount(kind, name, counted) {
  assertKind(kind);
  assertName(name);
  if (!Number.isInteger(counted) || counted < 0) throw new Error("Recount must be an integer ≥ 0");
  const expected = await balanceOf(kind, name);
  await store.putMovements([movement(kind, name, "recount", counted, { expected })]);
  emit();
  return { expected, counted, diff: counted - expected };
}

/**
 * EN: Manual write-off outside reports (repair, crash on takeoff, …). Empty reason → default.
 * UA: Ручне списання поза звітами (ремонт, вибух на зльоті, …). Порожня причина → за замовчуванням.
 */
export async function writeOff(kind, name, qty, reason) {
  assertKind(kind);
  assertName(name);
  if (!Number.isInteger(qty) || qty <= 0) throw new Error("Write-off must be a positive integer");
  const why = String(reason ?? "").trim() || DEFAULT_WRITEOFF_REASON;
  await store.putMovements([movement(kind, name, "correction", -qty, { reason: why })]);
  emit();
}

export async function undoMovement(id) {
  const m = await store.getMovement(id);
  if (!m) throw new Error("Movement not found");
  if (!MANUAL_TYPES.has(m.type)) throw new Error("Only arrival, recount or manual write-off can be undone");
  if (m.undone) return;
  await store.putMovements([{ ...m, undone: true }]);
  emit();
}

/** EN: Write-offs not reversed or undone. UA: Списання, ще не скасовані й не повернені. */
function activeWriteoffs(ms) {
  const reversed = new Set(ms.filter((m) => m.type === "reversal" && !m.undone).map((m) => m.reverses));
  return ms.filter((m) => m.type === "writeoff" && !m.undone && !reversed.has(m.id));
}

/** EN: Item keys from `keys` with no active movement left. UA: Ключі з `keys`, у яких не лишилось чинних рухів. */
async function vanished(items) {
  const all = await store.listMovements();
  const alive = new Set(all.filter((m) => !m.undone).map((m) => m.itemKey));
  return items.filter((i) => !alive.has(itemKey(i.kind, i.name)));
}

/**
 * EN: −1 drone and −1 per ammo part. A name not yet on the stock becomes a new
 *     position (its balance goes negative). Does nothing if the report already
 *     has active write-offs.
 * UA: −1 дрон і −1 на кожну частину боєприпасу. Назва, якої ще нема на складі,
 *     стає новою позицією (залишок іде в мінус). Нічого не робить, якщо звіт
 *     уже має чинні списання.
 * @param {{ id: string, fields: { drone?: string, ammo?: string } }} report
 * @returns {Promise<{ created: string[] }>} EN: names new to the stock. UA: нові для складу назви.
 */
export async function applyReportWriteoffs(report) {
  const all = await store.listMovements();
  const own = all.filter((m) => m.reportId === report.id);
  if (activeWriteoffs(own).length) return { created: [] };

  const known = new Set(all.filter((m) => !m.undone).map((m) => m.itemKey));
  const parts = [];
  if (normName(report.fields?.drone)) parts.push(["drone", report.fields.drone]);
  for (const a of splitAmmo(report.fields?.ammo)) parts.push(["ammo", a]);

  const ms = [];
  const created = [];
  for (const [kind, name] of parts) {
    if (!known.has(itemKey(kind, name))) created.push(normName(name));
    ms.push(movement(kind, name, "writeoff", -1, { reportId: report.id }));
  }
  if (ms.length) {
    await store.putMovements(ms);
    emit();
  }
  return { created };
}

/** EN: Undo everything a report did to the stock. UA: Скасувати все, що звіт зробив зі складом. */
export async function reverseReportWriteoffs(reportId) {
  const own = await store.listMovementsForReport(reportId);
  const ms = activeWriteoffs(own).map((w) => movement(w.kind, w.name, "reversal", -w.qty, { reportId, reverses: w.id }));
  if (ms.length) {
    await store.putMovements(ms);
    emit();
  }
}

/**
 * EN: After an edit (only when drone or ammo changed): the old write-offs are
 *     withdrawn as if never made, the new ones applied. A position left with
 *     nothing (typical for a typo) disappears and is reported as removed.
 * UA: Після редагування (лише якщо змінився дрон чи боєприпас): старі списання
 *     відкликаються, ніби їх не було, нові застосовуються. Позиція, у якої нічого
 *     не лишилось (типово — опечатка), зникає і повідомляється як видалена.
 */
export async function resyncReportWriteoffs(prevReport, nextReport) {
  const same = (a, b) => normName(a).toLowerCase() === normName(b).toLowerCase();
  if (same(prevReport?.fields?.drone, nextReport?.fields?.drone) && same(prevReport?.fields?.ammo, nextReport?.fields?.ammo)) {
    return { created: [] };
  }
  const old = activeWriteoffs(await store.listMovementsForReport(nextReport.id));
  if (old.length) await store.putMovements(old.map((m) => ({ ...m, undone: true })));
  const res = await applyReportWriteoffs(nextReport);
  const removed = await vanished(old.map((m) => ({ kind: m.kind, name: m.name })));
  emit({ removed });
  return res;
}

/**
 * EN: Moves everything of position `fromName` onto `toName` (same kind) and
 *     drops `fromName` from the stock. For typos.
 * UA: Переносить усе з позиції `fromName` на `toName` (того ж типу) і прибирає
 *     `fromName` зі складу. Для опечаток.
 */
export async function mergeInto(kind, fromName, toName) {
  assertKind(kind);
  assertName(toName);
  const fromKey = itemKey(kind, fromName);
  if (fromKey === itemKey(kind, toName)) throw new Error("Cannot merge a position into itself");
  const all = await store.listMovements();
  const own = all.filter((m) => m.itemKey === fromKey && !m.undone);
  if (!own.length) return;
  // EN: The target must gain exactly the source's balance (a recount is part of it).
  // UA: Ціль має отримати рівно залишок джерела (переоблік — його частина).
  const balance = computeBalances(all).get(fromKey)?.balance ?? 0;
  const from = normName(fromName);
  const ms = own.map((m) => ({ ...m, undone: true }));
  // EN: Report write-offs move as they are, so deleting the report later still returns them.
  // UA: Списання звітів переносяться як є, щоб видалення звіту потім їх повернуло.
  let moved = 0;
  for (const m of activeWriteoffs(own)) {
    ms.push(movement(kind, toName, "writeoff", m.qty, { reportId: m.reportId, reason: `з «${from}»` }));
    moved += m.qty;
  }
  // EN: Everything else (arrivals, manual write-offs, recounts) becomes one balancing entry.
  // UA: Усе інше (приходи, ручні списання, переобліки) — один вирівнювальний запис.
  const rest = balance - moved;
  if (rest !== 0) {
    ms.push(movement(kind, toName, rest > 0 ? "arrival" : "correction", rest, { reason: `залишок із «${from}»` }));
  }
  await store.putMovements(ms);
  emit({ removed: [{ kind, name: from }] });
}

/**
 * EN: Drops a position whose balance is 0 from the stock (all its movements
 *     become undone). Refuses any other balance.
 * UA: Прибирає зі складу позицію з залишком 0 (усі її рухи — скасовані).
 *     Інший залишок — відмова.
 */
export async function removeEmptyPosition(kind, name) {
  const key = itemKey(kind, name);
  const all = await store.listMovements();
  const bal = computeBalances(all).get(key)?.balance ?? 0;
  if (bal !== 0) throw new Error("Only an empty position can be removed");
  const own = all.filter((m) => m.itemKey === key && !m.undone);
  if (!own.length) return;
  await store.putMovements(own.map((m) => ({ ...m, undone: true })));
  emit({ removed: [{ kind, name: normName(name) }] });
}

export function exportMovements() {
  return store.listMovements();
}

/** EN: Merge by id; existing rows win. UA: Злиття за id; наявні записи мають пріоритет. */
export async function importMovements(ms) {
  if (!Array.isArray(ms) || !ms.length) return 0;
  const have = new Set((await store.listMovements()).map((m) => m.id));
  const fresh = ms.filter((m) => m && typeof m.id === "string" && m.itemKey && m.type && !have.has(m.id));
  if (fresh.length) {
    await store.putMovements(fresh);
    emit();
  }
  return fresh.length;
}
