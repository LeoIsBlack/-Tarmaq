import { useDetailLoader } from '../hooks/useDetailLoader';
import { ScreenSkeleton } from '../components/StoreSkeleton';
import { SectionSearch } from '../components/SectionSearch';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text } from '@astryxdesign/core/Text';
import { HStack } from '@astryxdesign/core/HStack';
import { countStock } from '../components/HomeCharts';
import { ServiceIcon } from '../components/ServiceIcon';
import { VStack } from '@astryxdesign/core/VStack';
import { useFreshKeys } from '../hooks/useFreshKeys';
import { Camera, CheckCircle2, ChevronRight, Minus, PackageCheck, Printer, QrCode, ScanLine, XCircle } from 'lucide-react';
import { Banner } from '../components/ui21st/Banner';
import { CircleProgress } from '../components/ui21st/CircleProgress';
import { OrderPayBadge, PayIcon, payIconModeOfOrder } from '../components/PayIcon';
import type { Client, Order, OrderItem, Product, Role, SectionStart, Settings } from '../types';
import {
  apiFetch,
  ApiError,
  formatDateTime,
  formatTenge,
  formatWhen,
  hasPhysicalKeyboard,
  isToday,
  orderStatusMeta,
  orderVersion,
  paymentMeta,
  plural,
  showName
} from '../lib/api';
import { useAccess } from '../lib/auth';
import { useShellPage } from '../lib/back';
import { haptic } from '../lib/haptics';
import { feedbackError, feedbackOk } from '../lib/feedback';
import { nativeAppInfo } from '../lib/native';
import { looksLikeOrderCode } from '../lib/scan';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';
import { Select } from '../components/Select';
import { SectionEmptyArt, SectionHero, SectionSummary } from '../components/SectionHero';
import { FormGroup, FormRow, MoreRow, useIsPhone, useListPart } from '../components/ui';

const STAFF_KEY = 'tarmaq.warehouseStaff';

type OrderData = { order: Order; items: OrderItem[]; client: Client | null };
/** warnIssued — накладную, уже выданную раньше, отсканировали снова: это повод остановиться */
type ActiveData = OrderData & { warnIssued: boolean };
type ScanResult = { ok: boolean; text: string; count?: string; itemId?: number };

/** queue — всё, что ещё не выдано */
type QueueFilter = 'queue' | 'ready' | 'new' | 'today' | 'issued';
const QUEUE_FILTERS: { value: QueueFilter; label: string }[] = [
  { value: 'queue', label: 'Вся очередь' },
  { value: 'ready', label: 'К выдаче' },
  { value: 'new', label: 'Ждут оплаты' },
  { value: 'today', label: 'Выданы сегодня' },
  { value: 'issued', label: 'Все выданные' }
];

function readStaff(): string {
  try {
    return localStorage.getItem(STAFF_KEY) || '';
  } catch {
    return '';
  }
}
function saveStaff(name: string) {
  try {
    localStorage.setItem(STAFF_KEY, name);
  } catch {
    // приватный режим браузера: имя просто не запомнится
  }
}

const statusRank: Record<string, number> = { ready: 0, new: 1, issued: 2, cancelled: 3 };

interface WarehouseToolsProps {
  products: Product[];
  openStocktakes: number;
  onOpen: (role: Role, start?: SectionStart) => void;
}

function WarehouseTools({ products, openStocktakes, onOpen }: WarehouseToolsProps) {
  const stock = useMemo(() => countStock(products), [products]);
  const button = { as: 'button', type: 'button' } as const;
  const filters = [
    { view: 'low', label: 'Мало на складе', count: stock.low + stock.none },
    { view: 'zero', label: 'Нет в наличии', count: stock.none }
  ] as const;
  const tools = [
    { role: 'stocktake', label: 'Ревизия' },
    { role: 'labels', label: 'Этикетки' }
  ] as const;
  return (
    <section className="t-panel divide-y divide-line overflow-hidden" aria-label="Товары и остатки">
      <HStack {...button} vAlign="center" gap={2} onClick={() => onOpen('products')}
        className="w-full cursor-pointer px-4 py-3 hover:bg-row-hover">
        <ServiceIcon name="products" className="size-7" />
        <Text weight="semibold" className="text-base text-ink">Каталог товаров</Text>
        <Text hasTabularNumbers className="ml-auto text-muted">{stock.total.toLocaleString('ru-RU')}</Text>
        <ChevronRight aria-hidden className="size-4 text-muted" />
      </HStack>
      <HStack className="divide-x divide-line">
        {filters.map(({ view, label, count }) => (
          <HStack key={view} {...button} vAlign="center" gap={1}
            onClick={() => onOpen('products', { view })}
            className="min-h-12 min-w-0 flex-1 cursor-pointer px-3 py-1 text-left hover:bg-row-hover">
            <Text size="sm" className="mr-auto min-w-0 text-balance text-muted">{label}</Text>
            <Text hasTabularNumbers weight="semibold" className="text-ink">{count.toLocaleString('ru-RU')}</Text>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
          </HStack>
        ))}
      </HStack>
      <HStack className="divide-x divide-line">
        {tools.map(({ role, label }) => (
          <HStack key={role} {...button} vAlign="center" hAlign="center" gap={1}
            onClick={() => onOpen(role)} className="min-h-13 min-w-0 flex-1 cursor-pointer hover:bg-row-hover">
            <ServiceIcon name={role} className="size-7" />
            <Text size="sm" weight="semibold" className="text-ink">{label}</Text>
            {role === 'stocktake' && openStocktakes > 0 && (
              <Text weight="semibold" className="text-xs rounded-full bg-count px-1.5 text-white">{openStocktakes}</Text>
            )}
          </HStack>
        ))}
      </HStack>
    </section>
  );
}

interface WarehouseViewProps extends WarehouseToolsProps {
  isActive?: boolean;
  start?: SectionStart | null;
  orders: Order[];
  settings: Settings;
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function WarehouseView({ isActive = true, start, orders, settings, onRefreshAll, onNotify, ...tools }: WarehouseViewProps) {
  const isPhone = useIsPhone();
  const acc = useAccess();
  // На ТСД сканер свой, на кнопке: большая кнопка камеры там только занимала бы место
  const tsd = Boolean(nativeAppInfo()?.tsd);
  const [filter, setFilter] = useState<QueueFilter>('queue');
  // Новая накладная или «оплачена — можно выдавать» — строка мягко подсвечивается
  const freshRows = useFreshKeys(useMemo(() => orders.map((o) => `${o.id}:${o.status}`), [orders]));
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  // Строку подсвечиваем и открываем по Enter, только если её выбрали стрелками или что-то ввели в поиск
  const [navigated, setNavigated] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  // Вошли под своим именем — оно и пойдёт в накладную; без входа имя вписывают один раз
  const [staffDraft, setStaffDraft] = useState(readStaff);
  const staff = acc.staff?.name || staffDraft.trim();
  const [issuing, setIssuing] = useState(false);
  const [lastScan, setLastScan] = useState<ScanResult | null>(null);
  const scanResultTimer = useRef<number | null>(null);
  const [activeData, setActiveData] = useState<ActiveData | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const { opening, load, cancel } = useDetailLoader<OrderData>(isActive);
  const title = activeData?.order.order_number ?? (opening ? 'Накладная' : null);
  useShellPage(isActive ? title : null, () => {
    cancel();
    setActiveData(null);
  }, () => renderList());

  useEffect(() => {
    if (isActive && !activeData && hasPhysicalKeyboard()) searchRef.current?.focus({ preventScroll: true });
  }, [activeData, isActive]);

  useEffect(
    () => () => {
      if (scanResultTimer.current) window.clearTimeout(scanResultTimer.current);
    },
    []
  );

  const kpis = useMemo(
    () => ({
      ready: orders.filter((o) => o.status === 'ready').length,
      waiting: orders.filter((o) => o.status === 'new').length,
      issued: orders.filter((o) => o.status === 'issued').length,
      issuedToday: orders.filter((o) => o.status === 'issued' && isToday(o.issued_at)).length
    }),
    [orders]
  );

  const query = search.trim().toLowerCase();
  const displayedOrders = useMemo(() => {
    // Ищут накладную, а не раздел: поиск смотрит везде, и в очереди, и среди выданных.
    // Готовые к выдаче — первыми, неоплаченные — ниже: их всё равно нельзя выдать
    const list = query
      ? orders.filter(
          (o) =>
            o.order_number.toLowerCase().includes(query) ||
            o.client_name.toLowerCase().includes(query) ||
            o.qr_token.toLowerCase().includes(query)
        )
      : orders.filter((o) =>
          filter === 'queue'
            ? o.status === 'ready' || o.status === 'new'
            : filter === 'today'
            ? o.status === 'issued' && isToday(o.issued_at)
            : o.status === filter
        );
    return [...list].sort((a, b) => (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9));
  }, [orders, filter, query]);
  const page = useListPart(displayedOrders, `${filter}|${query}`);

  useEffect(() => {
    setActiveIndex(0);
    setNavigated(false);
  }, [filter, search]);
  const highlightIdx = navigated || query ? activeIndex : -1;
  /** Нажали на показатель: только эти накладные; ещё раз — снова вся очередь */
  const toggleFilter = (next: QueueFilter) => {
    setSearch('');
    setFilter((f) => (f === next || (next === 'today' && f === 'issued') ? 'queue' : next));
  };

  // Пока накладная открыта, продавец мог принять оплату или офис — отменить её: обновляем экран
  const activeRef = useRef<ActiveData | null>(null);
  activeRef.current = activeData;
  const activeId = activeData?.order.id;
  const liveOrder = activeId ? orders.find((o) => o.id === activeId) : undefined;
  const liveVersion = liveOrder ? orderVersion(liveOrder) : '';
  useEffect(() => {
    const current = activeRef.current;
    if (!current || !liveVersion || orderVersion(current.order) === liveVersion) return;
    let cancelled = false;
    apiFetch<OrderData>(`/api/orders/${current.order.id}`)
      .then((fresh) => {
        const now = activeRef.current;
        if (cancelled || !now || now.order.id !== fresh.order.id) return;
        const becamePayable = current.order.payment_status === 'unpaid' && fresh.order.payment_status !== 'unpaid';
        setActiveData({ ...fresh, warnIssued: now.warnIssued });
        if (becamePayable && fresh.order.status === 'ready') {
          feedbackOk();
          onNotify('success', `${fresh.order.order_number} оплачена`, 'Можно проверять и выдавать');
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [liveVersion]);

  const showScanResult = (result: ScanResult) => {
    setLastScan(result);
    if (scanResultTimer.current) window.clearTimeout(scanResultTimer.current);
    scanResultTimer.current = window.setTimeout(() => setLastScan(null), result.ok ? 2500 : 6000);
  };

  const fetchOrderByCode = (code: string) =>
    apiFetch<OrderData & { alreadyIssued: boolean }>(`/api/orders/by-qr?code=${encodeURIComponent(code)}`);

  // Накладную открыли сканом QR: если она уже выдана — громко предупреждаем
  const openScannedOrder = (res: OrderData) => {
    setSearch('');
    setLastScan(null);
    const issued = res.order.status === 'issued';
    setActiveData({ ...res, warnIssued: issued });
    if (issued) {
      feedbackError();
    } else if (res.order.payment_status === 'unpaid' || res.order.status === 'cancelled') {
      feedbackError();
    } else {
      feedbackOk();
    }
  };

  const handleCode = async (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    setScannerOpen(false);

    // Открыта накладная: каждый скан товара — 1 шт (коробка — сколько в ней штук)
    const current = activeRef.current;
    if (current && current.order.status !== 'issued' && !looksLikeOrderCode(code)) {
      try {
        const res = await apiFetch<OrderData & { scanned_item_id: number; scanned_units: number }>(
          `/api/orders/${current.order.id}/scan`,
          { method: 'POST', body: JSON.stringify({ code }) }
        );
        setActiveData({ order: res.order, items: res.items, client: res.client, warnIssued: false });
        const item = res.items.find((it) => it.id === res.scanned_item_id);
        feedbackOk();
        showScanResult({
          ok: true,
          itemId: res.scanned_item_id,
          text: item ? item.product_name : 'Принято',
          // Скан коробки сразу добавляет несколько штук — это должно быть видно
          count: item ? `${res.scanned_units > 1 ? `+${res.scanned_units}, ` : ''}${item.picked_qty} из ${item.qty}` : undefined
        });
      } catch (err) {
        // Это может быть номер другой накладной, например «1002»
        if (err instanceof ApiError && err.code === 'UNKNOWN_CODE' && /^\d{1,6}$/.test(code)) {
          try {
            openScannedOrder(await fetchOrderByCode(code));
            return;
          } catch {
            // покажем ошибку скана ниже
          }
        }
        feedbackError();
        showScanResult({ ok: false, text: err instanceof Error ? err.message : 'Не удалось отметить товар' });
      }
      return;
    }

    try {
      openScannedOrder(await fetchOrderByCode(code));
    } catch (err) {
      feedbackError();
      onNotify('error', 'Накладная не найдена', err instanceof Error ? err.message : undefined);
    }
  };

  useBarcodeWedge(handleCode, isActive && !scannerOpen && !invoiceOpen);

  // QR отсканировали или накладную выбрали на главном экране: открываем её сразу
  const startRef = useRef(start);
  useEffect(() => {
    const from = startRef.current;
    if (from?.code) {
      startRef.current = null;
      void handleCode(from.code);
    } else if (from?.orderId) void openOrderById(from.orderId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openOrderById = async (orderId: number) => {
    try {
      const res = await load(`/api/orders/${orderId}`);
      if (!res) return;
      setLastScan(null);
      setActiveData({ ...res, warnIssued: false });
    } catch (err) {
      onNotify('error', 'Не удалось открыть накладную', err instanceof Error ? err.message : undefined);
    }
  };

  const handleQueueKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && displayedOrders.length > 0) {
      e.preventDefault();
      // Первое нажатие только показывает текущую строку, дальше — шаг вниз
      if (highlightIdx < 0) setNavigated(true);
      else setActiveIndex((i) => Math.min(page.shown.length - 1, i + 1));
    } else if (e.key === 'ArrowUp' && displayedOrders.length > 0) {
      e.preventDefault();
      if (highlightIdx < 0) setNavigated(true);
      else setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = search.trim();
      if (trimmed && (looksLikeOrderCode(trimmed) || /^\d+$/.test(trimmed))) {
        handleCode(trimmed);
      } else if (highlightIdx >= 0 && displayedOrders[highlightIdx]) {
        openOrderById(displayedOrders[highlightIdx].id);
      } else if (trimmed) {
        handleCode(trimmed);
      }
    }
  };

  // Ручная отметка: уменьшать можно всегда, увеличивать — только товары без штрихкода
  const setPicked = async (item: OrderItem, pickedQty: number) => {
    const current = activeRef.current;
    if (!current || current.order.status === 'issued') return;
    try {
      const res = await apiFetch<OrderData>(`/api/orders/${current.order.id}/pick`, {
        method: 'POST',
        body: JSON.stringify({ item_id: item.id, picked_qty: pickedQty })
      });
      setActiveData({ ...res, warnIssued: false });
    } catch (err) {
      feedbackError();
      showScanResult({ ok: false, text: err instanceof Error ? err.message : 'Не удалось отметить' });
    }
  };

  const issueOrder = async () => {
    const current = activeRef.current;
    if (!current || issuing) return;
    setIssuing(true);
    try {
      const res = await apiFetch<OrderData>(`/api/orders/${current.order.id}/issue`, {
        method: 'POST',
        body: JSON.stringify({ issued_by: staff || 'Кладовщик' })
      });
      setActiveData({ ...res, warnIssued: false });
      setLastScan(null);
      feedbackOk();
      await onRefreshAll();
    } catch (err) {
      feedbackError();
      if (err instanceof ApiError && err.code === 'ALREADY_ISSUED') {
        onNotify('error', 'Уже выдана', err.message);
        await openOrderById(current.order.id);
      } else {
        onNotify('error', 'Выдать нельзя', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setIssuing(false);
    }
  };

  // ---------- Проверка накладной ----------
  let detail;
  if (activeData) {
    const { order, items, client, warnIssued } = activeData;
    const isIssued = order.status === 'issued';
    const isCancelled = order.status === 'cancelled';
    const isUnpaid = order.payment_status === 'unpaid';
    const totalUnits = items.reduce((s, it) => s + it.qty, 0);
    const pickedUnits = items.reduce((s, it) => s + Math.min(it.picked_qty, it.qty), 0);
    const leftUnits = totalUnits - pickedUnits;
    const allPicked = leftUnits === 0;
    const canIssue = !isIssued && !isCancelled && !isUnpaid && allPicked;
    // Непроверенные сверху и по полкам — так короче путь по складу
    const sortedItems = [...items].sort((a, b) => {
      const da = a.picked_qty >= a.qty ? 1 : 0;
      const db = b.picked_qty >= b.qty ? 1 : 0;
      if (da !== db) return da - db;
      return (a.shelf || '').localeCompare(b.shelf || '', 'ru', { numeric: true });
    });

    const open = !isIssued && !isCancelled;
    const hasShelves = items.some((it) => it.shelf);

    detail = (
      <div className="screen-fill space-y-3">
        <div className="flex items-start gap-3 px-1">
          <div className="min-w-0 flex-1">
            <div className="text-[20px] font-bold leading-6 tracking-tight text-ink break-words line-clamp-2">{order.client_name}</div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-muted tabular-nums">
              <span className="text-[15px] font-semibold text-ink">{formatTenge(order.total_amount)}</span>
              {!isUnpaid && !isCancelled && <OrderPayBadge order={order} />}
              <span>{formatWhen(order.created_at)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setInvoiceOpen(true)}
            className="bar-btn shrink-0"
            aria-label="Напечатать накладную"
            title="Напечатать накладную"
          >
            <Printer className="h-5 w-5" />
          </button>
        </div>

        {isIssued && warnIssued && (
          <Banner variant="danger" size="lg" role="alert">
            <div className="text-[17px] font-bold text-danger">Уже выдана. Повторно не выдавать</div>
            <div className="text-[14px] text-ink mt-0.5">
              {formatDateTime(order.issued_at)}, {order.issued_by || 'Кладовщик'}
            </div>
          </Banner>
        )}

        {isIssued && !warnIssued && (
          <Banner variant="success" size="lg" icon={<CheckCircle2 className="h-6 w-6 text-success" />}>
            <div className="text-[16px] font-semibold text-ink">
              Выдана {formatDateTime(order.issued_at)}, {order.issued_by || 'Кладовщик'}
            </div>
            <div className="text-[13px] text-muted">Можно сканировать следующую накладную</div>
          </Banner>
        )}

        {isCancelled && (
          <Banner variant="danger" size="lg" role="alert">
            <div className="text-[17px] font-bold text-danger">Накладная отменена. Не выдавать</div>
          </Banner>
        )}

        {open && isUnpaid && (
          <Banner variant="warning" size="lg" role="alert">
            <div className="text-[17px] font-bold text-warning">Не оплачена</div>
            <div className="text-[14px] text-ink mt-0.5">
              Отправьте клиента к продавцу. Как только оплату примут, экран обновится сам.
            </div>
          </Banner>
        )}

        {/* Телефон: сколько проверено, список, внизу под пальцем — результат скана и выдача. Компьютер: всё это в колонке справа */}
        <div className={open ? 'pick-layout' : ''}>
          {open && (
            <div className="pick-side">
              <div className="pick-progress flex items-center gap-3.5">
                <CircleProgress
                  progress={totalUnits > 0 ? pickedUnits / totalUnits : 0}
                  size={44}
                  radius={18}
                  strokeWidth={4}
                  indicatorClassName={allPicked ? 'text-success' : 'text-accent'}
                />
                <div className="min-w-0">
                  <div className="text-[13px] text-muted">Проверено</div>
                  <div className="text-[26px] font-bold leading-8 tracking-tight tabular-nums">
                    {pickedUnits} <span className="text-muted">из {totalUnits} шт</span>
                  </div>
                </div>
              </div>

              <div className="pick-bar space-y-2.5">
                <div
                  key={lastScan ? `${lastScan.ok}-${lastScan.text}-${pickedUnits}` : 'idle'}
                  className={`min-h-11 rounded-[10px] px-3 py-2.5 text-[15px] font-medium flex items-center gap-2.5 ${
                    !lastScan
                      ? 'bg-fill text-muted'
                      : lastScan.ok
                      ? 'bg-success-soft text-success line-added'
                      : 'bg-danger-soft text-danger scan-error'
                  }`}
                  role="status"
                  aria-live="assertive"
                >
                  {!lastScan ? (
                    <>
                      <ScanLine className="h-5 w-5 shrink-0" />
                      <span className="min-w-0">{allPicked ? 'Всё проверено, можно выдавать' : 'Сканируйте товар: 1 скан = 1 шт'}</span>
                    </>
                  ) : lastScan.ok ? (
                    <>
                      <CheckCircle2 className="h-5 w-5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{lastScan.text}</span>
                      {lastScan.count && <span className="shrink-0 font-bold tabular-nums">{lastScan.count}</span>}
                    </>
                  ) : (
                    <>
                      <XCircle className="h-5 w-5 shrink-0" />
                      <span className="min-w-0">{lastScan.text}</span>
                    </>
                  )}
                </div>
                <div className="flex gap-2">
                  {!allPicked && (
                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      aria-label="Сканировать товар камерой"
                      title="Сканировать камерой"
                      className="t-btn-secondary shrink-0 !h-[52px] !w-[52px] !px-0 !rounded-[14px]"
                    >
                      <Camera className="h-6 w-6" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!canIssue || issuing}
                    onClick={issueOrder}
                    className={`t-btn-primary min-w-0 flex-1 !h-[52px] !text-[17px] !rounded-[14px] ${canIssue && !issuing ? 'btn-ready' : ''}`}
                  >
                    {canIssue && <PackageCheck className="h-5 w-5" />}
                    {issuing
                      ? 'Выдаём…'
                      : isUnpaid
                      ? 'Сначала оплата'
                      : allPicked
                      ? 'Выдать клиенту'
                      : `Осталось ${leftUnits} шт`}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className={open ? 'pick-list space-y-3' : ''}>
            <ul className="t-panel overflow-hidden divide-y divide-line">
              {sortedItems.map((it) => {
                const done = it.picked_qty >= it.qty;
                const flash = lastScan?.ok && lastScan.itemId === it.id;
                const boxes = it.pack_size > 1 ? Math.floor(it.qty / it.pack_size) : 0;
                const rem = boxes > 0 ? it.qty % it.pack_size : 0;
                return (
                  <li
                    key={it.id}
                    className={`flex items-center gap-3 px-3.5 sm:px-4 py-3 ${done && open ? 'bg-success-soft' : ''} ${flash ? 'line-added' : ''}`}
                  >
                    {hasShelves && (
                      <span
                        className="shrink-0 min-w-12 max-w-20 truncate text-center rounded-[4px] bg-ink px-1.5 py-1 text-[12px] font-bold tracking-[0.02em] text-white tabular-nums"
                        title="Полка"
                      >
                        {it.shelf || '—'}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className={`text-[15px] font-semibold leading-snug ${done && open ? 'text-success' : 'text-ink'}`}>
                        {showName(it.product_name)}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-muted tabular-nums">
                        {boxes > 0 && (
                          <span className="font-medium text-ink">
                            {boxes} кор.{rem > 0 ? ` и ${rem} шт` : ''}
                          </span>
                        )}
                        <span>{it.barcode || (open ? 'Без штрихкода, отметьте вручную' : 'Без штрихкода')}</span>
                      </div>
                    </div>
                    {open && it.picked_qty > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          haptic('tap');
                          setPicked(it, it.picked_qty - 1);
                        }}
                        className="h-11 w-11 shrink-0 rounded-full bg-fill text-ink flex items-center justify-center cursor-pointer hover:bg-line"
                        aria-label={`Убрать 1 шт: ${it.product_name}`}
                        title="Убрать лишний скан"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                    )}
                    <div className="shrink-0 text-right tabular-nums min-w-[56px]">
                      {done || !open ? (
                        <span className={`inline-flex items-center gap-1 text-[17px] font-bold ${open ? 'text-success' : 'text-ink'}`}>
                          {open && <CheckCircle2 className="h-5 w-5" />}
                          {it.qty}
                        </span>
                      ) : (
                        <span className="text-[17px] font-bold whitespace-nowrap">
                          <span className={it.picked_qty > 0 ? 'text-accent' : 'text-muted'}>{it.picked_qty}</span>
                          <span className="text-ink"> / {it.qty}</span>
                        </span>
                      )}
                      <div className="text-[12px] text-muted">{it.unit}</div>
                    </div>
                    {open && !it.barcode && !done && (
                      <button type="button" onClick={() => setPicked(it, it.qty)} className="t-btn-secondary t-btn-sm shrink-0">
                        Отметить
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>

            {open && !acc.staff && (
              <FormGroup>
                <FormRow label="Кто выдаёт">
                  <input
                    value={staffDraft}
                    maxLength={60}
                    placeholder="Ваше имя"
                    className="t-input w-full"
                    onChange={(e) => {
                      setStaffDraft(e.target.value);
                      saveStaff(e.target.value.trim());
                    }}
                    onKeyDown={(e) => {
                      // Enter снимает фокус: следующий скан товара не попадёт в это поле
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                  />
                </FormRow>
              </FormGroup>
            )}
          </div>
        </div>

        <BarcodeScannerModal
          open={scannerOpen}
          title="Сканируйте товар"
          hint="Один скан добавляет 1 шт. QR другой накладной откроет её."
          onDetected={handleCode}
          onClose={() => setScannerOpen(false)}
        />

        <InvoiceA4Modal
          open={invoiceOpen}
          order={order}
          items={items}
          client={client}
          settings={settings}
          onClose={() => setInvoiceOpen(false)}
          onNotify={(title, detail) => onNotify('info', title, detail)}
        />
      </div>
    );
  }

  // ---------- Очередь ----------
  const renderList = () => (
    <VStack gap={3} className="screen-fill">
      {acc.access === 'owner' && <WarehouseTools {...tools} />}
      <SectionSummary>
        <SectionHero
          main={{
            label: 'К выдаче',
            value: kpis.ready,
            hint: 'Оплачены',
            selected: !query && filter === 'ready',
            onClick: () => toggleFilter('ready')
          }}
          caption={plural(kpis.ready, 'накладная', 'накладные', 'накладных')}
          illustration={{ src: '/brand/warehouse-racks.webp', width: 720, height: 480 }}
          metrics={[
            {
              label: 'Ждут оплаты',
              value: kpis.waiting,
              hint: 'Выдавать нельзя',
              selected: !query && filter === 'new',
              onClick: () => toggleFilter('new')
            },
            {
              label: 'Выдано сегодня',
              value: kpis.issuedToday,
              hint: kpis.issued > 0 ? `Всего ${kpis.issued.toLocaleString('ru-RU')}` : undefined,
              selected: !query && (filter === 'today' || filter === 'issued'),
              onClick: () => toggleFilter('today')
            }
          ]}
        />

        <section aria-label="Поиск накладной" className="t-toolbar lg:flex-col lg:flex-nowrap lg:items-stretch lg:justify-center lg:gap-3 lg:p-6">
          <Text weight="semibold" className="hidden text-lg lg:block">Найти накладную</Text>
          <SectionSearch
            active={isActive && !activeData}
            inputRef={searchRef}
            label="Номер накладной или клиент"
            placeholder={tsd ? 'Поиск' : 'Номер или клиент'}
            hints={tsd ? undefined : ['Номер накладной', 'Имя клиента']}
            value={search}
            onChange={setSearch}
            onKeyDown={handleQueueKeyDown}
            className="sm:min-w-52 lg:flex-none"
          />

          {!isPhone && (
            <Select<QueueFilter>
              ariaLabel="Какие накладные показать"
              value={filter}
              onChange={(v) => {
                setSearch('');
                setFilter(v);
              }}
              className="w-45 lg:w-full"
              options={QUEUE_FILTERS}
            />
          )}

          {(!isPhone || tsd) && (
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="t-btn-primary"
            >
              <QrCode className="h-5 w-5 sm:h-4 sm:w-4" />
              <Text type="inherit" color="inherit" className="sm:hidden">Скан QR</Text>
              <Text type="inherit" color="inherit" className="max-sm:hidden">Сканировать QR</Text>
            </button>
          )}
        </section>
      </SectionSummary>

      <div className="t-panel overflow-hidden">
        <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
          <table className="t-table">
            <thead className="max-sm:hidden">
              <tr>
                <th className="text-left">Накладная</th>
                <th className="text-left">Клиент</th>
                <th className="text-left max-xl:hidden">Время</th>
                <th className="text-right max-xl:hidden">Товаров</th>
                <th className="text-left">Статус</th>
                <th className="text-right">Сумма</th>
                <th className="w-px" />
              </tr>
            </thead>
            <tbody>
              {displayedOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center !py-4 sm:!py-6 px-4 text-sm text-muted">
                    <VStack hAlign="center" gap={2} className="mx-auto max-w-md">
                      {!query && <SectionEmptyArt />}
                      {query ? (
                        <>
                          <Text weight="semibold">Накладная не найдена</Text>
                          <Text color="inherit" size="sm" justify="center">Проверьте номер документа, имя клиента или отсканируйте QR-код с бумажной накладной.</Text>
                          <button type="button" onClick={() => setSearch('')} className="t-btn-secondary mt-1">
                            Сбросить поиск
                          </button>
                        </>
                      ) : filter === 'today' || filter === 'issued' ? (
                        <>
                          <Text weight="semibold">Сегодня выдач ещё не было</Text>
                          <Text color="inherit" size="sm" justify="center">Отсканируйте QR оплаченной накладной клиента или перейдите к очереди к выдаче.</Text>
                          <button type="button" onClick={() => setFilter('ready')} className="t-btn-secondary mt-1">
                            Показать очередь к выдаче
                          </button>
                        </>
                      ) : (
                        <>
                          <Text weight="semibold">
                            {filter === 'new' ? 'Все накладные уже оплачены' : 'Очередь к выдаче пуста'}
                          </Text>
                          <Text color="inherit" size="sm" justify="center">Когда касса подтвердит оплату заказа, накладная сразу появится здесь.</Text>
                        </>
                      )}
                    </VStack>
                  </td>
                </tr>
              ) : (
                page.shown.map((o, idx) => {
                  const st = orderStatusMeta(o.status);
                  const when = formatWhen(o.status === 'issued' ? o.issued_at : o.created_at);
                  return (
                    <tr
                      key={o.id}
                      onClick={() => {
                        setActiveIndex(idx);
                        openOrderById(o.id);
                      }}
                      className={`cursor-pointer ${idx === highlightIdx ? 't-row-active' : ''} ${
                        freshRows.has(`${o.id}:${o.status}`) ? 'row-fresh' : ''
                      }`}
                    >
                      <td className="font-semibold text-ink tabular-nums whitespace-nowrap max-sm:hidden">
                        {o.order_number}
                        <div className="xl:hidden text-[12px] font-normal text-muted">{when}</div>
                      </td>
                      <td className="w-full max-w-0">
                        <div className="sm:hidden flex gap-x-2 text-[12px] text-muted tabular-nums">
                          <span>{o.order_number}</span>
                          <span>{when}</span>
                        </div>
                        <div className="line-clamp-2 break-words text-ink max-sm:font-semibold">{o.client_name}</div>
                        <div className="max-sm:hidden xl:hidden text-[12px] text-muted tabular-nums">{o.total_qty || 0} шт</div>
                        <div className="sm:hidden mt-1 flex items-center gap-2 text-[13px] text-muted tabular-nums">
                          <span className={`t-badge ${st.badgeClass}`}>{st.label}</span>
                          {o.total_qty || 0} шт
                        </div>
                      </td>
                      <td className="text-[13px] text-muted tabular-nums whitespace-nowrap max-xl:hidden">{when}</td>
                      <td className="text-right text-[13px] text-muted tabular-nums whitespace-nowrap max-xl:hidden">{o.total_qty || 0} шт</td>
                      <td className="max-sm:hidden">
                        <span className={`t-badge ${st.badgeClass} whitespace-nowrap`}>{st.label}</span>
                      </td>
                      <td className="text-right font-semibold tabular-nums text-ink whitespace-nowrap max-sm:hidden">
                        <span className="inline-flex items-center justify-end gap-1.5" title={paymentMeta(o).label}>
                          <PayIcon mode={payIconModeOfOrder(o)} className="h-4 w-4" />
                          {formatTenge(o.total_amount)}
                        </span>
                      </td>
                      <td className="text-right whitespace-nowrap">
                        {/* Телефон и планшет: строка открывается касанием, кнопка не нужна — только стрелка, как в списках iOS */}
                        <ChevronRight className="lg:hidden h-5 w-5 text-faint inline-block" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openOrderById(o.id);
                          }}
                          className={`max-lg:!hidden t-btn-secondary t-btn-sm ${o.status === 'ready' ? 'is-tint' : ''}`}
                        >
                          {o.status === 'ready' ? 'Проверить' : 'Открыть'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
              <MoreRow rest={page.rest} onMore={page.more} colSpan={7} />
              {/* На телефоне списка фильтров нет: вся история выдачи открывается отсюда */}
              {isPhone && !query && filter === 'today' && kpis.issued > kpis.issuedToday && (
                <tr>
                  <td colSpan={7} className="!p-0">
                    <button
                      type="button"
                      onClick={() => setFilter('issued')}
                      className="h-12 w-full text-[15px] font-medium text-accent cursor-pointer"
                    >
                      Все выданные накладные
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Телефон: главное действие склада — внизу, под большим пальцем */}
      {isPhone && !tsd && (
        <VStack className={displayedOrders.length ? 'screen-bar' : 'mt-auto'}>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="t-btn-primary thumb-btn w-full"
          >
            <QrCode className="h-5 w-5" />
            Сканировать QR накладной
          </button>
        </VStack>
      )}

      <BarcodeScannerModal
        open={!activeData && scannerOpen}
        title="Сканируйте QR накладной"
        hint="С бумажной накладной или с телефона клиента"
        onDetected={handleCode}
        onClose={() => setScannerOpen(false)}
      />
    </VStack>
  );
  if (opening && !activeData) return <ScreenSkeleton immediate label="Открываем накладную…" />;
  return detail ?? renderList();
}
