/**
 * EN: Long press (~0.5 s) on an element. A short tap or a finger move
 *     (scrolling) does nothing; the click that follows a long press is
 *     swallowed, so a tap handler on the same element doesn't fire too.
 * UA: Довге натискання (~0,5 с) на елементі. Короткий тап чи рух пальця
 *     (прокрутка) нічого не роблять; клік одразу після довгого натискання
 *     гаситься, щоб обробник тапу на тому ж елементі не спрацював теж.
 * @module long-press
 */

const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_PX = 10;

/**
 * @param {HTMLElement} el
 * @param {() => void} onLongPress
 */
export function bindLongPress(el, onLongPress) {
  let timer = 0;
  let x0 = 0;
  let y0 = 0;
  let fired = false;
  const cancel = () => {
    clearTimeout(timer);
    timer = 0;
    el.classList.remove("is-pressing");
  };
  el.addEventListener("pointerdown", (e) => {
    x0 = e.clientX;
    y0 = e.clientY;
    fired = false;
    cancel();
    el.classList.add("is-pressing");
    timer = window.setTimeout(() => {
      timer = 0;
      fired = true;
      el.classList.remove("is-pressing");
      onLongPress();
    }, LONG_PRESS_MS);
  });
  el.addEventListener("pointermove", (e) => {
    if (timer && Math.hypot(e.clientX - x0, e.clientY - y0) > LONG_PRESS_MOVE_PX) cancel();
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(ev, cancel);
  el.addEventListener(
    "click",
    (e) => {
      if (!fired) return;
      fired = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true
  );
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}
