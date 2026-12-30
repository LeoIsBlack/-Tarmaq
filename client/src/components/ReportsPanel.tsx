import { SalesTrend, PaymentChart } from './ReportCharts';
import { SectionSearch } from './SectionSearch';
import { SectionEmptyArt, SectionHero, SectionSummary } from './SectionHero';
import { activeScroll } from '../lib/keyboard';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { ChevronRight } from 'lucide-react';
import type { Order, Product, ReportPeriod, ReportSummary, Settings } from '../types';
import { apiFetch, formatTenge, formatWhen, goodsCount, lowStockLimit, paymentMethodLabel, plural, whenInline, showName } from '../lib/api';
import { formatPhone } from '../lib/auth';
import { useSwipeSheet } from '../hooks/useSwipeSheet';
import { matchesPhone } from '../lib/search';
import {
  FULL_REPORT_SHEETS,
  MONEY_KIND,
  clientsSheetRows,
  moneySheetRows,
  moveMeta,
  movePartner,
  movesSheetRows,
  salesSheetRows,
  saveFullReport,
  saveReportSection,
  suppliersSheetRows,
  turnoverSheetRows,
  withVariant,
  type ClientSaleRow,
  type FullReportPayload,
  type MoneyLogRow,
  type ProductSaleRow,
  type ReportMove,
  type SheetRow,
  type SupplierSupplyRow,
  type TurnoverRow
} from '../lib/reportExcel';
import { FormGroup, KpiCard, LinkRow, MoreRow, ScrollTabs, TarmaqModal, useIsPhone, useListPart } from './ui';
import { InlineListSkeleton, ScreenSkeleton } from './StoreSkeleton';
import { ExcelIcon } from './ExcelIcon';
import { MenuButton } from './Menu';
import { PayIcon, type PayIconMode } from './PayIcon';
import { Select } from './Select';

const PERIODS = [
  { value: 'day', label: 'Сегодня' },
  { value: 'week', label: '7 дней' },
  { value: 'month', label: '30 дней' },
  { value: 'all', label: 'Всё время' },
  { value: 'custom', label: 'Свои даты' }
] as const;
type Period = (typeof PERIODS)[number]['value'];

type ReportTab = 'overview' | 'sales' | 'money' | 'clients' | 'suppliers' | 'turnover' | 'moves';
const REPORTS: { key: ReportTab; label: string }[] = [
  { key: 'overview', label: 'Сводка' },
  { key: 'sales', label: 'Продажи' },
  { key: 'money', label: 'Деньги' },
  { key: 'clients', label: 'Покупатели' },
  { key: 'suppliers', label: 'Поставщики' },
  { key: 'turnover', label: 'Оборот товаров' },
  { key: 'moves', label: 'Движение склада' }
];

type MoneyFilter = 'all' | MoneyLogRow['kind'];
const MONEY_TITLES: Record<MoneyFilter, string> = {
  all: 'Приход и расход',
  sale: 'Оплата продаж',
  repayment: 'Погашение долгов',
  supplier: 'Расходы'
};

const MONEY_METHODS: { key: MoneyLogRow['method']; label: string; mode: PayIconMode }[] = [
  { key: 'cash', label: 'Наличные', mode: 'cash' },
  { key: 'kaspi', label: 'Kaspi', mode: 'kaspi' },
  { key: 'card', label: 'Карта', mode: 'card' },
  { key: 'mixed', label: 'Частичная оплата', mode: 'partial' }
];

const qtyFmt = (n: number) => Number(n || 0).toLocaleString('ru-RU').replace('-', '−');
const signed = (n: number) => (n > 0 ? `+${qtyFmt(n)}` : qtyFmt(n));
const dash = <span className="text-faint">—</span>;
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ruDay = (iso: string) => iso.split('-').reverse().join('.');

/** Все слова запроса есть в строке; телефон ищется и цифрами подряд */
function matches(query: string, hay: string, phone = ''): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = hay.toLowerCase();
  return words.every((w) => text.includes(w)) || (phone !== '' && matchesPhone(phone, query));
}

/** Что сейчас открыто в разделе — ровно это уйдёт в Excel */
type SheetSource = { title: string; rows: () => SheetRow[] };

interface Loaded {
  range: { period: Period; from: string; to: string; loadedAt: number };
  key: string;
  sum: ReportSummary;
  full: FullReportPayload;
}

export function ReportsPanel({
  startPeriod = 'month',
  products,
  orders,
  settings,
  onNotify
}: {
  /** За какое время открыть; обычно за 30 дней */
  startPeriod?: ReportPeriod;
  products: Product[];
  orders: Order[];
  settings: Settings;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}) {
  const isPhone = useIsPhone();
  const [section, setSection] = useState<ReportTab>('overview');
  const [moneyKind, setMoneyKind] = useState<MoneyFilter>('all');
  const [viaTab, setViaTab] = useState(false);
  const inSheet = section !== 'overview' && (isPhone || !viaTab);
  // С плитки «Должны клиенты» раздел открывается сразу с должниками
  const [startFilter, setStartFilter] = useState('');
  const [history, setHistory] = useState<TurnoverRow | null>(null);
  const [period, setPeriod] = useState<Period>(startPeriod);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const key = `${period}|${period === 'custom' ? `${dateFrom}|${dateTo}` : ''}`;

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams({ period });
    if (period === 'custom') {
      if (dateFrom) qs.set('from', dateFrom);
      if (dateTo) qs.set('to', dateTo);
    }
    Promise.all([
      apiFetch<ReportSummary>(`/api/reports/summary?${qs.toString()}`),
      apiFetch<FullReportPayload>(`/api/reports/full?${qs.toString()}`)
    ])
      .then(([sum, full]) => {
        if (cancelled) return;
        setData({ key, sum, full, range: { period, from: dateFrom, to: dateTo, loadedAt: Date.now() } });
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // key уже включает период и даты
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, products, orders, attempt]);

  // Цифры прошлого периода под названием нового показывать нельзя
  const ready = data?.key === key ? data : null;
  const stale = !ready && !failed ? data : null;
  const shown = ready || stale;

  const pickPeriod = (p: Period) => {
    if (p === 'custom' && period !== 'custom') {
      const now = new Date();
      setDateFrom(isoDay(new Date(now.getFullYear(), now.getMonth(), 1)));
      setDateTo(isoDay(now));
    }
    setPeriod(p);
  };

  const periodLabel =
    period === 'custom'
      ? [dateFrom && `с ${ruDay(dateFrom)}`, dateTo && `по ${ruDay(dateTo)}`].filter(Boolean).join(' ') || 'всё время'
      : PERIODS.find((p) => p.value === period)!.label;

  const open = (next: ReportTab, filter = '') => {
    setStartFilter(filter);
    setMoneyKind(filter === 'supplier' ? 'supplier' : 'all');
    setViaTab(false);
    setSection(next);
  };
  const selectTab = (next: ReportTab) => {
    setStartFilter('');
    setMoneyKind('all');
    setViaTab(true);
    setSection(next);
    activeScroll().scrollTo(0, 0);
  };

  const label = section === 'money' ? MONEY_TITLES[moneyKind] : REPORTS.find((r) => r.key === section)!.label;
  const clients = useMemo(() => (shown ? withDebtors(shown.full) : []), [shown]);
  const suppliers = useMemo(() => (shown ? withCreditors(shown.full) : []), [shown]);

  const source = useRef<SheetSource | null>(null);
  const historySource = useRef<SheetSource | null>(null);
  const notReady = () => onNotify('info', 'Отчёт ещё считается', 'Нажмите через пару секунд');
  const saveAll = () => {
    if (!ready) return notReady();
    saveFullReport({ report: ready.sum, full: ready.full, clients, suppliers, products, settings, periodLabel });
    onNotify('success', 'Весь отчёт в Excel', `10 листов, ${periodLabel.toLowerCase()}`);
  };
  const saveSection = () => {
    const current = history ? historySource.current : source.current;
    if (!ready || !current) return notReady();
    const { title, rows } = current;
    const list = rows();
    saveReportSection(title, list, periodLabel);
    onNotify('success', `«${title}» в Excel`, `${qtyFmt(list.length)} ${plural(list.length, 'строка', 'строки', 'строк')}, ${periodLabel.toLowerCase()}`);
  };

  const renderReport = (tab: ReportTab, overlay = false) => (
    <div className="space-y-3">
      {isPhone && tab === 'overview' && shown && (
        <section aria-busy={Boolean(stale)} inert={Boolean(stale)} className={stale ? 'opacity-55' : ''}>
          <SalesHero sum={shown.sum} onOpen={open} />
        </section>
      )}
      <div className="t-toolbar">
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
          <div className="min-w-0 max-w-full max-sm:flex-1">
            {isPhone ? (
              <Select ariaLabel="Период отчёта" title="Период" value={period} options={[...PERIODS]} onChange={pickPeriod} className="w-full" />
            ) : (
              <SegmentedControl label="Период отчёта" size="md" value={period} onChange={(v) => pickPeriod(v as Period)}>
                {PERIODS.map((p) => (
                  <SegmentedControlItem key={p.value} value={p.value} label={p.label} />
                ))}
              </SegmentedControl>
            )}
          </div>
          <div className="sm:order-1 sm:ml-auto">
            {tab !== 'overview' ? (
              <MenuButton
                label="Excel"
                icon={<ExcelIcon className="h-5 w-5" />}
                items={[
                  { label: `Только «${label}»`, hint: 'То, что сейчас в списке', onSelect: saveSection },
                  { label: 'Весь отчёт', hint: `10 листов: ${FULL_REPORT_SHEETS}`, onSelect: saveAll }
                ]}
              />
            ) : (
              <button type="button" disabled={!ready} onClick={saveAll} className="t-btn-secondary" title="Весь отчёт, 10 листов">
                <ExcelIcon className="h-5 w-5" />
                <span className="sm:hidden">Excel</span>
                <span className="hidden sm:inline">Скачать Excel</span>
              </button>
            )}
          </div>
          {period === 'custom' && (
            <div className="flex w-full min-w-0 items-center gap-2 text-[15px] text-muted sm:w-auto">
              <span>с</span>
              <input
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  if (e.target.value && dateTo && e.target.value > dateTo) setDateTo(e.target.value);
                }}
                aria-label="Дата с"
                className="t-input min-w-0 flex-1 !px-2.5 tabular-nums sm:w-[9.5rem] sm:flex-none"
              />
              <span>по</span>
              <input
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  if (e.target.value && dateFrom && e.target.value < dateFrom) setDateFrom(e.target.value);
                }}
                aria-label="Дата по"
                className="t-input min-w-0 flex-1 !px-2.5 tabular-nums sm:w-[9.5rem] sm:flex-none"
              />
            </div>
          )}
        </div>
      </div>

      {!overlay && !isPhone && (
        <div>
          <ScrollTabs>
            <SegmentedControl label="Раздел отчёта" size="md" value={tab} onChange={(v) => selectTab(v as ReportTab)}>
              {REPORTS.map((r) => (
                <SegmentedControlItem key={r.key} value={r.key} label={r.label} />
              ))}
            </SegmentedControl>
          </ScrollTabs>
        </div>
      )}

      {failed && ready && (
        <div className="t-panel px-4 py-3 text-[14px] text-warning" role="status">
          Нет связи с Tarmaq. Последние продажи могли ещё не попасть в отчёт.
        </div>
      )}

      {!shown ? (
        failed ? (
          <div className="t-panel flex flex-col items-center gap-2 px-4 py-14 text-center">
            <div className="text-[16px] font-semibold text-ink">Не удалось загрузить отчёт</div>
            <div className="max-w-md text-[14px] text-muted">
              Нет ответа от складского компьютера. Проверьте подключение к Wi-Fi и повторите попытку.
            </div>
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
              className="t-btn-secondary mt-2"
            >
              Повторить загрузку
            </button>
          </div>
        ) : (
          <ScreenSkeleton label="Считаем отчёт за выбранный период…" />
        )
      ) : (
        <div className="space-y-3">
          {stale && <InlineListSkeleton label="Обновляем отчёт за выбранный период…" rows={1} />}
          <div className={`space-y-3 transition-opacity ${stale ? 'pointer-events-none opacity-55' : ''}`} aria-busy={Boolean(stale)} inert={Boolean(stale)}>
            {tab === 'overview' && (
              <Overview data={shown} clients={clients} suppliers={suppliers} isPhone={isPhone} onOpen={open} />
            )}
            {tab === 'sales' && <SalesReport rows={shown.full.productSales} source={source} />}
            {tab === 'money' && <MoneyReport data={shown.full} source={source} kind={moneyKind} setKind={setMoneyKind} />}
            {tab === 'clients' && <ClientsReport rows={clients} total={shown.sum.totalReceivables} start={startFilter} source={source} />}
            {tab === 'suppliers' && (
              <SuppliersReport rows={suppliers} total={shown.sum.totalSupplierDebt || 0} start={startFilter} source={source} />
            )}
            {tab === 'turnover' && (
              <TurnoverReport rows={shown.full.turnover} source={source} onOpen={setHistory} />
            )}
            {tab === 'moves' && <MovesReport data={shown.full} source={source} />}
          </div>
        </div>
      )}
    </div>
  );
  return (
    <>
      <section inert={inSheet || !!history}>
        {renderReport(inSheet ? 'overview' : section)}
      </section>
      <ReportSheet open={inSheet} title={label} onClose={() => setSection('overview')}>
        {inSheet && renderReport(section, true)}
      </ReportSheet>
      <ReportSheet
        open={!!history}
        nested
        title={history ? withVariant(history.name, history.variant) : ''}
        subtitle={`Движение товара · ${periodLabel}`}
        onClose={() => setHistory(null)}
      >
        {history && shown && (
          <section className="space-y-3">
            <button type="button" className="t-btn-secondary" disabled={!ready} onClick={saveSection}>
              <ExcelIcon className="size-5" />
              Операции товара в Excel
            </button>
            <ProductHistory row={history} data={shown.full} source={historySource} />
          </section>
        )}
      </ReportSheet>
    </>
  );
}

function ReportSheet({ open, title, subtitle, nested, onClose, children }: {
  nested?: boolean;
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const swipe = useSwipeSheet(open, null, onClose, false);
  const { sheetRef } = swipe;
  useLayoutEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    sheetRef.current?.querySelector<HTMLButtonElement>('button[aria-label="Закрыть"]')?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, sheetRef]);
  return (
    <TarmaqModal
      open={open}
      title={title}
      subtitle={subtitle}
      swipe={swipe}
      onClose={swipe.dismiss}
      maxWidthClass={nested ? "report-sheet report-history max-w-4xl" : "report-sheet max-w-6xl"}
      trackChanges={false}
      grouped
    >
      {children}
    </TarmaqModal>
  );
}

/** Покупатели за период и должники, которые в периоде не покупали: долг должен быть виден всегда */
function withDebtors(full: FullReportPayload): ClientSaleRow[] {
  const list = [...full.clientSales];
  const seen = new Set(list.map((c) => c.client_id).filter(Boolean));
  for (const c of full.clientDebts) {
    if (c.debt > 0 && !seen.has(c.id)) {
      list.push({
        client_id: c.id,
        name: c.name,
        phone: c.phone,
        city: c.city,
        orders_count: 0,
        units: 0,
        revenue: 0,
        paid: 0,
        debt_added: 0,
        repaid: 0,
        debt_now: Math.round(c.debt),
        last_at: null
      });
    }
  }
  return list;
}

function withCreditors(full: FullReportPayload): SupplierSupplyRow[] {
  const list = [...full.supplierSupplies];
  const seen = new Set(list.map((s) => s.supplier_id).filter(Boolean));
  for (const s of full.supplierDebts) {
    if (s.debt > 0 && !seen.has(s.id)) {
      list.push({
        supplier_id: s.id,
        name: s.name,
        phone: s.phone,
        city: s.city,
        receipts_count: 0,
        units: 0,
        cost: 0,
        paid_on_receipt: 0,
        paid: 0,
        debt_now: Math.round(s.debt),
        last_at: null
      });
    }
  }
  return list;
}

/* ───── Общие детали разделов ───── */

type SourceRef = { current: SheetSource | null };

/** Раздел сообщает панели, что сейчас в списке: кнопка Excel выгрузит это же */
function useSheet(source: SourceRef, title: string, rows: () => SheetRow[]) {
  useEffect(() => {
    source.current = { title, rows };
  });
}

function SearchField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <SectionSearch
      label={placeholder}
      placeholder={placeholder}
      value={value}
      onChange={next => onChange(next.slice(0, 80))}
      className="sm:max-w-sm"
    />
  );
}

const EmptyRow = ({ colSpan, children }: { colSpan: number; children: ReactNode }) => (
  <tr>
    <td colSpan={colSpan} className="!py-10 text-center text-muted">
      {children}
    </td>
  </tr>
);

const nothing = (query: string, otherwise: string, onReset?: () => void): ReactNode =>
  query.trim() ? (
    <div className="mx-auto max-w-md space-y-2">
      <div className="text-[15px] font-semibold text-ink">По запросу «{query.trim()}» ничего не найдено</div>
      <div className="text-[13px] text-muted">Проверьте написание, очистите поиск или выберите другой период отчёта выше.</div>
      {onReset && (
        <button type="button" onClick={onReset} className="t-btn-secondary mt-1">
          Очистить поиск
        </button>
      )}
    </div>
  ) : (
    <div className="mx-auto max-w-md space-y-1">
      <div className="text-[15px] font-semibold text-ink">{otherwise}</div>
      <div className="text-[13px] text-muted">Выберите более широкий период вверху экрана (например, «30 дней» или «Всё время»).</div>
    </div>
  );

/* ───── Сводка ───── */

function SalesHero({ sum, onOpen }: { sum: ReportSummary; onOpen: (tab: ReportTab) => void }) {
  return (
    <SectionHero
      main={{ label: 'Продажи', value: sum.ordersCount, onClick: () => onOpen('sales') }}
      caption={plural(sum.ordersCount, 'накладная', 'накладные', 'накладных')}
      illustration={{ src: '/brand/reports.webp', width: 720, height: 480 }}
      stackMetrics
      metrics={[
        { label: 'Оборот', value: formatTenge(sum.totalRevenue), onClick: () => onOpen('sales') },
        { label: 'Оплачено', value: formatTenge(sum.totalPaid), hint: 'Оплата по накладным этого периода', onClick: () => onOpen('money') }
      ]}
    />
  );
}

function Overview({
  data,
  clients,
  suppliers,
  isPhone,
  onOpen
}: {
  data: Loaded;
  clients: ClientSaleRow[];
  suppliers: SupplierSupplyRow[];
  isPhone: boolean;
  onOpen: (tab: ReportTab, filter?: string) => void;
}) {
  const { sum, full } = data;
  const profit = sum.grossProfit || 0;
  const net = full.money.salesIn + full.money.repaymentsIn - full.money.supplierOut;
  const moved = full.turnover.filter((t) => t.moves_count > 0).length;
  const low = useListPart(sum.lowStockProducts, 'low');

  return (
    <>
      <SectionSummary>
        {!isPhone && <SalesHero sum={sum} onOpen={onOpen} />}
        <section className="kpi-strip grid-cols-2">
          <KpiCard
            label="Прибыль (оценка)"
            value={sum.profitSalesCovered ? formatTenge(profit) : '—'}
            hint={
              sum.profitSalesCovered && sum.totalRevenue > 0
                ? sum.profitSalesCovered < sum.totalRevenue
                  ? `Учтено ${qtyFmt(Math.round(100 * sum.profitSalesCovered / sum.totalRevenue))}% оборота`
                  : `Маржа ${qtyFmt(Math.round((profit / sum.profitSalesCovered) * 100))}%`
                : sum.ordersCount ? 'Нет закупочных цен' : 'Нет продаж'
            }
            tone={profit > 0 ? 'success' : 'default'}
            onClick={() => onOpen('sales')}
          />
          <KpiCard label="Продано в долг" value={formatTenge(sum.totalOrderDebt)} hint="За выбранный период" onClick={() => onOpen('clients', 'credit')} />
          <KpiCard
            label="Должны клиенты"
            value={formatTenge(sum.totalReceivables)}
            hint="Сейчас, все клиенты"
            onClick={() => onOpen('clients', 'debt')}
          />
          <KpiCard
            label="Долг поставщикам"
            value={formatTenge(sum.totalSupplierDebt || 0)}
            hint="Сейчас, все поставщики"
            tone={(sum.totalSupplierDebt || 0) > 0 ? 'warning' : 'default'}
            onClick={() => onOpen('suppliers', (sum.totalSupplierDebt || 0) > 0 ? 'debt' : '')}
          />
        </section>
      </SectionSummary>

      <section className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <SalesTrend key={data.key} orders={full.orders} range={data.range} />
        <PaymentChart sum={sum} />
      </section>

      {isPhone && (
        <div>
          <FormGroup title="Подробные отчёты">
            <LinkRow label="Продажи" value={goodsCount(full.productSales.length)} onClick={() => onOpen('sales')} />
            <LinkRow label="Приход минус расход" value={`${net > 0 ? '+' : ''}${formatTenge(net)}`} onClick={() => onOpen('money')} />
            <LinkRow label="Расходы" hint="Оплаты поставщикам" value={formatTenge(-full.money.supplierOut)} onClick={() => onOpen('money', 'supplier')} />
            <LinkRow label="Покупатели" value={qtyFmt(clients.length)} onClick={() => onOpen('clients')} />
            <LinkRow label="Поставщики" value={qtyFmt(suppliers.length)} onClick={() => onOpen('suppliers')} />
            <LinkRow label="Оборот товаров" value={`${qtyFmt(moved)} с движением`} onClick={() => onOpen('turnover')} />
            <LinkRow
              label="Движение склада"
              value={`${qtyFmt(full.stockMoves.length)} ${plural(full.stockMoves.length, 'операция', 'операции', 'операций')}`}
              onClick={() => onOpen('moves')}
            />
          </FormGroup>
        </div>
      )}

      <section className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        <section className="t-panel overflow-hidden">
          <div className="flex items-baseline justify-between gap-3 px-4 pb-2 pt-4 sm:px-5">
            <h2 className="section-title">Товары по выручке</h2>
            {full.productSales.length > sum.topProducts.length && (
              <button type="button" onClick={() => onOpen('sales')} className="-my-3 cursor-pointer py-3 text-[14px] font-medium text-accent hover:underline">
                Все товары
              </button>
            )}
          </div>
          {sum.topProducts.length === 0 ? (
            <div className="px-5 pb-8 pt-4 text-center text-[15px] text-muted">
              <SectionEmptyArt />
              За этот период продаж нет
            </div>
          ) : (
            <table className="t-table">
              <tbody>
                {sum.topProducts.map((tp, i) => (
                  <tr key={tp.product_name}>
                    <td className="w-full max-w-0">
                      <div className="flex gap-2 text-ink">
                        <span className="w-4 shrink-0 tabular-nums text-muted">{i + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2">{showName(tp.product_name)}</span>
                          <small className="block text-xs tabular-nums text-muted sm:hidden">{qtyFmt(Number(tp.total_qty))} шт</small>
                          <svg aria-hidden="true" className="mt-2 block h-1.5 w-full rounded-full bg-fill overflow-hidden">
                            <rect width={`${100 * tp.total_sales / (sum.topProducts[0].total_sales || 1)}%`} height="100%" className="fill-accent" />
                          </svg>
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap text-right text-[13px] tabular-nums text-muted max-sm:hidden">{qtyFmt(Number(tp.total_qty))} шт</td>
                    <td className="whitespace-nowrap text-right font-semibold tabular-nums text-ink">{formatTenge(tp.total_sales)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="t-panel overflow-hidden">
          <header className="space-y-1 px-4 py-4 sm:px-5">
            <h2 className="section-title">Склад сейчас</h2>
            <p className="text-sm text-muted">Остатки по оптовым ценам</p>
            <strong className="block text-xl tabular-nums text-ink">{formatTenge(full.warehouseTotals.wholesaleValue)}</strong>
            <p className="text-sm text-muted">
              {sum.lowStockProducts.length
                ? `Пора докупить ${goodsCount(sum.lowStockProducts.length)}. Остаток на уровне минимума или ниже.`
                : 'Нет товаров с остатком на уровне минимума или ниже.'}
            </p>
          </header>
          {sum.lowStockProducts.length > 0 && (
            <table className="t-table">
              <tbody>
                {low.shown.map((p) => (
                  <tr key={p.id}>
                    <td className="w-full max-w-0">
                      <div className="line-clamp-2 font-medium text-ink">{showName(withVariant(p.name, p.variant))}</div>
                      <div className="mt-0.5 flex items-center gap-2 text-[13px] text-muted">
                        {p.shelf && <span className="t-shelf">{p.shelf}</span>}
                        <span className="tabular-nums">минимум {qtyFmt(lowStockLimit(p))}</span>
                      </div>
                    </td>
                    <td className={`whitespace-nowrap text-right font-semibold tabular-nums ${p.stock <= 0 ? 'text-danger' : 'text-warning'}`}>
                      {p.stock <= 0 ? 'Нет' : `${qtyFmt(p.stock)} ${p.unit}`}
                    </td>
                  </tr>
                ))}
                <MoreRow rest={low.rest} onMore={low.more} colSpan={2} />
              </tbody>
            </table>
          )}
        </section>
      </section>
    </>
  );
}

/* ───── Продажи по товарам ───── */

type SalesFilter = 'all' | 'profit' | 'loss' | 'nocost';

function SalesReport({ rows, source }: { rows: ProductSaleRow[]; source: SourceRef }) {
  const [filter, setFilter] = useState<SalesFilter>('all');
  const [query, setQuery] = useState('');
  const total = useMemo(() => {
    const t = { revenue: 0, covered: 0, profit: 0, loss: 0, nocost: 0 };
    for (const r of rows) {
      t.revenue += r.revenue;
      if (r.unit_cost > 0) {
        t.covered += r.revenue;
        t.profit += r.profit;
        if (r.profit < 0) t.loss += 1;
      } else t.nocost += 1;
    }
    return t;
  }, [rows]);
  const list = useMemo(() => {
    const found = rows.filter(
      (r) =>
        (filter === 'all' || (filter === 'nocost' ? r.unit_cost <= 0 : r.unit_cost > 0 && (filter === 'profit' || r.profit < 0))) &&
        matches(query, `${r.product_name} ${r.sku} ${r.category}`)
    );
    return filter === 'profit' ? found.sort((a, b) => b.profit - a.profit) : filter === 'loss' ? found.sort((a, b) => a.profit - b.profit) : found;
  }, [rows, filter, query]);
  const part = useListPart(list, `${filter}|${query}`);
  useSheet(source, 'Продажи по товарам', () => salesSheetRows(list));
  const pick = (f: SalesFilter) => setFilter(filter === f ? 'all' : f);

  return (
    <>
      <div className="kpi-strip grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Продано на"
          value={formatTenge(total.revenue)}
          hint={goodsCount(rows.length)}
          onClick={() => setFilter('all')}
          selected={filter === 'all'}
        />
        <KpiCard
          label="Прибыль (оценка)"
          value={total.covered > 0 ? formatTenge(total.profit) : '—'}
          hint={total.covered > 0 ? `Маржа ${qtyFmt(Math.round((total.profit / total.covered) * 100))}%` : 'Закупочные цены не заданы'}
          tone={total.profit > 0 ? 'success' : total.profit < 0 ? 'danger' : 'default'}
          onClick={() => pick('profit')}
          selected={filter === 'profit'}
        />
        <KpiCard
          label="Продано в убыток"
          value={qtyFmt(total.loss)}
          hint="Дешевле закупа"
          tone={total.loss > 0 ? 'danger' : 'default'}
          onClick={() => pick('loss')}
          selected={filter === 'loss'}
        />
        <KpiCard
          label="Без закупочной цены"
          value={qtyFmt(total.nocost)}
          hint="Прибыль по ним не считается"
          tone={total.nocost > 0 ? 'warning' : 'default'}
          onClick={() => pick('nocost')}
          selected={filter === 'nocost'}
        />
      </div>

      <div className="t-toolbar">
        <SearchField value={query} onChange={setQuery} placeholder="Товар, артикул, категория" />
      </div>

      <section className="t-panel overflow-hidden">
        <table className="t-table">
          <thead>
            <tr>
              <th className="text-left">Товар</th>
              <th className="text-left max-lg:hidden">Категория</th>
              <th className="text-right max-sm:hidden">Продано</th>
              <th className="text-right max-sm:!pr-4">Выручка</th>
              <th className="text-right max-lg:hidden">Себестоимость</th>
              <th className="text-right max-sm:hidden">Прибыль</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && <EmptyRow colSpan={6}>{nothing(query, filter === 'all' ? 'За этот период продаж не было' : 'Таких товаров нет')}</EmptyRow>}
            {part.shown.map((s, idx) => {
              const tone = s.unit_cost <= 0 ? 'text-muted' : s.profit >= 0 ? 'text-success' : 'text-danger';
              return (
                <tr key={`${s.product_id}-${idx}`}>
                  <td>
                    <div className="line-clamp-2 font-medium text-ink">{showName(s.product_name)}</div>
                    <div className="text-[13px] tabular-nums text-muted">
                      <span className="sm:hidden">
                        {qtyFmt(s.qty)} {s.unit}
                      </span>
                      <span className="max-sm:hidden">{s.sku}</span>
                    </div>
                  </td>
                  <td className="text-[13px] text-muted max-lg:hidden">{s.category || dash}</td>
                  <td className="whitespace-nowrap text-right tabular-nums max-sm:hidden">
                    {qtyFmt(s.qty)} {s.unit}
                  </td>
                  <td className="whitespace-nowrap text-right font-semibold tabular-nums max-sm:!pr-4">
                    {formatTenge(s.revenue)}
                    <div className={`text-[13px] font-medium sm:hidden ${tone}`}>{s.unit_cost > 0 ? `прибыль ${formatTenge(s.profit)}` : 'нет закупа'}</div>
                  </td>
                  <td className="whitespace-nowrap text-right tabular-nums text-muted max-lg:hidden">{s.unit_cost > 0 ? formatTenge(s.cost) : dash}</td>
                  <td className={`whitespace-nowrap text-right font-semibold tabular-nums max-sm:hidden ${tone}`}>
                    {s.unit_cost > 0 ? formatTenge(s.profit) : <span className="font-normal">нет закупа</span>}
                  </td>
                </tr>
              );
            })}
            <MoreRow rest={part.rest} onMore={part.more} colSpan={6} />
          </tbody>
        </table>
      </section>
    </>
  );
}

/* ───── Деньги ───── */

function MoneyReport({ data, source, kind, setKind }: {
  data: FullReportPayload;
  source: SourceRef;
  kind: MoneyFilter;
  setKind: (kind: MoneyFilter) => void;
}) {
  const { money, moneyLog } = data;
  const list = useMemo(() => (kind === 'all' ? moneyLog : moneyLog.filter((m) => m.kind === kind)), [moneyLog, kind]);
  const part = useListPart(list, kind);
  useSheet(source, MONEY_TITLES[kind], () => moneySheetRows(list));
  const pick = (k: MoneyLogRow['kind']) => setKind(kind === k ? 'all' : k);
  const byMethod = MONEY_METHODS.map((pm) => {
    let inSum = 0;
    let outSum = 0;
    for (const m of list) {
      if (m.method !== pm.key) continue;
      if (m.direction === 'in') inSum += m.amount;
      else outSum += m.amount;
    }
    return { ...pm, inSum, outSum };
  }).filter(pm => kind === 'all' || pm.inSum || pm.outSum);

  return (
    <>
      <div className="kpi-strip grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Итого за период"
          value={formatTenge(money.salesIn + money.repaymentsIn - money.supplierOut)}
          hint="Пришло минус ушло"
          onClick={() => setKind('all')}
          selected={kind === 'all'}
        />
        <KpiCard label="За накладные" value={formatTenge(money.salesIn)} hint="Оплатили при продаже" tone="success" onClick={() => pick('sale')} selected={kind === 'sale'} />
        <KpiCard
          label="Погасили долги"
          value={formatTenge(money.repaymentsIn)}
          hint="Вернули клиенты"
          tone="success"
          onClick={() => pick('repayment')}
          selected={kind === 'repayment'}
        />
        <KpiCard
          label="Расходы"
          value={formatTenge(-money.supplierOut)}
          hint="Оплаты поставщикам"
          tone={money.supplierOut ? 'warning' : 'default'}
          onClick={() => pick('supplier')}
          selected={kind === 'supplier'}
        />
      </div>

      <div className="grid grid-cols-1 items-start gap-3 min-[1440px]:grid-cols-3">
        <section hidden={!byMethod.length} className="t-panel overflow-hidden">
          <table className="t-table">
            <thead>
              <tr>
                <th className="text-left">Способ оплаты</th>
                <th className="text-right">Пришло</th>
                <th className="text-right">Ушло</th>
              </tr>
            </thead>
            <tbody>
              {byMethod.map((pm) => (
                <tr key={pm.key}>
                  <td className="text-ink">
                    <span className="inline-flex items-center gap-2.5">
                      <PayIcon mode={pm.mode} className="h-4 w-4 shrink-0" />
                      {pm.label}
                    </span>
                  </td>
                  <td className={`whitespace-nowrap text-right tabular-nums ${pm.inSum > 0 ? 'font-semibold text-ink' : 'text-muted'}`}>{formatTenge(pm.inSum)}</td>
                  <td className={`whitespace-nowrap text-right tabular-nums ${pm.outSum > 0 ? 'font-semibold text-ink' : 'text-muted'}`}>
                    {pm.outSum > 0 ? formatTenge(-pm.outSum) : dash}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {kind === 'all' && (
            <p className="border-t border-line px-4 py-3 text-sm text-muted sm:px-5">
              Продажи в долг попадут сюда после оплаты.
            </p>
          )}
        </section>

        <section className={`t-panel overflow-hidden min-[1440px]:col-span-2 ${kind === 'all' ? '' : 'max-sm:order-first'}`}>
          <table className="t-table">
            <thead>
              <tr>
                <th className="text-left max-sm:hidden">Когда</th>
                <th className="text-left">{kind === 'supplier' ? 'Поставщик' : kind === 'all' ? 'От кого и кому' : 'Покупатель'}</th>
                <th className="text-left max-md:hidden">Способ</th>
                <th className="text-right">Сумма</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && <EmptyRow colSpan={4}>{kind === 'all' ? 'За этот период денег не приходило и не уходило' : kind === 'supplier' ? 'За этот период оплат поставщикам не было' : 'Таких операций за период нет'}</EmptyRow>}
              {part.shown.map((m, i) => (
                <tr key={`${m.at}-${i}`}>
                  <td className="whitespace-nowrap text-[13px] tabular-nums text-muted max-sm:hidden">{formatWhen(m.at)}</td>
                  <td>
                    <div className="line-clamp-2 font-medium text-ink">{m.counterparty}</div>
                    <div className="text-[13px] text-muted">
                      {MONEY_KIND[m.kind]}
                      {m.doc && m.doc !== MONEY_KIND[m.kind] ? ` ${m.doc}` : ''}
                    </div>
                    <div className="text-[13px] tabular-nums text-muted sm:hidden">{formatWhen(m.at)}</div>
                  </td>
                  <td className="whitespace-nowrap text-[14px] text-ink max-md:hidden">
                    <span className="inline-flex items-center gap-2">
                      <PayIcon mode={MONEY_METHODS.find((x) => x.key === m.method)?.mode || 'cash'} className="h-4 w-4" />
                      {paymentMethodLabel(m.method)}
                    </span>
                  </td>
                  <td className={`whitespace-nowrap text-right font-semibold tabular-nums ${m.direction === 'in' ? 'text-success' : 'text-ink'}`}>
                    {m.direction === 'in' ? `+${formatTenge(m.amount)}` : formatTenge(-m.amount)}
                    <div className="text-[13px] font-normal text-muted md:hidden">{paymentMethodLabel(m.method)}</div>
                  </td>
                </tr>
              ))}
              <MoreRow rest={part.rest} onMore={part.more} colSpan={4} />
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}

/* ───── Покупатели ───── */

type ClientFilter = 'all' | 'bought' | 'credit' | 'repaid' | 'debt';

function ClientsReport({ rows, total, start, source }: { rows: ClientSaleRow[]; total: number; start: string; source: SourceRef }) {
  const [filter, setFilter] = useState<ClientFilter>((start as ClientFilter) || 'all');
  const [query, setQuery] = useState('');
  const sums = useMemo(() => {
    const t = { revenue: 0, credit: 0, repaid: 0, buyers: 0, debtors: 0 };
    for (const c of rows) {
      t.revenue += c.revenue;
      t.credit += c.debt_added;
      t.repaid += c.repaid;
      if (c.revenue > 0) t.buyers += 1;
      if (c.debt_now > 0) t.debtors += 1;
    }
    return t;
  }, [rows]);
  const list = useMemo(() => {
    const field = { bought: 'revenue', credit: 'debt_added', repaid: 'repaid', debt: 'debt_now' } as const;
    const by = filter === 'all' ? null : field[filter];
    const found = rows.filter((c) => (!by || c[by] > 0) && matches(query, `${c.name} ${c.city} ${c.phone}`, c.phone));
    return by ? found.sort((a, b) => b[by] - a[by]) : found;
  }, [rows, filter, query]);
  const part = useListPart(list, `${filter}|${query}`);
  useSheet(source, 'Покупатели', () => clientsSheetRows(list));
  const pick = (f: ClientFilter) => setFilter(filter === f ? 'all' : f);

  return (
    <>
      <div className="kpi-strip grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Купили на"
          value={formatTenge(sums.revenue)}
          hint={`${qtyFmt(sums.buyers)} ${plural(sums.buyers, 'покупатель', 'покупателя', 'покупателей')}`}
          onClick={() => pick('bought')}
          selected={filter === 'bought'}
        />
        <KpiCard label="Взяли в долг" value={formatTenge(sums.credit)} hint="За период" onClick={() => pick('credit')} selected={filter === 'credit'} />
        <KpiCard label="Погасили" value={formatTenge(sums.repaid)} hint="За период" tone="success" onClick={() => pick('repaid')} selected={filter === 'repaid'} />
        <KpiCard
          label="Должны сейчас"
          value={formatTenge(total)}
          hint={`${qtyFmt(sums.debtors)} ${plural(sums.debtors, 'должник', 'должника', 'должников')}`}
          tone={total > 0 ? 'danger' : 'default'}
          onClick={() => pick('debt')}
          selected={filter === 'debt'}
        />
      </div>

      <div className="t-toolbar">
        <SearchField value={query} onChange={setQuery} placeholder="Имя, телефон, город" />
      </div>

      <section className="t-panel overflow-hidden">
        <table className="t-table">
          <thead>
            <tr>
              <th className="text-left">Покупатель</th>
              <th className="text-right">Купил на</th>
              <th className="text-right max-lg:hidden">Оплатил сразу</th>
              <th className="text-right max-lg:hidden">Взял в долг</th>
              <th className="text-right max-md:hidden">Погасил</th>
              <th className="text-right">Долг сейчас</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && <EmptyRow colSpan={6}>{nothing(query, filter === 'all' ? 'За этот период никто не покупал, должников нет' : 'Таких покупателей нет')}</EmptyRow>}
            {part.shown.map((c, i) => (
              <tr key={c.client_id ?? `n-${c.name}-${i}`}>
                <td>
                  <div className="line-clamp-2 font-medium text-ink">{c.name}</div>
                  <div className="text-[13px] tabular-nums text-muted">
                    {c.orders_count > 0
                      ? `${qtyFmt(c.orders_count)} ${plural(c.orders_count, 'накладная', 'накладные', 'накладных')}, ${qtyFmt(c.units)} шт`
                      : c.repaid > 0
                      ? 'только гасил долг'
                      : 'в этот период не покупал'}
                  </div>
                  {c.phone && <div className="whitespace-nowrap text-[13px] tabular-nums text-muted max-sm:hidden">{formatPhone(c.phone)}</div>}
                </td>
                <td className="whitespace-nowrap text-right font-semibold tabular-nums">{c.revenue > 0 ? formatTenge(c.revenue) : dash}</td>
                <td className="whitespace-nowrap text-right tabular-nums max-lg:hidden">{c.paid > 0 ? formatTenge(c.paid) : dash}</td>
                <td className="whitespace-nowrap text-right tabular-nums max-lg:hidden">{c.debt_added > 0 ? formatTenge(c.debt_added) : dash}</td>
                <td className="whitespace-nowrap text-right tabular-nums max-md:hidden">
                  {c.repaid > 0 ? <span className="text-success">{formatTenge(c.repaid)}</span> : dash}
                </td>
                <td className={`whitespace-nowrap text-right tabular-nums ${c.debt_now > 0 ? 'font-semibold text-danger' : ''}`}>
                  {c.debt_now > 0 ? formatTenge(c.debt_now) : dash}
                </td>
              </tr>
            ))}
            <MoreRow rest={part.rest} onMore={part.more} colSpan={6} />
          </tbody>
        </table>
      </section>
    </>
  );
}

/* ───── Поставщики ───── */

type SupplierFilter = 'all' | 'brought' | 'paid' | 'debt';

function SuppliersReport({ rows, total, start, source }: { rows: SupplierSupplyRow[]; total: number; start: string; source: SourceRef }) {
  const [filter, setFilter] = useState<SupplierFilter>((start as SupplierFilter) || 'all');
  const [query, setQuery] = useState('');
  const sums = useMemo(() => {
    const t = { cost: 0, paid: 0, receipts: 0 };
    for (const s of rows) {
      t.cost += s.cost;
      t.paid += s.paid;
      t.receipts += s.receipts_count;
    }
    return t;
  }, [rows]);
  const list = useMemo(() => {
    const field = { brought: 'cost', paid: 'paid', debt: 'debt_now' } as const;
    const by = filter === 'all' ? null : field[filter];
    const found = rows.filter((s) => (!by || s[by] > 0) && matches(query, `${s.name} ${s.city} ${s.phone}`, s.phone));
    return by ? found.sort((a, b) => b[by] - a[by]) : found;
  }, [rows, filter, query]);
  const part = useListPart(list, `${filter}|${query}`);
  useSheet(source, 'Поставщики', () => suppliersSheetRows(list));
  const pick = (f: SupplierFilter) => setFilter(filter === f ? 'all' : f);

  return (
    <>
      <div className="kpi-strip grid-cols-2 sm:grid-cols-3">
        <KpiCard
          label="Привезли на"
          value={formatTenge(sums.cost)}
          hint={`${qtyFmt(sums.receipts)} ${plural(sums.receipts, 'приёмка', 'приёмки', 'приёмок')}`}
          onClick={() => pick('brought')}
          selected={filter === 'brought'}
        />
        <KpiCard label="Заплатили" value={formatTenge(sums.paid)} hint="За период" onClick={() => pick('paid')} selected={filter === 'paid'} />
        <KpiCard
          label="Мы должны сейчас"
          value={formatTenge(total)}
          hint="Всем поставщикам"
          tone={total > 0 ? 'warning' : 'default'}
          onClick={() => pick('debt')}
          selected={filter === 'debt'}
          className="max-sm:col-span-2"
        />
      </div>

      <div className="t-toolbar">
        <SearchField value={query} onChange={setQuery} placeholder="Поставщик, телефон, город" />
      </div>

      <section className="t-panel overflow-hidden">
        <table className="t-table">
          <thead>
            <tr>
              <th className="text-left">Поставщик</th>
              <th className="text-right">Привёз на</th>
              <th className="text-right max-md:hidden">Заплатили</th>
              <th className="text-right">Мы должны</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && <EmptyRow colSpan={4}>{nothing(query, filter === 'all' ? 'За этот период приёмок и оплат не было' : 'Таких поставщиков нет')}</EmptyRow>}
            {part.shown.map((s, i) => (
              <tr key={s.supplier_id ?? `n-${s.name}-${i}`}>
                <td>
                  <div className="line-clamp-2 font-medium text-ink">{s.name}</div>
                  <div className="text-[13px] tabular-nums text-muted">
                    {s.receipts_count > 0
                      ? `${qtyFmt(s.receipts_count)} ${plural(s.receipts_count, 'приёмка', 'приёмки', 'приёмок')}, ${qtyFmt(s.units)} шт`
                      : 'в этот период не привозил'}
                  </div>
                  {s.phone && <div className="whitespace-nowrap text-[13px] tabular-nums text-muted max-sm:hidden">{formatPhone(s.phone)}</div>}
                </td>
                <td className="whitespace-nowrap text-right font-semibold tabular-nums">{s.cost > 0 ? formatTenge(s.cost) : dash}</td>
                <td className="whitespace-nowrap text-right tabular-nums max-md:hidden">{s.paid > 0 ? formatTenge(s.paid) : dash}</td>
                <td className={`whitespace-nowrap text-right tabular-nums ${s.debt_now > 0 ? 'font-semibold text-danger' : ''}`}>
                  {s.debt_now > 0 ? formatTenge(s.debt_now) : dash}
                </td>
              </tr>
            ))}
            <MoreRow rest={part.rest} onMore={part.more} colSpan={4} />
          </tbody>
        </table>
      </section>
    </>
  );
}

/* ───── Оборот товаров: было, пришло, ушло, осталось ───── */

type TurnoverFilter = 'all' | 'moved' | 'in' | 'sold' | 'written' | 'still';
const TURNOVER_FILTERS: { value: TurnoverFilter; label: string; hint?: string }[] = [
  { value: 'all', label: 'Все товары' },
  { value: 'moved', label: 'С движением', hint: 'Что-то пришло или ушло' },
  { value: 'in', label: 'Пришло' },
  { value: 'sold', label: 'Выдано', hint: 'Ушло клиентам со склада' },
  { value: 'written', label: 'Списано' },
  { value: 'still', label: 'Лежит', hint: 'Есть на складе, но за период не выдавался' }
];

const turnoverPasses = (t: TurnoverRow, f: TurnoverFilter) =>
  f === 'all' ||
  (f === 'moved' && t.moves_count > 0) ||
  (f === 'in' && t.received + t.initial > 0) ||
  (f === 'sold' && t.issued > 0) ||
  (f === 'written' && t.written_off > 0) ||
  (f === 'still' && t.closing > 0 && t.issued === 0);

function TurnoverReport({
  rows,
  source,
  onOpen
}: {
  rows: TurnoverRow[];
  source: SourceRef;
  onOpen: (row: TurnoverRow) => void;
}) {
  const [filter, setFilter] = useState<TurnoverFilter>('all');
  const [query, setQuery] = useState('');
  const total = useMemo(() => {
    const t = { in: 0, sold: 0, written: 0, cost: 0 };
    for (const r of rows) {
      t.in += r.received + r.initial;
      t.sold += r.issued;
      t.written += r.written_off;
      t.cost += r.closing_cost;
    }
    return t;
  }, [rows]);
  const list = useMemo(
    () => rows.filter((t) => turnoverPasses(t, filter) && matches(query, `${t.name} ${t.variant} ${t.sku} ${t.category} ${t.shelf}`)),
    [rows, filter, query]
  );
  const part = useListPart(list, `${filter}|${query}`);
  useSheet(source, 'Оборот товаров', () => turnoverSheetRows(list));
  const pick = (f: TurnoverFilter) => setFilter(filter === f ? 'all' : f);

  return (
    <>
      <div className="kpi-strip grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Пришло" value={signed(total.in)} hint="Штук за период" tone={total.in ? 'success' : 'default'} onClick={() => pick('in')} selected={filter === 'in'} />
        <KpiCard label="Выдано" value={signed(-total.sold)} hint="Штук за период" onClick={() => pick('sold')} selected={filter === 'sold'} />
        <KpiCard
          label="Списано"
          value={signed(-total.written)}
          hint="Штук за период"
          tone={total.written ? 'danger' : 'default'}
          onClick={() => pick('written')}
          selected={filter === 'written'}
        />
        <KpiCard label="На складе" value={formatTenge(total.cost)} hint="По закупочным ценам" onClick={() => setFilter('all')} />
      </div>

      <div className="t-toolbar">
        <SearchField value={query} onChange={setQuery} placeholder="Товар, артикул, полка" />
        <Select ariaLabel="Какие товары показать" title="Какие товары" value={filter} options={TURNOVER_FILTERS} onChange={setFilter} className="w-[140px] sm:w-[190px]" />
      </div>

      <section className="t-panel overflow-hidden">
        <table className="t-table">
          <thead>
            <tr>
              <th className="text-left">Товар</th>
              <th className="text-right max-sm:hidden">Было</th>
              <th className="text-right max-sm:hidden">Пришло</th>
              <th className="text-right max-sm:hidden">Выдано</th>
              <th className="text-right max-lg:hidden">Списано</th>
              <th className="text-right max-lg:hidden">Пересчёт</th>
              <th className="text-right max-sm:!pr-4">Стало</th>
              <th className="text-right max-xl:hidden">По закупу</th>
              <th className="w-8 max-sm:hidden" aria-label="История товара" />
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && <EmptyRow colSpan={9}>{nothing(query, filter === 'all' ? 'Товаров с остатком или движением нет' : 'Таких товаров нет')}</EmptyRow>}
            {part.shown.map((t) => {
              const inQty = t.received + t.initial + Math.max(0, t.adjusted);
              const outQty = t.issued + t.written_off + Math.max(0, -t.adjusted);
              const canOpen = t.moves_count > 0;
              return (
                <tr
                  key={t.product_id}
                  onClick={canOpen ? () => onOpen(t) : undefined}
                  className={canOpen ? 'cursor-pointer hover:bg-fill' : ''}
                  title={canOpen ? 'Показать историю товара' : undefined}
                >
                  <td>
                    <div className="line-clamp-2 font-medium text-ink">{withVariant(t.name, t.variant)}</div>
                    <div className="mt-0.5 flex items-center gap-2 text-[13px] tabular-nums text-muted">
                      {t.shelf && <span className="t-shelf">{t.shelf}</span>}
                      <span className="sm:hidden">было {qtyFmt(t.opening)}</span>
                      <span className="max-sm:hidden">{t.sku}</span>
                    </div>
                  </td>
                  <td className="whitespace-nowrap text-right tabular-nums text-muted max-sm:hidden">{qtyFmt(t.opening)}</td>
                  <td className="whitespace-nowrap text-right tabular-nums text-success max-sm:hidden">{t.received + t.initial ? signed(t.received + t.initial) : dash}</td>
                  <td className="whitespace-nowrap text-right tabular-nums max-sm:hidden">{t.issued ? qtyFmt(t.issued) : dash}</td>
                  <td className="whitespace-nowrap text-right tabular-nums text-danger max-lg:hidden">{t.written_off ? qtyFmt(t.written_off) : dash}</td>
                  <td className="whitespace-nowrap text-right tabular-nums max-lg:hidden">{t.adjusted ? signed(t.adjusted) : dash}</td>
                  <td className={`whitespace-nowrap text-right font-semibold tabular-nums max-sm:!pr-4 ${t.closing <= 0 ? 'text-danger' : 'text-ink'}`}>
                    {qtyFmt(t.closing)} <span className="text-[13px] font-normal text-muted">{t.unit}</span>
                    {(inQty > 0 || outQty > 0) && (
                      <div className="text-[13px] font-medium sm:hidden">
                        {inQty > 0 && <span className="text-success">+{qtyFmt(inQty)}</span>}
                        {outQty > 0 && <span className="ml-1.5 text-muted">−{qtyFmt(outQty)}</span>}
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap text-right tabular-nums text-muted max-xl:hidden">
                    {t.purchase_price > 0 ? formatTenge(t.closing_cost) : 'нет закупа'}
                  </td>
                  <td className="!pl-0 max-sm:hidden">
                    {canOpen && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpen(t);
                        }}
                        className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-[10px] px-2.5 text-[13px] font-medium text-muted hover:bg-fill hover:text-ink"
                        aria-label={`История товара ${withVariant(t.name, t.variant)}`}
                      >
                        <span className="max-xl:hidden">История</span>
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            <MoreRow rest={part.rest} onMore={part.more} colSpan={9} />
          </tbody>
        </table>
      </section>
    </>
  );
}

/** История товара: сколько было, что происходило, сколько стало */
function ProductHistory({ row, data, source }: { row: TurnoverRow; data: FullReportPayload; source: SourceRef }) {
  // Пришли новые продажи, пока панель открыта, — цифры берём свежие
  const t = data.turnover.find((r) => r.product_id === row.product_id) || row;
  const list = useMemo(() => data.stockMoves.filter((m) => m.product_id === row.product_id), [data, row.product_id]);
  const inQty = t.received + t.initial + Math.max(0, t.adjusted);
  const outQty = t.issued + t.written_off + Math.max(0, -t.adjusted);
  useSheet(source, `Движение, ${withVariant(t.name, t.variant)}`, () => movesSheetRows(list));
  return (
    <>
      <div className="kpi-strip grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Было" value={`${qtyFmt(t.opening)} ${t.unit}`} hint="На начало периода" />
        <KpiCard label="Пришло" value={signed(inQty)} hint="Приёмки, ввод, излишки" tone={inQty ? 'success' : 'default'} />
        <KpiCard label="Ушло" value={signed(-outQty)} hint="Выдачи, списания, недостачи" />
        <KpiCard label="Стало" value={`${qtyFmt(t.closing)} ${t.unit}`} hint="На конец периода" tone={t.closing <= 0 ? 'danger' : 'default'} />
      </div>
      <MovesTable list={list} partKey={String(row.product_id)} empty="За этот период операций с товаром не было" oneProduct />
    </>
  );
}

/* ───── Движение склада: каждая операция ───── */

const MOVE_FILTERS: { value: string; label: string }[] = [
  { value: 'all', label: 'Все операции' },
  { value: 'receipt', label: 'Приёмки' },
  { value: 'issue', label: 'Выдачи' },
  { value: 'writeoff', label: 'Списания' },
  { value: 'adjust', label: 'Пересчёт' },
  { value: 'initial', label: 'Ввод остатков' }
];

function MovesReport({ data, source }: { data: FullReportPayload; source: SourceRef }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const list = useMemo(
    () =>
      data.stockMoves.filter(
        (m) =>
          (filter === 'all' || m.type === filter) &&
          matches(query, `${m.product_name} ${m.variant || ''} ${m.sku} ${m.ref_number} ${m.note} ${m.user_name} ${moveMeta(m).label} ${movePartner(m)}`)
      ),
    [data, filter, query]
  );
  useSheet(source, 'Движение склада', () => movesSheetRows(list));
  return (
    <>
      <div className="t-toolbar">
        <SearchField value={query} onChange={setQuery} placeholder="Товар, клиент, документ" />
        <Select ariaLabel="Какие операции показать" title="Какие операции" value={filter} options={MOVE_FILTERS} onChange={setFilter} className="w-[150px] sm:w-[190px]" />
      </div>
      <MovesTable
        list={list}
        partKey={`${filter}|${query}`}
        empty={nothing(query, filter === 'all' ? 'За этот период операций не было' : 'Таких операций за период нет')}
      />
      {data.movesTruncated && (
        <div className="px-4 text-[13px] text-muted">В отчёте последние 50 000 операций. Чтобы увидеть более старые, выберите свои даты.</div>
      )}
    </>
  );
}

function MovesTable({ list, partKey, empty, oneProduct = false }: { list: ReportMove[]; partKey: string; empty: ReactNode; oneProduct?: boolean }) {
  const part = useListPart(list, partKey);
  const cols = oneProduct ? 4 : 5;
  return (
    <section className="t-panel overflow-hidden">
      <table className="t-table">
        <thead>
          <tr>
            <th className="text-left max-sm:hidden">Когда</th>
            {!oneProduct && <th className="text-left">Товар</th>}
            <th className={`text-left ${oneProduct ? '' : 'max-sm:hidden'}`}>Операция</th>
            <th className="text-right max-sm:!pr-4">Количество</th>
            <th className="text-right max-sm:hidden">Стало</th>
          </tr>
        </thead>
        <tbody>
          {list.length === 0 && <EmptyRow colSpan={cols}>{empty}</EmptyRow>}
          {part.shown.map((m) => {
            const meta = moveMeta(m);
            const partner = movePartner(m);
            const operation = (
              <>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`t-badge ${meta.badge}`}>{meta.label}</span>
                  {m.ref_number && <span className="text-[13px] font-semibold tabular-nums text-ink">{m.ref_number}</span>}
                </div>
                {partner && <div className="mt-0.5 line-clamp-2 text-[13px] text-ink">{partner}</div>}
                {m.user_name && <div className="text-[13px] text-muted max-sm:hidden">{m.user_name}</div>}
              </>
            );
            return (
              <tr key={m.id}>
                <td className="whitespace-nowrap text-[13px] tabular-nums text-muted max-sm:hidden">{formatWhen(m.created_at)}</td>
                {!oneProduct && (
                  <td>
                    <div className="line-clamp-2 font-medium text-ink">{withVariant(m.product_name, m.variant)}</div>
                    <div className="mt-1 sm:hidden">{operation}</div>
                    <div className="text-[13px] tabular-nums text-muted sm:hidden">{[m.user_name, whenInline(m.created_at)].filter(Boolean).join(', ')}</div>
                  </td>
                )}
                <td className={oneProduct ? '' : 'max-sm:hidden'}>
                  {operation}
                  {oneProduct && (
                    <div className="text-[13px] tabular-nums text-muted sm:hidden">{[m.user_name, whenInline(m.created_at)].filter(Boolean).join(', ')}</div>
                  )}
                </td>
                <td className={`whitespace-nowrap text-right font-semibold tabular-nums max-sm:!pr-4 ${m.qty > 0 ? 'text-success' : 'text-ink'}`}>
                  {signed(m.qty)} <span className="text-[13px] font-normal text-muted">{m.unit}</span>
                  <div className="text-[13px] font-normal text-muted sm:hidden">стало {qtyFmt(m.stock_after)}</div>
                </td>
                <td className="whitespace-nowrap text-right tabular-nums text-muted max-sm:hidden">
                  {qtyFmt(m.stock_after)} {m.unit}
                </td>
              </tr>
            );
          })}
          <MoreRow rest={part.rest} onMore={part.more} colSpan={cols} />
        </tbody>
      </table>
    </section>
  );
}
