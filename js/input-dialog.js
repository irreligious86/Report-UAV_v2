/**
 * EN: In-app input dialog — replaces `window.prompt` (blocked or unstyled in
 *     some WebViews, and it shows passwords in clear text). Password fields
 *     get a 👁 button to reveal what was typed. One shared `<dialog>` is
 *     created lazily.
 * UA: Власне вікно вводу — замість `window.prompt` (у деяких WebView
 *     заблокований або без стилю, і показує пароль відкритим текстом). Поля
 *     пароля мають кнопку 👁, щоб побачити введене. Один спільний `<dialog>`
 *     створюється ліниво.
 * @module input-dialog
 */

/** @type {HTMLDialogElement|null} */
let dialogEl = null;

function ensureDialog() {
  if (dialogEl) return dialogEl;
  const d = document.createElement("dialog");
  d.className = "stock-dialog input-dialog";
  d.innerHTML = `
    <form method="dialog" class="stock-dialog-inner" data-role="form">
      <div class="stock-dialog-title" data-role="title"></div>
      <div class="stock-dialog-sub" data-role="message"></div>
      <div data-role="fields"></div>
      <div class="stock-dialog-error" data-role="error" role="alert"></div>
      <div class="confirm-dialog-actions">
        <button type="button" class="btn" data-role="cancel">Скасувати</button>
        <button type="submit" class="btn btn-apply" data-role="ok"></button>
      </div>
    </form>`;
  document.body.appendChild(d);
  dialogEl = d;
  return d;
}

const EYE = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>`;

/**
 * @param {object} opt
 * @param {string} opt.title
 * @param {string} [opt.message]
 * @param {Array<{ label: string, type?: "password"|"number"|"text", value?: string }>} opt.fields
 * @param {string} [opt.okLabel]
 * @param {(values: string[]) => string|null} [opt.validate] EN: error text or null. UA: текст помилки або null.
 * @returns {Promise<string[]|null>} EN: values, or null if cancelled. UA: значення або null, якщо скасовано.
 */
export function askInput(opt) {
  const d = ensureDialog();
  const q = (r) => /** @type {HTMLElement} */ (d.querySelector(`[data-role="${r}"]`));
  q("title").textContent = opt.title;
  q("message").textContent = opt.message || "";
  q("error").textContent = "";
  q("ok").textContent = opt.okLabel || "OK";

  const inputs = opt.fields.map((f) => {
    const label = document.createElement("label");
    label.textContent = f.label;
    const wrap = document.createElement("div");
    wrap.className = "input-dialog-row";
    const input = document.createElement("input");
    input.autocomplete = "off";
    input.value = f.value ?? "";
    if (f.type === "number") {
      input.type = "text";
      input.inputMode = "numeric";
    } else {
      input.type = f.type === "password" ? "password" : "text";
    }
    wrap.append(input);
    if (f.type === "password") {
      const eye = document.createElement("button");
      eye.type = "button";
      eye.className = "input-dialog-reveal";
      eye.dataset.role = "reveal";
      eye.title = "Показати / сховати";
      eye.setAttribute("aria-label", eye.title);
      eye.innerHTML = EYE;
      eye.onclick = () => {
        input.type = input.type === "password" ? "text" : "password";
        eye.classList.toggle("is-on", input.type === "text");
        input.focus();
      };
      wrap.append(eye);
    }
    label.append(wrap);
    return { label, input };
  });
  q("fields").replaceChildren(...inputs.map((x) => x.label));

  return new Promise((resolve) => {
    const form = q("form");
    const cancel = q("cancel");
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
      const values = inputs.map((x) => x.input.value);
      const err = opt.validate ? opt.validate(values) : null;
      if (err) {
        q("error").textContent = err;
        return;
      }
      done(values);
    };
    form.addEventListener("submit", onSubmit);
    cancel.addEventListener("click", onCancel);
    d.addEventListener("cancel", onCancel);
    d.showModal();
    inputs[0]?.input.focus();
  });
}
