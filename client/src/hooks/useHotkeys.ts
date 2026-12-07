import { useEffect, useRef } from 'react';

export interface HotkeyMap {
  F2?: () => void;
  F4?: () => void;
  F9?: () => void;
  Escape?: () => void;
}

/**
 * Registers instant POS/warehouse keyboard shortcuts (F2, F4, F9, Escape)
 * that work reliably even while a scan/search input is focused.
 */
export function useHotkeys(handlers: HotkeyMap, enabled = true): void {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2' && ref.current.F2) {
        e.preventDefault();
        ref.current.F2();
      } else if (e.key === 'F4' && ref.current.F4) {
        e.preventDefault();
        ref.current.F4();
      } else if (e.key === 'F9' && ref.current.F9) {
        e.preventDefault();
        ref.current.F9();
      } else if (e.key === 'Escape' && ref.current.Escape) {
        ref.current.Escape();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}

