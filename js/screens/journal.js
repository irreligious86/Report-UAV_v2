/**
 * Journal & statistics screen — list, summary, edit dialog, sync actions.
 *
 * EN:
 *   This screen has two tabs ("Статистика" and "Журнал") that share the
 *   same period filter and search box.
 *
 *   What it does:
 *     - reads all reports via `report-actions.listReports`,
 *     - filters by the saved period (from/to date and time) and the
 *       search query (in the canonical text),
 *     - renders the cards on the "Журнал" tab and the textual summary
 *       on the "Статистика" tab,
 *     - each card has action icons whose set depends on the report's
 *       `syncStatus`:
 *         DRAFT   → Send / Edit / Schedule
 *         SCHEDULED → Cancel / Edit
 *         QUEUED / SENDING → Send-now / Cancel-queue
 *         SENT    → Correct / Resync
 *         RESYNC_REQUIRED → Send-changes / Edit
 *         ERROR   → Retry / Edit
 *         LOCKED  → Correct
 *         any status → Delete (two-step confirmation)
 *     - all stats live in `journal-stats.js` (extracted module) so this
 *       file stays focused on UI wiring,
 *     - subscribes to the global `reportsUpdated` event so the screen
 *       reflects external changes (sync drains, imports, edits).
 *
 *   Filtering & timestamps:
 *     `filters.getImpactTimestampForReport` returns the mission impact
 *     timestamp from STRUCTURED `fields.date + fields.impact`, falling
 *     back to `createdAt`. Reports without enough info to build a
 *     timestamp are excluded from the period filter on purpose.
 *
 * UA:
 *   На цьому екрані дві вкладки («Статистика» і «Журнал») із спільним
 *   фільтром періоду та пошуковим полем.
 *
 *   Що робить:
 *     - читає всі звіти через `report-actions.listReports`,
 *     - фільтрує за збереженим періодом (дата/час від/до) і пошуковим
 *       запитом (по канонічному тексту),
 *     - малює картки на вкладці «Журнал» і текстове зведення
 *       на «Статистиці»,
 *     - на кожній картці — набір іконок-дій, що залежить від
 *       `syncStatus` звіту:
 *         DRAFT   → Надіслати / Редагувати / Запланувати
 *         SCHEDULED → Скасувати / Редагувати
 *         QUEUED / SENDING → Надіслати зараз / Скасувати чергу
 *         SENT    → Виправити / Resync
 *         RESYNC_REQUIRED → Надіслати зміни / Редагувати
 *         ERROR   → Повторити / Редагувати
 *         LOCKED  → Виправити
 *         будь-який статус → Видалити (двокрокове підтвердження)
 *     - вся статистика — у `journal-stats.js` (виокремлений модуль), щоб
 *       цей файл лишався UI-орієнтованим,
 *     - підписаний на глобальну подію `reportsUpdated` — щоб реагувати
 *       на зовнішні зміни (drain черги, імпорт, редагування).
 *
 *   Фільтрація і timestamp:
 *     `filters.getImpactTimestampForReport` дає момент ураження зі
 *     СТРУКТУРНИХ `fields.date + fields.impact`, із резервом на
 *     `createdAt`. Звіти без достатньої інформації для timestamp свідомо
 *     виключаються з фільтра періоду.
 *
 * @module screens/journal
 */

import { $, isoToDDMMYYYY } from "../utils.js";
import { showToast } from "../toast.js";
import { askInput } from "../input-dialog.js";
import { getStockView } from "../stock-actions.js";
import { formatUiDateFromIso, parseUiDateToIso, formatUiTime } from "../date-utils.js";
import {
  bindNativeDatePicker,
  bindNativeTimePicker,
  syncNativePickerFromDisplay,
} from "../ui-native-datetime.js";
import { copyText } from "../clipboard.js";
import { confirmDeletion } from "../confirm-dialog.js";
import {
  listReports,
  deleteReportsByIds,
  getReport,
  trySendReportNow,
  scheduleSend,
  cancelScheduledSend,
  cancelQueuedReport,
  updateReportFieldsDraft,
  applyCorrectionAfterSent,
  SYNC_STATUS,
} from "../report-actions.js";
import { REPORTS_LIMIT, FORM_TEXT_FIELD_MAX_LENGTH } from "../constants.js";
import { normalizeFields } from "../report-format.js";
import { loadSyncSettings } from "../sync-settings.js";
import {
  loadPeriodFilter,
  savePeriodFilter,
  getDefaultPeriodFilter,
  isWithinPeriodFilter,
  getImpactTimestampForReport,
} from "../filters.js";
import { computeStats, buildSummaryText } from "../journal-stats.js";

let initialized = false;

/** Розгорнутий список карток журналу (майже на весь екран). */
let journalListExpanded = false;

/**
 * EN: Texts of the reports currently shown in the list, in list order —
 *     the source for «Копіювати всі зі списку».
 * UA: Тексти звітів, які зараз показано у списку, в порядку списку —
 *     джерело для «Копіювати всі зі списку».
 * @type {string[]}
 */
let listedTexts = [];

// ── Utility helpers ───────────────────────────────────────────────────────────

/** Copy text to clipboard and tell the user (toast — visible on this screen). */
async function copyTextSmart(text) {
  const ok = await copyText(text);
  if (ok) showToast("Скопійовано.");
  else showToast("Помилка копіювання.", { error: true });
}


/** @type {(() => void) | null} */
let journalLayoutResizeBound = null;

function updateJournalExpandedGeometry() {
  const panel = $("journalListPanel");
  const titleEl = $("title");
  if (!panel || !journalListExpanded) return;
  if (titleEl instanceof HTMLElement) {
    const topPx = Math.ceil(titleEl.getBoundingClientRect().bottom + 4);
    panel.style.setProperty("--journal-fs-top", `${topPx}px`);
  }
  const card = panel.closest(".card");
  if (card instanceof HTMLElement) {
    const cr = card.getBoundingClientRect();
    const pad = 12;
    panel.style.setProperty("--journal-inset-left", `${cr.left + pad}px`);
    panel.style.setProperty(
      "--journal-inset-right",
      `${Math.max(0, window.innerWidth - cr.right + pad)}px`
    );
  } else {
    panel.style.setProperty("--journal-inset-left", "12px");
    panel.style.setProperty("--journal-inset-right", "12px");
  }
}

/** @type {import("../report-model.js").Report|null} */
let editingReport = null;

/** @type {"draft"|"correction"} */
let editingMode = "draft";

const FIELD_DEF = [
  { key: "crew", label: "Екіпаж", type: "text" },
  { key: "crewCounter", label: "Лічильник", type: "number" },
  { key: "date", label: "Дата", type: "date" },
  { key: "drone", label: "Борт", type: "text", maxLength: FORM_TEXT_FIELD_MAX_LENGTH },
  { key: "missionType", label: "Характер", type: "text", maxLength: FORM_TEXT_FIELD_MAX_LENGTH },
  { key: "takeoff", label: "Час зльоту", type: "time" },
  { key: "impact", label: "Час ураження", type: "time" },
  { key: "coords", label: "Координати", type: "text" },
  { key: "ammo", label: "Боєприпас", type: "text", maxLength: FORM_TEXT_FIELD_MAX_LENGTH },
  { key: "stream", label: "Стрім", type: "text", maxLength: FORM_TEXT_FIELD_MAX_LENGTH },
  { key: "result", label: "Результат", type: "text" },
];

/**
 * @param {import("../report-model.js").Report[]} reports
 */
function filterReportsForJournal(reports, period, searchStr) {
  const q = (searchStr || "").trim().toLowerCase();
  return reports.filter((r) => {
    const impactMs = getImpactTimestampForReport(r);
    if (impactMs == null) return false;
    if (!isWithinPeriodFilter(impactMs, period)) return false;
    if (q) {
      const hay = (r.text || "").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function statusBadgeClass(st) {
  const m = {
    [SYNC_STATUS.DRAFT]: "status-draft",
    [SYNC_STATUS.SCHEDULED]: "status-scheduled",
    [SYNC_STATUS.QUEUED]: "status-queued",
    [SYNC_STATUS.SENDING]: "status-sending",
    [SYNC_STATUS.SENT]: "status-sent",
    [SYNC_STATUS.RESYNC_REQUIRED]: "status-resync",
    [SYNC_STATUS.ERROR]: "status-error",
    [SYNC_STATUS.LOCKED]: "status-locked",
  };
  return m[st] || "status-draft";
}

/** Підказка до кольорової крапки статусу синхронізації. */
function syncStatusTitle(st) {
  const m = {
    [SYNC_STATUS.DRAFT]: "Чернетка — ще не надіслано в Google Таблицю",
    [SYNC_STATUS.SCHEDULED]: "Відправка запланована",
    [SYNC_STATUS.QUEUED]: "У черзі на відправку",
    [SYNC_STATUS.SENDING]: "Надсилається…",
    [SYNC_STATUS.SENT]: "Записано в Google Таблицю",
    [SYNC_STATUS.RESYNC_REQUIRED]:
      "Є зміни, яких немає в таблиці — натисніть «Надіслати зміни» (помаранчевий ≠ уже в таблиці)",
    [SYNC_STATUS.ERROR]: "Помилка відправки — повторіть або перевірте URL Apps Script",
    [SYNC_STATUS.LOCKED]: "Заблоковано після відправки (корекції залежать від налаштувань)",
  };
  return m[st] || String(st);
}

/**
 * @param {boolean} expanded
 */
function setJournalListExpanded(expanded) {
  journalListExpanded = expanded;
  const panel = $("journalListPanel");
  const expandBar = $("journalListExpandBar");
  if (panel) {
    panel.classList.toggle("journal-list-panel--expanded", expanded);
    if (expanded) {
      updateJournalExpandedGeometry();
      if (!journalLayoutResizeBound) {
        journalLayoutResizeBound = () => updateJournalExpandedGeometry();
        window.addEventListener("resize", journalLayoutResizeBound);
      }
    } else {
      panel.style.removeProperty("--journal-fs-top");
      panel.style.removeProperty("--journal-inset-left");
      panel.style.removeProperty("--journal-inset-right");
      if (journalLayoutResizeBound) {
        window.removeEventListener("resize", journalLayoutResizeBound);
        journalLayoutResizeBound = null;
      }
    }
  }
  if (expandBar) {
    expandBar.setAttribute("aria-expanded", expanded ? "true" : "false");
    if (expanded) {
      expandBar.title = "Згорнути список";
      expandBar.setAttribute("aria-label", "Згорнути список журналу");
    } else {
      expandBar.title = "Розгорнути список на всю висоту екрана";
      expandBar.setAttribute("aria-label", "Розгорнути список журналу на всю висоту екрана");
    }
  }
}

/** Скинути розгортання списку (інший екран або вкладка «Статистика»). */
export function resetJournalListLayout() {
  if (!journalListExpanded) return;
  setJournalListExpanded(false);
}

function renderEditFields(container, report) {
  if (!container) return;
  container.innerHTML = "";
  const f = normalizeFields(report.fields);
  for (const def of FIELD_DEF) {
    const wrap = document.createElement("label");
    wrap.className = "journal-edit-field";
    const lab = document.createElement("span");
    lab.className = "journal-edit-field-label";
    lab.textContent = def.label;
    const input = document.createElement("input");
    input.className = "journal-edit-field-input";
    input.dataset.fieldKey = def.key;
    input.type = "text";
    if (def.maxLength) input.maxLength = def.maxLength;
    const v = f[def.key];
    if (def.type === "date") {
      input.classList.add("ui-date");
      input.placeholder = "ДД.ММ.РРРР";
      const raw = v != null && v !== undefined ? String(v) : "";
      input.value = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? formatUiDateFromIso(raw) : raw;
      wrap.appendChild(lab);
      wrap.appendChild(input);
      container.appendChild(wrap);
      bindNativeDatePicker(input);
      continue;
    } else if (def.type === "time") {
      input.classList.add("ui-time");
      input.placeholder = "ГГ:ХХ";
      input.value = formatUiTime(v != null && v !== undefined ? String(v) : "") || (v != null ? String(v) : "");
      wrap.appendChild(lab);
      wrap.appendChild(input);
      container.appendChild(wrap);
      bindNativeTimePicker(input);
      continue;
    } else if (def.key === "crewCounter" && v != null) {
      input.value = String(v);
    } else {
      input.value = v != null && v !== undefined ? String(v) : "";
    }
    wrap.appendChild(lab);
    wrap.appendChild(input);
    container.appendChild(wrap);
  }
}

/**
 * @param {import("../report-model.js").Report} report
 */
function openEditDialog(report, mode) {
  const dialog = $("journalEditDialog");
  const title = $("journalEditTitle");
  const fieldsEl = $("journalEditFields");
  if (!(dialog instanceof HTMLDialogElement) || !fieldsEl) return;
  editingReport = report;
  editingMode = mode;
  if (title) {
    title.textContent =
      mode === "correction" ? "Виправлення опублікованого звіту" : "Редагування звіту";
  }
  renderEditFields(fieldsEl, report);
  dialog.showModal();
  const first = fieldsEl.querySelector("input");
  if (first instanceof HTMLInputElement) first.focus();
}

export async function initJournalScreen() {
  if (initialized) return;
  initialized = true;

  window.addEventListener("reportsUpdated", () => {
    void renderForSelectedPeriod();
  });
  window.addEventListener("stockChanged", () => {
    void renderForSelectedPeriod();
  });

  applySharedFilterToInputs();
  bindNativeDatePicker($("journalFrom"));
  bindNativeDatePicker($("journalTo"));
  bindNativeTimePicker($("journalTimeFrom"));
  bindNativeTimePicker($("journalTimeTo"));

  const btnApply = $("btnJournalApply");
  if (btnApply) {
    btnApply.onclick = () => {
      saveCurrentInputsToSharedFilter();
      syncApplyButton();
      void renderForSelectedPeriod();
    };
  }
  const btnRevert = $("btnJournalRevert");
  if (btnRevert) {
    btnRevert.onclick = () => {
      applySharedFilterToInputs();
      syncApplyButton();
    };
  }
  for (const id of PERIOD_INPUT_IDS) {
    const el = $(id);
    el?.addEventListener("input", syncApplyButton);
    el?.addEventListener("change", syncApplyButton);
  }

  const summaryText = () => ($("journalSummary")?.textContent || "").trim();
  const btnCopy = $("btnCopyJournalSummary");
  if (btnCopy) {
    btnCopy.onclick = async () => {
      const text = summaryText();
      if (text) await copyTextSmart(text);
    };
  }
  const btnShare = $("btnShareJournalSummary");
  if (btnShare) {
    btnShare.onclick = async () => {
      const text = summaryText();
      if (!text) return;
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({ text });
          return;
        } catch (e) {
          if (e && e.name === "AbortError") return;
        }
      }
      // EN: No system share sheet here (desktop / embedded preview) — copy instead and say so.
      // UA: Системного меню «Поділитися» тут немає (комп'ютер / вбудований перегляд) — копіюємо й кажемо про це.
      const ok = await copyText(text);
      showToast(ok ? "Меню «Поділитися» тут недоступне — зведення скопійовано, вставте в месенджер." : "Помилка копіювання.", { error: !ok });
    };
  }

  const tabStats = $("tabStats");
  const tabJournal = $("tabJournal");
  const statsSection = $("statsSection");
  const journalSection = $("journalSection");

  const setTab = (name) => {
    const isStats = name === "stats";
    if (isStats) resetJournalListLayout();
    if (tabStats) tabStats.classList.toggle("active", isStats);
    if (tabJournal) tabJournal.classList.toggle("active", !isStats);
    if (statsSection) statsSection.style.display = isStats ? "" : "none";
    if (journalSection) journalSection.style.display = isStats ? "none" : "";
  };

  if (tabStats) tabStats.onclick = () => setTab("stats");
  if (tabJournal) tabJournal.onclick = () => setTab("journal");
  setTab("stats");

  const searchEl = $("journalSearch");
  if (searchEl) {
    let t = null;
    searchEl.oninput = () => {
      clearTimeout(t);
      t = setTimeout(() => void renderForSelectedPeriod(), 200);
    };
  }

  await renderForSelectedPeriod();

  const expandBar = $("journalListExpandBar");
  if (expandBar) {
    expandBar.onclick = () => setJournalListExpanded(!journalListExpanded);
  }

  const btnCopyAll = $("btnJournalCopyAll");
  if (btnCopyAll) {
    btnCopyAll.onclick = () => {
      if (listedTexts.length === 0) {
        showToast("Список порожній — нічого копіювати.", { error: true });
        return;
      }
      void copyTextSmart(listedTexts.join("\n\n---\n\n"));
    };
  }

  setupEditDialog();
}

/**
 * EN: Called when the journal screen becomes visible — resets the period to
 *     today 00:00 → the moment the screen is opened, and refreshes the list/summary.
 * UA: Викликається при показі екрана журналу — скидає період на сьогодні
 *     00:00 → момент відкриття екрана) і оновлює список/зведення.
 */
export function onJournalScreenShown() {
  savePeriodFilter(getDefaultPeriodFilter());
  applySharedFilterToInputs();
  syncApplyButton();
  void renderForSelectedPeriod();
}

/**
 * EN: Shows one report in the journal list: period set to the report's day
 *     (up to now for today), cards tab, card scrolled into view and highlighted.
 * UA: Показує один звіт у журналі: період — день звіту (для сьогодні — до
 *     поточного моменту), вкладка карток, картку прокручено й підсвічено.
 * @param {string} reportId
 */
export async function focusReportInJournal(reportId) {
  const report = await getReport(reportId);
  if (!report) {
    showToast("Звіт не знайдено в журналі.", { error: true });
    return;
  }
  const f = normalizeFields(report.fields);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(f.date || "") ? f.date : getDefaultPeriodFilter().fromDate;
  const def = getDefaultPeriodFilter();
  savePeriodFilter({ fromDate: day, toDate: day, fromTime: "00:00", toTime: day === def.toDate ? def.toTime : "23:59" });
  applySharedFilterToInputs();
  syncApplyButton();
  $("tabJournal")?.click();
  await renderForSelectedPeriod();
  const card = document.querySelector(`.journal-card[data-report-id="${CSS.escape(reportId)}"]`);
  if (!card) return;
  card.classList.add("is-focused");
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => card.classList.remove("is-focused"), 4000);
}

const PERIOD_INPUT_IDS = ["journalFrom", "journalTo", "journalTimeFrom", "journalTimeTo"];

/**
 * EN: «Застосувати» and «revert» are enabled only while the inputs differ from the applied period.
 * UA: «Застосувати» і «повернути» активні лише поки поля відрізняються від застосованого періоду.
 */
function syncApplyButton() {
  const btn = $("btnJournalApply");
  if (!(btn instanceof HTMLButtonElement)) return;
  const p = loadPeriodFilter();
  const cur = {
    fromDate: parseUiDateToIso(($("journalFrom")?.value || "").trim()),
    toDate: parseUiDateToIso(($("journalTo")?.value || "").trim()),
    fromTime: formatUiTime(($("journalTimeFrom")?.value || "").trim()),
    toTime: formatUiTime(($("journalTimeTo")?.value || "").trim()),
  };
  const unchanged =
    cur.fromDate === p.fromDate && cur.toDate === p.toDate && cur.fromTime === p.fromTime && cur.toTime === p.toTime;
  btn.disabled = unchanged;
  const revert = $("btnJournalRevert");
  if (revert instanceof HTMLButtonElement) revert.disabled = unchanged;
}

function applySharedFilterToInputs() {
  const period = loadPeriodFilter();
  const fromEl = $("journalFrom");
  const toEl = $("journalTo");
  const timeFromEl = $("journalTimeFrom");
  const timeToEl = $("journalTimeTo");
  if (fromEl) fromEl.value = period.fromDate ? formatUiDateFromIso(period.fromDate) : "";
  if (toEl) toEl.value = period.toDate ? formatUiDateFromIso(period.toDate) : "";
  if (timeFromEl) timeFromEl.value = period.fromTime || "";
  if (timeToEl) timeToEl.value = period.toTime || "";
  syncNativePickerFromDisplay(fromEl);
  syncNativePickerFromDisplay(toEl);
  syncNativePickerFromDisplay(timeFromEl);
  syncNativePickerFromDisplay(timeToEl);
}

function saveCurrentInputsToSharedFilter() {
  savePeriodFilter({
    fromDate: parseUiDateToIso(($("journalFrom")?.value || "").trim()),
    toDate: parseUiDateToIso(($("journalTo")?.value || "").trim()),
    fromTime: formatUiTime(($("journalTimeFrom")?.value || "").trim()),
    toTime: formatUiTime(($("journalTimeTo")?.value || "").trim()),
  });
}

/** EN: Latest render wins; older in-flight renders are dropped. UA: Перемагає останній рендер; старі незавершені відкидаються. */
let renderSeq = 0;

async function renderForSelectedPeriod() {
  const seq = ++renderSeq;
  const period = loadPeriodFilter();
  const fromIso = period.fromDate || "";
  const toIso = period.toDate || "";
  const fromTimeStr = period.fromTime || "";
  const toTimeStr = period.toTime || "";

  const summaryEl = $("journalSummary");
  const cardsEl = $("journalCards");
  const archiveEl = $("journalArchiveInfo");
  if (!summaryEl || !cardsEl) return;

  const searchRaw = (($("journalSearch")?.value) || "").trim();
  const reports = await listReports();
  let stockItems = [];
  try {
    stockItems = (await getStockView()).items;
  } catch {
    /* EN: no stock section if the stock DB is unavailable. UA: без залишків, якщо склад недоступний. */
  }
  if (seq !== renderSeq) return;

  if (archiveEl) {
    archiveEl.textContent = `Архів (IndexedDB, v2): ${reports.length} з ${REPORTS_LIMIT} звітів.`;
  }

  const filtered = filterReportsForJournal(reports, period, searchRaw);

  const filterCountEl = $("journalFilterCount");
  if (filterCountEl) {
    filterCountEl.textContent = `Відібрано: ${filtered.length} із ${reports.length}.`;
  }

  cardsEl.textContent = "";
  // EN: Reset first — if the list ends up empty (or a card fails to build),
  //     «Копіювати всі» must not copy the texts of a PREVIOUS list.
  // UA: Спершу скидаємо — якщо список виявиться порожнім (або картка не
  //     збереться), «Копіювати всі» не має копіювати тексти ПОПЕРЕДНЬОГО списку.
  listedTexts = [];

  filtered.sort((a, b) => {
    const ta = getImpactTimestampForReport(a) ?? 0;
    const tb = getImpactTimestampForReport(b) ?? 0;
    return tb - ta;
  });

  if (filtered.length === 0) {
    const stockOnly = buildSummaryText(computeStats([]), period, stockItems).split("\n\n").filter((x) => x.startsWith("Залишки"));
    summaryEl.textContent = ["За обраний період звітів не знайдено.", ...stockOnly].join("\n\n");
    return;
  }

  const stats = computeStats(filtered);

  for (const item of filtered) {
    const f = normalizeFields(item.fields);

    const dateHuman = f.date
      ? /^\d{4}-\d{2}-\d{2}$/.test(f.date)
        ? isoToDDMMYYYY(f.date)
        : f.date
      : "";
    const crewLabel = (f.crew || "").trim() || "Звіт";
    const counterPart = f.crewCounter != null ? ` #${f.crewCounter}` : "";
    const cardSummary = dateHuman
      ? `${crewLabel}${counterPart} · ${dateHuman}`
      : `${crewLabel}${counterPart}`;

    const card = document.createElement("div");
    card.className = "journal-card";
    card.dataset.reportId = item.id;

    // ── Header: status dot + summary ──
    const head = document.createElement("div");
    head.className = "journal-card-head";

    const statusDot = document.createElement("span");
    statusDot.className = `card-status-dot ${statusBadgeClass(item.syncStatus)}`;
    statusDot.title = syncStatusTitle(item.syncStatus);

    const summary = document.createElement("div");
    summary.className = "journal-card-summary";
    summary.textContent = cardSummary;

    head.appendChild(statusDot);
    head.appendChild(summary);

    // ── Body: report text, always visible ──
    const body = document.createElement("div");
    body.className = "journal-card-body";
    body.textContent = item.text;

    // ── Action icons row (bottom) ──
    const actionsRow = document.createElement("div");
    actionsRow.className = "journal-card-icon-actions";
    appendActionIcons(actionsRow, item);

    card.appendChild(head);
    card.appendChild(body);
    card.appendChild(actionsRow);
    cardsEl.appendChild(card);
  }

  summaryEl.textContent = buildSummaryText(stats, period, stockItems);
  listedTexts = stats.allTexts;
}

/**
 * Відправка з оновленням списку й поясненням, якщо в таблиці ще немає рядка.
 * @param {string} reportId
 */
async function trySendWithFeedback(reportId) {
  const settings = await loadSyncSettings();
  const ok = await trySendReportNow(reportId);
  await renderForSelectedPeriod();
  if (ok) return;

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    showToast(
      "Немає мережі. Звіт поставлено в чергу; після з’єднання почекайте або натисніть кнопку відправки ще раз.",
      { error: true }
    );
    return;
  }

  if (!String(settings.appsScriptUrl || "").trim()) {
    showToast(
      "Не збережено URL веб-застосунку Apps Script. Відкрийте «Дані та інтеграція», вставте URL і збережіть. Без цього рядок у Google Таблиці не з’явиться — помаранчевий маркер означає «зміни тільки в телефоні», а не вже в таблиці.",
      { error: true }
    );
    return;
  }

  const after = await getReport(reportId);

  if (after?.syncStatus === SYNC_STATUS.ERROR) {
    showToast(
      "Відправка не вдалася. Перевірте URL, доступ скрипта до таблиці та журнал «Виконання» в Apps Script.",
      { error: true }
    );
    return;
  }

  if (after?.syncStatus === SYNC_STATUS.RESYNC_REQUIRED) {
    showToast(
      "Зміни досі не записані в таблицю. Перевірте інтернет і URL та спробуйте ще раз.",
      { error: true }
    );
    return;
  }

  if (after?.syncStatus === SYNC_STATUS.QUEUED || after?.syncStatus === SYNC_STATUS.SENDING) {
    showToast(
      "Звіт у черзі або надсилається. Зачекайте кілька секунд; якщо статус не зміниться — перевірте з’єднання.",
      { error: true }
    );
  }
}

// ── SVG icon strings ────────────────────────────────────────────────────────
const IC = {
  copy:    `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  share:   `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`,
  send:    `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`,
  edit:    `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
  cancel:  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  clock:   `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
  trash:   `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`,
  resync:  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>`,
};

/**
 * Іконки дій внизу картки журналу.
 * @param {HTMLElement} row
 * @param {import("../report-model.js").Report} item
 */
function appendActionIcons(row, item) {
  const st = item.syncStatus;

  /** @param {string} svg @param {string} title @param {() => any | Promise<any>} fn @param {string} [mod] */
  const mk = (svg, title, fn, mod = "") => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "card-action-icon" + (mod ? ` ${mod}` : "");
    b.title = title;
    b.innerHTML = svg;
    b.onclick = () => void fn();
    row.appendChild(b);
  };

  mk(IC.copy, "Копіювати текст", async () => {
    await copyTextSmart(item.text || "");
  });

  if (navigator.share) {
    mk(IC.share, "Поділитися", async () => {
      try {
        await navigator.share({ text: item.text || "" });
      } catch {
        /* скасовано */
      }
    });
  }

  if (st === SYNC_STATUS.DRAFT) {
    mk(IC.send, "Відправити", async () => {
      await trySendWithFeedback(item.id);
    }, "accent");
    mk(IC.edit, "Редагувати", async () => {
      const r = await getReport(item.id);
      if (r) openEditDialog(r, "draft");
    });
    mk(IC.clock, "Запланувати", async () => {
      const s = await loadSyncSettings();
      const def = s.sendDelayMinutes ?? 60;
      const v = await askInput({
        title: "Запланувати відправку",
        message: "Через скільки хвилин надіслати звіт у таблицю?",
        fields: [{ label: "Затримка (хв)", type: "number", value: String(def) }],
        okLabel: "Запланувати",
        validate: ([x]) => (/^\d{1,4}$/.test(String(x).trim()) ? null : "Введіть ціле число хвилин (0–9999)."),
      });
      if (v == null) return;
      await scheduleSend(item.id, parseInt(v[0], 10));
      await renderForSelectedPeriod();
    });
  } else if (st === SYNC_STATUS.SCHEDULED) {
    mk(IC.cancel, "Скасувати відправку", async () => {
      await cancelScheduledSend(item.id);
      await renderForSelectedPeriod();
    });
    mk(IC.edit, "Редагувати", async () => {
      const r = await getReport(item.id);
      if (r) openEditDialog(r, "draft");
    });
  } else if (st === SYNC_STATUS.QUEUED || st === SYNC_STATUS.SENDING) {
    mk(IC.send, "Надіслати зараз", async () => {
      await trySendWithFeedback(item.id);
    }, "accent");
    mk(IC.cancel, "Скасувати чергу", async () => {
      await cancelQueuedReport(item.id);
      await renderForSelectedPeriod();
    });
  } else if (st === SYNC_STATUS.SENT) {
    mk(IC.edit, "Виправити", async () => {
      const r = await getReport(item.id);
      if (r) openEditDialog(r, "correction");
    });
    mk(IC.resync, "Повторно синхронізувати", async () => {
      await trySendWithFeedback(item.id);
    });
  } else if (st === SYNC_STATUS.RESYNC_REQUIRED) {
    mk(IC.send, "Надіслати зміни", async () => {
      await trySendWithFeedback(item.id);
    }, "accent");
    mk(IC.edit, "Редагувати", async () => {
      const r = await getReport(item.id);
      if (r) openEditDialog(r, "draft");
    });
  } else if (st === SYNC_STATUS.ERROR) {
    mk(IC.send, "Повторити відправку", async () => {
      await trySendWithFeedback(item.id);
    }, "warn");
    mk(IC.edit, "Редагувати", async () => {
      const r = await getReport(item.id);
      if (r) openEditDialog(r, "draft");
    });
  } else if (st === SYNC_STATUS.LOCKED) {
    mk(IC.edit, "Виправлення після публікації", async () => {
      const r = await getReport(item.id);
      if (r) openEditDialog(r, "correction");
    });
  }

  // EN: Delete is available in EVERY status and always sits last, behind a
  //     divider (see `.card-action-icon.danger`), so it is not hit while
  //     aiming at a neighbour.
  // UA: Видалення доступне у БУДЬ-ЯКОМУ статусі й завжди стоїть останнім, за
  //     роздільником (див. `.card-action-icon.danger`) — щоб не натиснути
  //     його, цілячись у сусідню кнопку.
  mk(IC.trash, "Видалити звіт", () => deleteOneWithConfirm(item), "danger");
}

/**
 * EN: Deletes a single report after the two-step confirmation. The report
 *     text is shown in the dialog so the user sees what exactly goes away.
 *     A row already written to Google Sheets is not touched — we say so.
 * UA: Видаляє один звіт після двокрокового підтвердження. У діалозі показано
 *     текст звіту — видно, що саме зникне. Рядок, уже записаний у Google
 *     Таблицю, не чіпаємо — і попереджаємо про це.
 * @param {import("../report-model.js").Report} item
 */
async function deleteOneWithConfirm(item) {
  const wasPublished =
    item.syncStatus === SYNC_STATUS.SENT ||
    item.syncStatus === SYNC_STATUS.LOCKED ||
    item.syncStatus === SYNC_STATUS.RESYNC_REQUIRED;

  const ok = await confirmDeletion({
    title: "Видалити звіт?",
    message: wasPublished
      ? "Звіт буде видалено з архіву на цьому пристрої. Він уже надісланий у Google Таблицю — рядок там залишиться."
      : "Звіт буде видалено з архіву на цьому пристрої.",
    details: item.text || "",
  });
  if (!ok) return;

  await deleteReportsByIds([item.id]);
  await renderForSelectedPeriod();
  showToast("Звіт видалено.");
}

// ── Edit dialog save handler ──────────────────────────────────────────────────
function collectFieldsFromEditDialog() {
  const fieldsEl = $("journalEditFields");
  if (!fieldsEl) return null;
  const result = {};
  for (const def of FIELD_DEF) {
    const input = fieldsEl.querySelector(`[data-field-key="${def.key}"]`);
    if (!(input instanceof HTMLInputElement)) continue;
    if (def.type === "date") {
      result[def.key] = parseUiDateToIso(input.value);
    } else if (def.type === "time") {
      result[def.key] = formatUiTime(input.value);
    } else {
      result[def.key] = input.value;
    }
  }
  return normalizeFields(result);
}

async function handleEditSave() {
  if (!editingReport) return;
  const fields = collectFieldsFromEditDialog();
  if (!fields) return;
  const dialog = $("journalEditDialog");

  if (editingMode === "correction") {
    await applyCorrectionAfterSent(editingReport.id, fields);
  } else {
    await updateReportFieldsDraft(editingReport.id, fields);
  }

  editingReport = null;
  editingMode = "draft";
  if (dialog instanceof HTMLDialogElement) dialog.close();
  await renderForSelectedPeriod();
}

function setupEditDialog() {
  const saveBtn = $("journalEditSave");
  const cancelBtn = $("journalEditCancel");
  const dialog = $("journalEditDialog");

  if (saveBtn) saveBtn.addEventListener("click", handleEditSave);
  if (cancelBtn && dialog instanceof HTMLDialogElement) {
    cancelBtn.addEventListener("click", () => {
      editingReport = null;
      editingMode = "draft";
      dialog.close();
    });
  }
}