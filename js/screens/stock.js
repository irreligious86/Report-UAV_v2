/**
 * EN: «Склад» screen — balances per drone / ammo item, manual movements
 *     (arrival, recount, correction) with history and undo, and the
 *     «Використано поза складом» block.
 * UA: Екран «Склад» — залишки по дронах / боєприпасах, ручні рухи
 *     (прихід, переоблік, корекція) з історією та скасуванням, і блок
 *     «Використано поза складом».
 * @module screens/stock
 */

import { $ } from "../utils.js";
import * as S from "../stock-actions.js";
import { itemKey, normName } from "../stock-model.js";
import { listReports } from "../report-actions.js";
import { confirmDeletion } from "../confirm-dialog.js";
import { showToast } from "../toast.js";
import * as logger from "../logger.js";

/** @type {"drone"|"ammo"} */
let kind = "drone";
let initialized = false;
/** EN: itemKey whose history is open. UA: itemKey, чия історія відкрита. */
let openKey = null;

const TYPE_LABEL = {
  arrival: "Прихід",
  recount: "Переоблік",
  correction: "Корекція",
  writeoff: "Списання",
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
 * @param {{ title: string, sub?: string, qty?: { validate: (n:number)=>string|null }, reason?: boolean, choices?: string[], okLabel?: string }} opt
 * @returns {Promise<{ qty?: number, reason?: string, choice?: string } | null>}
 */
function ask(opt) {
  const d = /** @type {HTMLDialogElement} */ ($("stockDialog"));
  const qty = /** @type {HTMLInputElement} */ ($("stockDialogQty"));
  const reason = /** @type {HTMLInputElement} */ ($("stockDialogReason"));
  const choice = /** @type {HTMLSelectElement} */ ($("stockDialogChoice"));
  const err = $("stockDialogError");
  $("stockDialogTitle").textContent = opt.title;
  $("stockDialogSub").textContent = opt.sub || "";
  $("stockDialogQtyLabel").hidden = !opt.qty;
  $("stockDialogReasonLabel").hidden = !opt.reason;
  $("stockDialogChoiceLabel").hidden = !opt.choices;
  $("stockDialogOk").textContent = opt.okLabel || "Зберегти";
  qty.value = "";
  reason.value = "";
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
      if (opt.reason) {
        out.reason = reason.value.trim();
        if (!out.reason) {
          err.textContent = "Вкажіть причину.";
          return;
        }
      }
      if (opt.choices) out.choice = choice.value;
      done(out);
    };
    form.addEventListener("submit", onSubmit);
    cancel.addEventListener("click", onCancel);
    d.addEventListener("cancel", onCancel);
    d.showModal();
    (opt.qty ? qty : opt.choices ? choice : reason).focus();
  });
}

// ── Actions ──────────────────────────────────────────────────────────

async function doArrival(name) {
  const r = await ask({ title: "Прихід", sub: name, qty: { validate: (n) => (n > 0 ? null : "Кількість має бути більшою за 0.") } });
  if (!r) return;
  await S.addArrival(kind, name, r.qty);
  showToast(`${name}: +${r.qty}`);
}

async function doRecount(name) {
  const r = await ask({ title: "Переоблік", sub: `${name} — скільки є фактично?`, qty: { validate: (n) => (n >= 0 ? null : "Кількість не може бути від'ємною.") } });
  if (!r) return;
  const res = await S.recount(kind, name, r.qty);
  showToast(`${name}: було за розрахунком ${fmtBalance(res.expected)}, по факту ${res.counted} (${fmtQty(res.diff)})`);
}

async function doCorrect(name) {
  const r = await ask({
    title: "Корекція",
    sub: `${name} — додати або відняти (напр. -2)`,
    qty: { validate: (n) => (n !== 0 ? null : "Кількість не може бути 0.") },
    reason: true,
  });
  if (!r) return;
  await S.correct(kind, name, r.qty, r.reason);
  showToast(`${name}: ${fmtQty(r.qty)}`);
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

async function doAssign(g) {
  const choices = [...new Set([...listNames(g.kind), ...(await S.getStockView()).items.filter((i) => i.kind === g.kind).map((i) => i.name)])]
    .filter((n) => itemKey(g.kind, n) !== g.itemKey);
  if (!choices.length) {
    showToast("Спочатку додайте позицію на склад.", { error: true });
    return;
  }
  const r = await ask({ title: "Прив'язати до позиції", sub: `«${g.name}» — ${g.count} шт.`, choices, okLabel: "Прив'язати" });
  if (!r) return;
  await S.assignOffstock(g.kind, g.name, r.choice);
  showToast(`«${g.name}» прив'язано до «${r.choice}»`);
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
    .filter((m) => m.itemKey === key && m.type !== "offstock")
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  if (!own.length) box.append(el("div", "stock-history-empty", "Записів ще немає."));
  for (const m of own) {
    const it = el("div", `stock-history-item is-${m.type}${m.undone || reversed.has(m.id) ? " is-undone" : ""}`);
    const qty = m.type === "recount" ? `= ${m.qty}${m.expected != null ? ` (було ${fmtBalance(m.expected)}, ${fmtQty(m.qty - m.expected)})` : ""}` : fmtQty(m.qty);
    let note = "";
    if (m.reportId) note = nums.get(m.reportId) || "видалений звіт";
    if (m.reason === "assigned") note += " · прив'язано вручну";
    else if (m.reason) note = m.reason;
    if (m.undone) note += " · скасовано";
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

async function render() {
  const list = $("stockList");
  if (!list) return;
  const [view, movements, nums] = await Promise.all([S.getStockView(), S.listAllMovements(), reportNumbers()]);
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
    head.append(nameBtn, bal);
    const acts = el("div", "stock-row-actions");
    for (const [act, label, fn] of [["arrival", "Прихід", doArrival], ["recount", "Переоблік", doRecount], ["correct", "Корекція", doCorrect]]) {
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

  const offBox = $("stockOffstock");
  const offList = $("stockOffstockList");
  const groups = view.offstock;
  offBox.hidden = groups.length === 0;
  offList.replaceChildren(
    ...groups.map((g) => {
      const r = el("div", "stock-off-row");
      const refs = g.reportIds.map((id) => nums.get(id) || "звіт").join(", ");
      r.append(el("span", "stock-off-name", `${g.name} — ${g.count} шт.${refs ? ` (${refs})` : ""}`));
      const b = el("button", "btn", "Прив'язати до позиції…");
      b.type = "button";
      b.dataset.act = "assign";
      b.onclick = guard(() => doAssign(g));
      r.append(b);
      return r;
    })
  );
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
  const refresh = () => {
    if (isVisible()) void render().catch((err) => logger.error("stock render failed", err));
  };
  window.addEventListener("stockChanged", refresh);
  window.addEventListener("reportsUpdated", refresh);
}

export function onStockScreenShown() {
  openKey = null;
  void render().catch((err) => {
    logger.error("stock render failed", err);
    showToast("Склад зараз недоступний.", { error: true });
  });
}
