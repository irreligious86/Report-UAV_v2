/**
 * EN: Archive limit. Near the limit a warning toast; at the limit, after
 *     «Готово», the user is asked to save an encrypted backup — then the
 *     archive is cleared so the app stays fast. The sortie itself is never
 *     blocked: the report is already saved when this runs.
 * UA: Ліміт архіву. Поблизу ліміту — тост-попередження; на ліміті після
 *     «Готово» застосунок просить зберегти зашифровану копію — після цього
 *     архів очищується, щоб застосунок не сповільнювався. Сам виліт ніколи не
 *     блокується: звіт уже збережено, коли це виконується.
 * @module archive-limit
 */

import { REPORTS_LIMIT } from "./constants.js";
import { listReports, clearArchiveReports } from "./report-actions.js";
import { exportEncryptedReports } from "./crypto/importExport.js";
import { askInput } from "./input-dialog.js";
import { showToast } from "./toast.js";
import * as logger from "./logger.js";

/** EN: Warn this many reports before the limit. UA: Попереджати за стільки звітів до ліміту. */
export const ARCHIVE_WARN_BEFORE = 50;

export async function checkArchiveAfterSave() {
  const n = (await listReports()).length;
  if (n < REPORTS_LIMIT - ARCHIVE_WARN_BEFORE) return;
  if (n < REPORTS_LIMIT) {
    showToast(`Архів майже заповнений: ${n} з ${REPORTS_LIMIT}. На ${REPORTS_LIMIT} попросимо зберегти файл і очистити архів.`);
    return;
  }
  const keys = await askInput({
    title: `Архів заповнений: ${n} з ${REPORTS_LIMIT}`,
    message: "Збережіть усі звіти в зашифрований файл — після цього архів очиститься, і застосунок не сповільниться. Склад не зміниться. Файл можна імпортувати назад у «Дані та інтеграція».",
    fields: [
      { label: "Ключ шифрування", type: "password" },
      { label: "Повторіть ключ", type: "password" },
    ],
    okLabel: "Зберегти й очистити",
    validate: ([a, b]) => (!a ? "Введіть ключ." : a !== b ? "Ключі не співпадають." : null),
  });
  if (!keys) {
    showToast("Архів заповнений. Нагадаємо після наступного «Готово».", { error: true });
    return;
  }
  try {
    const res = await exportEncryptedReports(keys[0]);
    await clearArchiveReports(res.ids);
    showToast(`Збережено у файл ${res.fileName} (${res.count} звітів). Архів очищено.`);
  } catch (err) {
    logger.error("archive save-and-clear failed", err);
    showToast("Не вдалося зберегти файл — архів не очищено.", { error: true });
  }
}
