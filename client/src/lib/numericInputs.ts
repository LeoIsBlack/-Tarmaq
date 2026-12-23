// Числовые поля как в Kaspi: при фокусе значение выделяется, и первая цифра заменяет «0»,
// а ведущие нули убираются сами («0500» → «500»). Работает для всех чисел и цен (MoneyInput).
// Телефон, БИН, даты и штрихкоды правят по одной цифре: их целиком не выделяем.

const isNumericInput = (el: EventTarget | null): el is HTMLInputElement =>
  el instanceof HTMLInputElement && (el.type === 'number' || el.dataset.money !== undefined);

// Нативный сеттер: React заметит изменение и вызовет onChange
const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;

export function installNumericInputBehavior(): void {
  let justFocused: HTMLInputElement | null = null;

  document.addEventListener('focusin', (e) => {
    if (!isNumericInput(e.target) || e.target.readOnly) return;
    const el = e.target;
    justFocused = el;
    el.select();
  });

  // Клик/тап после фокуса иначе снимает выделение и ставит курсор после «0»
  const keepSelection = (e: Event) => {
    if (justFocused && e.target === justFocused) {
      e.preventDefault();
      justFocused.select();
    }
    justFocused = null;
  };
  document.addEventListener('mouseup', keepSelection);
  document.addEventListener('touchend', (e) => {
    if (justFocused && e.target === justFocused) {
      const el = justFocused;
      setTimeout(() => el.select(), 0);
    }
    justFocused = null;
  });

  // Срабатывает раньше обработчика React (фаза перехвата на document)
  document.addEventListener(
    'input',
    (e) => {
      justFocused = null;
      if (!isNumericInput(e.target)) return;
      const el = e.target;
      const value = el.value;
      if (/^0+\d/.test(value)) {
        setNativeValue.call(el, value.replace(/^0+(?=\d)/, ''));
      }
      // data-clamp: число больше max сразу заменяется на max (цены, остатки, количество)
      if (el.dataset.clamp !== undefined && el.max !== '' && Number(el.value) > Number(el.max)) {
        setNativeValue.call(el, el.max);
      }
    },
    true
  );
}
