import { useEffect, useRef, useState } from 'react';

/**
 * Какие ключи появились с прошлого раза (новая накладная, смена статуса).
 * Первая загрузка ничего не подсвечивает. Подсветка гаснет через `ms`.
 */
export function useFreshKeys(keys: string[], ms = 4000): Set<string> {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const signature = keys.join('|');

  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(keys);
      return;
    }
    const added = keys.filter((k) => !seen.current!.has(k));
    for (const k of keys) seen.current.add(k);
    if (added.length === 0) return;
    setFresh(new Set(added));
    const t = window.setTimeout(() => setFresh(new Set()), ms);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, ms]);

  return fresh;
}
