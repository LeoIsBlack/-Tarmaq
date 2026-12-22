import { useEffect, useRef } from 'react';
import { catchScans, editableField, isEchoOfNativeScan, setFieldValue } from '../lib/native';
import { normalizeBarcode } from '../lib/limits';

/** Между символами скана — единицы миллисекунд, человек так быстро цифры не набирает */
const SCAN_GAP_MS = 85;

/**
 * Скан, пока открыта форма. Сканер печатает код, как клавиатура, туда, где стоит курсор, и жмёт Enter:
 * без этого цифры следующего товара попадали в название, а Enter сохранял форму.
 * Узнаём скан по скорости, возвращаем полю прежнее значение и отдаём код форме.
 * Поле с data-scan само ждёт код — его не трогаем.
 */
export function useFormScan(onScan: (code: string) => void, enabled: boolean): void {
  const callbackRef = useRef(onScan);
  callbackRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    let buffer = '';
    let lastAt = 0;
    let before: { el: HTMLInputElement | HTMLTextAreaElement; value: string } | null = null;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const field = editableField(e.target as Element | null);
      if (e.key === 'Enter') {
        const code = normalizeBarcode(buffer);
        const start = before;
        const fast = e.timeStamp - lastAt <= SCAN_GAP_MS * 2;
        buffer = '';
        before = null;
        if (!fast || !/^\d{8,14}$/.test(code) || field?.hasAttribute('data-scan')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (start?.el.isConnected) setFieldValue(start.el, start.value);
        if (!isEchoOfNativeScan(code)) callbackRef.current(code);
        return;
      }
      if (e.key.length !== 1) return;
      if (e.repeat || e.timeStamp - lastAt > SCAN_GAP_MS) {
        buffer = '';
        before = field ? { el: field, value: field.value } : null;
      }
      lastAt = e.timeStamp;
      buffer += e.key;
    };

    window.addEventListener('keydown', onKeyDown, true);
    const release = catchScans((code) => callbackRef.current(normalizeBarcode(code)));
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      release();
    };
  }, [enabled]);
}
