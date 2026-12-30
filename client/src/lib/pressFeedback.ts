const controls = 'button, a[href], [role="button"], [role="switch"]';
const customGestures = [
  '.tabbar', '.hold-btn', '.astryx-switch-field', '[role="slider"]',
  '[data-swipe-actions]', '.astryx-item-swipe-action', '[draggable="true"]',
  '[data-native-press]', '[inert]', '[aria-disabled="true"]'
].join(',');

function preventTouchClick(event: TouchEvent) {
  if (event.cancelable) event.preventDefault();
}

/** Один обработчик для экранов приложения и окон, которые React выводит в document.body. */
export function installPressFeedback() {
  let pressed: HTMLElement | null = null;
  let pointer = -1;
  let exited = false;
  let blocked: HTMLElement | null = null;

  function clear() {
    pressed?.removeAttribute('data-press');
    pressed = null;
    pointer = -1;
  }

  function over(el: HTMLElement, e: PointerEvent) {
    const rect = el.getBoundingClientRect();
    return e.clientX >= rect.left && e.clientX < rect.right && e.clientY >= rect.top && e.clientY < rect.bottom;
  }

  document.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
    clear();
    blocked = null;
    const el = e.target.closest<HTMLElement>(controls);
    if (!el || el.matches(':disabled') || e.target.closest(customGestures)) return;
    pointer = e.pointerId;
    pressed = el;
    exited = false;
    el.toggleAttribute('data-press', true);
    if (el.classList.contains('press-control')) {
      el.setPointerCapture(pointer);
      if (e.pointerType === 'touch') {
        el.addEventListener('touchend', preventTouchClick, { passive: false, once: true });
      }
    }
  }, true);

  document.addEventListener('pointermove', (e) => {
    if (!pressed || e.pointerId !== pointer) return;
    const inside = over(pressed, e);
    if (!inside) exited = true;
    pressed.toggleAttribute('data-press', inside);
  }, true);

  // Навигация жестом или перетаскивание строки уже забрали касание.
  window.addEventListener('touchmove', (e) => {
    if (e.defaultPrevented || e.touches.length > 1) clear();
  }, { passive: true });
  window.addEventListener('blur', clear);
  document.addEventListener('pointercancel', (e) => {
    if (pointer === e.pointerId) clear();
  }, true);
  document.addEventListener('pointerup', (e) => {
    if (!pressed || e.pointerId !== pointer) return;
    const el = pressed;
    clear();
    if (!over(el, e) || el.matches(':disabled') || el.closest('[inert]')) {
      blocked = el;
      return;
    }
    // Обычные кнопки сохраняют нативные фокус, отправку формы и поведение ссылок.
    // При возврате пальца после выхода за край браузер может пропустить click.
    if (e.pointerType === 'touch' && (exited || el.classList.contains('press-control'))) {
      el.addEventListener('touchend', preventTouchClick, { passive: false, once: true });
      blocked = el;
      el.click();
    }
  }, true);
  document.addEventListener('click', (e) => {
    if (blocked && e.detail !== 0 && e.target instanceof Node && blocked.contains(e.target)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
}
