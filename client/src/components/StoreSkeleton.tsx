import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import type { Role } from '../types';
import { useNetworkBusy, useSmartProgress } from '../lib/loadingProgress';
import { nativeAppInfo } from '../lib/native';
import { TarmaqLogo, TarmaqMark } from './TarmaqLogo';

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

const ROLE_LOAD_LABELS: Record<Role, string> = {
  chats: 'Загружаем чаты…',
  home: 'Загружаем витрину и каталог магазина…',
  invoice: 'Готовим кассу и справочник товаров…',
  products: 'Загружаем номенклатуру, цены и остатки…',
  office: 'Загружаем накладные и расчёты с клиентами…',
  warehouse: 'Загружаем накладные к выдаче со склада…',
  receiving: 'Загружаем приёмки и поставщиков…',
  labels: 'Готовим шаблоны этикеток и каталог…',
  stocktake: 'Загружаем ревизии и остатки…',
  owner: 'Считаем сводку и движение товаров…',
  cabinet: 'Загружаем настройки магазина…'
};

/** Макет главной витрины магазина (поиск + плитки разделов + круглый график + популярные сервисы) */
function HomeStoreMockup() {
  const tileCaptions = [58, 50, 46, 62, 52, 60, 56, 50, 56];
  return (
    <div className="space-y-3 lg:space-y-4">
      <div className="flex h-12 w-full items-center gap-3 rounded-[14px] bg-surface px-4 lg:h-14 t-ring">
        <Skeleton width={20} height={20} radius="rounded" />
        <Skeleton width="52%" height={16} radius={1} />
      </div>

      <section className="t-panel px-2 py-3 sm:px-3 lg:py-5">
        <div className="mx-auto flex max-w-[1120px] flex-wrap justify-center gap-y-2.5 lg:gap-y-3">
          {tileCaptions.map((w, i) => (
            <div key={i} className="w-1/3 sm:w-1/5 flex flex-col items-center gap-2 px-1 py-2">
              <div className="h-[60px] w-[60px] lg:h-[84px] lg:w-[84px] rounded-[18px] lg:rounded-[24px] overflow-hidden">
                <Skeleton width="100%" height="100%" radius="none" />
              </div>
              <Skeleton width={w} height={13} radius={1} />
            </div>
          ))}
        </div>
      </section>

      <section className="t-panel flex flex-col items-center gap-4 p-4">
        <Skeleton width="100%" height={36} radius={2} />
        <Skeleton width={196} height={196} radius="rounded" />
      </section>

      <section className="t-panel px-2 pt-4 pb-3 sm:px-3 lg:pt-5 lg:pb-5 max-[700px]:max-h-none">
        <div className="mb-3 flex justify-center">
          <Skeleton width={168} height={18} radius={1} />
        </div>
        <div className="mx-auto flex max-w-[1120px] flex-wrap justify-center gap-y-2">
          {tileCaptions.slice(1).map((w, i) => (
            <div key={i} className="w-1/4 lg:w-[12.5%] flex flex-col items-center gap-2 px-1 py-1.5">
              <div className="h-[60px] w-[60px] rounded-[18px] overflow-hidden">
                <Skeleton width="100%" height="100%" radius="none" />
              </div>
              <Skeleton width={w - 4} height={12} radius={1} />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/**
 * Макет экрана «Новая продажа»:
 *  • телефон и ТСД (< 1024 px): поле скана/поиска, карточки позиций и липкая нижняя панель под большой палец;
 *  • компьютер (>= 1024 px): двухколоночная касса с оплатой справа.
 */
function SaleMockup() {
  const names = ['68%', '54%', '74%', '49%', '61%'];
  return (
    <div className="screen-fill">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-[14px] bg-surface p-2.5 sm:p-3.5 t-ring">
            <div className="flex-1 h-11 sm:h-10 rounded-[10px] overflow-hidden">
              <Skeleton width="100%" height="100%" radius={2} />
            </div>
            <Skeleton width={46} height={46} radius={2} />
          </div>

          <div className="t-panel px-3.5 sm:px-4 divide-y divide-line">
            {names.map((w, i) => (
              <div key={i} className="flex items-center gap-3 py-3">
                <Skeleton width={40} height={40} radius={2} />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton width={w} height={15} radius={1} />
                  <Skeleton width="42%" height={12} radius={1} />
                </div>
                <div className="max-sm:hidden">
                  <Skeleton width={96} height={34} radius="rounded" />
                </div>
                <Skeleton width={68} height={18} radius={1} />
              </div>
            ))}
          </div>
        </div>

        {/* Правая колонка оплаты — на широком экране */}
        <div className="hidden lg:block t-panel p-4 space-y-4">
          <div className="space-y-2">
            <Skeleton width={110} height={13} radius={1} />
            <Skeleton width="100%" height={42} radius={2} />
          </div>
          <div className="space-y-2">
            <Skeleton width={128} height={13} radius={1} />
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} width="100%" height={58} radius={2} />
              ))}
            </div>
          </div>
          <div className="pt-2 border-t border-line space-y-3">
            <div className="flex items-center justify-between">
              <Skeleton width={72} height={15} radius={1} />
              <Skeleton width={118} height={24} radius={1} />
            </div>
            <Skeleton width="100%" height={48} radius={3} />
          </div>
        </div>
      </div>

      {/* Липкая нижняя панель оформления на телефоне и ТСД */}
      <div className="lg:hidden screen-bar pt-3">
        <div className="t-panel sticky-bar p-3 flex items-center justify-between gap-3">
          <div className="space-y-1.5">
            <Skeleton width={64} height={11} radius={1} />
            <Skeleton width={96} height={20} radius={1} />
          </div>
          <Skeleton width={156} height={48} radius={3} />
        </div>
      </div>
    </div>
  );
}

/**
 * Макет складской выдачи и приёмки (основные рабочие экраны ТСД и телефона кладовщика):
 * крупное поле сканирования QR/штрихкода, счётчики и карточки к сборке/приёмке.
 */
function ScannerWorkflowMockup() {
  const rowWidths = ['66%', '52%', '74%', '48%', '60%'];
  return (
    <div className="screen-fill space-y-3">
      <div className="t-panel p-3.5 sm:p-4 flex items-center gap-2.5">
        <div className="flex-1 h-12 rounded-[10px] overflow-hidden">
          <Skeleton width="100%" height="100%" radius={2} />
        </div>
        <Skeleton width={48} height={48} radius={2} />
      </div>

      <div className="kpi-strip grid-cols-2 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className={`t-panel px-3.5 py-3 space-y-1.5 ${i === 2 ? 'max-sm:col-span-2' : ''}`}>
            <Skeleton width="56%" height={12} radius={1} />
            <Skeleton width="44%" height={22} radius={1} />
          </div>
        ))}
      </div>

      <div className="t-panel overflow-hidden divide-y divide-line">
        {rowWidths.map((w, i) => (
          <div key={i} className="flex items-center gap-3 px-3.5 sm:px-4 py-3">
            <Skeleton width={42} height={42} radius={2} />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton width={w} height={15} radius={1} />
              <div className="flex items-center gap-2">
                <Skeleton width={42} height={16} radius={1} />
                <Skeleton width="34%" height={12} radius={1} />
              </div>
            </div>
            <Skeleton width={64} height={28} radius={2} />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Макет табличных и списочных разделов (Товары, Заказы, Этикетки, Кабинет):
 * на телефоне и ТСД — белая строка поиска с фильтрами-чипами на бетоне и карточки строк;
 * на компьютере — полоса KPI, панель инструментов и плотная таблица.
 */
function CatalogTableMockup() {
  const rowWidths = ['62%', '48%', '71%', '55%', '66%', '44%'];
  const subWidths = ['38%', '30%', '44%', '33%', '39%', '29%'];
  return (
    <div className="space-y-3">
      <div className="kpi-strip grid-cols-2 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="t-panel px-3.5 py-2.5 sm:px-4 sm:py-3.5 space-y-2">
            <Skeleton width="58%" height={12} radius={1} />
            <Skeleton width="70%" height={22} radius={1} />
            <div className="max-sm:hidden">
              <Skeleton width="46%" height={11} radius={1} />
            </div>
          </div>
        ))}
      </div>

      {/* На телефоне и ТСД белое поле поиска лежит прямо на бетоне, как настоящий .on-ground .t-input */}
      <div className="sm:hidden space-y-2">
        <div className="flex items-center gap-2">
          <div className="flex-1 h-12 rounded-[12px] bg-surface px-3.5 flex items-center gap-2.5 t-ring">
            <Skeleton width={18} height={18} radius="rounded" />
            <Skeleton width="58%" height={15} radius={1} />
          </div>
          <div className="h-12 w-12 rounded-[12px] bg-surface flex items-center justify-center t-ring shrink-0">
            <Skeleton width={22} height={22} radius={1} />
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-hidden">
          {[64, 88, 76, 82].map((w, i) => (
            <div key={i} className="h-9 rounded-[9px] bg-surface px-3 flex items-center shrink-0 t-ring">
              <Skeleton width={w - 20} height={12} radius={1} />
            </div>
          ))}
        </div>
      </div>

      <div className="hidden sm:flex t-toolbar">
        <div className="flex w-full flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 h-10 rounded-[10px] overflow-hidden">
            <Skeleton width="100%" height="100%" radius={2} />
          </div>
          <Skeleton width={104} height={40} radius={2} />
          <Skeleton width={124} height={40} radius={2} />
        </div>
      </div>

      <div className="t-panel overflow-hidden divide-y divide-line">
        {rowWidths.map((w, i) => (
          <div key={i} className="flex items-center gap-3 px-3.5 sm:px-4 py-3">
            <Skeleton width={40} height={40} radius={2} />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton width={w} height={15} radius={1} />
              <Skeleton width={subWidths[i]} height={12} radius={1} />
            </div>
            <div className="max-md:hidden">
              <Skeleton width={56} height={22} radius={1} />
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <Skeleton width={78} height={16} radius={1} />
              <Skeleton width={48} height={12} radius={1} />
            </div>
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

/**
 * Скелетон-макет активного раздела магазина при долгой загрузке базы или слабой сети.
 * Появляется с мягкой задержкой (160 мс), чтобы мгновенный старт из памяти устройства не мигал.
 */
export function StoreSectionSkeleton({
  role,
  label,
  immediate = false
}: {
  role: Role;
  label?: string;
  immediate?: boolean;
}) {
  const statusLabel = label || ROLE_LOAD_LABELS[role];
  if (role === 'owner') {
    return (
      <div className={immediate ? '' : 'load-delayed'}>
        <ReportsSkeleton label={statusLabel} />
      </div>
    );
  }
  const body =
    role === 'home' ? (
      <HomeStoreMockup />
    ) : role === 'invoice' ? (
      <SaleMockup />
    ) : role === 'warehouse' || role === 'receiving' ? (
      <ScannerWorkflowMockup />
    ) : (
      <CatalogTableMockup />
    );
  return (
    <div className={`screen-fill space-y-3 lg:space-y-4 ${immediate ? '' : 'load-delayed'}`} aria-busy="true">
      <div className="t-panel px-3.5 sm:px-4 py-3">
        <SmartLoadBar label={statusLabel} />
      </div>
      {body}
    </div>
  );
}

/**
 * Полный макет оболочки Tarmaq во время первичной проверки входа и подключения к магазину:
 * боковое меню на компьютере, шапка, верхняя полоска 0 → 95 %, витрина и нижняя капсула на телефоне и ТСД.
 * На ТСД со встроенным сканером в нижней капсуле 4 вкладки (без круглой кнопки камеры), как в настоящем меню.
 */
export function AppBootSkeleton({ label = 'Подключаемся к магазину…' }: { label?: string }) {
  const sideWidths = [74, 118, 82, 126, 132, 92, 86];
  const isTsd = Boolean(nativeAppInfo()?.tsd);
  const tabSlots = isTsd ? [0, 1, 3, 4] : [0, 1, 2, 3, 4];

  return (
    <div className="min-h-screen bg-fill lg:pl-[88px] xl:pl-64" aria-busy="true">
      <TopLoadBar active />

      <aside className="hidden lg:flex fixed inset-y-0 left-0 z-20 w-[88px] xl:w-64 flex-col justify-between">
        <div className="min-h-0 flex flex-col">
          <div className="h-16 flex items-center justify-center xl:justify-start xl:px-5 shrink-0">
            <span className="xl:hidden">
              <TarmaqMark variant="light" size={32} />
            </span>
            <span className="hidden xl:block">
              <TarmaqLogo variant="light" height={28} />
            </span>
          </div>
          <div className="hidden xl:block px-5 -mt-1 mb-4">
            <Skeleton className="t-skel-ground" width={148} height={13} radius={1} />
          </div>
          <div className="px-2 xl:px-3 space-y-1.5">
            {sideWidths.map((w, i) => (
              <div
                key={i}
                className="flex flex-col xl:flex-row items-center justify-center xl:justify-start gap-1.5 xl:gap-3 h-[62px] xl:h-11 px-1 xl:px-3 rounded-[12px]"
              >
                <Skeleton className="t-skel-ground" width={22} height={22} radius={2} />
                <span className="xl:hidden">
                  <Skeleton className="t-skel-ground" width={44} height={10} radius={1} />
                </span>
                <span className="hidden xl:block">
                  <Skeleton className="t-skel-ground" width={w} height={14} radius={1} />
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="p-3 hidden xl:flex items-center gap-2">
          <Skeleton className="t-skel-ground" width={10} height={10} radius="rounded" />
          <Skeleton className="t-skel-ground" width={88} height={13} radius={1} />
        </div>
      </aside>

      <div className="flex flex-col min-h-screen min-w-0 load-delayed">
        <header className="safe-top">
          <div className="lg:hidden h-[52px] px-3 sm:px-6 flex items-center justify-between gap-2">
            <TarmaqLogo variant="light" height={28} />
            <Skeleton className="t-skel-ground" width={40} height={40} radius="rounded" />
          </div>
          <div className="hidden lg:flex h-16 px-8 max-w-[1600px] mx-auto items-center justify-between gap-4">
            <Skeleton className="t-skel-ground" width={132} height={26} radius={2} />
            <div className="flex items-center gap-2">
              <Skeleton className="t-skel-ground" width={112} height={38} radius="rounded" />
              <Skeleton className="t-skel-ground" width={40} height={40} radius="rounded" />
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-8 pt-1 lg:pt-2 pb-[calc(var(--tabbar-clear)+20px)] lg:pb-10">
          <StoreSectionSkeleton role="home" label={label} immediate />
        </main>
      </div>

      <div
        aria-hidden="true"
        className={`lg:hidden load-delayed fixed z-30 left-3 right-3 sm:left-0 sm:right-0 sm:mx-auto sm:max-w-[520px] bottom-[calc(8px+env(safe-area-inset-bottom,0px))] h-16 rounded-[24px] tabbar grid ${
          isTsd ? 'grid-cols-4' : 'grid-cols-5'
        } items-center px-2`}
      >
        {tabSlots.map((slot) =>
          slot === 2 ? (
            <div key={slot} className="flex items-center justify-center">
              <Skeleton width={50} height={50} radius="rounded" />
            </div>
          ) : (
            <div key={slot} className="flex flex-col items-center justify-center gap-1.5">
              <Skeleton width={22} height={22} radius={2} />
              <Skeleton width={36} height={9} radius={1} />
            </div>
          )
        )}
      </div>
    </div>
  );
}

/**
 * Макет электронной накладной клиента по QR-коду, пока страница загружается по мобильной сети.
 */
export function DigitalPassSkeleton() {
  return (
    <div className="min-h-screen bg-fill" aria-busy="true">
      <TopLoadBar active />
      <header className="glass sticky top-0 z-10 border-b border-line safe-top">
        <div className="mx-auto max-w-md h-12 px-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <TarmaqLogo variant="light" compact />
            <Skeleton width={132} height={14} radius={1} />
          </div>
          <Skeleton width={32} height={32} radius="rounded" />
        </div>
      </header>

      <main className="mx-auto max-w-md p-3.5 space-y-3 load-delayed">
        <div className="t-panel px-4 py-3">
          <SmartLoadBar label="Загружаем накладную…" />
        </div>
        <div className="t-panel p-5 flex flex-col items-center gap-3">
          <Skeleton width={156} height={18} radius={1} />
          <Skeleton width={184} height={184} radius={3} />
          <Skeleton width={210} height={13} radius={1} />
        </div>
        <div className="t-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <Skeleton width={112} height={16} radius={1} />
            <Skeleton width={92} height={20} radius={1} />
          </div>
          <div className="divide-y divide-line">
            {['66%', '52%', '74%'].map((w, i) => (
              <div key={i} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton width={w} height={14} radius={1} />
                  <Skeleton width="38%" height={12} radius={1} />
                </div>
                <Skeleton width={76} height={15} radius={1} />
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
