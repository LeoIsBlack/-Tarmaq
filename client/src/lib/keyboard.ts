/**
 * Экранная клавиатура на iPhone не уменьшает страницу, а накрывает её, и окна снизу уезжают под часы.
 * Пока клавиатура открыта, держим границы видимой части в --vv-top, --vv-bottom и --vv-h: по ним окна (.kb-fit) встают над ней.
 * Android уменьшает страницу сам, там ничего не меняется.
 */
export function installKeyboardFit(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const update = () => {
    const open = Math.abs(vv.scale - 1) < 0.01 && root.clientHeight - vv.height > 120;
    if (open) {
      root.style.setProperty('--vv-top', `${Math.max(0, vv.offsetTop)}px`);
      root.style.setProperty('--vv-bottom', `${Math.max(0, root.clientHeight - vv.offsetTop - vv.height)}px`);
      root.style.setProperty('--vv-h', `${vv.height}px`);
    }
    if (open === root.classList.contains('kb-open')) return;
    root.classList.toggle('kb-open', open);
    if (!open) return;
    // Окно стало ниже: поле, в которое печатают, должно остаться на виду
    requestAnimationFrame(() => {
      const field = document.activeElement;
      if (field?.closest('.kb-fit')) field.scrollIntoView({ block: 'nearest' });
    });
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
}
