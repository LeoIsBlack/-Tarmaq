import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { ArrowRight, Search, SlidersHorizontal, X } from 'lucide-react';
import type {
  AndroidAppInfo,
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
import { StaffAccessPanel } from '../components/StaffAccessPanel';
import { useAccess } from '../lib/auth';
import { isNativeApp, nativeAppInfo, openAppSettings, saveWorkbook } from '../lib/native';

interface OwnerViewProps {
  products: Product[];
  orders: Order[];
  settings: Settings;
  networkUrls: NetworkUrl[];
  /** Приложение для Android и ТСД на этом компьютере; null — ещё не собрано */
  androidApp: AndroidAppInfo | null;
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
type ReportTab = 'overview' | 'turnover' | 'moves' | 'sales' | 'clients' | 'suppliers' | 'money';

type ReportMove = StockMove & { product_name: string; variant?: string; sku: string; unit: string };

interface TurnoverRow {
  product_id: number;
  name: string;
  variant: string;
  sku: string;
  category: string;
  unit: string;
  shelf: string;
  purchase_price: number;
  wholesale_price: number;
  opening: number;
  received: number;
  initial: number;
  issued: number;
  written_off: number;
  adjusted: number;
  closing: number;
  closing_cost: number;
  moves_count: number;
}

interface ClientSaleRow {
  client_id: number | null;
  name: string;
  phone: string;
  city: string;
  orders_count: number;
  units: number;
  revenue: number;
  paid: number;
  debt_added: number;
  repaid: number;
  debt_now: number;
  last_at: string | null;
}

interface SupplierSupplyRow {
  supplier_id: number | null;
  name: string;
  phone: string;
  city: string;
  receipts_count: number;
  units: number;
  cost: number;
  paid_on_receipt: number;
  paid: number;
  debt_now: number;
  last_at: string | null;
}

interface MoneyLogRow {
  at: string;
  direction: 'in' | 'out';
  kind: 'sale' | 'repayment' | 'supplier';
  method: 'cash' | 'kaspi' | 'card' | 'mixed';
  amount: number;
  counterparty: string;
  doc: string;
}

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
  stockMoves: ReportMove[];
  movesTruncated?: boolean;
  turnover: TurnoverRow[];
  clientSales: ClientSaleRow[];
  supplierSupplies: SupplierSupplyRow[];
  money: {
    salesIn: number;
    repaymentsIn: number;
    supplierOut: number;
    byMethod: { cash: number; kaspi: number; card: number; mixed: number };
  };
  moneyLog: MoneyLogRow[];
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

const qtyFmt = (n: number) => Number(n || 0).toLocaleString('ru-RU');
const withVariant = (name: string, variant?: string) => (variant ? `${name} (${variant})` : name);

/** Откуда пришёл и куда ушёл товар — человеческими словами */
function moveRoute(m: ReportMove): { from: string; to: string } {
  if (m.ref_type === 'receipt_unpost') return { from: 'Склад', to: `Отмена ${m.ref_number || 'приёмки'}` };
  switch (m.type) {
    case 'receipt':
      return { from: m.note || 'Поставщик', to: 'Склад' };
    case 'issue':
      return { from: 'Склад', to: m.note || 'Покупатель' };
    case 'writeoff':
      return { from: 'Склад', to: 'Списание' };
    case 'initial':
      return { from: 'Ввод остатка', to: 'Склад' };
    default:
      return m.qty >= 0 ? { from: 'Излишек', to: 'Склад' } : { from: 'Склад', to: 'Недостача' };
  }
}

const MONEY_KIND: Record<MoneyLogRow['kind'], string> = {
  sale: 'Оплата накладной',
  repayment: 'Погашение долга',
  supplier: 'Оплата поставщику'
};

const MONEY_METHODS: { key: MoneyLogRow['method']; label: string; mode: PayIconMode }[] = [
  { key: 'cash', label: 'Наличные', mode: 'cash' },
  { key: 'kaspi', label: 'Kaspi QR / Перевод', mode: 'kaspi' },
  { key: 'card', label: 'Банковская карта', mode: 'card' },
  { key: 'mixed', label: 'Частичная оплата', mode: 'partial' }
];

type SheetRow = Record<string, string | number>;

/** Лист Excel с шириной колонок по содержимому, чтобы файл читался без ручной подгонки */
function makeSheet(rows: SheetRow[], emptyNote = 'За выбранный период данных нет') {
  const data: SheetRow[] = rows.length ? rows : [{ Примечание: emptyNote }];
  const ws = XLSX.utils.json_to_sheet(data);
  const keys = Object.keys(data[0]);
  ws['!cols'] = keys.map((k) => ({
    wch: Math.min(50, Math.max(k.length, ...data.slice(0, 2000).map((r) => String(r[k] ?? '').length)) + 2)
  }));
  return ws;
}

function SectionExcelButton({ onClick, label = 'Excel' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="t-btn-secondary t-btn-sm shrink-0"
      title="Скачать этот раздел в Excel"
    >
      <ExcelIcon className="h-4 w-4" />
      <span>{label}</span>
    </button>
  );
}

export function OwnerView({ products, orders, settings, networkUrls, androidApp, onRefreshAll, onNotify }: OwnerViewProps) {
  const acc = useAccess();
  const canReports = acc.can('reports');
  const canSettings = acc.can('settings');
  const canStaff = acc.can('staff');
  const [tab, setTab] = useState<'reports' | 'settings'>(() => (canReports ? 'reports' : 'settings'));
  const [reportTab, setReportTab] = useState<ReportTab>('overview');
  const [period, setPeriod] = useState<Period>('month');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [moveFilter, setMoveFilter] = useState<string>('all');
  const [moveQuery, setMoveQuery] = useState('');
  const [moveProduct, setMoveProduct] = useState<{ id: number; name: string } | null>(null);
  const [moveLimit, setMoveLimit] = useState(300);
  const [turnoverQuery, setTurnoverQuery] = useState('');
  const [turnoverActiveOnly, setTurnoverActiveOnly] = useState(false);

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

  const tokensOf = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

  const filteredMoves = useMemo(() => {
    let list = fullReport?.stockMoves || [];
    if (moveFilter !== 'all') list = list.filter((m) => m.type === moveFilter);
    if (moveProduct) list = list.filter((m) => m.product_id === moveProduct.id);
    const tokens = tokensOf(moveQuery);
    if (tokens.length) {
      list = list.filter((m) => {
        const r = moveRoute(m);
        const hay = `${m.product_name} ${m.variant || ''} ${m.sku} ${m.ref_number} ${m.note} ${m.user_name} ${r.from} ${r.to}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
    }
    return list;
  }, [fullReport, moveFilter, moveProduct, moveQuery]);

  useEffect(() => {
    setMoveLimit(300);
  }, [moveFilter, moveProduct, moveQuery, fullReport]);

  const filteredTurnover = useMemo(() => {
    let list = fullReport?.turnover || [];
    if (turnoverActiveOnly) list = list.filter((t) => t.moves_count > 0);
    const tokens = tokensOf(turnoverQuery);
    if (tokens.length) {
      list = list.filter((t) => {
        const hay = `${t.name} ${t.variant} ${t.sku} ${t.category} ${t.shelf}`.toLowerCase();
        return tokens.every((tk) => hay.includes(tk));
      });
    }
    return list;
  }, [fullReport, turnoverQuery, turnoverActiveOnly]);

  const turnoverTotals = useMemo(() => {
    const t = { received: 0, issued: 0, writtenOff: 0, closingCost: 0, active: 0 };
    for (const r of fullReport?.turnover || []) {
      t.received += r.received + r.initial;
      t.issued += r.issued;
      t.writtenOff += r.written_off;
      t.closingCost += r.closing_cost;
      if (r.moves_count > 0) t.active += 1;
    }
    return t;
  }, [fullReport]);

  // Покупатели за период + должники, которые в периоде не покупали: долг должен быть виден всегда
  const clientRowsAll = useMemo<ClientSaleRow[]>(() => {
    if (!fullReport) return [];
    const list = [...fullReport.clientSales];
    const seen = new Set(list.map((c) => c.client_id).filter(Boolean));
    for (const c of fullReport.clientDebts) {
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
  }, [fullReport]);

  const supplierRowsAll = useMemo<SupplierSupplyRow[]>(() => {
    if (!fullReport) return [];
    const list = [...fullReport.supplierSupplies];
    const seen = new Set(list.map((s) => s.supplier_id).filter(Boolean));
    for (const s of fullReport.supplierDebts) {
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
  }, [fullReport]);

  const periodLabel = dateFrom || dateTo
    ? `${dateFrom ? new Date(`${dateFrom}T00:00:00`).toLocaleDateString('ru-RU') : 'начало'} — ${
        dateTo ? new Date(`${dateTo}T00:00:00`).toLocaleDateString('ru-RU') : 'сегодня'
      }`
    : PERIODS.find((p) => p.key === period)?.label || period;

  // ---- Строки для Excel: одни и те же для полного отчёта и для выгрузки отдельного раздела ----
  const turnoverSheetRows = (list: TurnoverRow[]): SheetRow[] =>
    list.map((t) => ({
      Товар: withVariant(t.name, t.variant),
      Артикул: t.sku,
      Категория: t.category,
      Полка: t.shelf,
      'Ед.': t.unit,
      'На начало': t.opening,
      'Пришло от поставщиков': t.received,
      'Ввод остатков': t.initial,
      'Продано (выдано)': t.issued,
      Списано: t.written_off,
      'Инвентаризация ±': t.adjusted,
      'На конец': t.closing,
      'Закуп, ₸': t.purchase_price,
      'Сумма на конец (закуп), ₸': t.closing_cost
    }));

  const movesSheetRows = (list: ReportMove[]): SheetRow[] =>
    list.map((m) => {
      const r = moveRoute(m);
      return {
        Дата: formatDateTime(m.created_at),
        Операция: m.ref_type === 'receipt_unpost' ? 'Отмена приёмки' : MOVE_LABELS[m.type]?.label || m.type,
        Документ: m.ref_number || '',
        Откуда: r.from,
        Куда: r.to,
        Товар: withVariant(m.product_name, m.variant),
        Артикул: m.sku,
        Изменение: m.qty,
        'Ед.': m.unit,
        'Остаток после': m.stock_after,
        Примечание: m.note || '',
        Сотрудник: m.user_name || ''
      };
    });

  const salesSheetRows = (): SheetRow[] =>
    (fullReport?.productSales || []).map((s) => ({
      Товар: s.product_name,
      Артикул: s.sku,
      Категория: s.category,
      Продано: s.qty,
      'Ед.': s.unit,
      'Выручка, ₸': s.revenue,
      'Себестоимость, ₸': s.cost,
      'Прибыль, ₸': s.profit,
      'Маржа, %': s.revenue > 0 && s.unit_cost > 0 ? Math.round((s.profit / s.revenue) * 1000) / 10 : ''
    }));

  const clientsSheetRows = (): SheetRow[] =>
    clientRowsAll.map((c) => ({
      Покупатель: c.name,
      Город: c.city,
      Телефон: c.phone,
      Накладных: c.orders_count,
      'Единиц товара': c.units,
      'Купил на, ₸': Math.round(c.revenue),
      'Оплатил сразу, ₸': Math.round(c.paid),
      'Взял в долг, ₸': Math.round(c.debt_added),
      'Погасил долг, ₸': Math.round(c.repaid),
      'Долг сейчас, ₸': c.debt_now,
      'Последняя покупка': c.last_at ? formatDateTime(c.last_at) : ''
    }));

  const suppliersSheetRows = (): SheetRow[] =>
    supplierRowsAll.map((s) => ({
      Поставщик: s.name,
      Город: s.city,
      Телефон: s.phone,
      Приёмок: s.receipts_count,
      'Единиц товара': s.units,
      'Привезли на, ₸': s.cost,
      'Оплатили, ₸': s.paid,
      'Наш долг сейчас, ₸': s.debt_now,
      'Последняя поставка': s.last_at ? formatDateTime(s.last_at) : ''
    }));

  const moneySheetRows = (): SheetRow[] =>
    (fullReport?.moneyLog || []).map((m) => ({
      Дата: formatDateTime(m.at),
      Движение: m.direction === 'in' ? 'Пришло' : 'Ушло',
      Операция: MONEY_KIND[m.kind],
      'От кого / кому': m.counterparty,
      Документ: m.doc,
      Способ: paymentMethodLabel(m.method),
      'Сумма, ₸': m.direction === 'in' ? Math.round(m.amount) : -Math.round(m.amount)
    }));

  const saveBook = (wb: XLSX.WorkBook, title: string) => {
    const safe = `${title} (${periodLabel})`.replace(/[\\/:*?"<>|]/g, '.');
    saveWorkbook(wb, `Tarmaq — ${safe}.xlsx`);
  };

  const downloadSection = (title: string, rows: SheetRow[]) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, makeSheet(rows), title.slice(0, 31));
    saveBook(wb, title);
    onNotify('success', `«${title}» выгружено в Excel`, `${rows.length} строк · ${periodLabel}`);
  };

  const downloadFullExcelReport = () => {
    if (!report || !fullReport) return;
    const wb = XLSX.utils.book_new();
    const money = fullReport.money;

    // 1. Сводка
    const summarySheet = makeSheet([
      { Показатель: 'Период отчёта', Значение: periodLabel },
      { Показатель: 'Компания', Значение: settings.company_name },
      { Показатель: 'Сформирован', Значение: formatDateTime(new Date().toISOString()) },
      { Показатель: '— ПРОДАЖИ —', Значение: '' },
      { Показатель: 'Количество накладных', Значение: report.ordersCount },
      { Показатель: 'Оборот (выручка), ₸', Значение: report.totalRevenue },
      { Показатель: 'Валовая прибыль (оценка), ₸', Значение: report.grossProfit || 0 },
      { Показатель: 'Отпущено в долг за период, ₸', Значение: report.totalOrderDebt },
      { Показатель: '— ДЕНЬГИ ЗА ПЕРИОД —', Значение: '' },
      { Показатель: 'Получено за накладные, ₸', Значение: money.salesIn },
      { Показатель: 'Погашено долгов клиентами, ₸', Значение: money.repaymentsIn },
      { Показатель: 'Оплачено поставщикам, ₸', Значение: money.supplierOut },
      { Показатель: 'Итого остаток денег за период, ₸', Значение: money.salesIn + money.repaymentsIn - money.supplierOut },
      { Показатель: 'Наличные (приход − расход), ₸', Значение: money.byMethod.cash },
      { Показатель: 'Kaspi (приход − расход), ₸', Значение: money.byMethod.kaspi },
      { Показатель: 'Карта (приход − расход), ₸', Значение: money.byMethod.card },
      { Показатель: 'Частичные оплаты, ₸', Значение: money.byMethod.mixed },
      { Показатель: '— ТОВАР ЗА ПЕРИОД —', Значение: '' },
      { Показатель: 'Пришло единиц (приёмки и ввод остатков)', Значение: turnoverTotals.received },
      { Показатель: 'Продано (выдано) единиц', Значение: turnoverTotals.issued },
      { Показатель: 'Списано единиц', Значение: turnoverTotals.writtenOff },
      { Показатель: 'Приёмок проведено', Значение: fullReport.receipts.length },
      { Показатель: '— СЕЙЧАС —', Значение: '' },
      { Показатель: 'Должны нам клиенты, ₸', Значение: report.totalReceivables },
      { Показатель: 'Мы должны поставщикам, ₸', Значение: report.totalSupplierDebt || 0 },
      { Показатель: 'Склад по закупочной цене, ₸', Значение: fullReport.warehouseTotals.costValue },
      { Показатель: 'Склад по оптовой цене, ₸', Значение: fullReport.warehouseTotals.wholesaleValue }
    ]);
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Сводка');

    // 2. Оборот товаров: было → пришло → ушло → осталось
    XLSX.utils.book_append_sheet(wb, makeSheet(turnoverSheetRows(fullReport.turnover)), 'Оборот товаров');

    // 3. Движение склада: каждая операция, откуда и куда
    const movesRows = movesSheetRows(fullReport.stockMoves);
    if (fullReport.movesTruncated) {
      movesRows.push({ Дата: 'Показаны последние 50 000 операций. Сузьте период, чтобы выгрузить остальные.' });
    }
    XLSX.utils.book_append_sheet(wb, makeSheet(movesRows), 'Движение склада');

    // 4. Продажи по товарам
    XLSX.utils.book_append_sheet(wb, makeSheet(salesSheetRows()), 'Продажи по товарам');

    // 5. Покупатели: кому продали
    XLSX.utils.book_append_sheet(wb, makeSheet(clientsSheetRows()), 'Покупатели');

    // 6. Поставщики: от кого пришло
    XLSX.utils.book_append_sheet(wb, makeSheet(suppliersSheetRows()), 'Поставщики');

    // 7. Деньги: откуда пришли и куда ушли
    XLSX.utils.book_append_sheet(wb, makeSheet(moneySheetRows()), 'Деньги');

    // 8. Накладные
    XLSX.utils.book_append_sheet(
      wb,
      makeSheet(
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
      ),
      'Накладные'
    );

    // 9. Приёмки от поставщиков
    XLSX.utils.book_append_sheet(
      wb,
      makeSheet(
        fullReport.receipts.map((r) => ({
          Номер: r.receipt_number,
          Дата: formatDateTime(r.posted_at || r.created_at),
          Поставщик: r.supplier_name || 'Ввод остатков',
          '№ док. поставщика': r.supplier_doc || '',
          Позиций: r.items_count || 0,
          Единиц: r.total_qty || 0,
          'Сумма закупа, ₸': r.total_cost,
          'Оплачено, ₸': r.paid_amount,
          'В долг поставщику, ₸': Math.max(0, r.total_cost - r.paid_amount),
          Провёл: r.posted_by || ''
        }))
      ),
      'Приёмки'
    );

    // 10. Остатки склада сейчас
    XLSX.utils.book_append_sheet(
      wb,
      makeSheet(
        products.map((p) => ({
          Полка: p.shelf || '',
          Артикул: p.sku || '',
          Штрихкод: p.barcode || '',
          Товар: withVariant(p.name, p.variant),
          Категория: p.category,
          Остаток: p.stock,
          'Ед.': p.unit,
          'Мин. остаток': lowStockLimit(p),
          'Закуп, ₸': p.purchase_price || 0,
          'Опт, ₸': p.wholesale_price,
          'Сумма в закупе, ₸': Math.max(0, p.stock) * (p.purchase_price || 0),
          'Сумма в опте, ₸': Math.max(0, p.stock) * p.wholesale_price
        })),
        'Товаров пока нет'
      ),
      'Остатки склада'
    );

    saveBook(wb, 'полный отчёт');
    onNotify(
      'success',
      'Полный отчёт выгружен в Excel',
      '10 листов: сводка, оборот товаров, движение, продажи, покупатели, поставщики, деньги, накладные, приёмки, остатки'
    );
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
              {canReports && <SegmentedControlItem value="reports" label="Отчёты и аналитика" />}
              {(canSettings || canStaff) && (
              <SegmentedControlItem
                value="settings"
                label={canSettings && canStaff ? 'Настройки и сотрудники' : canSettings ? 'Настройки' : 'Сотрудники'}
              />
              )}
            </SegmentedControl>
          </div>
        </div>

        {tab === 'reports' && (
          // min-w-0: на узком экране ряд сжимается, а переключатель периода листается пальцем
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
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

            <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full" title="Свой период: с какого по какое число">
              <input
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Дата с"
                className={`t-input !h-10 !px-2 text-[13px] tabular-nums w-[8.75rem] min-w-[7rem] shrink ${dateFrom ? '!border-accent' : ''}`}
              />
              <span className="text-muted">—</span>
              <input
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="Дата по"
                className={`t-input !h-10 !px-2 text-[13px] tabular-nums w-[8.75rem] min-w-[7rem] shrink ${dateTo ? '!border-accent' : ''}`}
              />
              {(dateFrom || dateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="t-btn-secondary !px-0 w-10 shrink-0"
                  aria-label="Сбросить свои даты"
                  title="Сбросить свои даты"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              disabled={!report || !fullReport}
              onClick={downloadFullExcelReport}
              className="t-btn-primary"
              title="Скачать полный многостраничный отчёт в Excel"
            >
              <ExcelIcon className="h-4 w-4" />
              <span className="sm:hidden">Скачать отчёт</span>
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
                <SegmentedControlItem value="overview" label="Сводка" />
                <SegmentedControlItem value="turnover" label="Оборот товаров" />
                <SegmentedControlItem value="moves" label={`Движение склада · ${fullReport.stockMoves.length}`} />
                <SegmentedControlItem value="sales" label="Продажи" />
                <SegmentedControlItem value="clients" label="Покупатели" />
                <SegmentedControlItem value="suppliers" label="Поставщики" />
                <SegmentedControlItem value="money" label="Деньги" />
              </SegmentedControl>
            </div>
          </div>

          {/* ОБОРОТ ТОВАРОВ: было → пришло → ушло → осталось */}
          {reportTab === 'turnover' && (
            <section className="t-panel overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="section-title">Оборот товаров</h2>
                  <div className="text-[13px] text-muted">
                    Сколько было, сколько пришло и ушло за период и сколько осталось. Нажмите на товар — покажем, откуда
                    пришёл и кому ушёл.
                  </div>
                </div>
                <SectionExcelButton
                  onClick={() => downloadSection('Оборот товаров', turnoverSheetRows(filteredTurnover))}
                />
              </div>

              <div className="px-4 sm:px-5 pb-3 grid grid-cols-2 md:grid-cols-4 gap-2">
                {[
                  { label: 'Пришло', value: turnoverTotals.received ? `+${qtyFmt(turnoverTotals.received)}` : '0', cls: turnoverTotals.received ? 'text-success' : 'text-muted' },
                  { label: 'Продано', value: turnoverTotals.issued ? `−${qtyFmt(turnoverTotals.issued)}` : '0', cls: turnoverTotals.issued ? 'text-ink' : 'text-muted' },
                  { label: 'Списано', value: turnoverTotals.writtenOff ? `−${qtyFmt(turnoverTotals.writtenOff)}` : '0', cls: turnoverTotals.writtenOff ? 'text-danger' : 'text-muted' },
                  { label: 'На складе на конец', value: formatTenge(turnoverTotals.closingCost), cls: 'text-ink', hint: 'по закупу' }
                ].map((c) => (
                  <div key={c.label} className="rounded-xl bg-fill px-3 py-2.5">
                    <div className="text-[12px] text-muted">
                      {c.label}
                      {c.hint && <span> · {c.hint}</span>}
                    </div>
                    <div className={`text-[17px] font-semibold tabular-nums ${c.cls}`}>{c.value}</div>
                  </div>
                ))}
              </div>

              <div className="px-4 sm:px-5 pb-3 flex flex-wrap items-center gap-2">
                <label className="relative flex-1 min-w-[12rem] max-w-sm">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted pointer-events-none" />
                  <input
                    value={turnoverQuery}
                    onChange={(e) => setTurnoverQuery(e.target.value.slice(0, 80))}
                    placeholder="Товар, артикул, категория, полка"
                    aria-label="Поиск по оборотной ведомости"
                    className="t-input !pl-9 w-full"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setTurnoverActiveOnly((v) => !v)}
                  className={`t-chip ${turnoverActiveOnly ? 't-chip-active' : ''}`}
                  aria-pressed={turnoverActiveOnly}
                >
                  Только с движением · {turnoverTotals.active}
                </button>
              </div>

              <div className="overflow-x-auto max-h-[560px]">
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left">Товар</th>
                      <th className="text-right">Было</th>
                      <th className="text-right max-md:hidden">Пришло</th>
                      <th className="text-right max-md:hidden">Продано</th>
                      <th className="text-right max-lg:hidden">Списано</th>
                      <th className="text-right max-lg:hidden">Инвент. ±</th>
                      <th className="text-right md:hidden">Движение</th>
                      <th className="text-right">Стало</th>
                      <th className="text-right max-xl:hidden">Сумма, закуп</th>
                      <th className="w-8 max-sm:hidden" aria-label="Подробно" />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTurnover.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="text-center !py-10 text-muted">
                          {turnoverQuery ? `Ничего не нашли по «${turnoverQuery}»` : 'Товаров с остатком или движением нет'}
                        </td>
                      </tr>
                    ) : (
                      filteredTurnover.map((t) => {
                        const inQty = t.received + t.initial + Math.max(0, t.adjusted);
                        const outQty = t.issued + t.written_off + Math.max(0, -t.adjusted);
                        const cell = (n: number, plus = false) =>
                          n === 0 ? <span className="text-muted">—</span> : plus && n > 0 ? `+${qtyFmt(n)}` : qtyFmt(n);
                        const canOpen = t.moves_count > 0;
                        const open = () => {
                          if (!canOpen) return;
                          setMoveProduct({ id: t.product_id, name: withVariant(t.name, t.variant) });
                          setMoveFilter('all');
                          setMoveQuery('');
                          setReportTab('moves');
                        };
                        return (
                          <tr
                            key={t.product_id}
                            onClick={open}
                            className={canOpen ? 'cursor-pointer hover:bg-fill' : ''}
                            title={canOpen ? 'Показать все операции по товару' : undefined}
                          >
                            <td className="min-w-[120px] sm:min-w-[160px]">
                              <div className="font-medium text-ink line-clamp-2">{withVariant(t.name, t.variant)}</div>
                              <div className="text-[11px] text-muted tabular-nums">
                                {[t.shelf, t.sku, t.category].filter(Boolean).join(' · ') || t.unit}
                              </div>
                            </td>
                            <td className="text-right tabular-nums text-muted whitespace-nowrap">{qtyFmt(t.opening)}</td>
                            <td className="text-right tabular-nums whitespace-nowrap text-success max-md:hidden">
                              {cell(t.received + t.initial, true)}
                            </td>
                            <td className="text-right tabular-nums whitespace-nowrap max-md:hidden">{cell(t.issued)}</td>
                            <td className="text-right tabular-nums whitespace-nowrap text-danger max-lg:hidden">
                              {cell(t.written_off)}
                            </td>
                            <td className="text-right tabular-nums whitespace-nowrap text-warning max-lg:hidden">
                              {cell(t.adjusted, true)}
                            </td>
                            <td className="text-right tabular-nums whitespace-nowrap text-[13px] md:hidden">
                              {inQty === 0 && outQty === 0 ? (
                                <span className="text-muted">—</span>
                              ) : (
                                <>
                                  {inQty > 0 && <div className="text-success">+{qtyFmt(inQty)}</div>}
                                  {outQty > 0 && <div className="text-ink">−{qtyFmt(outQty)}</div>}
                                </>
                              )}
                            </td>
                            <td
                              className={`text-right tabular-nums font-semibold whitespace-nowrap ${
                                t.closing <= 0 ? 'text-danger' : 'text-ink'
                              }`}
                            >
                              {qtyFmt(t.closing)} <span className="text-[11px] font-normal text-muted max-sm:hidden">{t.unit}</span>
                            </td>
                            <td className="text-right tabular-nums text-muted whitespace-nowrap max-xl:hidden">
                              {t.purchase_price > 0 ? formatTenge(t.closing_cost) : 'нет закупа'}
                            </td>
                            <td className="max-sm:hidden !pl-0">
                              {canOpen && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    open();
                                  }}
                                  className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:text-accent hover:bg-fill cursor-pointer"
                                  aria-label={`Операции: ${t.name}`}
                                >
                                  <ArrowRight className="h-4 w-4" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <div className="px-4 sm:px-5 py-3 text-[12px] text-muted border-t border-line">
                «Было» и «Стало» считаются по журналу склада: от текущего остатка назад по каждой операции.
              </div>
            </section>
          )}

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
              <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="section-title">Что и сколько продано</h2>
                  <div className="text-[13px] text-muted">Выручка, себестоимость и валовая прибыль по каждой позиции</div>
                </div>
                <SectionExcelButton onClick={() => downloadSection('Продажи по товарам', salesSheetRows())} />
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

          {/* ДВИЖЕНИЕ СКЛАДА: ЧТО, ОТКУДА И КУДА */}
          {reportTab === 'moves' && (
            <section className="t-panel overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="section-title">Движение склада</h2>
                  <div className="text-[13px] text-muted">Каждая операция: что, откуда пришло и куда ушло</div>
                </div>
                <SectionExcelButton
                  onClick={() =>
                    downloadSection(
                      moveProduct ? `Движение — ${moveProduct.name}` : 'Движение склада',
                      movesSheetRows(filteredMoves)
                    )
                  }
                />
              </div>
              <div className="px-4 sm:px-5 pb-3 flex flex-wrap items-center gap-2">
                <label className="relative flex-1 min-w-[12rem] max-w-sm">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted pointer-events-none" />
                  <input
                    value={moveQuery}
                    onChange={(e) => setMoveQuery(e.target.value.slice(0, 80))}
                    placeholder="Товар, клиент, поставщик, № документа"
                    aria-label="Поиск по движению склада"
                    className="t-input !pl-9 w-full"
                  />
                </label>
                {moveProduct && (
                  <button
                    type="button"
                    onClick={() => setMoveProduct(null)}
                    className="t-chip t-chip-active max-w-full"
                    title="Убрать фильтр по товару"
                  >
                    <span className="truncate">Товар: {moveProduct.name}</span>
                    <X className="h-3.5 w-3.5 shrink-0" />
                  </button>
                )}
                <div className="max-w-full overflow-x-auto no-scrollbar">
                  <div className="w-max">
                    <SegmentedControl label="Фильтр операций склада" size="sm" value={moveFilter} onChange={setMoveFilter}>
                      <SegmentedControlItem value="all" label="Все" />
                      <SegmentedControlItem value="receipt" label="Приходы" />
                      <SegmentedControlItem value="issue" label="Выдачи" />
                      <SegmentedControlItem value="writeoff" label="Списания" />
                      <SegmentedControlItem value="adjust" label="Инвентаризация" />
                      <SegmentedControlItem value="initial" label="Ввод остатков" />
                    </SegmentedControl>
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto max-h-[560px]">
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left max-sm:hidden">Дата</th>
                      <th className="text-left">Товар</th>
                      <th className="text-left">Откуда → куда</th>
                      <th className="text-right">Кол-во</th>
                      <th className="text-right max-md:hidden">Остаток после</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMoves.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="text-center !py-10 text-muted">
                          {moveQuery || moveProduct || moveFilter !== 'all'
                            ? 'По этому фильтру операций нет'
                            : 'Операций за выбранный период нет'}
                        </td>
                      </tr>
                    ) : (
                      filteredMoves.slice(0, moveLimit).map((m) => {
                        const meta =
                          m.ref_type === 'receipt_unpost'
                            ? { label: 'Отмена приёмки', badge: 'badge-warning' }
                            : MOVE_LABELS[m.type] || { label: m.type, badge: 'badge-neutral' };
                        const route = moveRoute(m);
                        const extra = [m.type === 'writeoff' || m.type === 'adjust' ? m.note : '', m.user_name]
                          .filter(Boolean)
                          .join(' · ');
                        return (
                          <tr key={m.id}>
                            <td className="text-[12px] text-muted tabular-nums whitespace-nowrap max-sm:hidden">
                              {formatDateTime(m.created_at)}
                            </td>
                            <td className="min-w-[140px]">
                              <div className="font-medium text-ink line-clamp-2">{withVariant(m.product_name, m.variant)}</div>
                              <div className="text-[11px] text-muted tabular-nums sm:hidden">{formatDateTime(m.created_at)}</div>
                            </td>
                            <td className="min-w-[150px]">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className={`t-badge ${meta.badge}`}>{meta.label}</span>
                                {m.ref_number && (
                                  <span className="text-[12px] font-semibold tabular-nums text-ink">{m.ref_number}</span>
                                )}
                              </div>
                              <div className="text-[12px] text-ink mt-0.5">
                                {route.from} <span className="text-muted">→</span> {route.to}
                              </div>
                              {extra && <div className="text-[11px] text-muted">{extra}</div>}
                            </td>
                            <td
                              className={`text-right font-semibold tabular-nums whitespace-nowrap ${
                                m.qty > 0 ? 'text-success' : 'text-danger'
                              }`}
                            >
                              {m.qty > 0 ? `+${qtyFmt(m.qty)}` : `−${qtyFmt(-m.qty)}`}{' '}
                              <span className="text-[11px] font-normal text-muted">{m.unit}</span>
                            </td>
                            <td className="text-right tabular-nums text-muted whitespace-nowrap max-md:hidden">
                              {qtyFmt(m.stock_after)} {m.unit}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {(filteredMoves.length > moveLimit || fullReport.movesTruncated) && (
                <div className="px-4 sm:px-5 py-3 border-t border-line flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
                  <span>
                    Показано {qtyFmt(Math.min(moveLimit, filteredMoves.length))} из {qtyFmt(filteredMoves.length)}
                    {fullReport.movesTruncated && ' · в отчёт попали последние 50 000 операций, сузьте период'}
                  </span>
                  {filteredMoves.length > moveLimit && (
                    <button type="button" onClick={() => setMoveLimit((n) => n + 500)} className="t-btn-secondary t-btn-sm">
                      Показать ещё
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {/* ПОКУПАТЕЛИ: КОМУ ПРОДАЛИ */}
          {reportTab === 'clients' && (
            <section className="t-panel overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="section-title">Покупатели</h2>
                  <div className="text-[13px] text-muted">
                    Кому и на сколько продали за период, кто платил и кто должен. Всего должны:{' '}
                    <span className="font-semibold text-danger">{formatTenge(report.totalReceivables)}</span>
                  </div>
                </div>
                <SectionExcelButton onClick={() => downloadSection('Покупатели', clientsSheetRows())} />
              </div>
              <div className="overflow-x-auto">
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left">Покупатель</th>
                      <th className="text-right max-md:hidden">Накладных</th>
                      <th className="text-right">Купил на</th>
                      <th className="text-right max-lg:hidden">Оплатил сразу</th>
                      <th className="text-right max-lg:hidden">Взял в долг</th>
                      <th className="text-right max-md:hidden">Погасил</th>
                      <th className="text-right">Долг сейчас</th>
                    </tr>
                  </thead>
                  <tbody>
                    {clientRowsAll.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="text-center !py-10 text-muted">
                          За выбранный период продаж не было, должников нет
                        </td>
                      </tr>
                    ) : (
                      clientRowsAll.map((c, i) => (
                        <tr key={c.client_id ?? `n-${c.name}-${i}`}>
                          <td className="min-w-[150px]">
                            <div className="font-medium text-ink">{c.name}</div>
                            <div className="text-[11px] text-muted tabular-nums">
                              {c.orders_count > 0
                                ? `${c.orders_count} накл. · ${qtyFmt(c.units)} ед.`
                                : c.repaid > 0
                                ? `погасил долг ${formatTenge(c.repaid)}`
                                : 'в периоде не покупал'}
                              {c.phone && <span className="max-sm:hidden"> · {c.phone}</span>}
                            </div>
                          </td>
                          <td className="text-right tabular-nums text-muted max-md:hidden">{c.orders_count || '—'}</td>
                          <td className="text-right tabular-nums font-semibold whitespace-nowrap">
                            {c.revenue > 0 ? formatTenge(c.revenue) : <span className="text-muted font-normal">—</span>}
                          </td>
                          <td className="text-right tabular-nums whitespace-nowrap max-lg:hidden">
                            {c.paid > 0 ? formatTenge(c.paid) : <span className="text-muted">—</span>}
                          </td>
                          <td className="text-right tabular-nums whitespace-nowrap max-lg:hidden">
                            {c.debt_added > 0 ? (
                              <span className="text-warning">{formatTenge(c.debt_added)}</span>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                          <td className="text-right tabular-nums whitespace-nowrap max-md:hidden">
                            {c.repaid > 0 ? (
                              <span className="text-success">{formatTenge(c.repaid)}</span>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                          <td
                            className={`text-right tabular-nums whitespace-nowrap ${
                              c.debt_now > 0 ? 'font-semibold text-danger' : 'text-muted'
                            }`}
                          >
                            {c.debt_now > 0 ? formatTenge(c.debt_now) : c.client_id ? 'нет' : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ПОСТАВЩИКИ: ОТ КОГО ПРИШЛО */}
          {reportTab === 'suppliers' && (
            <section className="t-panel overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="section-title">Поставщики</h2>
                  <div className="text-[13px] text-muted">
                    От кого и на сколько пришло за период, сколько оплатили. Всего мы должны:{' '}
                    <span className="font-semibold text-ink">{formatTenge(report.totalSupplierDebt || 0)}</span>
                  </div>
                </div>
                <SectionExcelButton onClick={() => downloadSection('Поставщики', suppliersSheetRows())} />
              </div>
              <div className="overflow-x-auto">
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left">Поставщик</th>
                      <th className="text-right max-md:hidden">Приёмок</th>
                      <th className="text-right max-lg:hidden">Единиц</th>
                      <th className="text-right">Привезли на</th>
                      <th className="text-right max-md:hidden">Оплатили</th>
                      <th className="text-right">Наш долг</th>
                    </tr>
                  </thead>
                  <tbody>
                    {supplierRowsAll.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="text-center !py-10 text-muted">
                          За выбранный период приёмок и оплат поставщикам не было
                        </td>
                      </tr>
                    ) : (
                      supplierRowsAll.map((s, i) => (
                        <tr key={s.supplier_id ?? `n-${s.name}-${i}`}>
                          <td className="min-w-[150px]">
                            <div className="font-medium text-ink">{s.name}</div>
                            <div className="text-[11px] text-muted tabular-nums">
                              {s.receipts_count > 0
                                ? `${s.receipts_count} приём. · ${qtyFmt(s.units)} ед.`
                                : s.paid > 0
                                ? `оплатили ${formatTenge(s.paid)}`
                                : 'в периоде не привозил'}
                              {s.phone && <span className="max-sm:hidden"> · {s.phone}</span>}
                            </div>
                          </td>
                          <td className="text-right tabular-nums text-muted max-md:hidden">{s.receipts_count || '—'}</td>
                          <td className="text-right tabular-nums text-muted max-lg:hidden">{s.units ? qtyFmt(s.units) : '—'}</td>
                          <td className="text-right tabular-nums font-semibold whitespace-nowrap">
                            {s.cost > 0 ? formatTenge(s.cost) : <span className="text-muted font-normal">—</span>}
                          </td>
                          <td className="text-right tabular-nums whitespace-nowrap max-md:hidden">
                            {s.paid > 0 ? formatTenge(s.paid) : <span className="text-muted">—</span>}
                          </td>
                          <td
                            className={`text-right tabular-nums whitespace-nowrap ${
                              s.debt_now > 0 ? 'font-semibold text-danger' : 'text-muted'
                            }`}
                          >
                            {s.debt_now > 0 ? formatTenge(s.debt_now) : s.supplier_id ? 'оплачено' : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ДЕНЬГИ: ОТКУДА ПРИШЛИ И КУДА УШЛИ */}
          {reportTab === 'money' && (
            <>
              <div className="kpi-strip grid-cols-2 lg:grid-cols-4">
                <KpiCard label="За накладные" value={formatTenge(fullReport.money.salesIn)} hint="Оплачено при продаже" tone="success" />
                <KpiCard label="Погасили долги" value={formatTenge(fullReport.money.repaymentsIn)} hint="Клиенты вернули" tone="success" />
                <KpiCard
                  label="Оплатили поставщикам"
                  value={fullReport.money.supplierOut ? `−${formatTenge(fullReport.money.supplierOut)}` : formatTenge(0)}
                  hint="Ушло за товар"
                  tone={fullReport.money.supplierOut ? 'warning' : 'default'}
                />
                <KpiCard
                  label="Итого за период"
                  value={formatTenge(fullReport.money.salesIn + fullReport.money.repaymentsIn - fullReport.money.supplierOut)}
                  hint="Пришло минус ушло"
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-start">
                <section className="t-panel overflow-hidden">
                  <div className="px-4 sm:px-5 pt-4 pb-3">
                    <h2 className="section-title">По способам оплаты</h2>
                    <div className="text-[13px] text-muted">Пришло и ушло за период</div>
                  </div>
                  <table className="t-table">
                    <thead>
                      <tr>
                        <th className="text-left">Способ</th>
                        <th className="text-right">Пришло</th>
                        <th className="text-right">Ушло</th>
                      </tr>
                    </thead>
                    <tbody>
                      {MONEY_METHODS.map((pm) => {
                        const inSum = fullReport.moneyLog
                          .filter((m) => m.method === pm.key && m.direction === 'in')
                          .reduce((s, m) => s + m.amount, 0);
                        const outSum = fullReport.moneyLog
                          .filter((m) => m.method === pm.key && m.direction === 'out')
                          .reduce((s, m) => s + m.amount, 0);
                        return (
                          <tr key={pm.key}>
                            <td className="text-ink whitespace-nowrap">
                              <div className="inline-flex items-center gap-2.5">
                                <PayIcon mode={pm.mode} className="h-4 w-4" />
                                <span>{pm.label}</span>
                              </div>
                            </td>
                            <td className={`text-right tabular-nums whitespace-nowrap ${inSum > 0 ? 'font-semibold text-ink' : 'text-muted'}`}>
                              {formatTenge(inSum)}
                            </td>
                            <td className={`text-right tabular-nums whitespace-nowrap ${outSum > 0 ? 'font-semibold text-ink' : 'text-muted'}`}>
                              {outSum > 0 ? `−${formatTenge(outSum)}` : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div className="px-4 sm:px-5 py-3 text-[12px] text-muted border-t border-line">
                    Продажа в долг сюда не входит — деньги появятся, когда клиент погасит долг.
                  </div>
                </section>

                <section className="t-panel overflow-hidden lg:col-span-2">
                  <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="section-title">Журнал денег</h2>
                      <div className="text-[13px] text-muted">От кого пришли и кому ушли</div>
                    </div>
                    <SectionExcelButton onClick={() => downloadSection('Деньги', moneySheetRows())} />
                  </div>
                  <div className="overflow-x-auto max-h-[520px]">
                    <table className="t-table">
                      <thead>
                        <tr>
                          <th className="text-left max-sm:hidden">Дата</th>
                          <th className="text-left">От кого / кому</th>
                          <th className="text-left max-md:hidden">Способ</th>
                          <th className="text-right">Сумма</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fullReport.moneyLog.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="text-center !py-10 text-muted">
                              За выбранный период денег не приходило и не уходило
                            </td>
                          </tr>
                        ) : (
                          fullReport.moneyLog.slice(0, 500).map((m, i) => (
                            <tr key={`${m.at}-${i}`}>
                              <td className="text-[12px] text-muted tabular-nums whitespace-nowrap max-sm:hidden">
                                {formatDateTime(m.at)}
                              </td>
                              <td className="min-w-[160px]">
                                <div className="font-medium text-ink">{m.counterparty}</div>
                                <div className="text-[11px] text-muted">
                                  {MONEY_KIND[m.kind]} · {m.doc}
                                  <span className="sm:hidden"> · {formatDateTime(m.at)}</span>
                                </div>
                              </td>
                              <td className="text-[13px] text-ink whitespace-nowrap max-md:hidden">
                                <div className="inline-flex items-center gap-2">
                                  <PayIcon
                                    mode={MONEY_METHODS.find((x) => x.key === m.method)?.mode || 'cash'}
                                    className="h-4 w-4"
                                  />
                                  {paymentMethodLabel(m.method)}
                                </div>
                              </td>
                              <td
                                className={`text-right tabular-nums font-semibold whitespace-nowrap ${
                                  m.direction === 'in' ? 'text-success' : 'text-ink'
                                }`}
                              >
                                {m.direction === 'in' ? '+' : '−'}
                                {formatTenge(m.amount)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  {fullReport.moneyLog.length > 500 && (
                    <div className="px-4 sm:px-5 py-3 text-[12px] text-muted border-t border-line">
                      На экране последние 500 операций из {qtyFmt(fullReport.moneyLog.length)}. В Excel — все.
                    </div>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== РЕКВИЗИТЫ, ЧЕК И ПОДКЛЮЧЕНИЕ ==================== */}
      {tab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          {canSettings && (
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
          )}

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
            <div className="text-[12px] text-muted">
              В браузере ТСД нужен Chrome 111 или новее (проверьте в chrome://version), а сканер — в режиме «Эмуляция
              клавиатуры». В приложении Tarmaq сканер работает в любом режиме.
            </div>

            <AndroidAppBlock app={androidApp} origin={phoneUrl} />
          </section>

          {canStaff && <StaffAccessPanel onNotify={onNotify} />}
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

const formatMb = (bytes: number) => `${(bytes / 1048576).toFixed(1).replace('.', ',')} МБ`;

/**
 * Установка приложения Tarmaq на ТСД и телефоны: QR на файл с этого компьютера.
 * Внутри самого приложения — его версия и вход в настройки (сервер, проверка сканера).
 */
function AndroidAppBlock({ app, origin }: { app: AndroidAppInfo | null; origin: string }) {
  const native = isNativeApp();
  const info = native ? nativeAppInfo() : null;
  const apkUrl = `${origin}/download/tarmaq.apk`;
  const newer = Boolean(app && info && app.versionCode > info.versionCode);

  return (
    <div className="border-t border-line pt-3 space-y-2.5">
      <div>
        <div className="text-[15px] font-semibold text-ink">Приложение для Android и ТСД</div>
        <div className="text-[13px] text-muted">
          {app
            ? `Версия ${app.versionName} · ${formatMb(app.size)} · встроенный сканер, камера, печать и работа без сети`
            : 'Ещё не собрано на этом компьютере'}
        </div>
      </div>

      {app ? (
        <>
          <div className="flex items-center gap-3">
            <div className="rounded-[12px] border border-line p-2 bg-white shrink-0">
              <QrCodeImg value={apkUrl} size={112} alt="Скачать приложение Tarmaq" />
            </div>
            <ol className="min-w-0 list-decimal pl-4 space-y-1 text-[13px] text-ink">
              <li>Наведите камеру ТСД или телефона на QR — скачается файл tarmaq.apk.</li>
              <li>Откройте его и разрешите установку из этого источника.</li>
              <li>Запустите Tarmaq: приложение само найдёт этот компьютер в Wi‑Fi.</li>
            </ol>
          </div>
          <a href={apkUrl} download="tarmaq.apk" className="t-btn-secondary w-full">
            {native ? (newer ? `Обновить приложение до ${app.versionName}` : 'Установить заново') : 'Скачать файл приложения'}
          </a>
        </>
      ) : (
        <div className="text-[13px] text-muted">
          Запустите на этом компьютере build-android.bat — здесь появится QR для установки на ТСД и телефоны.
        </div>
      )}

      {info && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] bg-fill px-3.5 py-2.5">
          <div className="min-w-0 text-[13px] text-muted">
            На этом устройстве: Tarmaq {info.versionName}
            {info.device ? ` · ${info.device}` : ''}
          </div>
          <button type="button" onClick={openAppSettings} className="t-btn-secondary t-btn-sm shrink-0">
            Настройки приложения
          </button>
        </div>
      )}
    </div>
  );
}
