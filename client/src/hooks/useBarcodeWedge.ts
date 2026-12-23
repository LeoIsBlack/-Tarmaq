import { useEffect, useRef } from 'react';
import { NATIVE_SCAN_EVENT, isEchoOfNativeScan, type NativeScanDetail } from '../lib/native';

let listening = 0;

/**
 * Код с кнопки «Скан» внизу экрана отдаём открытому разделу тем же путём, что и ручной сканер.
 * false — раздел сейчас сканы не ждёт
 */
export function passScan(code: string): boolean {
  if (listening === 0) return false;
  window.dispatchEvent(new CustomEvent<NativeScanDetail>(NATIVE_SCAN_EVENT, { detail: { code } as NativeScanDetail }));
  return true;
}

/**
 * Detects rapid keyboard-wedge barcode scans from Android TSD (Urovo/Newland/Zebra)
 * or Bluetooth scanners even when a search input isn't explicitly focused.
 * In the Tarmaq Android app it also receives scans the TSD scanner sends as a broadcast.
 */
export function useBarcodeWedge(
  onScan: (code: string) => void,
  enabled = true
): void {
  const callbackRef = useRef(onScan);
  callbackRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    listening += 1;

    let buffer = '';
    let lastTime = 0;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable);

      // Let normal form inputs work without hijacking keystrokes
      if (isEditable) {
        return;
      }

      const now = Date.now();
      if (now - lastTime > 85) {
        buffer = '';
      }
      lastTime = now;

      if (e.key === 'Enter') {
        const trimmed = buffer.trim();
        buffer = '';
        if (trimmed.length >= 4) {
          e.preventDefault();
          // Тот же скан уже пришёл от приложения рассылкой — второй раз не добавляем
          if (isEchoOfNativeScan(trimmed)) return;
          callbackRef.current(trimmed);
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        buffer += e.key;
      }
    };

    // Приложение Tarmaq: сканер ТСД в режиме рассылки, фокус не в поле ввода
    const handleNativeScan = (e: Event) => {
      const code = (e as CustomEvent<NativeScanDetail>).detail?.code?.trim();
      if (code) callbackRef.current(code);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener(NATIVE_SCAN_EVENT, handleNativeScan);
    return () => {
      listening -= 1;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener(NATIVE_SCAN_EVENT, handleNativeScan);
    };
  }, [enabled]);
}
