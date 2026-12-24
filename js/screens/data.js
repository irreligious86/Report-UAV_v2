/**
 * Data & integration screen — three independent sections in one place.
 *
 * EN:
 *   Originally these features were scattered between the journal and the
 *   settings screen. They were extracted here so all "data transfer"
 *   concerns are reachable from a single tab.
 *
 *   Sections:
 *     1) Google Sheets / Apps Script integration form
 *        - Spreadsheet URL (UI link only — actual writes go to the script).
 *        - Apps Script Web App URL (validated by `validateAppsScriptUrl`).
 *        - Send mode: manual / immediate / delayed; delay minutes.
 *        - "Lock after send" + "Corrections only after send" — these
 *          control how SENT reports can be edited (full edit vs.
 *          correction flow).
 *        - "Test connection" → `testAppsScriptConnection` (ping action).
 *        - "Save" → persists to IDB via `sync-settings.saveSyncSettings`.
 *        - "Reset" → `getDefaultSyncSettings` + re-bind.
 *
 *     2) Encrypted backup — export / import
 *        - Export: prompts for a passphrase TWICE (no recovery — typo
 *          protection), encrypts via `crypto/importExport`, triggers a
 *          file download.
 *        - Import: lets the user pick a `.json` file, prompts for the
 *          passphrase, decrypts, merges into the local DB (newest-wins
 *          by id), notifies UI to refresh.
 *
 * UA:
 *   Раніше ці три речі були розкидані по журналу та налаштуваннях. Тут
 *   все звʼязано з «передачею даних» лежить в одній вкладці.
 *
 *   Розділи:
 *     1) Google Sheets / Apps Script
 *        - URL таблиці (лише UI-посилання — запис фактично йде у скрипт).
 *        - URL Apps Script Web App (валідація — `validateAppsScriptUrl`).
 *        - Режим відправки: manual / immediate / delayed; затримка в хв.
 *        - «Lock after send» + «Corrections only after send» — задають
 *          поведінку редагування SENT-звітів (повна правка vs. виправлення).
 *        - «Перевірити з’єднання» → `testAppsScriptConnection` (ping).
 *        - «Зберегти» → пише у IDB через `sync-settings.saveSyncSettings`.
 *        - «Скинути» → `getDefaultSyncSettings` + повторний bind.
 *
 *     2) Зашифрований бекап — експорт / імпорт
 *        - Експорт: запитує пароль ДВІЧІ (немає відновлення — захист
 *          від друкарських помилок), шифрує через `crypto/importExport`,
 *          тригерить завантаження файлу.
 *        - Імпорт: користувач обирає `.json`, ми просимо пароль,
 *          розшифровуємо, зливаємо у локальну БД (за id перемагає файл),
 *          сповіщаємо UI про оновлення.
 *
 * @module screens/data
 */

import { askInput } from "../input-dialog.js";
import { $ } from "../utils.js";
import {
  loadSyncSettings,
  saveSyncSettings,
  getDefaultSyncSettings,
  validateAppsScriptUrl,
} from "../sync-settings.js";
import { testAppsScriptConnection } from "../google-sheets-api.js";
import {
  exportEncryptedReports,
  importEncryptedReports,
} from "../crypto/importExport.js";
import { confirmDeletion } from "../confirm-dialog.js";
import { emitReportsChanged } from "../events.js";

let initialized = false;

// ─────────────────────────────────────────────────────────────────────────────
// Public init
// ─────────────────────────────────────────────────────────────────────────────

/**
 * EN: Single entry point — called once from `app.js` after the DOM is
 *     ready. Idempotent. Wires the three sections (integration form,
 *     export/import, delete-all).
 * UA: Єдина точка входу — викликає `app.js` один раз після готовності DOM.
 *     Ідемпотентна. Налаштовує три секції (інтеграція, експорт/імпорт,
 *     "видалити все").
 */
export async function initDataScreen() {
  if (initialized) return;
  initialized = true;

  await bindIntegrationForm();
  bindTransferButtons();
}

// ─────────────────────────────────────────────────────────────────────────────
// Google Sheets integration form
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Populate the integration form from stored settings and wire up all buttons.
 * Re-entrant: safe to call again after a reset to refresh field values.
 */
async function bindIntegrationForm() {
  const s = await loadSyncSettings();

  const u1   = $("syncGoogleSheetUrl");
  const u2   = $("syncAppsScriptUrl");
  const mode = $("syncSendMode");
  const delay = $("syncDelayMinutes");
  const lock = $("syncLockAfterSend");
  const corr = $("syncCorrectionsOnly");

  if (u1   instanceof HTMLInputElement)   u1.value   = s.googleSheetUrl;
  if (u2   instanceof HTMLInputElement)   u2.value   = s.appsScriptUrl;
  if (mode instanceof HTMLSelectElement)  mode.value = s.sendMode;
  if (delay instanceof HTMLInputElement)  delay.value = String(s.sendDelayMinutes);
  if (lock instanceof HTMLInputElement)   lock.checked = s.lockAfterSend;
  if (corr instanceof HTMLInputElement)   corr.checked = s.correctionsOnlyAfterSend;

  // EN: The delay field only matters in "delayed" mode — hide it otherwise.
  // UA: Поле затримки має сенс лише в режимі «З затримкою» — інакше ховаємо.
  const syncDelayRowVisibility = () => {
    const row = $("syncDelayRow");
    if (row && mode instanceof HTMLSelectElement) row.hidden = mode.value !== "delayed";
  };
  if (mode instanceof HTMLSelectElement) mode.onchange = syncDelayRowVisibility;
  syncDelayRowVisibility();
  updateSheetLink(s.googleSheetUrl);

  /** EN: Minutes from the input; 0 is a valid value. UA: Хвилини з поля; 0 — коректне значення. */
  const readDelayMinutes = () => {
    const n = delay instanceof HTMLInputElement ? parseInt(delay.value, 10) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : 60;
  };

  // Save
  const btnSave = $("syncSaveSettings");
  if (btnSave) {
    btnSave.onclick = async () => {
      const appsScriptValue = u2 instanceof HTMLInputElement ? u2.value.trim() : "";
      if (appsScriptValue && !validateAppsScriptUrl(appsScriptValue)) {
        setIntegrationStatus("Некоректний URL Apps Script. Перевірте формат.", true);
        return;
      }
      await saveSyncSettings({
        googleSheetUrl:          u1 instanceof HTMLInputElement  ? u1.value   : "",
        appsScriptUrl:           appsScriptValue,
        sendMode:
          mode instanceof HTMLSelectElement && mode.value
            ? /** @type {"manual"|"immediate"|"delayed"} */ (mode.value)
            : "manual",
        sendDelayMinutes: readDelayMinutes(),
        lockAfterSend:            lock instanceof HTMLInputElement ? lock.checked : true,
        correctionsOnlyAfterSend: corr instanceof HTMLInputElement ? corr.checked : true,
      });
      updateSheetLink(u1 instanceof HTMLInputElement ? u1.value : "");
      setIntegrationStatus("Збережено.");
    };
  }

  // Reset to defaults
  const btnReset = $("syncResetSettings");
  if (btnReset) {
    btnReset.onclick = async () => {
      // EN: Reset wipes the saved URLs — same two-step guard as deletions.
      // UA: Скидання стирає збережені URL — той самий двокроковий захист.
      const ok = await confirmDeletion({
        title: "Скинути налаштування інтеграції?",
        message:
          "Посилання на таблицю та URL Apps Script буде стерто, режим відправки повернеться до «Вручну». Звіти не видаляються.",
        confirmLabel: "Скинути",
        finalConfirmLabel: "Так, скинути",
        finalMessage: "URL Apps Script доведеться вставити заново.",
      });
      if (!ok) return;
      await saveSyncSettings(getDefaultSyncSettings());
      await bindIntegrationForm();           // re-populate fields
      setIntegrationStatus("Скинуто до типових.");
    };
  }

  // Test connection
  const btnTest = $("syncTestConnection");
  if (btnTest) {
    btnTest.onclick = async () => {
      // EN: Test what is typed in the field right now, not what was saved
      //     earlier — otherwise a freshly pasted URL reports "incorrect URL"
      //     until the user thinks of pressing «Зберегти» first.
      // UA: Перевіряємо те, що зараз у полі, а не збережене раніше — інакше
      //     щойно вставлений URL дає «некоректний URL», доки користувач не
      //     здогадається спершу натиснути «Зберегти».
      const saved = await loadSyncSettings();
      const typed = u2 instanceof HTMLInputElement ? u2.value.trim() : "";
      const cur = { ...saved, appsScriptUrl: typed || saved.appsScriptUrl };
      if (!validateAppsScriptUrl(cur.appsScriptUrl)) {
        setIntegrationStatus(
          cur.appsScriptUrl ? "Некоректний URL Apps Script." : "Спочатку вставте URL Apps Script.",
          true
        );
        return;
      }
      setIntegrationStatus("Перевірка з'єднання…");
      const r = await testAppsScriptConnection(cur);
      setIntegrationStatus(
        r.ok ? "З'єднання успішне ✓" : (r.error || "Помилка з'єднання"),
        !r.ok
      );
    };
  }
}

/**
 * EN: Shows «Відкрити таблицю ↗» next to the section hint when a valid
 *     http(s) link to the spreadsheet is saved; hides it otherwise.
 * UA: Показує «Відкрити таблицю ↗» біля підказки, коли збережено коректне
 *     http(s)-посилання на таблицю; інакше ховає.
 * @param {string} url
 */
function updateSheetLink(url) {
  const link = $("syncSheetLink");
  if (!(link instanceof HTMLAnchorElement)) return;
  const s = String(url || "").trim();
  let ok = false;
  try {
    const u = new URL(s);
    ok = u.protocol === "https:" || u.protocol === "http:";
  } catch {
    ok = false;
  }
  link.style.display = ok ? "" : "none";
  link.href = ok ? s : "#";
}

/**
 * Show a status message inside the integration section.
 * @param {string} msg
 * @param {boolean} [isError]
 */
function setIntegrationStatus(msg, isError = false) {
  const el = $("integrationStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.style.color = isError ? "var(--danger)" : "";
}

// ─────────────────────────────────────────────────────────────────────────────
// Encrypted backup (export / import)
// ─────────────────────────────────────────────────────────────────────────────

function bindTransferButtons() {
  const btnExport   = $("btnExportEncrypted");
  const btnImport   = $("btnImportEncrypted");
  const importInput = $("importEncryptedFile");

  if (btnExport) {
    btnExport.onclick = () => void handleExport();
  }

  if (btnImport && importInput instanceof HTMLInputElement) {
    btnImport.onclick = () => {
      importInput.value = "";
      importInput.click();
    };
    importInput.addEventListener("change", async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      await handleImport(file);
      importInput.value = "";
    });
  }
}

/**
 * Ask for passphrase (twice), encrypt all reports, trigger file download.
 */
async function handleExport() {
  try {
    setTransferStatus("Підготовка експорту…");
    const keys = await askInput({
      title: "Ключ шифрування",
      message: "Без цього ключа файл не відкрити. Запам'ятайте або запишіть його.",
      fields: [
        { label: "Ключ", type: "password" },
        { label: "Повторіть ключ", type: "password" },
      ],
      okLabel: "Експортувати",
      validate: ([a, b]) => (!a ? "Введіть ключ." : a !== b ? "Ключі не співпадають." : null),
    });
    if (keys == null) { setTransferStatus("Експорт скасовано."); return; }
    const result = await exportEncryptedReports(keys[0]);
    setTransferStatus(
      `Експорт завершено. Файл: ${result.fileName}. Записів: ${result.count}.`
    );
  } catch (err) {
    setTransferStatus(errMsg(err), true);
  }
}

/**
 * Ask for passphrase, decrypt the selected file, merge into local DB.
 * @param {File} file
 */
async function handleImport(file) {
  try {
    setTransferStatus(`Імпорт файлу "${file.name}"…`);
    const keys = await askInput({
      title: "Ключ для розшифрування",
      message: file.name,
      fields: [{ label: "Ключ", type: "password" }],
      okLabel: "Імпортувати",
      validate: ([a]) => (!a ? "Введіть ключ." : null),
    });
    if (keys == null) { setTransferStatus("Імпорт скасовано."); return; }
    const result = await importEncryptedReports(file, keys[0]);
    setTransferStatus(
      `Імпорт завершено. Було: ${result.before}, у файлі: ${result.imported}, додано: ${result.added}, стало: ${result.after}.`
    );
    // Notify journal / map to refresh their lists
    emitReportsChanged();
  } catch (err) {
    setTransferStatus(errMsg(err), true);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Show transfer status on the Data screen.
 * @param {string} msg
 * @param {boolean} [isError]
 */
function setTransferStatus(msg, isError) {
  setStatusLine_("dataTransferStatus", msg, isError);
}

/**
 * @param {string} id
 * @param {string} msg
 * @param {boolean} [isError]
 */
function setStatusLine_(id, msg, isError) {
  const el = $(id);
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle("error", !!isError);
}

/**
 * Extract readable error message.
 * @param {unknown} err
 * @returns {string}
 */
function errMsg(err) {
  if (err instanceof Error) return err.message;
  return String(err);
}
