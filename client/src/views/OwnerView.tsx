import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Download, SlidersHorizontal } from 'lucide-react';
import type {
  NetworkUrl,
  Order,
  OrderItem,
  Product,
  Receipt,
  ReportSummary,
  Settings,
  StockMove
} from '../types';
import {
  apiFetch,
  formatDateTime,
  formatTenge,
  lowStockLimit,
  orderStatusMeta,
  paymentMethodLabel,
  publicOrigin
} from '../lib/api';
import { QrCodeImg } from '../components/QrCodeImg';
import { KpiCard } from '../components/ui';
import { PayIcon, type PayIconMode } from '../components/PayIcon';
import { ExcelIcon } from '../components/ExcelIcon';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';

interface OwnerViewProps {
  products: Product[];
  orders: Order[];
  settings: Settings;
  networkUrls: NetworkUrl[];
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const PERIODS = [
  { key: 'day', label: 'Сегодня' },
  { key: 'week', label: '7 дней' },
  { key: 'month', label: '30 дней' },
  { key: 'all', label: 'Всё время' }
] as const;

type Period = (typeof PERIODS)[number]['key'];
type ReportTab = 'overview' | 'sales' | 'moves' | 'debts';

interface FullReportPayload {
  period: string;
  productSales: {
    product_id: number | null;
    product_name: string;
    sku: string;
    category: string;
    unit: string;
    qty: number;
    revenue: number;
    cost: number;
    profit: number;
    unit_cost: number;
  }[];
  orders: Order[];
  receipts: Receipt[];
  stockMoves: (StockMove & { product_name: string; sku: string; unit: string })[];
  clientDebts: {
    id: number;
    name: string;
    phone: string;
    city: string;
    price_tier: string;
    debt: number;
    orders_count: number;
    total_bought: number;
  }[];
  supplierDebts: {
    id: number;
    name: string;
    bin: string;
    phone: string;
    city: string;
    debt: number;
    receipts_count: number;
    total_supplied: number;
  }[];
  warehouseTotals: {
    productsCount: number;
    totalUnits: number;
    costValue: number;
    wholesaleValue: number;
    lowStockCount: number;
    outOfStockCount: number;
  };
}

const MOVE_LABELS: Record<StockMove['type'], { label: string; badge: string }> = {
  receipt: { label: 'Приёмка', badge: 'badge-success' },
  issue: { label: 'Выдача клиенту', badge: 'badge-info' },
  adjust: { label: 'Корректировка', badge: 'badge-warning' },
  writeoff: { label: 'Списание', badge: 'badge-danger' },
  initial: { label: 'Нач. остаток', badge: 'badge-neutral' }
};

export function OwnerView({ products, orders, settings, networkUrls, onRefreshAll, onNotify }: OwnerViewProps) {
  const [tab, setTab] = useState<'reports' | 'settings'>('reports');
  const [reportTab, setReportTab] = useState<ReportTab>('overview');
  const [period, setPeriod] = useState<Period>('month');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [moveFilter, setMoveFilter] = useState<string>('all');

  const [report, setReport] = useState<ReportSummary | null>(null);
  const [fullReport, setFullReport] = useState<FullReportPayload | null>(null);
  const [reportError, setReportError] = useState(false);

  const [settingsForm, setSettingsForm] = useState<Settings>(settings);
  const [savingSettings, setSavingSettings] = useState(false);
  const [designerOpen, setDesignerOpen] = useState(false);

  useEffect(() => {
    setSettingsForm(settings);
  }, [settings]);

  useEffect(() => {
    if (tab !== 'reports') return;
    let cancelled = false;
    const qs = new URLSearchParams({ period });
    if (dateFrom) qs.set('from', dateFrom);
    if (dateTo) qs.set('to', dateTo);

    Promise.all([
      apiFetch<ReportSummary>(`/api/reports/summary?${qs.toString()}`),
      apiFetch<FullReportPayload>(`/api/reports/full?${qs.toString()}`)
    ])
      .then(([sum, full]) => {
        if (cancelled) return;
        setReport(sum);
        setFullReport(full);
        setReportError(false);
      })
      .catch(() => {
        if (!cancelled) setReportError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, period, dateFrom, dateTo, products, orders]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settingsForm)
      });
      await onRefreshAll();
      onNotify('success', 'Реквизиты сохранены');
    } catch (err) {
      onNotify('error', 'Не удалось сохранить', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingSettings(false);
    }
  };

  const filteredMoves = useMemo(() => {
    const list = fullReport?.stockMoves || [];
    if (moveFilter === 'all') return list;
    return list.filter((m) => m.type === moveFilter);
  }, [fullReport, moveFilter]);

  const downloadFullExcelReport = () => {
    if (!report || !fullReport) return;
    const wb = XLSX.utils.book_new();
    const periodLabel = dateFrom || dateTo
      ? `${dateFrom || 'начало'} — ${dateTo || 'сегодня'}`
      : PERIODS.find((p) => p.key === period)?.label || period;

    // 1. Сводка
    const summarySheet = XLSX.utils.json_to_sheet([
      { Показатель: 'Период отчёта', Значение: periodLabel },
      { Показатель: 'Компания', Значение: settings.company_name },
      { Показатель: 'Количество накладных', Значение: report.ordersCount },
      { Показатель: 'Оборот (выручка), ₸', Значение: report.totalRevenue },
      { Показатель: 'Получено деньгами, ₸', Значение: report.totalPaid },
      { Показатель: 'Наличные, ₸', Значение: report.paymentBreakdown.cash },
      { Показатель: 'Kaspi, ₸', Значение: report.paymentBreakdown.kaspi },
      { Показатель: 'Карта, ₸', Значение: report.paymentBreakdown.card },
      { Показатель: 'Частичная оплата, ₸', Значение: report.paymentBreakdown.mixed },
      { Показатель: 'Отпущено в долг за период, ₸', Значение: report.totalOrderDebt },
      { Показатель: 'Валовая прибыль (оценка), ₸', Значение: report.grossProfit || 0 },
      { Показатель: 'Общий долг клиентов сейчас, ₸', Значение: report.totalReceivables },
      { Показатель: 'Наш долг поставщикам сейчас, ₸', Значение: report.totalSupplierDebt || 0 },
      { Показатель: 'Склад по закупочной цене, ₸', Значение: fullReport.warehouseTotals.costValue },
      { Показатель: 'Склад по оптовой цене, ₸', Значение: fullReport.warehouseTotals.wholesaleValue }
    ]);
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Сводка');

    // 2. Продажи по товарам
    const salesSheet = XLSX.utils.json_to_sheet(
      fullReport.productSales.map((s) => ({
        Товар: s.product_name,
        Артикул: s.sku,
        Категория: s.category,
        'Продано': s.qty,
        'Ед.': s.unit,
        'Выручка, ₸': s.revenue,
        'Себестоимость, ₸': s.cost,
        'Прибыль, ₸': s.profit,
        'Маржа, %': s.revenue > 0 && s.unit_cost > 0 ? Math.round((s.profit / s.revenue) * 1000) / 10 : ''
      }))
    );
    XLSX.utils.book_append_sheet(wb, salesSheet, 'Продажи по товарам');

    // 3. Накладные
    const ordersSheet = XLSX.utils.json_to_sheet(
      fullReport.orders.map((o) => ({
        Номер: o.order_number,
        Дата: formatDateTime(o.created_at),
        Покупатель: o.client_name,
        Продавец: o.seller_name,
        Статус: orderStatusMeta(o.status).label,
        'Способ оплаты': o.payment_method ? paymentMethodLabel(o.payment_method) : 'Не оплачено',
        'Сумма, ₸': o.total_amount,
        'Оплачено, ₸': o.paid_amount,
        'В долг, ₸': o.debt_amount,
        'Выдал склад': o.issued_by || ''
      }))
    );
    XLSX.utils.book_append_sheet(wb, ordersSheet, 'Накладные');

    // 4. Приёмки от поставщиков
    const receiptsSheet = XLSX.utils.json_to_sheet(
      fullReport.receipts.map((r) => ({
        Номер: r.receipt_number,
        Дата: formatDateTime(r.posted_at || r.created_at),
        Поставщик: r.supplier_name || 'Ввод остатков',
        '№ док. поставщика': r.supplier_doc || '',
        Позиций: r.items_count || 0,
        Штук: r.total_qty || 0,
        'Сумма закупа, ₸': r.total_cost,
        'Оплачено, ₸': r.paid_amount,
        'В долг поставщику, ₸': Math.max(0, r.total_cost - r.paid_amount),
        Провёл: r.posted_by || ''
      }))
    );
    XLSX.utils.book_append_sheet(wb, receiptsSheet, 'Приёмки');

    // 5. Движение склада
    const movesSheet = XLSX.utils.json_to_sheet(
      fullReport.stockMoves.map((m) => ({
        Дата: formatDateTime(m.created_at),
        Операция: MOVE_LABELS[m.type]?.label || m.type,
        Документ: m.ref_number || '',
        Товар: m.product_name,
        Артикул: m.sku,
        Изменение: m.qty,
        'Ед.': m.unit,
        'Остаток после': m.stock_after,
        Примечание: m.note || '',
        Сотрудник: m.user_name || ''
      }))
    );
    XLSX.utils.book_append_sheet(wb, movesSheet, 'Движение склада');

    // 6. Долги клиентов и поставщиков
    const debtsRows = [
      ...fullReport.clientDebts
        .filter((c) => c.debt > 0 || c.orders_count > 0)
        .map((c) => ({
          Тип: 'Клиент (должен нам)',
          Контрагент: c.name,
          Город: c.city,
          Телефон: c.phone,
          Документов: c.orders_count,
          'Оборот, ₸': Math.round(c.total_bought),
          'Долг сейчас, ₸': Math.round(c.debt)
        })),
      ...fullReport.supplierDebts
        .filter((s) => s.debt > 0 || s.receipts_count > 0)
        .map((s) => ({
          Тип: 'Поставщик (мы должны)',
          Контрагент: s.name,
          Город: s.city,
          Телефон: s.phone,
          Документов: s.receipts_count,
          'Оборот, ₸': Math.round(s.total_supplied),
          'Долг сейчас, ₸': Math.round(s.debt)
        }))
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(debtsRows), 'Долги');

    // 7. Остатки склада
    const stockSheet = XLSX.utils.json_to_sheet(
      products.map((p) => ({
        Полка: p.shelf || '',
        Артикул: p.sku || '',
        Штрихкод: p.barcode || '',
        Товар: p.variant ? `${p.name} (${p.variant})` : p.name,
        Категория: p.category,
        Остаток: p.stock,
        'Ед.': p.unit,
        'Мин. остаток': lowStockLimit(p),
        'Закуп, ₸': p.purchase_price || 0,
        'Опт, ₸': p.wholesale_price,
        'Сумма в закупе, ₸': Math.max(0, p.stock) * (p.purchase_price || 0),
        'Сумма в опте, ₸': Math.max(0, p.stock) * p.wholesale_price
      }))
    );
    XLSX.utils.book_append_sheet(wb, stockSheet, 'Остатки склада');

    XLSX.writeFile(wb, `Tarmaq — полный отчёт (${new Date().toLocaleDateString('ru-RU')}).xlsx`);
    onNotify('success', 'Отчёт выгружен в Excel', '7 листов: сводка, продажи, накладные, приёмки, движение, долги, склад');
  };

  // Тестовый заказ для конструктора чека из настроек, если своих заказов ещё нет
  const sampleOrderForDesigner: { order: Order; items: OrderItem[] } = useMemo(() => {
    const existing = orders[0];
    if (existing) {
      return {
        order: existing,
        items: [
          {
            id: 1,
            order_id: existing.id,
            product_id: products[0]?.id ?? null,
            product_name: products[0]?.name || 'Чай Пиала Gold 250 г',
            sku: products[0]?.sku || 'BAK-001',
            barcode: products[0]?.barcode || '4870200020018',
            shelf: products[0]?.shelf || 'Б-01',
            unit: products[0]?.unit || 'шт',
            pack_size: products[0]?.pack_size || 20,
            qty: 20,
            picked_qty: 20,
            unit_price: products[0]?.wholesale_price || 1180,
            line_total: (products[0]?.wholesale_price || 1180) * 20
          }
        ]
      };
    }
    return {
      order: {
        id: 0,
        order_number: 'TM-1001',
        qr_token: 'TARMAQ:TM-1001:DEMO',
        offline_id: null,
        client_id: null,
        client_name: 'ИП «Береке Маркет»',
        price_tier: 'wholesale',
        seller_name: 'Менеджер',
        status: 'ready',
        payment_status: 'paid',
        payment_method: 'kaspi',
        total_amount: 23600,
        paid_amount: 23600,
        debt_amount: 0,
        comment: '',
        created_at: new Date().toISOString(),
        processed_at: new Date().toISOString(),
        issued_at: null,
        issued_by: ''
      },
      items: [
        {
          id: 1,
          order_id: 0,
          product_id: null,
          product_name: 'Чай Пиала Gold 250 г',
          sku: 'BAK-001',
          barcode: '4870200020018',
          shelf: 'Б-01',
          unit: 'шт',
          pack_size: 20,
          qty: 20,
          picked_qty: 20,
          unit_price: 1180,
          line_total: 23600
        }
      ]
    };
  }, [orders, products]);

  const phoneUrl = publicOrigin();
  const setField = (key: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setSettingsForm((s) => ({ ...s, [key]: e.target.value }));

  return (
    <div className="space-y-3">
      <div className="t-toolbar">
        <div data-tour="owner-tabs" className="max-w-full overflow-x-auto no-scrollbar">
          <div className="w-max">
            <SegmentedControl
              label="Раздел владельца"
              size="md"
              value={tab}
              onChange={(v) => setTab(v as 'reports' | 'settings')}
            >
              <SegmentedControlItem value="reports" label="Отчёты и аналитика" />
              <SegmentedControlItem value="settings" label="Реквизиты, чек и Wi-Fi" />
            </SegmentedControl>
          </div>
        </div>

        {tab === 'reports' && (
          <div className="flex flex-wrap items-center gap-2">
            <div data-tour="owner-period" className="max-w-full overflow-x-auto no-scrollbar">
              <div className="w-max">
                <SegmentedControl
                  label="Период отчёта"
                  size="md"
                  value={period}
                  onChange={(v) => {
                    setPeriod(v as Period);
                    setDateFrom('');
                    setDateTo('');
                  }}
                >
                  {PERIODS.map((p) => (
                    <SegmentedControlItem key={p.key} value={p.key} label={p.label} />
                  ))}
                </SegmentedControl>
              </div>
            </div>

            <div className="hidden xl:flex items-center gap-1.5">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Дата с"
                className="t-input !h-10 !px-2.5 text-[13px] tabular-nums"
              />
              <span className="text-muted">—</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="Дата по"
                className="t-input !h-10 !px-2.5 text-[13px] tabular-nums"
              />
            </div>

            <button
              type="button"
              disabled={!report || !fullReport}
              onClick={downloadFullExcelReport}
              className="t-btn-primary"
              title="Скачать полный многостраничный отчёт в Excel"
            >
              <ExcelIcon className="h-4 w-4" />
              <Download className="h-4 w-4 sm:hidden" />
              <span className="hidden sm:inline">Скачать Excel</span>
            </button>
          </div>
        )}
      </div>

      {tab === 'reports' && !report && (
        <div className="t-panel py-16 text-center text-[15px] text-muted">
          {reportError ? 'Отчёт недоступен: нет связи с сервером' : 'Считаем отчёт…'}
        </div>
      )}

      {tab === 'reports' && report && fullReport && (
        <div className="space-y-3">
          {/* Сводные KPI */}
          <div className="kpi-strip grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <KpiCard label="Оборот" value={formatTenge(report.totalRevenue)} hint={`Накладных: ${report.ordersCount}`} />
            <KpiCard
              label="Получено деньгами"
              value={formatTenge(report.totalPaid)}
              hint="Наличные, Kaspi, карта"
              progress={report.totalRevenue > 0 ? report.totalPaid / report.totalRevenue : 0}
              tone="success"
            />
            <KpiCard
              label="Прибыль (оценка)"
              value={report.profitSalesCovered ? formatTenge(report.grossProfit || 0) : '—'}
              hint={
                report.profitSalesCovered && report.totalRevenue > 0
                  ? `Маржа ${Math.round(((report.grossProfit || 0) / report.profitSalesCovered) * 100)}%`
                  : 'Укажите закупочные цены'
              }
              tone={(report.grossProfit || 0) > 0 ? 'success' : 'default'}
            />
            <KpiCard label="Отпущено в долг" value={formatTenge(report.totalOrderDebt)} hint="За выбранный период" />
            <KpiCard
              label="Должны клиенты"
              value={formatTenge(report.totalReceivables)}
              hint="Сейчас, по всем клиентам"
              tone={report.totalReceivables > 0 ? 'danger' : 'default'}
            />
            <KpiCard
              label="Долг поставщикам"
              value={formatTenge(report.totalSupplierDebt || 0)}
              hint={`Склад: ${formatTenge(fullReport.warehouseTotals.wholesaleValue)}`}
              tone={(report.totalSupplierDebt || 0) > 0 ? 'warning' : 'default'}
            />
          </div>

          {/* Под-вкладки детальных отчётов */}
          <div className="max-w-full overflow-x-auto no-scrollbar">
            <div className="w-max">
              <SegmentedControl
                label="Детальный раздел отчёта"
                size="md"
                value={reportTab}
                onChange={(v) => setReportTab(v as ReportTab)}
              >
                <SegmentedControlItem value="overview" label="Сводка и оплаты" />
                <SegmentedControlItem
                  value="sales"
                  label={`Продажи по товарам (${fullReport.productSales.length})`}
                />
                <SegmentedControlItem
                  value="moves"
                  label={`Движение склада (${fullReport.stockMoves.length})`}
                />
                <SegmentedControlItem value="debts" label="Поставки и долги" />
              </SegmentedControl>
            </div>
          </div>

          {/* 1. СВОДКА И ОПЛАТЫ */}
          {reportTab === 'overview' && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
                <section className="t-panel overflow-hidden">
                  <div className="px-4 sm:px-5 pt-4 pb-3 flex items-center justify-between">
                    <h2 className="section-title">Как платили</h2>
                    <span className="text-[12px] text-muted">по способам оплаты</span>
                  </div>
                  <table className="t-table">
                    <tbody>
                      {(
                        [
                          { label: 'Наличные', mode: 'cash' as PayIconMode, val: report.paymentBreakdown.cash },
                          { label: 'Kaspi QR / Перевод', mode: 'kaspi' as PayIconMode, val: report.paymentBreakdown.kaspi },
                          { label: 'Банковская карта', mode: 'card' as PayIconMode, val: report.paymentBreakdown.card },
                          { label: 'Частичная оплата', mode: 'partial' as PayIconMode, val: report.paymentBreakdown.mixed },
                          { label: 'В долг', mode: 'debt' as PayIconMode, val: report.paymentBreakdown.debt },
                          { label: 'Ждёт оплаты', mode: 'later' as PayIconMode, val: report.paymentBreakdown.unpaid }
                        ]
                      ).map((row) => (
                        <tr key={row.label}>
                          <td className="text-ink whitespace-nowrap">
                            <div className="inline-flex items-center gap-2.5">
                              <PayIcon mode={row.mode} className="h-4 w-4" />
                              <span>{row.label}</span>
                            </div>
                          </td>
                          <td
                            className={`text-right tabular-nums whitespace-nowrap ${
                              row.val > 0 ? 'font-semibold text-ink' : 'text-muted'
                            }`}
                          >
                            {formatTenge(row.val)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>

                <section className="t-panel overflow-hidden">
                  <div className="px-4 sm:px-5 pt-4 pb-3 flex items-center justify-between">
                    <div>
                      <h2 className="section-title">Лидеры продаж</h2>
                      <div className="text-[13px] text-muted">Топ товаров по выручке за период</div>
                    </div>
                    {fullReport.productSales.length > 8 && (
                      <button
                        type="button"
                        onClick={() => setReportTab('sales')}
                        className="text-[13px] font-semibold text-accent hover:underline cursor-pointer"
                      >
                        Все товары →
                      </button>
                    )}
                  </div>
                  {report.topProducts.length === 0 ? (
                    <div className="px-5 pb-8 pt-4 text-center text-[14px] text-muted">За этот период продаж нет</div>
                  ) : (
                    <table className="t-table">
                      <tbody>
                        {report.topProducts.map((tp, i) => (
                          <tr key={tp.product_name}>
                            <td className="w-full max-w-0 min-w-[140px]">
                              <div className="truncate text-ink" title={tp.product_name}>
                                <span className="text-muted tabular-nums mr-2">{i + 1}</span>
                                {tp.product_name}
                              </div>
                            </td>
                            <td className="text-right tabular-nums text-[13px] text-muted whitespace-nowrap">
                              {Number(tp.total_qty).toLocaleString('ru-RU')} шт
                            </td>
                            <td className="text-right tabular-nums font-semibold text-ink whitespace-nowrap">
                              {formatTenge(tp.total_sales)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              </div>

              {report.lowStockProducts.length > 0 && (
                <section className="t-panel overflow-hidden">
                  <div className="px-4 sm:px-5 pt-4 pb-3">
                    <h2 className="section-title">Пора докупить ({report.lowStockProducts.length})</h2>
                    <div className="text-[13px] text-muted">Товары, где остаток достиг минимального порога</div>
                  </div>
                  <table className="t-table">
                    <tbody>
                      {report.lowStockProducts.map((p) => (
                        <tr key={p.id}>
                          <td className="w-full max-w-0">
                            <div className="truncate font-medium text-ink">{p.name}</div>
                          </td>
                          <td className="text-[13px] text-muted whitespace-nowrap">
                            {p.shelf && <span className="t-shelf">{p.shelf}</span>}
                          </td>
                          <td
                            className={`text-right tabular-nums font-semibold whitespace-nowrap ${
                              p.stock <= 0 ? 'text-danger' : 'text-warning'
                            }`}
                          >
                            {p.stock <= 0 ? 'Нет' : `${p.stock} ${p.unit}`}{' '}
                            <span className="text-[11px] font-normal text-muted">/ мин. {lowStockLimit(p)}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}
            </>
          )}

          {/* 2. ПРОДАЖИ ПО ТОВАРАМ */}
          {reportTab === 'sales' && (
            <section className="t-panel overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3 flex items-center justify-between">
                <div>
                  <h2 className="section-title">Что и сколько продано</h2>
                  <div className="text-[13px] text-muted">Выручка, себестоимость и валовая прибыль по каждой позиции</div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left">Товар</th>
                      <th className="text-left max-sm:hidden">Категория</th>
                      <th className="text-right">Продано</th>
                      <th className="text-right">Выручка</th>
                      <th className="text-right max-md:hidden">Себестоимость</th>
                      <th className="text-right">Прибыль</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fullReport.productSales.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="text-center !py-10 text-muted">
                          За выбранный период продаж не было
                        </td>
                      </tr>
                    ) : (
                      fullReport.productSales.map((s, idx) => (
                        <tr key={`${s.product_id}-${idx}`}>
                          <td>
                            <div className="font-semibold text-ink">{s.product_name}</div>
                            {s.sku && <div className="text-[11px] text-muted tabular-nums">{s.sku}</div>}
                          </td>
                          <td className="text-[13px] text-muted max-sm:hidden">{s.category || '—'}</td>
                          <td className="text-right tabular-nums font-medium whitespace-nowrap">
                            {s.qty.toLocaleString('ru-RU')} {s.unit}
                          </td>
                          <td className="text-right tabular-nums font-semibold whitespace-nowrap">
                            {formatTenge(s.revenue)}
                          </td>
                          <td className="text-right tabular-nums text-muted whitespace-nowrap max-md:hidden">
                            {s.unit_cost > 0 ? formatTenge(s.cost) : '—'}
                          </td>
                          <td
                            className={`text-right tabular-nums font-semibold whitespace-nowrap ${
                              s.unit_cost <= 0 ? 'text-muted' : s.profit >= 0 ? 'text-success' : 'text-danger'
                            }`}
                          >
                            {s.unit_cost > 0 ? formatTenge(s.profit) : 'нет закупа'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 3. ДВИЖЕНИЕ СКЛАДА (ЧТО И КУДА) */}
          {reportTab === 'moves' && (
            <section className="t-panel overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="section-title">Журнал движения склада</h2>
                  <div className="text-[13px] text-muted">Откуда пришёл и куда ушёл каждый товар</div>
                </div>
                <div className="max-w-full overflow-x-auto no-scrollbar">
                  <div className="w-max">
                    <SegmentedControl
                      label="Фильтр операций склада"
                      size="sm"
                      value={moveFilter}
                      onChange={setMoveFilter}
                    >
                      <SegmentedControlItem value="all" label="Все" />
                      <SegmentedControlItem value="receipt" label="Приходы" />
                      <SegmentedControlItem value="issue" label="Выдачи" />
                      <SegmentedControlItem value="writeoff" label="Списания" />
                      <SegmentedControlItem value="adjust" label="Инвентаризация" />
                    </SegmentedControl>
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto max-h-[520px]">
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left">Дата</th>
                      <th className="text-left">Операция / документ</th>
                      <th className="text-left">Товар</th>
                      <th className="text-right">Изменение</th>
                      <th className="text-right max-sm:hidden">Остаток после</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMoves.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="text-center !py-10 text-muted">
                          Операций за выбранный период нет
                        </td>
                      </tr>
                    ) : (
                      filteredMoves.map((m) => {
                        const meta = MOVE_LABELS[m.type] || { label: m.type, badge: 'badge-neutral' };
                        return (
                          <tr key={m.id}>
                            <td className="text-[12px] text-muted tabular-nums whitespace-nowrap">
                              {formatDateTime(m.created_at)}
                            </td>
                            <td>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className={`t-badge ${meta.badge}`}>{meta.label}</span>
                                {m.ref_number && (
                                  <span className="text-[12px] font-semibold tabular-nums text-ink">{m.ref_number}</span>
                                )}
                              </div>
                              {(m.note || m.user_name) && (
                                <div className="text-[11px] text-muted">{[m.note, m.user_name].filter(Boolean).join(' · ')}</div>
                              )}
                            </td>
                            <td className="font-medium text-ink">{m.product_name}</td>
                            <td
                              className={`text-right font-bold tabular-nums whitespace-nowrap ${
                                m.qty > 0 ? 'text-success' : 'text-danger'
                              }`}
                            >
                              {m.qty > 0 ? `+${m.qty}` : m.qty} {m.unit}
                            </td>
                            <td className="text-right tabular-nums text-muted whitespace-nowrap max-sm:hidden">
                              {m.stock_after} {m.unit}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 4. ПОСТАВКИ И ДОЛГИ */}
          {reportTab === 'debts' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
              <section className="t-panel overflow-hidden">
                <div className="px-4 sm:px-5 pt-4 pb-3">
                  <h2 className="section-title">Долги клиентов нам</h2>
                  <div className="text-[13px] text-muted">Всего должны: {formatTenge(report.totalReceivables)}</div>
                </div>
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left">Клиент</th>
                      <th className="text-right">Заказов</th>
                      <th className="text-right">Долг</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fullReport.clientDebts.filter((c) => c.debt > 0).length === 0 ? (
                      <tr>
                        <td colSpan={3} className="text-center !py-8 text-muted">
                          Должников среди клиентов нет
                        </td>
                      </tr>
                    ) : (
                      fullReport.clientDebts
                        .filter((c) => c.debt > 0)
                        .map((c) => (
                          <tr key={c.id}>
                            <td>
                              <div className="font-medium text-ink">{c.name}</div>
                              {c.phone && <div className="text-[11px] text-muted tabular-nums">{c.phone}</div>}
                            </td>
                            <td className="text-right tabular-nums text-muted">{c.orders_count}</td>
                            <td className="text-right tabular-nums font-bold text-danger whitespace-nowrap">
                              {formatTenge(c.debt)}
                            </td>
                          </tr>
                        ))
                    )}
                  </tbody>
                </table>
              </section>

              <section className="t-panel overflow-hidden">
                <div className="px-4 sm:px-5 pt-4 pb-3">
                  <h2 className="section-title">Наш долг поставщикам</h2>
                  <div className="text-[13px] text-muted">
                    Всего мы должны: {formatTenge(report.totalSupplierDebt || 0)}
                  </div>
                </div>
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left">Поставщик</th>
                      <th className="text-right">Приёмок</th>
                      <th className="text-right">Наш долг</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fullReport.supplierDebts.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="text-center !py-8 text-muted">
                          Поставщиков пока нет
                        </td>
                      </tr>
                    ) : (
                      fullReport.supplierDebts.map((s) => (
                        <tr key={s.id}>
                          <td>
                            <div className="font-medium text-ink">{s.name}</div>
                            {s.phone && <div className="text-[11px] text-muted tabular-nums">{s.phone}</div>}
                          </td>
                          <td className="text-right tabular-nums text-muted">{s.receipts_count}</td>
                          <td
                            className={`text-right tabular-nums font-bold whitespace-nowrap ${
                              s.debt > 0 ? 'text-danger' : 'text-muted font-normal'
                            }`}
                          >
                            {s.debt > 0 ? formatTenge(s.debt) : 'оплачено'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </section>
            </div>
          )}
        </div>
      )}

      {/* ==================== РЕКВИЗИТЫ, ЧЕК И ПОДКЛЮЧЕНИЕ ==================== */}
      {tab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <form onSubmit={saveSettings} className="lg:col-span-7 t-panel p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="section-title">Реквизиты и шаблон чека</h2>
                <div className="text-[13px] text-muted">Печатаются на чеках 58/80 мм и накладных A4/A5</div>
              </div>
              <button
                type="button"
                onClick={() => setDesignerOpen(true)}
                className="t-btn-secondary"
              >
                <SlidersHorizontal className="h-4 w-4 text-accent" />
                Конструктор чека и логотипа
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="set-name" className="t-label">
                  Название компании
                </label>
                <input
                  id="set-name"
                  required
                  value={settingsForm.company_name}
                  onChange={setField('company_name')}
                  className="t-input w-full"
                />
              </div>
              <div>
                <label htmlFor="set-bin" className="t-label">
                  БИН / ИИН
                </label>
                <input
                  id="set-bin"
                  inputMode="numeric"
                  value={settingsForm.bin}
                  onChange={setField('bin')}
                  className="t-input w-full tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="set-city" className="t-label">
                  Город
                </label>
                <input id="set-city" value={settingsForm.city} onChange={setField('city')} className="t-input w-full" />
              </div>
              <div>
                <label htmlFor="set-phone" className="t-label">
                  Телефон
                </label>
                <input
                  id="set-phone"
                  type="tel"
                  value={settingsForm.phone}
                  onChange={setField('phone')}
                  className="t-input w-full"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="set-address" className="t-label">
                  Адрес склада / магазина
                </label>
                <input
                  id="set-address"
                  value={settingsForm.address}
                  onChange={setField('address')}
                  className="t-input w-full"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="set-note" className="t-label">
                  Подпись внизу чека и накладной
                </label>
                <textarea
                  id="set-note"
                  rows={2}
                  value={settingsForm.invoice_note}
                  onChange={setField('invoice_note')}
                  className="t-input w-full !h-auto py-2.5 leading-snug resize-none"
                />
              </div>
            </div>
            <button type="submit" disabled={savingSettings} className="t-btn-primary">
              {savingSettings ? 'Сохраняем…' : 'Сохранить реквизиты'}
            </button>
          </form>

          <section className="lg:col-span-5 t-panel p-4 sm:p-5 space-y-3">
            <div>
              <h2 className="section-title">Телефоны и ТСД</h2>
              <div className="text-[13px] text-muted">
                Подключите устройство к тому же Wi-Fi, что и этот компьютер, и наведите камеру на QR-код
              </div>
            </div>
            <div className="flex justify-center py-1">
              <div className="rounded-[14px] border border-line p-3 bg-white">
                <QrCodeImg value={phoneUrl} size={168} alt="Адрес Tarmaq в локальной сети" />
              </div>
            </div>
            <div className="rounded-[12px] bg-fill px-3.5 py-2.5 text-center">
              <div className="text-[16px] font-semibold text-ink tabular-nums break-all">{phoneUrl}</div>
              <div className="text-[12px] text-muted">или введите этот адрес в браузере ТСД</div>
            </div>
            {networkUrls.length > 1 && (
              <div className="text-[13px] text-muted">
                Другие адреса этого компьютера:{' '}
                {networkUrls
                  .filter((u) => u.url !== phoneUrl)
                  .map((u) => `${u.url} (${u.interface})`)
                  .join(', ')}
              </div>
            )}
          </section>
        </div>
      )}

      <InvoiceA4Modal
        open={designerOpen}
        order={sampleOrderForDesigner.order}
        items={sampleOrderForDesigner.items}
        client={null}
        settings={settings}
        initialEditMode
        onSettingsSaved={() => void onRefreshAll()}
        onClose={() => setDesignerOpen(false)}
        onNotify={(title, detail) => onNotify('success', title, detail)}
      />
    </div>
  );
}
