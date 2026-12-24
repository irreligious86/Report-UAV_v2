/**
 * EN: «Склад» screen — balances per drone / ammo item, manual movements
 *     (arrival, write-off, recount) with history and undo.
 * UA: Екран «Склад» — залишки по дронах / боєприпасах, ручні рухи
 *     (прихід, списання, переоблік) з історією та скасуванням.
 * @module screens/stock
 */

import { $ } from "../utils.js";
import * as S from "../stock-actions.js";
import { itemKey, normName } from "../stock-model.js";
import { listReports } from "../report-actions.js";
import { confirmDeletion } from "../confirm-dialog.js";
import { showToast } from "../toast.js";
import * as logger from "../logger.js";
import { addListItemsFromStock, removeListItemsFromStock } from "./settings.js";
import { FORM_TEXT_FIELD_MAX_LENGTH } from "../constants.js";

/** @type {"drone"|"ammo"} */
let kind = "drone";
let initialized = false;
/** EN: itemKey whose history is open. UA: itemKey, чия історія відкрита. */
let openKey = null;

const TYPE_LABEL = {
  arrival: "Прихід",
  recount: "Перерахунок",
  writeoff: "Списання (звіт)",
  correction: "Списано вручну",
  reversal: "Повернення",
};

function fmtQty(n) {
  return n < 0 ? `−${Math.abs(n)}` : n > 0 ? `+${n}` : "0";
}

function fmtBalance(n) {
  return n < 0 ? `−${Math.abs(n)}` : String(n);
}

function fmtWhen(iso) {
  const d = new Date(iso);
  const p = (x) => String(x).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** EN: Names from the form's current lists. UA: Назви з поточних списків форми. */
function listNames(k) {
  const sel = $(k === "drone" ? "drone" : "ammo");
  if (!(sel instanceof HTMLSelectElement)) return [];
  return [...sel.options].map((o) => normName(o.value)).filter(Boolean);
}

async function reportNumbers() {
  const map = new Map();
  try {
    for (const r of await listReports()) {
      const n = r.fields?.crewCounter;
      map.set(r.id, n != null ? `№${n}` : "звіт");
    }
  } catch (err) {
    logger.debug("stock: reports lookup failed", err);
  }
  return map;
}

// ── Dialog ───────────────────────────────────────────────────────────

/**
 * @param {{ title: string, sub?: string, name?: boolean, nameValue?: string, suggestions?: string[], qty?: { validate: (n:number)=>string|null }, reason?: string, choices?: string[], okLabel?: string }} opt
 *   EN: `name` — show a free-text name field (`nameValue` prefill, `suggestions` shown as tappable matches).
 *   UA: `name` — показати поле назви (`nameValue` — початкове значення, `suggestions` — підказки-кнопки).
 *   EN: `reason` — prefilled reason (field shown when set). UA: `reason` — заповнена причина (поле видно, якщо задано).
 * @returns {Promise<{ name?: string, qty?: number, reason?: string, choice?: string } | null>}
 */
function ask(opt) {
  const d = /** @type {HTMLDialogElement} */ ($("stockDialog"));
  const qty = /** @type {HTMLInputElement} */ ($("stockDialogQty"));
  const choice = /** @type {HTMLSelectElement} */ ($("stockDialogChoice"));
  const reason = /** @type {HTMLInputElement} */ ($("stockDialogReason"));
  const nameIn = /** @type {HTMLInputElement} */ ($("stockDialogName"));
  const err = $("stockDialogError");
  $("stockDialogTitle").textContent = opt.title;
  $("stockDialogSub").textContent = opt.sub || "";
  $("stockDialogQtyLabel").hidden = !opt.qty;
  $("stockDialogNameLabel").hidden = !opt.name;
  nameIn.value = opt.nameValue || "";
  // EN: Own suggestion buttons — a <datalist> popup doesn't show inside a modal on some browsers.
  // UA: Власні кнопки-підказки — <datalist> у модальному вікні в частині браузерів не показується.
  const suggestBox = $("stockNameSuggest");
  const renderSuggest = () => {
    const q = normName(nameIn.value).toLowerCase();
    const hits = q ? (opt.suggestions || []).filter((n) => n.toLowerCase().includes(q) && n.toLowerCase() !== q).slice(0, 8) : [];
    suggestBox.replaceChildren(
      ...hits.map((n) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn stock-suggest-item";
        b.textContent = n;
        b.onclick = () => {
          nameIn.value = n;
          renderSuggest();
          nameIn.focus();
        };
        return b;
      })
    );
  };
  nameIn.oninput = opt.suggestions ? renderSuggest : null;
  suggestBox.replaceChildren();
  $("stockDialogChoiceLabel").hidden = !opt.choices;
  $("stockDialogReasonLabel").hidden = opt.reason == null;
  reason.value = opt.reason ?? "";
  $("stockDialogOk").textContent = opt.okLabel || "Зберегти";
  qty.value = "";
  err.textContent = "";
  choice.replaceChildren(...(opt.choices || []).map((c) => new Option(c, c)));

  return new Promise((resolve) => {
    const form = $("stockDialogForm");
    const cancel = $("stockDialogCancel");
    const done = (v) => {
      form.removeEventListener("submit", onSubmit);
      cancel.removeEventListener("click", onCancel);
      d.removeEventListener("cancel", onCancel);
      if (d.open) d.close();
      resolve(v);
    };
    const onCancel = (e) => {
      e?.preventDefault?.();
      done(null);
    };
    const onSubmit = (e) => {
      e.preventDefault();
      const out = {};
      if (opt.name) {
        out.name = normName(nameIn.value);
        if (!out.name) {
          err.textContent = "Вкажіть назву.";
          return;
        }
        if (out.name.length > FORM_TEXT_FIELD_MAX_LENGTH) {
          err.textContent = `Максимум ${FORM_TEXT_FIELD_MAX_LENGTH} символів.`;
          return;
        }
      }
      if (opt.qty) {
        const raw = qty.value.trim().replace("−", "-");
        if (!/^-?\d+$/.test(raw)) {
          err.textContent = "Введіть ціле число.";
          return;
        }
        const n = Number(raw);
        const bad = opt.qty.validate(n);
        if (bad) {
          err.textContent = bad;
          return;
        }
        out.qty = n;
      }
      if (opt.reason != null) out.reason = reason.value.trim();
      if (opt.choices) out.choice = choice.value;
      done(out);
    };
    form.addEventListener("submit", onSubmit);
    cancel.addEventListener("click", onCancel);
    d.addEventListener("cancel", onCancel);
    d.showModal();
    (opt.name ? nameIn : opt.qty ? qty : choice).focus();
  });
}

// ── Actions ──────────────────────────────────────────────────────────

async function doAddNew() {
  const r = await ask({
    title: kind === "drone" ? "Новий дрон на складі" : "Новий боєприпас на складі",
    sub: "Назва з'явиться й у «Налаштуваннях списків».",
    name: true,
    qty: { validate: (n) => (n > 0 ? null : "Кількість має бути більшою за 0.") },
    okLabel: "Додати",
  });
  if (!r) return;
  // EN: Reuse the existing spelling if the item is already known. UA: Якщо позиція вже є — беремо її написання.
  const known = [...listNames(kind), ...(await S.getStockView()).items.filter((i) => i.kind === kind).map((i) => i.name)]
    .find((n) => itemKey(kind, n) === itemKey(kind, r.name));
  const name = known || r.name;
  await S.addArrival(kind, name, r.qty);
  showToast(`${name}: +${r.qty}`);
}

async function doArrival(name) {
  const r = await ask({ title: "Прихід", sub: name, qty: { validate: (n) => (n > 0 ? null : "Кількість має бути більшою за 0.") } });
  if (!r) return;
  await S.addArrival(kind, name, r.qty);
  showToast(`${name}: +${r.qty}`);
}

async function doRecount(name) {
  const r = await ask({ title: "Перерахувати", sub: `${name} — скільки є фактично?`, qty: { validate: (n) => (n >= 0 ? null : "Кількість не може бути від'ємною.") } });
  if (!r) return;
  const res = await S.recount(kind, name, r.qty);
  showToast(`${name}: було за розрахунком ${fmtBalance(res.expected)}, по факту ${res.counted} (${fmtQty(res.diff)})`);
}

async function doWriteOff(name) {
  const r = await ask({
    title: "Списати",
    sub: `${name} — скільки прибрати зі складу?`,
    qty: { validate: (n) => (n > 0 ? null : "Кількість має бути більшою за 0.") },
    reason: S.DEFAULT_WRITEOFF_REASON,
    okLabel: "Списати",
  });
  if (!r) return;
  await S.writeOff(kind, name, r.qty, r.reason);
  showToast(`${name}: −${r.qty}`);
}

async function doRename(name) {
  const view = await S.getStockView();
  const others = [...new Set([...listNames(kind), ...view.items.filter((i) => i.kind === kind).map((i) => i.name)])]
    .filter((n) => itemKey(kind, n) !== itemKey(kind, name));
  const r = await ask({
    title: "Перейменувати / об'єднати",
    sub: `Введіть правильну назву для «${name}». Якщо така позиція вже є — усе перейде до неї, а «${name}» зникне зі складу й зі «Списків».`,
    name: true,
    nameValue: name,
    suggestions: others,
    okLabel: "Зберегти",
  });
  if (!r) return;
  if (itemKey(kind, r.name) === itemKey(kind, name)) {
    showToast("Назва не змінилась.");
    return;
  }
  const existing = others.find((n) => itemKey(kind, n) === itemKey(kind, r.name));
  const target = existing || r.name;
  await S.mergeInto(kind, name, target);
  openKey = null;
  showToast(existing ? `«${name}» об'єднано з «${target}»` : `«${name}» перейменовано на «${target}»`);
}

async function doUndo(m) {
  const ok = await confirmDeletion({
    title: "Скасувати запис?",
    message: `${TYPE_LABEL[m.type]} · ${m.name} · ${m.type === "recount" ? m.qty : fmtQty(m.qty)} · ${fmtWhen(m.at)}`,
    confirmLabel: "Скасувати запис",
    finalConfirmLabel: "Так, скасувати",
    finalMessage: "Залишок буде перераховано без цього запису.",
  });
  if (!ok) return;
  await S.undoMovement(m.id);
}

function guard(fn) {
  return async (...a) => {
    try {
      await fn(...a);
    } catch (err) {
      logger.error("stock action failed", err);
      showToast("Не вдалося зберегти зміну складу.", { error: true });
    }
  };
}

// ── Render ───────────────────────────────────────────────────────────

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function renderHistory(key, movements, nums) {
  const box = el("div", "stock-history");
  const reversed = new Set(movements.filter((m) => m.type === "reversal").map((m) => m.reverses));
  const own = movements
    .filter((m) => m.itemKey === key)
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  if (!own.length) box.append(el("div", "stock-history-empty", "Записів ще немає."));
  for (const m of own) {
    const it = el("div", `stock-history-item is-${m.type}${m.undone || reversed.has(m.id) ? " is-undone" : ""}`);
    const qty = m.type === "recount" ? `= ${m.qty}${m.expected != null ? ` (було ${fmtBalance(m.expected)}, ${fmtQty(m.qty - m.expected)})` : ""}` : fmtQty(m.qty);
    const parts = [];
    if (m.reportId) parts.push(nums.get(m.reportId) || "видалений звіт");
    if (m.reason) parts.push(m.reason);
    if (m.undone) parts.push("скасовано");
    const note = parts.join(" · ");
    it.append(el("span", "stock-history-when", fmtWhen(m.at)), el("span", "stock-history-type", TYPE_LABEL[m.type] || m.type), el("span", "stock-history-qty", qty));
    if (note) it.append(el("span", "stock-history-note", note));
    if (!m.undone && (m.type === "arrival" || m.type === "recount" || m.type === "correction")) {
      const b = el("button", "btn stock-undo", "Скасувати");
      b.type = "button";
      b.dataset.act = "undo";
      b.onclick = guard(() => doUndo(m));
      it.append(b);
    }
    box.append(it);
  }
  return box;
}

/** EN: Stock is primary — push its names into «Списки». UA: Склад первинний — додає свої назви у «Списки». */
function syncListsFromStock(items) {
  try {
    addListItemsFromStock("drones", items.filter((i) => i.kind === "drone").map((i) => i.name));
    addListItemsFromStock("ammo", items.filter((i) => i.kind === "ammo").map((i) => i.name));
  } catch (err) {
    logger.error("stock → lists sync failed", err);
  }
}

async function render() {
  const list = $("stockList");
  if (!list) return;
  const [view, movements, nums] = await Promise.all([S.getStockView(), S.listAllMovements(), reportNumbers()]);
  syncListsFromStock(view.items);
  const balances = new Map(view.items.map((i) => [i.itemKey, i]));
  const names = listNames(kind);
  const extra = view.items.filter((i) => i.kind === kind && !names.some((n) => itemKey(kind, n) === i.itemKey)).map((i) => i.name);

  const rows = [];
  for (const name of [...names, ...extra]) {
    const key = itemKey(kind, name);
    const b = balances.get(key);
    const row = el("div", "stock-row");
    const head = el("div", "stock-row-head");
    const nameBtn = el("button", "stock-row-name", name);
    nameBtn.type = "button";
    nameBtn.onclick = () => {
      openKey = openKey === key ? null : key;
      void render();
    };
    const bal = el("span", `stock-row-balance${b && b.balance <= 0 ? " stock-low" : ""}`, b ? fmtBalance(b.balance) : "—");
    const ren = el("button", "stock-rename");
    ren.type = "button";
    ren.dataset.act = "rename";
    ren.title = "Перейменувати / об'єднати з іншою позицією";
    ren.setAttribute("aria-label", ren.title);
    ren.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
    ren.onclick = guard(() => doRename(name));
    head.append(nameBtn, ren, bal);
    const acts = el("div", "stock-row-actions");
    for (const [act, label, fn] of [["arrival", "+ Прихід", doArrival], ["writeoff", "− Списати", doWriteOff], ["recount", "= Перерахувати", doRecount]]) {
      const btn = el("button", "btn", label);
      btn.type = "button";
      btn.dataset.act = act;
      btn.onclick = guard(() => fn(name));
      acts.append(btn);
    }
    row.append(head, acts);
    if (openKey === key) row.append(renderHistory(key, movements, nums));
    rows.push(row);
  }
  list.replaceChildren(...rows);

}

function setKind(k) {
  kind = k;
  openKey = null;
  $("stockTabDrones")?.classList.toggle("active", k === "drone");
  $("stockTabAmmo")?.classList.toggle("active", k === "ammo");
  void render();
}

function isVisible() {
  const s = $("screen-stock");
  return !!s && !s.classList.contains("screenHidden");
}

export function initStockScreen() {
  if (initialized) return;
  initialized = true;
  $("stockTabDrones")?.addEventListener("click", () => setKind("drone"));
  $("stockTabAmmo")?.addEventListener("click", () => setKind("ammo"));
  $("stockAddNew")?.addEventListener("click", guard(doAddNew));
  const refresh = () => {
    if (isVisible()) void render().catch((err) => logger.error("stock render failed", err));
  };
  // EN: Lists follow the stock even when this screen is hidden (e.g. a new name from «Готово»).
  // UA: Списки йдуть за складом, навіть коли екран прихований (напр. нова назва з «Готово»).
  window.addEventListener("stockChanged", (e) => {
    const removed = e?.detail?.removed || [];
    try {
      removeListItemsFromStock("drones", removed.filter((i) => i.kind === "drone").map((i) => i.name));
      removeListItemsFromStock("ammo", removed.filter((i) => i.kind === "ammo").map((i) => i.name));
    } catch (err) {
      logger.error("stock → lists removal failed", err);
    }
    if (isVisible()) return refresh();
    void S.getStockView().then((v) => syncListsFromStock(v.items)).catch((err) => logger.error("stock → lists sync failed", err));
  });
  window.addEventListener("reportsUpdated", refresh);
  window.addEventListener("stockFailed", () => {
    showToast("Звіт збережено, але склад не оновлено. Перевірте залишки вручну.", { error: true });
  });
}

export function onStockScreenShown() {
  openKey = null;
  void render().catch((err) => {
    logger.error("stock render failed", err);
    showToast("Склад зараз недоступний.", { error: true });
  });
}
