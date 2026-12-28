import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { useLayoutEffect } from 'react';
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

/**
 * Встроенная полоска прогресса для экранов и окон («быстро к 95 %, потом медленно»).
 */
export function SmartLoadBar({
  label = 'Загружаем данные магазина…',
  active = true,
  delayMs = 0,
  showPercent = true,
  compact = false,
  className = ''
}: {
  label?: string;
  active?: boolean;
  delayMs?: number;
  showPercent?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const state = useSmartProgress(active, { delayMs });
  if (!state.visible) return null;
  const pct = Math.min(100, Math.max(1, Math.round(state.value)));
  return (
    <div
      className={`smart-load-track ${compact ? 'space-y-1.5' : 'space-y-2'} ${className}`}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-3">
        <span className={`${compact ? 'text-[13px]' : 'text-[14px]'} font-medium text-muted truncate`}>{label}</span>
        {showPercent && (
          <span className="text-[13px] font-semibold tabular-nums text-accent shrink-0">{pct}%</span>
        )}
      </div>
      <ProgressBar label={label} value={state.value} max={100} isLabelHidden variant="accent" />
    </div>
  );
}

/**
 * Скелетон-список с умной полоской для карточек товара, клиента, поставщика и журнала.
 */
export function InlineListSkeleton({
  label = 'Загружаем…',
  rows = 3
}: {
  label?: string;
  rows?: number;
}) {
  const titleWidths = ['64%', '52%', '70%', '46%'];
  const subWidths = ['42%', '36%', '48%', '32%'];
  return (
    <div className="px-4 py-3.5 space-y-3" aria-busy="true">
      <SmartLoadBar label={label} compact />
      <div className="divide-y divide-line">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton width={titleWidths[i % titleWidths.length]} height={15} radius={1} />
              <Skeleton width={subWidths[i % subWidths.length]} height={12} radius={1} />
            </div>
            <Skeleton width={76} height={16} radius={1} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Макет раздела «Отчёты»: полоса прогресса + сводные KPI + карточки денег и продаж */
export function ReportsSkeleton({ label = 'Считаем отчёт…' }: { label?: string }) {
  const widths = ['58%', '46%', '68%', '52%', '61%'];
  return (
    <div className="space-y-3" aria-busy="true">
      <div className="t-panel px-4 py-3">
        <SmartLoadBar label={label} />
      </div>

      <div className="kpi-strip grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="t-panel px-3.5 py-3 sm:px-4 sm:py-3.5 space-y-2">
            <Skeleton width="54%" height={13} radius={1} />
            <Skeleton width="76%" height={24} radius={1} />
            <div className="max-sm:hidden">
              <Skeleton width="44%" height={11} radius={1} />
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {[0, 1].map((col) => (
          <div key={col} className="t-panel p-4 space-y-3">
            <div className="flex items-center justify-between">
              <Skeleton width={144} height={17} radius={1} />
              <Skeleton width={76} height={14} radius={1} />
            </div>
            <div className="divide-y divide-line">
              {widths.map((w, i) => (
                <div key={i} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton width={w} height={15} radius={1} />
                    <Skeleton width="34%" height={12} radius={1} />
                  </div>
                  <Skeleton width={88} height={16} radius={1} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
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

  return <section id="tarmaq-splash" role="status" aria-label="Загрузка Tarmaq" />;
}
