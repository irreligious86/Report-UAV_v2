/**
 * EN: IndexedDB for the stock ledger. A SEPARATE database from the reports
 *     (`report_uav_db_v2` stays at version 1), so rolling back to 2.1 keeps
 *     working: 2.1 never opens this one.
 * UA: IndexedDB для журналу складу. ОКРЕМА база від звітів
 *     (`report_uav_db_v2` лишається версії 1), тож відкат на 2.1 працює:
 *     2.1 цю базу не відкриває.
 * @module stock-store
 */

export const STOCK_DB_NAME = "report_uav_stock_v1";
export const STOCK_DB_VERSION = 1;
const STORE = "movements";

/** @type {Promise<IDBDatabase>|null} */
let dbPromise = null;

export function openStockDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(STOCK_DB_NAME, STOCK_DB_VERSION);
      req.onerror = () => reject(req.error || new Error("Stock DB open failed"));
      req.onsuccess = () => resolve(req.result);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const s = db.createObjectStore(STORE, { keyPath: "id" });
          s.createIndex("itemKey", "itemKey");
          s.createIndex("reportId", "reportId");
        }
      };
    }).catch((err) => {
      dbPromise = null; // EN: retry on next call. UA: повторити при наступному виклику.
      throw err;
    });
  }
  return dbPromise;
}

function run(mode, fn) {
  return openStockDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const store = tx.objectStore(STORE);
        let result;
        const req = fn(store);
        if (req) req.onsuccess = () => (result = req.result);
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      })
  );
}

/** @param {import("./stock-model.js").Movement[]} ms */
export function putMovements(ms) {
  return run("readwrite", (s) => {
    for (const m of ms) s.put(m);
  });
}

/** @returns {Promise<import("./stock-model.js").Movement[]>} */
export async function listMovements() {
  return (await run("readonly", (s) => s.getAll())) || [];
}

export async function listMovementsForReport(reportId) {
  return (await run("readonly", (s) => s.index("reportId").getAll(String(reportId)))) || [];
}

export async function getMovement(id) {
  return run("readonly", (s) => s.get(String(id)));
}
