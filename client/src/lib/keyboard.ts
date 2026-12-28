/// <reference types="vite/client" />
// Документ неподвижен. Вне вкладок прокручивается корневой контейнер React.
export const appScroll = () => document.getElementById('root')!;
export const activeScroll = () =>
  document.querySelector<HTMLElement>('#app-shell > [data-ios-page] [data-pane-idx][data-active="true"]') ?? appScroll();

// WebKit может попытаться прокрутить всех предков через scrollIntoView.
// Сдвигаем только ближайшую прокручиваемую область и только при перекрытии.
function revealField() {
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || !field.matches('input, textarea, [contenteditable="true"]')) return;
  for (let box = field.parentElement; box && box !== document.body; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    const bounds = box.getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    const header = field.closest('[role="dialog"]') ? null : document.querySelector('[data-ios-page] > header');
    const top = Math.max(bounds.top, header?.getBoundingClientRect().bottom ?? 0);
    const delta = rect.bottom > bounds.bottom ? rect.bottom - bounds.bottom : Math.min(0, rect.top - top);
    if (delta) box.scrollTop += delta;
    return;
  }
}

export function installKeyboardFit(): void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  let native = false;
  let frame = 0;
  let sheetPeak = 0;
  let width = root.clientWidth;
  let background: { box: HTMLElement; top: number; page?: string } | undefined;
  const reveal = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(revealField);
  };
  const apply = (height: number) => {
    const value = Math.max(0, Math.min(height, root.clientHeight));
    // Смена раскладки не должна тянуть кнопку вслед за более низкой клавиатурой.
    if (!value || width !== root.clientWidth) sheetPeak = 0;
    width = root.clientWidth;
    sheetPeak = Math.max(sheetPeak, value);
    root.style.setProperty('--keyboard-peak', sheetPeak + 'px');
    root.style.setProperty('--keyboard-height', value + 'px');
    root.classList.toggle('kb-open', value > 0);
    const page = document.querySelector<HTMLElement>('#app-shell > [data-ios-page]')?.dataset.iosPage;
    if (value && !background && document.activeElement?.closest('[role="dialog"]')) {
      const box = activeScroll();
      background = { box, top: box.scrollTop, page };
    }
    if (!value && background) {
      if (background.page === page && activeScroll() === background.box) background.box.scrollTop = background.top;
      background = undefined;
    }
    if (value) reveal();
    else cancelAnimationFrame(frame);
  };
  window.addEventListener('tarmaq:keyboard', event => {
    const detail = (event as CustomEvent<{height: number; duration: number}>).detail;
    if (!Number.isFinite(detail?.height)) return;
    native = true;
    root.dataset.keyboardSource = 'native';
    apply(detail.height);
  });
  // В браузере и старой оболочке учитываем только перекрытие layout viewport.
  // При наличии нативного события visualViewport больше не меняет раскладку.
  const fallback = () => {
    if (native || !vv) return;
    const overlap = root.clientHeight - vv.height;
    apply(Math.abs(vv.scale - 1) < 0.01 && overlap > 100 ? overlap : 0);
  };
  vv?.addEventListener('resize', fallback);
  window.addEventListener('resize', fallback);
  document.addEventListener('focusin', () => {
    if (root.classList.contains('kb-open')) reveal();
  });
  fallback();
}

let taps = 0;
let lastTap = 0;
export function toggleKeyboardDebug(): boolean {
  const root = document.documentElement;
  if (!import.meta.env.DEV && root.dataset.keyboardDebug !== 'true') return false;
  const now = performance.now();
  taps = now - lastTap < 700 ? taps + 1 : 1;
  lastTap = now;
  if (taps < 5) return false;
  taps = 0;
  const existing = document.getElementById('keyboard-debug');
  if (existing) {
    existing.remove();
    return true;
  }
  const panel = document.createElement('output');
  panel.id = 'keyboard-debug';
  panel.setAttribute('aria-live', 'off');
  document.body.append(panel);
  const refresh = () => {
    if (!panel.isConnected) return;
    const viewport = window.visualViewport;
    panel.textContent = [
      'innerHeight ' + window.innerHeight,
      'visualViewport.height ' + viewport?.height,
      'visualViewport.offsetTop ' + viewport?.offsetTop,
      '--keyboard-height ' + getComputedStyle(root).getPropertyValue('--keyboard-height'),
      'source ' + (root.dataset.keyboardSource ?? 'visualViewport'),
      'scroll ' + activeScroll().scrollTop
    ].join('\n');
    window.setTimeout(refresh, 200);
  };
  refresh();
  return true;
}
