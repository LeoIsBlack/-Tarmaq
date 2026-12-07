import { useEffect, useRef } from 'react';

/**
 * Detects rapid keyboard-wedge barcode scans from Android TSD (Urovo/Newland/Zebra)
 * or Bluetooth scanners even when a search input isn't explicitly focused.
 */
export function useBarcodeWedge(
  onScan: (code: string) => void,
  enabled = true
): void {
  const callbackRef = useRef(onScan);
  callbackRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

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
          callbackRef.current(trimmed);
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled]);
}

