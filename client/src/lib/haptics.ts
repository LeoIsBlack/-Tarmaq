/*
  Тактильный отклик под пальцем: нажали «+», держим «−», дошли до предела, удалили строку.
  Android и ТСД вибрируют сами (navigator.vibrate), iPhone — через приложение Tarmaq.
*/
import { nativeHaptic } from './native';

export type Haptic = 'tap' | 'tick' | 'limit' | 'remove';

const PATTERN: Record<Haptic, number | number[]> = { tap: 18, tick: 10, limit: [25, 45, 25], remove: 40 };

const isAppleTouch = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let toggle: HTMLLabelElement | null = null;

/**
 * Safari на iPhone не умеет vibrate, но сам «щёлкает», когда переключают системный тумблер.
 * Нужен для браузера и для прежних версий приложения, где своего отклика ещё нет.
 */
function toggleTick() {
  if (!toggle) {
    toggle = document.createElement('label');
    toggle.setAttribute('aria-hidden', 'true');
    toggle.style.display = 'none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    toggle.append(input);
    document.head.append(toggle);
  }
  toggle.click();
}

export function haptic(kind: Haptic) {
  try {
    if (nativeHaptic(kind)) return;
    if (typeof navigator.vibrate === 'function') navigator.vibrate(PATTERN[kind]);
    else if (isAppleTouch()) toggleTick();
  } catch {
    // отклик недоступен: кнопка работает и без него
  }
}
