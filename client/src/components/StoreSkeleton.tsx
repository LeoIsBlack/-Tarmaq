import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import { useEffect, useLayoutEffect, useState } from 'react';
import { loadingDelayMs } from '../hooks/useDetailLoader';
import { useNetworkBusy, useSmartProgress } from '../lib/loadingProgress';

/**
 * Верхняя полоска загрузки в края экрана (на телефонах — сразу под вырезом / строкой состояния):
 * быстро доходит до 95 %, затем плавно замедляется и при готовности долетает до 100 %.
 */
export function TopLoadBar({ active = false }: { active?: boolean }) {
  const netBusy = useNetworkBusy();
  const state = useSmartProgress(active || netBusy, { delayMs: active ? 60 : 160 });
  if (!state.visible) return null;
  return (
    <div className={`top-load-bar ${state.finishing ? 'is-finishing' : ''}`} aria-hidden="true">
      <ProgressBar label="Загрузка данных" value={state.value} max={100} isLabelHidden variant="accent" />
    </div>
  );
}

const screenGroups = [1, 2, 1, 2, 3];

interface LoadingProps {
  label?: string;
  className?: string;
  rows?: number;
  immediate?: boolean;
}

/** Быстрые ответы не показывают заглушку. Готовые данные никогда не ждут анимацию. */
export function ScreenSkeleton({ label = 'Загрузка данных', className = '', rows, immediate = false }: LoadingProps) {
  const [visible, setVisible] = useState(immediate);
  useEffect(() => {
    if (immediate) return;
    const timer = window.setTimeout(() => setVisible(true), loadingDelayMs);
    return () => window.clearTimeout(timer);
  }, [immediate]);
  if (!immediate && !visible) return null;

  return (
    <VStack as="section" gap={2} role="status" aria-label={label} aria-busy="true"
      className={`loading-list pointer-events-none select-none ${className}`}>
      {(rows === undefined ? screenGroups : [rows]).map((count, group) => (
        <VStack key={group} className="loading-group relative overflow-hidden rounded-2xl bg-surface">
          {Array.from({ length: count }, (_, row) => (
            <HStack key={row} vAlign="center" gap={4} className="h-16 px-4">
              <Skeleton className="loading-shape shrink-0" width="calc(var(--spacing) * 9)" height="calc(var(--spacing) * 7)" radius={1} />
              <Skeleton className="loading-shape" width="36%" height="calc(var(--spacing) * 4)" radius={1} />
              <Skeleton className="loading-shape ml-auto" width="18%" height="calc(var(--spacing) * 4)" radius={1} />
            </HStack>
          ))}
        </VStack>
      ))}
    </VStack>
  );
}

export function InlineListSkeleton({ rows = 3, ...props }: LoadingProps) {
  return <ScreenSkeleton {...props} rows={rows} />;
}

/** Продолжает заставку из index.html, пока приложение получает данные. */
export function BootSplash() {
  useLayoutEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('#tarmaq-theme-meta');
    if (!meta) return;
    meta.content = 'white';
    return () => {
      meta.content = getComputedStyle(document.body).backgroundColor;
    };
  }, []);

  return (
    <section id="tarmaq-splash">
      <ScreenSkeleton label="Загрузка Tarmaq" className="loading-boot absolute inset-0 overflow-hidden bg-fill" />
    </section>
  );
}
