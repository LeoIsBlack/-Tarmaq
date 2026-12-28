import { useEffect } from 'react';

/** Форма сообщает экрану, что в ней есть несохранённое: «Назад» тогда спросит «Выйти без сохранения?» */
export function useReportDirty(isDirty: boolean, onDirtyChange?: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);
}
