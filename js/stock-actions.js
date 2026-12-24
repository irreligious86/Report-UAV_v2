/**
 * EN: Stock operations: arrival, manual write-off and recount, write-offs that follow reports,
 *     off-stock usage and its assignment. Emits `stockChanged` on window.
 * UA: Операції складу: прихід, ручне списання й переоблік, списання, що йдуть за звітами,
 *     використання поза складом і його прив'язка. Шле `stockChanged` у window.
 * @module stock-actions
 */

import { normName, itemKey, splitAmmo, computeBalances, summarizeOffstock } from "./stock-model.js";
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

function emit() {
  try {
    window.dispatchEvent(new CustomEvent("stockChanged"));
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
 * @returns {Promise<{ items: Array<{kind:string,name:string,itemKey:string,balance:number,lastRecountAt:string|null}>, offstock: ReturnType<typeof summarizeOffstock> }>}
 */
export async function getStockView() {
  const ms = await store.listMovements();
  const items = [...computeBalances(ms).entries()].map(([key, v]) => ({ itemKey: key, ...v }));
  items.sort((a, b) => a.name.localeCompare(b.name, "uk"));
  return { items, offstock: summarizeOffstock(ms) };
}

export async function isStockItem(kind, name) {
  const key = itemKey(kind, name);
  return (await store.listMovements()).some((m) => m.itemKey === key && !m.undone && m.type !== "offstock");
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

/** EN: Write-offs of a report not yet reversed. UA: Ще не скасовані списання звіту. */
function activeWriteoffs(ms) {
  const reversed = new Set(ms.filter((m) => m.type === "reversal").map((m) => m.reverses));
  return ms.filter((m) => m.type === "writeoff" && !reversed.has(m.id));
}

/**
 * EN: −1 drone and −1 per ammo part. Parts that are not stock items go to off-stock.
 *     Does nothing if the report already has active write-offs or off-stock rows.
 * UA: −1 дрон і −1 на кожну частину боєприпасу. Частини, яких нема на складі, — поза складом.
 *     Нічого не робить, якщо звіт уже має чинні списання чи рядки поза складом.
 * @param {{ id: string, fields: { drone?: string, ammo?: string } }} report
 * @returns {Promise<{ offstock: string[] }>}
 */
export async function applyReportWriteoffs(report) {
  const all = await store.listMovements();
  const own = all.filter((m) => m.reportId === report.id);
  if (activeWriteoffs(own).length || own.some((m) => m.type === "offstock" && !m.undone)) return { offstock: [] };

  const known = new Set(all.filter((m) => !m.undone && m.type !== "offstock").map((m) => m.itemKey));
  const parts = [];
  if (normName(report.fields?.drone)) parts.push(["drone", report.fields.drone]);
  for (const a of splitAmmo(report.fields?.ammo)) parts.push(["ammo", a]);

  const ms = [];
  const offstock = [];
  for (const [kind, name] of parts) {
    if (known.has(itemKey(kind, name))) {
      ms.push(movement(kind, name, "writeoff", -1, { reportId: report.id }));
    } else {
      ms.push(movement(kind, name, "offstock", 1, { reportId: report.id }));
      offstock.push(normName(name));
    }
  }
  if (ms.length) {
    await store.putMovements(ms);
    emit();
  }
  return { offstock };
}

/** EN: Undo everything a report did to the stock. UA: Скасувати все, що звіт зробив зі складом. */
export async function reverseReportWriteoffs(reportId) {
  const own = await store.listMovementsForReport(reportId);
  const ms = [];
  for (const w of activeWriteoffs(own)) {
    ms.push(movement(w.kind, w.name, "reversal", -w.qty, { reportId, reverses: w.id }));
  }
  for (const o of own) {
    if (o.type === "offstock" && !o.undone) ms.push({ ...o, undone: true });
  }
  if (ms.length) {
    await store.putMovements(ms);
    emit();
  }
}

/** EN: After an edit: only when drone or ammo changed. UA: Після редагування: лише якщо змінився дрон чи боєприпас. */
export async function resyncReportWriteoffs(prevReport, nextReport) {
  const same = (a, b) => normName(a).toLowerCase() === normName(b).toLowerCase();
  if (same(prevReport?.fields?.drone, nextReport?.fields?.drone) && same(prevReport?.fields?.ammo, nextReport?.fields?.ammo)) {
    return { offstock: [] };
  }
  await reverseReportWriteoffs(nextReport.id);
  return applyReportWriteoffs(nextReport);
}

/** EN: Off-stock rows of `name` become write-offs of `toName`. UA: Рядки поза складом стають списаннями `toName`. */
export async function assignOffstock(kind, name, toName) {
  assertName(toName);
  const key = itemKey(kind, name);
  const rows = (await store.listMovements()).filter((m) => m.type === "offstock" && !m.undone && m.itemKey === key);
  const ms = [];
  for (const o of rows) {
    ms.push({ ...o, undone: true });
    ms.push(movement(kind, toName, "writeoff", -o.qty, { reportId: o.reportId, reason: "assigned" }));
  }
  if (ms.length) {
    await store.putMovements(ms);
    emit();
  }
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
