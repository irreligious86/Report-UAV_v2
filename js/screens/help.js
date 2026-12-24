/**
 * Help / documentation screen — reading progress, expand/collapse all, back-to-top, PWA guide jumps.
 *
 * EN:
 *   This module wires purely presentational behaviour for `#screen-help`.
 *   It keeps markup in `index.html` as the single source of textual content;
 *   behaviour is added here so the help tab stays maintainable as sections grow.
 *
 * UA:
 *   Цей модуль додає лише інтерактив до екрана `#screen-help`: прогрес
 *   читання, згортання/розгортання, «вгору», перехід до
 *   інструкцій PWA. Текст лишається в `index.html`.
 *
 * @module screens/help
 */

import { $ } from "../utils.js";
import { APP_VERSION, APP_PUBLIC_URL } from "../constants.js";
import { copyText } from "../clipboard.js";
import { showToast } from "../toast.js";

/** @type {boolean} */
let initialized = false;

/** @type {HTMLElement | null} */
let progressBar = null;

/** @type {(() => void) | null} */
let scrollUnsub = null;


/**
 * EN: True when the help screen is visible (not `.screenHidden`).
 * UA: Екран довідки зараз показано.
 * @returns {boolean}
 */
function isHelpScreenVisible() {
  const el = $("screen-help");
  return !!(el && !el.classList.contains("screenHidden"));
}

/**
 * EN: All top-level `<details class="help-section">` elements.
 * UA: Усі верхньорівневі секції-довідки.
 * @returns {HTMLDetailsElement[]}
 */
function getHelpSections() {
  const root = $("helpCard");
  if (!root) return [];
  return Array.from(root.querySelectorAll(":scope > details.help-section"));
}

/**
 * EN: Expand or collapse every help section (accordion).
 * UA: Розгорнути або згорнути всі розділи.
 * @param {boolean} open
 */
function setAllHelpSectionsOpen(open) {
  for (const d of getHelpSections()) {
    d.open = open;
  }
  syncHelpToggleAllButton();
}

/**
 * EN: Sync expand/collapse-all toggle icon and labels with section state.
 * UA: Синхронізує іконку та підписи перемикача «всі розділи» зі станом.
 */
function syncHelpToggleAllButton() {
  const btn = $("helpToggleAllBtn");
  if (!(btn instanceof HTMLButtonElement)) return;

  const sections = getHelpSections();
  const allOpen = sections.length > 0 && sections.every((d) => d.open);

  btn.classList.toggle("help-hero-toggle--expanded", allOpen);
  btn.setAttribute("aria-expanded", allOpen ? "true" : "false");
  btn.title = allOpen ? "Згорнути все" : "Розгорнути все";
  btn.setAttribute(
    "aria-label",
    allOpen ? "Згорнути всі розділи довідки" : "Розгорнути всі розділи довідки"
  );
}

/**
 * EN: Expand all sections if any are closed; otherwise collapse all.
 * UA: Розгорнути всі, якщо щось згорнуто; інакше — згорнути всі.
 */
function toggleAllHelpSections() {
  const sections = getHelpSections();
  const allOpen = sections.length > 0 && sections.every((d) => d.open);
  setAllHelpSectionsOpen(!allOpen);
}

/**
 * EN: Scroll an element into view and optionally expand a `<details>` ancestor.
 * UA: Прокрутити до елемента; за потреби відкрити батьківський `<details>`.
 * @param {HTMLElement} el
 * @param {boolean} [openDetails=true]
 */
function scrollElementIntoViewSmooth(el, openDetails = true) {
  if (openDetails) {
    let p = el.parentElement;
    while (p) {
      if (p instanceof HTMLDetailsElement) p.open = true;
      p = p.parentElement;
    }
  }
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}

/**
 * EN: Update the thin reading progress bar at the top of the help card.
 * UA: Оновити смужку прогресу читання.
 */
function updateReadingProgress() {
  if (!progressBar) return;
  if (!isHelpScreenVisible()) {
    progressBar.style.transform = "scaleX(0)";
    return;
  }

  const doc = document.documentElement;
  const scrollTop = window.scrollY || doc.scrollTop;
  const height = doc.scrollHeight - doc.clientHeight;
  const ratio = height > 0 ? Math.min(1, Math.max(0, scrollTop / height)) : 0;
  progressBar.style.transform = `scaleX(${ratio})`;
}

/**
 * EN: Show or hide the floating "back to top" control.
 * UA: Показати/сховати кнопку «вгору».
 * @param {boolean} visible
 */
function setBackToTopVisible(visible) {
  const btn = $("helpToTopBtn");
  if (!btn) return;
  btn.hidden = !visible;
}

/**
 * EN: Jump to a nested PWA OS guide (`details.pwa-guide`) and open it.
 * UA: Відкрити вкладену інструкцію PWA для обраної ОС.
 * @param {string} guideId
 */
function jumpToPwaGuide(guideId) {
  const el = document.getElementById(guideId);
  if (!(el instanceof HTMLElement)) return;

  const sec = document.getElementById("help-sec-8");
  if (sec instanceof HTMLDetailsElement) sec.open = true;
  if (el instanceof HTMLDetailsElement) el.open = true;

  scrollElementIntoViewSmooth(el, true);
}

/**
 * EN: Attach window scroll listener for progress + back-to-top.
 * UA: Підписатися на scroll для прогресу та кнопки «вгору».
 */
function bindWindowScrollHandlers() {
  scrollUnsub?.();

  const onScroll = () => {
    updateReadingProgress();
    if (!isHelpScreenVisible()) {
      setBackToTopVisible(false);
      return;
    }
    setBackToTopVisible(window.scrollY > 320);
  };

  window.addEventListener("scroll", onScroll, { passive: true });
  scrollUnsub = () => window.removeEventListener("scroll", onScroll);

  onScroll();
}

/**
 * EN: Initialise help screen behaviour (idempotent).
 * UA: Ініціалізувати поведінку екрана довідки (ідемпотентно).
 */
/**
 * EN: Shares the app link via the system share sheet (any messenger);
 *     without Web Share API copies the link instead.
 * UA: Ділиться посиланням на застосунок через системне меню «Поділитися»
 *     (будь-який месенджер); без Web Share API — копіює посилання.
 */
async function shareApp() {
  const text = `Звіт БПЛА v${APP_VERSION} — застосунок для звітів про вильоти. Відкрийте посилання; на Android: меню браузера → «Встановити застосунок».`;
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: `Звіт БПЛА v${APP_VERSION}`, text, url: APP_PUBLIC_URL });
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  if (await copyText(`${text}\n${APP_PUBLIC_URL}`)) {
    showToast("Посилання скопійовано — вставте його в месенджер");
  } else {
    showToast(`Не вдалося поділитися. Посилання: ${APP_PUBLIC_URL}`, { error: true });
  }
}

export function initHelpScreen() {
  if (initialized) return;
  initialized = true;

  progressBar = document.getElementById("helpReadingProgressBar");

  const card = $("helpCard");
  if (card) {
    card.addEventListener("click", (ev) => {
      const t = ev.target;
      if (!(t instanceof HTMLElement)) return;

      const toggleAllBtn = t.closest("#helpToggleAllBtn");
      if (toggleAllBtn instanceof HTMLButtonElement) {
        ev.preventDefault();
        toggleAllHelpSections();
      }

      if (t.closest("#helpShareAppBtn")) {
        ev.preventDefault();
        void shareApp();
      }

      const pwaJump = t.closest("[data-pwa-guide-jump]");
      if (pwaJump instanceof HTMLElement && pwaJump.dataset.pwaGuideJump) {
        ev.preventDefault();
        jumpToPwaGuide(pwaJump.dataset.pwaGuideJump);
      }
    });
  }

  const toTop = $("helpToTopBtn");
  if (toTop) {
    toTop.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  bindWindowScrollHandlers();

  for (const section of getHelpSections()) {
    section.addEventListener("toggle", syncHelpToggleAllButton);
  }
  syncHelpToggleAllButton();

  const helpScreen = $("screen-help");
  if (helpScreen) {
    const mo = new MutationObserver(() => {
      updateReadingProgress();
      if (!isHelpScreenVisible()) setBackToTopVisible(false);
    });
    mo.observe(helpScreen, { attributes: true, attributeFilter: ["class"] });
  }

  updateReadingProgress();
}
