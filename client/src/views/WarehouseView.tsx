import { useEffect, useMemo, useRef, useState } from 'react';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { useFreshKeys } from '../hooks/useFreshKeys';
import { ArrowLeft, Camera, CheckCircle2, Minus, PackageCheck, Printer, QrCode, ScanLine, XCircle } from 'lucide-react';
import { Banner } from '../components/ui21st/Banner';
import { CircleProgress } from '../components/ui21st/CircleProgress';
import { OrderPayBadge, PayIcon, payIconModeOfOrder } from '../components/PayIcon';
import type { Client, Order, OrderItem, Product, Settings } from '../types';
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
  paymentMeta
} from '../lib/api';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';
import { KpiCard } from '../components/ui';

const STAFF_KEY = 'tarmaq.warehouseStaff';

type OrderData = { order: Order; items: OrderItem[]; client: Client | null };
/** warnIssued — накладную, уже выданную раньше, отсканировали снова: это повод остановиться */
type ActiveData = OrderData & { warnIssued: boolean };
type ScanResult = { ok: boolean; text: string; itemId?: number };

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

let audioCtx: AudioContext | null = null;
function tone(freq: number, ms: number, type: OscillatorType = 'sine', volume = 0.08) {
  try {
    audioCtx = audioCtx || new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = volume;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + ms / 1000);
  } catch {
    // звук недоступен
  }
}
function feedbackOk() {
  tone(1320, 90);
}
function feedbackError() {
  tone(220, 350, 'square', 0.06);
  try {
    navigator.vibrate?.([120, 60, 120]);
  } catch {
    // вибрация недоступна
  }
}

const looksLikeOrderCode = (code: string) =>
  code.includes(':') || code.includes('/pass/') || /^(tm|qo)-\d+$/i.test(code);

interface WarehouseViewProps {
  orders: Order[];
  products: Product[];
  settings: Settings;
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function WarehouseView({ orders, settings, onRefreshAll, onNotify }: WarehouseViewProps) {
  const [queueTab, setQueueTab] = useState<'pending' | 'issued'>('pending');
  // Новая накладная или «оплачена — можно выдавать» — строка мягко подсвечивается
  const freshRows = useFreshKeys(useMemo(() => orders.map((o) => `${o.id}:${o.status}`), [orders]));
  const [qrInput, setQrInput] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  // Строку подсвечиваем и открываем по Enter, только если её выбрали стрелками или что-то ввели в поиск
  const [navigated, setNavigated] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [staff, setStaff] = useState(readStaff);
  const [editingStaff, setEditingStaff] = useState(() => !readStaff());
  const [issuing, setIssuing] = useState(false);
  const [lastScan, setLastScan] = useState<ScanResult | null>(null);
  const scanResultTimer = useRef<number | null>(null);
  const [activeData, setActiveData] = useState<ActiveData | null>(null);
  const qrInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!activeData && hasPhysicalKeyboard()) qrInputRef.current?.focus();
  }, [activeData]);

  useEffect(
    () => () => {
      if (scanResultTimer.current) window.clearTimeout(scanResultTimer.current);
    },
    []
  );

  // Готовые к выдаче — первыми, неоплаченные — ниже: их всё равно нельзя выдать
  const pendingOrders = useMemo(
    () =>
      orders
        .filter((o) => o.status === 'ready' || o.status === 'new')
        .sort((a, b) => (a.status === b.status ? 0 : a.status === 'ready' ? -1 : 1)),
    [orders]
  );
  const issuedOrders = useMemo(() => orders.filter((o) => o.status === 'issued'), [orders]);
  const kpis = useMemo(
    () => ({
      ready: orders.filter((o) => o.status === 'ready').length,
      waiting: orders.filter((o) => o.status === 'new').length,
      issuedToday: issuedOrders.filter((o) => isToday(o.issued_at)).length
    }),
    [orders, issuedOrders]
  );

  const displayedOrders = useMemo(() => {
    const base = queueTab === 'pending' ? pendingOrders : issuedOrders;
    const q = qrInput.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (o) =>
        o.order_number.toLowerCase().includes(q) ||
        o.client_name.toLowerCase().includes(q) ||
        o.qr_token.toLowerCase().includes(q)
    );
  }, [queueTab, pendingOrders, issuedOrders, qrInput]);

  useEffect(() => {
    setActiveIndex(0);
    setNavigated(false);
  }, [queueTab, qrInput]);
  const highlightIdx = navigated || qrInput.trim() ? activeIndex : -1;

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
    setQrInput('');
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
          text: item
            ? `${item.product_name} · ${item.picked_qty} из ${item.qty}${res.scanned_units > 1 ? ` (коробка +${res.scanned_units})` : ''}`
            : 'Принято'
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

  useBarcodeWedge(handleCode, !scannerOpen && !invoiceOpen);

  const openOrderById = async (orderId: number) => {
    try {
      const res = await apiFetch<OrderData>(`/api/orders/${orderId}`);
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
      else setActiveIndex((i) => Math.min(displayedOrders.length - 1, i + 1));
    } else if (e.key === 'ArrowUp' && displayedOrders.length > 0) {
      e.preventDefault();
      if (highlightIdx < 0) setNavigated(true);
      else setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = qrInput.trim();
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
        body: JSON.stringify({ issued_by: staff.trim() || 'Кладовщик' })
      });
      setActiveData({ ...res, warnIssued: false });
      setLastScan(null);
      feedbackOk();
      await onRefreshAll();
      onNotify('success', `${res.order.order_number} выдана`, 'Остатки списаны');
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

  const commitStaff = () => {
    const name = staff.trim();
    setStaff(name);
    saveStaff(name);
    if (name) setEditingStaff(false);
  };

  // ---------- Проверка накладной ----------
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

    return (
      <div className="space-y-3 max-w-3xl mx-auto pb-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveData(null)}
            className="t-btn-secondary !px-3 !bg-white !border !border-line hover:!bg-fill-2"
            aria-label="К очереди"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Очередь</span>
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-[20px] font-bold tracking-tight leading-tight tabular-nums">{order.order_number}</div>
            <div className="text-[13px] text-muted truncate">
              {order.client_name} · {formatTenge(order.total_amount)}
            </div>
          </div>
          {!isUnpaid && !isCancelled && <OrderPayBadge order={order} />}
          <button
            type="button"
            onClick={() => setInvoiceOpen(true)}
            className="t-btn-secondary !px-3 !bg-white !border !border-line hover:!bg-fill-2"
            aria-label="Печать накладной A4"
            title="Печать A4"
          >
            <Printer className="h-4 w-4" />
          </button>
        </div>

        {isIssued && warnIssued && (
          <Banner variant="danger" size="lg" role="alert">
            <div className="text-[17px] font-bold text-danger">Уже выдана. Повторно не выдавать</div>
            <div className="text-[14px] text-ink mt-0.5">
              {formatDateTime(order.issued_at)} · {order.issued_by || 'Кладовщик'}
            </div>
          </Banner>
        )}

        {isIssued && !warnIssued && (
          <Banner
            variant="success"
            size="lg"
            icon={<CheckCircle2 className="h-6 w-6 text-success" />}
          >
            <div className="text-[16px] font-semibold text-ink">Выдана</div>
            <div className="text-[13px] text-muted">
              {formatDateTime(order.issued_at)} · {order.issued_by || 'Кладовщик'}. Можно сканировать следующую накладную.
            </div>
          </Banner>
        )}

        {isCancelled && (
          <Banner variant="danger" size="lg" role="alert">
            <div className="text-[17px] font-bold text-danger">Накладная отменена. Не выдавать</div>
          </Banner>
        )}

        {!isIssued && !isCancelled && isUnpaid && (
          <Banner variant="warning" size="lg" role="alert">
            <div className="text-[17px] font-bold text-warning">Не оплачена</div>
            <div className="text-[14px] text-ink mt-0.5">
              Отправьте клиента к продавцу. Как только оплату примут, экран обновится сам.
            </div>
          </Banner>
        )}

        {!isIssued && !isCancelled && (
          <div className="t-panel p-4 sm:p-5 space-y-3">
            <div className="flex items-end justify-between gap-3">
              <div className="flex items-center gap-3">
                <CircleProgress
                  progress={totalUnits > 0 ? pickedUnits / totalUnits : 0}
                  size={38}
                  radius={15}
                  strokeWidth={3.5}
                  indicatorClassName={allPicked ? 'text-success' : 'text-accent'}
                />
                <div>
                  <div className="text-[13px] text-muted">Проверено</div>
                  <div className="text-[28px] font-bold tracking-tight tabular-nums leading-none mt-1">
                    {pickedUnits}
                    <span className="text-muted"> из {totalUnits} шт</span>
                  </div>
                </div>
              </div>
              <button type="button" onClick={() => setScannerOpen(true)} className="t-btn-secondary">
                <Camera className="h-4 w-4" />
                Камера
              </button>
            </div>
            <ProgressBar
              label="Проверено товаров"
              isLabelHidden
              value={pickedUnits}
              max={Math.max(1, totalUnits)}
              variant={allPicked ? 'success' : 'accent'}
            />
            <div
              key={lastScan ? `${lastScan.ok}-${lastScan.text}-${pickedUnits}` : 'idle'}
              className={`rounded-[12px] px-3.5 py-3 text-[15px] font-medium flex items-center gap-2.5 ${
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
                  {allPicked ? 'Всё проверено, можно выдавать' : 'Сканируйте каждый товар: 1 скан = 1 шт'}
                </>
              ) : lastScan.ok ? (
                <>
                  <CheckCircle2 className="h-5 w-5 shrink-0" />
                  <span className="min-w-0 truncate">{lastScan.text}</span>
                </>
              ) : (
                <>
                  <XCircle className="h-5 w-5 shrink-0" />
                  <span className="min-w-0">{lastScan.text}</span>
                </>
              )}
            </div>
          </div>
        )}

        <ul className="t-panel overflow-hidden divide-y divide-line">
          {sortedItems.map((it) => {
            const done = it.picked_qty >= it.qty;
            const flash = lastScan?.ok && lastScan.itemId === it.id;
            const boxes = it.pack_size > 1 ? Math.floor(it.qty / it.pack_size) : 0;
            const rem = boxes > 0 ? it.qty % it.pack_size : 0;
            const locked = isIssued || isCancelled;
            return (
              <li
                key={it.id}
                className={`flex items-center gap-3 px-4 py-3 ${done && !locked ? 'bg-success-soft' : ''} ${flash ? 'line-added' : ''}`}
              >
                <span
                  className="shrink-0 min-w-12 text-center rounded-[4px] bg-ink px-1.5 py-1 text-[12px] font-bold tracking-[0.02em] text-white tabular-nums"
                  title="Полка"
                >
                  {it.shelf || '—'}
                </span>
                <div className="min-w-0 flex-1">
                  <div className={`text-[15px] font-semibold leading-snug ${done && !locked ? 'text-success' : 'text-ink'}`}>
                    {it.product_name}
                  </div>
                  <div className="text-[12px] text-muted tabular-nums truncate">
                    {it.barcode || 'Без штрихкода, отметьте вручную'}
                    {boxes > 0 && (
                      <span className="text-ink font-medium">
                        {' '}
                        · {boxes} кор.{rem > 0 ? ` + ${rem} шт` : ''}
                      </span>
                    )}
                  </div>
                </div>
                {!locked && it.picked_qty > 0 && (
                  <button
                    type="button"
                    onClick={() => setPicked(it, it.picked_qty - 1)}
                    className="h-10 w-10 shrink-0 rounded-full bg-fill text-ink flex items-center justify-center cursor-pointer hover:bg-line"
                    aria-label={`Убрать 1 шт: ${it.product_name}`}
                    title="Убрать лишний скан"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                )}
                <div className="shrink-0 text-right tabular-nums min-w-[64px]">
                  {done || locked ? (
                    <span className={`inline-flex items-center gap-1 text-[17px] font-bold ${locked ? 'text-ink' : 'text-success'}`}>
                      {!locked && <CheckCircle2 className="h-5 w-5" />}
                      {it.qty}
                    </span>
                  ) : (
                    <span className="text-[17px] font-bold">
                      <span className={it.picked_qty > 0 ? 'text-accent' : 'text-muted'}>{it.picked_qty}</span>
                      <span className="text-ink"> / {it.qty}</span>
                    </span>
                  )}
                  <div className="text-[11px] text-muted">{it.unit}</div>
                </div>
                {!locked && !it.barcode && !done && (
                  <button type="button" onClick={() => setPicked(it, it.qty)} className="t-btn-secondary t-btn-sm shrink-0">
                    Отметить
                  </button>
                )}
              </li>
            );
          })}
        </ul>

        {!isIssued && !isCancelled && (
          <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] lg:bottom-3 z-20 -mx-3 sm:mx-0">
            <div className="bg-white sm:rounded-[18px] border-t border-line sm:border-0 px-4 py-3 shadow-[0_-6px_20px_rgba(0,0,0,0.06)] space-y-2.5">
              {editingStaff ? (
                <input
                  aria-label="Кто выдаёт"
                  value={staff}
                  onChange={(e) => setStaff(e.target.value)}
                  onBlur={commitStaff}
                  onKeyDown={(e) => {
                    // Enter снимает фокус: следующий скан товара не попадёт в это поле
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  placeholder="Ваше имя"
                  className="t-input w-full"
                />
              ) : (
                <div className="flex items-center justify-between gap-2 text-[14px]">
                  <span className="text-muted truncate">
                    Выдаёт: <span className="text-ink font-medium">{staff}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingStaff(true)}
                    className="text-accent font-medium cursor-pointer shrink-0"
                  >
                    Сменить
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={!canIssue || issuing}
                onClick={issueOrder}
                className={`t-btn-primary w-full !h-[52px] !text-[17px] !rounded-[14px] ${canIssue && !issuing ? 'btn-ready' : ''}`}
              >
                <PackageCheck className="h-5 w-5" />
                {issuing
                  ? 'Выдаём…'
                  : isUnpaid
                  ? 'Сначала оплата у продавца'
                  : allPicked
                  ? 'Выдать клиенту'
                  : `Осталось проверить ${leftUnits} шт`}
              </button>
            </div>
          </div>
        )}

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
          onSettingsSaved={() => void onRefreshAll()}
          onClose={() => setInvoiceOpen(false)}
          onNotify={(title, detail) => onNotify('info', title, detail)}
        />
      </div>
    );
  }

  // ---------- Очередь ----------
  return (
    <div className="space-y-3">
      <div className="kpi-strip grid-cols-3" data-tour="wh-kpi">
        <KpiCard
          label="К выдаче"
          value={String(kpis.ready)}
          hint="Оплачены"
          progress={pendingOrders.length > 0 ? kpis.ready / pendingOrders.length : undefined}
        />
        <KpiCard
          label="Ждут оплаты"
          value={String(kpis.waiting)}
          hint="Выдавать нельзя"
          tone={kpis.waiting > 0 ? 'warning' : 'default'}
        />
        <KpiCard label="Выдано сегодня" value={String(kpis.issuedToday)} />
      </div>

      <div className="t-toolbar">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <SegmentedControl
            label="Очередь выдачи со склада"
            size="md"
            value={queueTab}
            onChange={(v) => setQueueTab(v as 'pending' | 'issued')}
          >
            <SegmentedControlItem value="pending" label={`Очередь (${pendingOrders.length})`} />
            <SegmentedControlItem value="issued" label={`Выдано (${issuedOrders.length})`} />
          </SegmentedControl>

          <div className="relative flex-1 min-w-[220px] max-w-md" data-tour="wh-scan">
            <QrCode className="h-4 w-4 text-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={qrInputRef}
              type="search"
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
              onKeyDown={handleQueueKeyDown}
              aria-label="QR или номер накладной"
              placeholder="QR или номер накладной"
              className="t-input w-full !pl-9"
            />
          </div>
        </div>

        <button type="button" onClick={() => setScannerOpen(true)} className="t-btn-primary" data-tour="wh-camera">
          <Camera className="h-4 w-4" />
          Сканировать QR
        </button>
      </div>

      <div className="t-panel overflow-hidden" data-tour="wh-list">
        <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
          <table className="t-table">
            <thead className="max-sm:hidden">
              <tr>
                <th className="text-left">Накладная</th>
                <th className="text-left">Клиент</th>
                <th className="text-left max-xl:hidden">{queueTab === 'issued' ? 'Выдана' : 'Создана'}</th>
                <th className="text-right max-xl:hidden">Товаров</th>
                <th className="text-left">Статус</th>
                <th className="text-right">Сумма</th>
                <th className="w-px" />
              </tr>
            </thead>
            <tbody>
              {displayedOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center !py-10 text-[14px] text-muted">
                    {qrInput.trim()
                      ? 'Ничего не найдено'
                      : queueTab === 'pending'
                      ? 'Очередь пуста'
                      : 'Пока ничего не выдано'}
                  </td>
                </tr>
              ) : (
                displayedOrders.map((o, idx) => {
                  const st = orderStatusMeta(o.status);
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
                        <div className="xl:hidden text-[12px] font-normal text-muted">
                          {formatWhen(queueTab === 'issued' ? o.issued_at : o.created_at)}
                        </div>
                      </td>
                      <td className="w-full max-w-0 max-sm:!py-2.5">
                        <div className="sm:hidden text-[12px] text-muted tabular-nums">
                          {o.order_number} · {formatWhen(queueTab === 'issued' ? o.issued_at : o.created_at)}
                        </div>
                        <div className="truncate text-ink max-sm:font-semibold">{o.client_name}</div>
                        <div className="max-sm:hidden xl:hidden text-[12px] text-muted tabular-nums">{o.total_qty || 0} шт</div>
                        <div className="sm:hidden mt-1 flex items-center gap-2 text-[13px] text-muted tabular-nums">
                          <span className={`t-badge ${st.badgeClass}`}>{st.label}</span>
                          <PayIcon mode={payIconModeOfOrder(o)} className="h-4 w-4" />
                          {o.total_qty || 0} шт
                        </div>
                      </td>
                      <td data-l={queueTab === 'issued' ? 'Выдана' : 'Создана'} className="text-[13px] text-muted tabular-nums whitespace-nowrap max-xl:hidden">
                        {formatWhen(queueTab === 'issued' ? o.issued_at : o.created_at)}
                      </td>
                      <td data-l="Товаров" className="text-right text-[13px] text-muted tabular-nums whitespace-nowrap max-xl:hidden">
                        {o.total_qty || 0} шт
                      </td>
                      <td data-l="Статус" className="max-sm:hidden">
                        <span className={`t-badge ${st.badgeClass} whitespace-nowrap`}>{st.label}</span>
                      </td>
                      <td data-l="Сумма" className="text-right font-semibold tabular-nums text-ink whitespace-nowrap max-sm:hidden">
                        <span className="inline-flex items-center justify-end gap-1.5" title={paymentMeta(o).label}>
                          <PayIcon mode={payIconModeOfOrder(o)} className="h-4 w-4" />
                          {formatTenge(o.total_amount)}
                        </span>
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openOrderById(o.id);
                          }}
                          className={o.status === 'ready' ? 't-btn-primary t-btn-sm' : 't-btn-secondary t-btn-sm'}
                        >
                          {o.status === 'ready' ? 'Проверить' : 'Открыть'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <BarcodeScannerModal
        open={scannerOpen}
        title="Сканируйте QR накладной"
        hint="С бумажной накладной или с телефона клиента"
        onDetected={handleCode}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
}
