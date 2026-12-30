import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';

export const loadingDelayMs = 180;

/** На медленном ответе можно вернуться назад, не дожидаясь загрузки карточки. */
export function useDetailLoader<T>(isActive: boolean) {
  const request = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);
  const cancel = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setOpening(false);
  }, []);
  useEffect(() => {
    if (!isActive) cancel();
    return () => request.current?.abort();
  }, [isActive, cancel]);
  const load = useCallback(async (path: string) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => {
      if (!controller.signal.aborted) setOpening(true);
    }, loadingDelayMs);
    try {
      const result = await apiFetch<T>(path, { signal: controller.signal });
      return controller.signal.aborted ? null : result;
    } catch (error) {
      if (controller.signal.aborted) return null;
      throw error;
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setOpening(false);
      }
    }
  }, []);
  return { opening, load, cancel };
}
