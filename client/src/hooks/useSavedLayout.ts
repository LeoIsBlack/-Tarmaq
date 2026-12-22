import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Макет этикетки или вид чека из настроек: правка видна сразу, а сохраняется сама через полсекунды,
 * чтобы не дёргать сервер на каждое нажатие. Поменяли на другом устройстве — подхватываем,
 * если здесь нет несохранённых правок.
 */
export function useSavedLayout<T>(key: 'label_template' | 'receipt_template', raw: string, parse: (raw: string) => T) {
  const parseRef = useRef(parse);
  parseRef.current = parse;
  const [value, setValue] = useState<T>(() => parse(raw));
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const lastRaw = useRef(raw);
  const timer = useRef<number | null>(null);
  const pending = useRef<T | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    if (raw === lastRaw.current || timer.current !== null || pending.current) return;
    lastRaw.current = raw;
    setValue(parseRef.current(raw));
  }, [raw]);

  const flush = useCallback(async () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (!next) return;
    if (mounted.current) setSaveState('saving');
    const nextRaw = JSON.stringify(next);
    try {
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ [key]: nextRaw }) });
      lastRaw.current = nextRaw;
      if (mounted.current) setSaveState('saved');
    } catch {
      // Правку не теряем: уйдёт по «Повторить», со следующей правкой или при уходе с экрана
      pending.current = pending.current ?? next;
      if (mounted.current) setSaveState('error');
    }
  }, [key]);

  const update = useCallback(
    (next: T) => {
      setValue(next);
      setSaveState('saving');
      pending.current = next;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), 500);
    },
    [flush]
  );

  // Ушли с экрана сразу после правки — не теряем её
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void flush();
    };
  }, [flush]);

  return { value, update, flush, saveState };
}
