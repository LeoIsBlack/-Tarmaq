// Отчёт владельца: данные с сервера и выгрузка в Excel — раздел или всё сразу
import * as XLSX from 'xlsx';
import type { Order, Product, Receipt, ReportSummary, Settings, StockMove } from '../types';
import { formatDateTime, lowStockLimit, orderStatusMeta, paymentMethodLabel } from './api';
import { formatPhone } from './auth';
import { saveWorkbook } from './native';

export type ReportMove = StockMove & { product_name: string; variant?: string; sku: string; unit: string };

export interface ProductSaleRow {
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
}

export interface TurnoverRow {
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

export interface ClientSaleRow {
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

export interface SupplierSupplyRow {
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

export interface MoneyLogRow {
  at: string;
  direction: 'in' | 'out';
  kind: 'sale' | 'repayment' | 'supplier';
  method: 'cash' | 'kaspi' | 'card' | 'mixed';
  amount: number;
  counterparty: string;
  doc: string;
}

export interface FullReportPayload {
  period: string;
  productSales: ProductSaleRow[];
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

/* ───── Слова отчёта ───── */

export const MOVE_LABELS: Record<StockMove['type'], { label: string; badge: string }> = {
  receipt: { label: 'Приёмка', badge: 'badge-success' },
  issue: { label: 'Выдача', badge: 'badge-info' },
  adjust: { label: 'Пересчёт', badge: 'badge-warning' },
  writeoff: { label: 'Списание', badge: 'badge-danger' },
  initial: { label: 'Ввод остатка', badge: 'badge-neutral' }
};

export const moveMeta = (m: ReportMove) =>
  m.ref_type === 'receipt_unpost'
    ? { label: 'Отмена приёмки', badge: 'badge-warning' }
    : m.ref_type === 'stocktake'
    ? { label: 'Ревизия', badge: 'badge-warning' }
    : m.ref_type === 'stocktake_undo'
    ? { label: 'Отмена ревизии', badge: 'badge-warning' }
    : MOVE_LABELS[m.type] || { label: m.type, badge: 'badge-neutral' };

export const MONEY_KIND: Record<MoneyLogRow['kind'], string> = {
  sale: 'Оплата накладной',
  repayment: 'Погашение долга',
  supplier: 'Оплата поставщику'
};

export const withVariant = (name: string, variant?: string) => (variant ? `${name} (${variant})` : name);

/** Откуда пришёл и куда ушёл товар — человеческими словами */
export function moveRoute(m: ReportMove): { from: string; to: string } {
  if (m.ref_type === 'receipt_unpost') return { from: 'Склад', to: `Отмена ${m.ref_number || 'приёмки'}` };
  if (m.ref_type === 'stocktake_undo') {
    const undo = `Отмена ${m.ref_number || 'ревизии'}`;
    return m.qty >= 0 ? { from: undo, to: 'Склад' } : { from: 'Склад', to: undo };
  }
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

/** Кто или что стоит за операцией: поставщик, покупатель, причина списания */
export function movePartner(m: ReportMove): string {
  if (m.type === 'receipt') return m.note || 'Поставщик не указан';
  if (m.type === 'issue') return m.note || 'Покупатель не указан';
  if (m.type === 'initial') return m.note || '';
  if (m.type === 'writeoff') return m.note || 'Причина не указана';
  return m.note || (m.qty >= 0 ? 'Излишек' : 'Недостача');
}

/* ───── Листы Excel ───── */

export type SheetRow = Record<string, string | number>;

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

export const turnoverSheetRows = (list: TurnoverRow[]): SheetRow[] =>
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
    'Пересчёт ±': t.adjusted,
    'На конец': t.closing,
    'Закуп, ₸': t.purchase_price,
    'Сумма на конец (закуп), ₸': t.closing_cost
  }));

export const movesSheetRows = (list: ReportMove[]): SheetRow[] =>
  list.map((m) => {
    const r = moveRoute(m);
    return {
      Дата: formatDateTime(m.created_at),
      Операция: moveMeta(m).label,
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

export const salesSheetRows = (list: ProductSaleRow[]): SheetRow[] =>
  list.map((s) => ({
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

export const clientsSheetRows = (list: ClientSaleRow[]): SheetRow[] =>
  list.map((c) => ({
    Покупатель: c.name,
    Город: c.city,
    Телефон: formatPhone(c.phone),
    Накладных: c.orders_count,
    'Единиц товара': c.units,
    'Купил на, ₸': Math.round(c.revenue),
    'Оплатил сразу, ₸': Math.round(c.paid),
    'Взял в долг, ₸': Math.round(c.debt_added),
    'Погасил долг, ₸': Math.round(c.repaid),
    'Долг сейчас, ₸': c.debt_now,
    'Последняя покупка': c.last_at ? formatDateTime(c.last_at) : ''
  }));

export const suppliersSheetRows = (list: SupplierSupplyRow[]): SheetRow[] =>
  list.map((s) => ({
    Поставщик: s.name,
    Город: s.city,
    Телефон: formatPhone(s.phone),
    Приёмок: s.receipts_count,
    'Единиц товара': s.units,
    'Привезли на, ₸': s.cost,
    'Оплатили, ₸': s.paid,
    'Наш долг сейчас, ₸': s.debt_now,
    'Последняя поставка': s.last_at ? formatDateTime(s.last_at) : ''
  }));

export const moneySheetRows = (list: MoneyLogRow[]): SheetRow[] =>
  list.map((m) => ({
    Дата: formatDateTime(m.at),
    Движение: m.direction === 'in' ? 'Пришло' : 'Ушло',
    Операция: MONEY_KIND[m.kind],
    'От кого / кому': m.counterparty,
    Документ: m.doc,
    Способ: paymentMethodLabel(m.method),
    'Сумма, ₸': m.direction === 'in' ? Math.round(m.amount) : -Math.round(m.amount)
  }));

const saveBook = (wb: XLSX.WorkBook, title: string, periodLabel: string) =>
  saveWorkbook(wb, `Tarmaq — ${`${title} (${periodLabel})`.replace(/[\\/:*?"<>|]/g, '.')}.xlsx`);

/** Один раздел — один лист */
export function saveReportSection(title: string, rows: SheetRow[], periodLabel: string) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, makeSheet(rows), title.replace(/[\\/:*?[\]]/g, '.').slice(0, 31));
  saveBook(wb, title, periodLabel);
}

export const FULL_REPORT_SHEETS =
  'сводка, оборот товаров, движение, продажи, покупатели, поставщики, деньги, накладные, приёмки, остатки';

/** Весь отчёт: 10 листов */
export function saveFullReport({
  report,
  full,
  clients,
  suppliers,
  products,
  settings,
  periodLabel
}: {
  report: ReportSummary;
  full: FullReportPayload;
  clients: ClientSaleRow[];
  suppliers: SupplierSupplyRow[];
  products: Product[];
  settings: Settings;
  periodLabel: string;
}) {
  const wb = XLSX.utils.book_new();
  const money = full.money;
  const goods = { received: 0, issued: 0, writtenOff: 0 };
  for (const t of full.turnover) {
    goods.received += t.received + t.initial;
    goods.issued += t.issued;
    goods.writtenOff += t.written_off;
  }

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
    { Показатель: 'Пришло единиц (приёмки и ввод остатков)', Значение: goods.received },
    { Показатель: 'Продано (выдано) единиц', Значение: goods.issued },
    { Показатель: 'Списано единиц', Значение: goods.writtenOff },
    { Показатель: 'Приёмок проведено', Значение: full.receipts.length },
    { Показатель: '— СЕЙЧАС —', Значение: '' },
    { Показатель: 'Должны нам клиенты, ₸', Значение: report.totalReceivables },
    { Показатель: 'Мы должны поставщикам, ₸', Значение: report.totalSupplierDebt || 0 },
    { Показатель: 'Склад по закупочной цене, ₸', Значение: full.warehouseTotals.costValue },
    { Показатель: 'Склад по оптовой цене, ₸', Значение: full.warehouseTotals.wholesaleValue }
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Сводка');

  // 2. Оборот товаров: было → пришло → ушло → осталось
  XLSX.utils.book_append_sheet(wb, makeSheet(turnoverSheetRows(full.turnover)), 'Оборот товаров');

  // 3. Движение склада: каждая операция, откуда и куда
  const movesRows = movesSheetRows(full.stockMoves);
  if (full.movesTruncated) {
    movesRows.push({ Дата: 'Показаны последние 50 000 операций. Сузьте период, чтобы выгрузить остальные.' });
  }
  XLSX.utils.book_append_sheet(wb, makeSheet(movesRows), 'Движение склада');

  // 4. Продажи по товарам
  XLSX.utils.book_append_sheet(wb, makeSheet(salesSheetRows(full.productSales)), 'Продажи по товарам');

  // 5. Покупатели: кому продали
  XLSX.utils.book_append_sheet(wb, makeSheet(clientsSheetRows(clients)), 'Покупатели');

  // 6. Поставщики: от кого пришло
  XLSX.utils.book_append_sheet(wb, makeSheet(suppliersSheetRows(suppliers)), 'Поставщики');

  // 7. Деньги: откуда пришли и куда ушли
  XLSX.utils.book_append_sheet(wb, makeSheet(moneySheetRows(full.moneyLog)), 'Деньги');

  // 8. Накладные
  XLSX.utils.book_append_sheet(
    wb,
    makeSheet(
      full.orders.map((o) => ({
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
      full.receipts.map((r) => ({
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

  saveBook(wb, 'полный отчёт', periodLabel);
}
