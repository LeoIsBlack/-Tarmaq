import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Minus,
  PackageCheck,
  Printer,
  QrCode,
  ScanLine,
  ShieldAlert,
  XCircle
} from 'lucide-react';
import type { Client, Order, OrderItem, Product, Settings } from '../types';
import { apiFetch, ApiError, formatDateTime, formatTenge, formatWhen, paymentStatusMeta } from '../lib/api';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';
import { KpiCard } from '../components/ui';

const STAFF_KEY = 'tarmaq.warehouseStaff';

type OrderData = { order: Order; items: OrderItem[]; client: Client | null };
type ScanResult = { ok: boolean; text: string; itemId?: number };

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
    // audio unavailable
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
    // vibration unavailable
  }
}

interface WarehouseViewProps {
  orders: Order[];
  products: Product[];
  settings: Settings;
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function WarehouseView({
  orders,
  settings,
  onRefreshAll,
  onNotify
}: WarehouseViewProps) {
  const [queueTab, setQueueTab] = useState<'pending' | 'issued'>('pending');
  const [qrInput, setQrInput] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [warehouseStaff, setWarehouseStaff] = useState(() => localStorage.getItem(STAFF_KEY) || '');
  const [issuing, setIssuing] = useState(false);
  const [lastScan, setLastScan] = useState<ScanResult | null>(null);
  const scanResultTimer = useRef<number | null>(null);

  const [activeData, setActiveData] = useState<{
    order: Order;
    items: OrderItem[];
    client: Client | null;
    alreadyIssued?: boolean;
  } | null>(null);

  const qrInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!activeData) {
      qrInputRef.current?.focus();
    }
  }, [activeData]);

  const readyOrders = useMemo(() => orders.filter((o) => o.status === 'ready'), [orders]);
  const unpaidNewOrders = useMemo(() => orders.filter((o) => o.status === 'new'), [orders]);
  const pendingOrders = useMemo(
    () => orders.filter((o) => o.status === 'ready' || o.status === 'new'),
    [orders]
  );
  const issuedOrders = useMemo(() => orders.filter((o) => o.status === 'issued'), [orders]);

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
  }, [queueTab, qrInput]);

  const showScanResult = (result: ScanResult) => {
    setLastScan(result);
    if (scanResultTimer.current) window.clearTimeout(scanResultTimer.current);
    scanResultTimer.current = window.setTimeout(() => setLastScan(null), result.ok ? 2500 : 6000);
  };

  const fetchOrderByCode = async (code: string) => {
    return apiFetch<OrderData & { alreadyIssued: boolean }>(
      `/api/orders/by-qr?code=${encodeURIComponent(code)}`
    );
  };

  const openFetchedOrder = (res: OrderData & { alreadyIssued?: boolean }) => {
    setQrInput('');
    setLastScan(null);
    setActiveData(res);
    if (res.order.status === 'issued') {
      feedbackError();
      onNotify(
        'error',
        `Накладная ${res.order.order_number} уже выдана`,
        `${formatDateTime(res.order.issued_at)} · ${res.order.issued_by || 'Кладовщик'}. Повторно не выдавать.`
      );
    } else if (res.order.payment_status === 'unpaid') {
      feedbackError();
    } else {
      feedbackOk();
    }
  };

  const looksLikeOrderCode = (code: string) =>
    code.includes(':') || code.includes('/pass/') || /^(tm|qo)-\d+$/i.test(code);

  const handleCode = async (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    setScannerOpen(false);

    // Открыта накладная: каждый скан товара — это 1 шт (коробка — pack_size шт)
    if (activeData && activeData.order.status !== 'issued' && !looksLikeOrderCode(code)) {
      try {
        const res = await apiFetch<OrderData & { scanned_item_id: number; scanned_units: number }>(
          `/api/orders/${activeData.order.id}/scan`,
          { method: 'POST', body: JSON.stringify({ code }) }
        );
        setActiveData({ ...res, alreadyIssued: false });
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
        // Возможно, это номер другой накладной (например «1002»)
        if (err instanceof ApiError && err.code === 'UNKNOWN_CODE' && /^\d{1,6}$/.test(code)) {
          try {
            openFetchedOrder(await fetchOrderByCode(code));
            return;
          } catch {
            // fall through to the scan error
          }
        }
        feedbackError();
        showScanResult({ ok: false, text: err instanceof Error ? err.message : 'Ошибка сканирования' });
      }
      return;
    }

    try {
      openFetchedOrder(await fetchOrderByCode(code));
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
      setActiveData({ ...res, alreadyIssued: res.order.status === 'issued' });
    } catch (err) {
      onNotify('error', 'Ошибка загрузки', err instanceof Error ? err.message : undefined);
    }
  };

  const handleQueueKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && displayedOrders.length > 0) {
      e.preventDefault();
      setActiveIndex((i) => Math.min(displayedOrders.length - 1, i + 1));
    } else if (e.key === 'ArrowUp' && displayedOrders.length > 0) {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = qrInput.trim();
      if (trimmed && (trimmed.includes(':') || /^\d+$/.test(trimmed) || /^(tm|qo)-/i.test(trimmed))) {
        handleCode(trimmed);
      } else if (displayedOrders[activeIndex]) {
        openOrderById(displayedOrders[activeIndex].id);
      } else if (trimmed) {
        handleCode(trimmed);
      }
    }
  };

  // Ручная отметка: уменьшать можно всегда, увеличивать — только товары без штрихкода
  const setPicked = async (item: OrderItem, pickedQty: number) => {
    if (!activeData || activeData.order.status === 'issued') return;
    try {
      const res = await apiFetch<OrderData>(`/api/orders/${activeData.order.id}/pick`, {
        method: 'POST',
        body: JSON.stringify({ item_id: item.id, picked_qty: pickedQty })
      });
      setActiveData({ ...res, alreadyIssued: false });
    } catch (err) {
      feedbackError();
      showScanResult({ ok: false, text: err instanceof Error ? err.message : 'Ошибка отметки' });
    }
  };

  const issueOrder = async () => {
    if (!activeData) return;
    setIssuing(true);
    try {
      const res = await apiFetch<OrderData>(`/api/orders/${activeData.order.id}/issue`, {
        method: 'POST',
        body: JSON.stringify({ issued_by: warehouseStaff.trim() || 'Кладовщик' })
      });
      setActiveData({ ...res, alreadyIssued: true });
      setLastScan(null);
      feedbackOk();
      await onRefreshAll();
      onNotify('success', `${res.order.order_number} выдана`, 'Остатки списаны, QR погашен');
    } catch (err) {
      feedbackError();
      if (err instanceof ApiError && err.code === 'ALREADY_ISSUED') {
        onNotify('error', 'Повторная выдача запрещена', err.message);
        await openOrderById(activeData.order.id);
      } else {
        onNotify('error', 'Выдать нельзя', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setIssuing(false);
    }
  };

  // ЭКРАН ПРОВЕРКИ НАКЛАДНОЙ
  if (activeData) {
    const { order, items, client } = activeData;
    const isIssued = order.status === 'issued';
    const isCancelled = order.status === 'cancelled';
    const isUnpaid = order.payment_status === 'unpaid';
    const totalUnits = items.reduce((s, it) => s + it.qty, 0);
    const pickedUnits = items.reduce((s, it) => s + Math.min(it.picked_qty, it.qty), 0);
    const leftUnits = totalUnits - pickedUnits;
    const allPicked = leftUnits === 0;
    const canIssue = !isIssued && !isCancelled && !isUnpaid && allPicked;
    const payMeta = paymentStatusMeta(order.payment_status);
    const pct = totalUnits > 0 ? Math.round((pickedUnits / totalUnits) * 100) : 0;
    // Несобранные сверху, по полкам — так короче путь по складу
    const sortedItems = [...items].sort((a, b) => {
      const da = a.picked_qty >= a.qty ? 1 : 0;
      const dbb = b.picked_qty >= b.qty ? 1 : 0;
      if (da !== dbb) return da - dbb;
      return (a.shelf || '').localeCompare(b.shelf || '', 'ru', { numeric: true });
    });

    return (
      <div className="space-y-3 max-w-3xl mx-auto pb-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveData(null)}
            className="t-btn-secondary !px-3"
            aria-label="К очереди"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Очередь</span>
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-[20px] font-bold tracking-tight leading-tight">{order.order_number}</div>
            <div className="text-[13px] text-[#6E6E73] truncate">
              {order.client_name} · {formatTenge(order.total_amount)}
            </div>
          </div>
          <span className={`t-badge ${payMeta.badgeClass}`}>{payMeta.label}</span>
          <button
            type="button"
            onClick={() => setInvoiceOpen(true)}
            className="t-btn-secondary !px-3"
            aria-label="Накладная A4"
          >
            <Printer className="h-4 w-4" />
          </button>
        </div>

        {isIssued && (
          <div className="t-panel p-4 flex items-start gap-3 !bg-[#FFF1F0]">
            <ShieldAlert className="h-7 w-7 shrink-0 text-[#D70015]" />
            <div>
              <div className="text-[17px] font-bold text-[#D70015]">Уже выдано — повторно не выдавать</div>
              <div className="text-[14px] text-[#1D1D1F] mt-0.5">
                {formatDateTime(order.issued_at)} · {order.issued_by || 'Кладовщик'}
              </div>
            </div>
          </div>
        )}

        {isCancelled && (
          <div className="t-panel p-4 flex items-start gap-3 !bg-[#FFF1F0]">
            <ShieldAlert className="h-7 w-7 shrink-0 text-[#D70015]" />
            <div className="text-[17px] font-bold text-[#D70015]">Накладная отменена — не выдавать</div>
          </div>
        )}

        {!isIssued && !isCancelled && isUnpaid && (
          <div className="t-panel p-4 flex items-start gap-3 !bg-[#FFF6E9]">
            <AlertTriangle className="h-7 w-7 shrink-0 text-[#B25000]" />
            <div>
              <div className="text-[17px] font-bold text-[#B25000]">Не оплачено</div>
              <div className="text-[14px] text-[#1D1D1F] mt-0.5">
                Отправьте клиента к продавцу: он примет оплату или оформит в долг. Без этого выдать нельзя.
              </div>
            </div>
          </div>
        )}

        {/* Прогресс проверки */}
        {!isIssued && !isCancelled && (
          <div className="t-panel p-4 sm:p-5 space-y-3">
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[13px] text-[#6E6E73]">Проверено</div>
                <div className="text-[28px] font-bold tracking-tight tabular-nums leading-none mt-1">
                  {pickedUnits}
                  <span className="text-[#AEAEB2]"> из {totalUnits} шт</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="t-btn-secondary"
              >
                <Camera className="h-4 w-4" />
                Камера
              </button>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#E5E5EA] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${allPicked ? 'bg-[#248A3D]' : 'bg-[#2F6BEA]'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <div
              key={lastScan ? `${lastScan.ok}-${lastScan.text}-${pickedUnits}` : 'idle'}
              className={`rounded-[12px] px-3.5 py-3 text-[15px] font-medium flex items-center gap-2.5 ${
                !lastScan
                  ? 'bg-[#F5F5F7] text-[#6E6E73]'
                  : lastScan.ok
                  ? 'bg-[#E9F7EE] text-[#248A3D] line-added'
                  : 'bg-[#FFF1F0] text-[#D70015] scan-error'
              }`}
              role="status"
              aria-live="assertive"
            >
              {!lastScan ? (
                <>
                  <ScanLine className="h-5 w-5 shrink-0" />
                  {allPicked ? 'Всё проверено — можно выдавать' : 'Пикайте каждый товар: 1 скан = 1 шт'}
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

        {/* Позиции */}
        <ul className="t-panel overflow-hidden divide-y divide-[#E5E5EA]">
          {sortedItems.map((it) => {
            const done = it.picked_qty >= it.qty;
            const flash = lastScan?.ok && lastScan.itemId === it.id;
            const boxes = it.pack_size > 1 ? Math.floor(it.qty / it.pack_size) : 0;
            const rem = boxes > 0 ? it.qty % it.pack_size : 0;
            const locked = isIssued || isCancelled;
            return (
              <li
                key={it.id}
                className={`flex items-center gap-3 px-4 py-3 ${done ? 'bg-[#F6FBF7]' : ''} ${flash ? 'line-added' : ''}`}
              >
                <span className="shrink-0 w-12 text-center rounded-[8px] bg-[#1D1D1F] px-1 py-1 font-mono text-[12px] font-bold text-white">
                  {it.shelf || '—'}
                </span>
                <div className="min-w-0 flex-1">
                  <div className={`text-[15px] font-semibold leading-snug ${done ? 'text-[#248A3D]' : 'text-[#1D1D1F]'}`}>
                    {it.product_name}
                  </div>
                  <div className="text-[12px] text-[#6E6E73] font-mono truncate">
                    {it.barcode || 'без штрихкода — отметьте вручную'}
                    {boxes > 0 && (
                      <span className="font-sans text-[#2F6BEA] font-semibold">
                        {' '}· {boxes} кор.{rem > 0 ? ` +${rem}` : ''}
                      </span>
                    )}
                  </div>
                </div>
                {!locked && it.picked_qty > 0 && (
                  <button
                    type="button"
                    onClick={() => setPicked(it, it.picked_qty - 1)}
                    className="h-9 w-9 shrink-0 rounded-full bg-[#F2F2F7] text-[#1D1D1F] flex items-center justify-center cursor-pointer hover:bg-[#E5E5EA]"
                    aria-label={`Убрать 1 шт: ${it.product_name}`}
                    title="Ошибочный скан — убрать 1 шт"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                )}
                <div className="shrink-0 text-right tabular-nums min-w-[64px]">
                  {done ? (
                    <span className="inline-flex items-center gap-1 text-[17px] font-bold text-[#248A3D]">
                      <CheckCircle2 className="h-5 w-5" />
                      {it.qty}
                    </span>
                  ) : (
                    <span className="text-[17px] font-bold">
                      <span className={it.picked_qty > 0 ? 'text-[#2F6BEA]' : 'text-[#AEAEB2]'}>{it.picked_qty}</span>
                      <span className="text-[#1D1D1F]"> / {it.qty}</span>
                    </span>
                  )}
                  <div className="text-[11px] text-[#6E6E73]">{it.unit}</div>
                </div>
                {!locked && !it.barcode && !done && (
                  <button
                    type="button"
                    onClick={() => setPicked(it, it.qty)}
                    className="t-btn-secondary t-btn-sm shrink-0"
                  >
                    Всё
                  </button>
                )}
              </li>
            );
          })}
        </ul>

        {/* Выдача */}
        {!isIssued && !isCancelled && (
          <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] lg:bottom-3 z-20 -mx-3 sm:mx-0">
            <div className="bg-white sm:rounded-[18px] border-t border-[#E5E5EA] sm:border-0 px-4 py-3 shadow-[0_-6px_20px_rgba(0,0,0,0.06)] space-y-2.5">
              <input
                aria-label="Кто выдаёт"
                value={warehouseStaff}
                onChange={(e) => {
                  setWarehouseStaff(e.target.value);
                  localStorage.setItem(STAFF_KEY, e.target.value);
                }}
                placeholder="Кто выдаёт (имя кладовщика)"
                className="t-input w-full"
              />
              <button
                type="button"
                disabled={!canIssue || issuing}
                onClick={issueOrder}
                className="t-btn-success w-full !h-[52px] !text-[17px] !rounded-[14px]"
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
          hint="Каждый скан — 1 шт. QR другой накладной откроет её."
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

  return (
    <div className="space-y-3">
      {/* Unified KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <KpiCard
          label="Готовы к отгрузке"
          value={`${readyOrders.length}`}
          hint="Оплачены или оформлены в долг"
          tone="accent"
        />
        <KpiCard
          label="Не оплачены"
          value={`${unpaidNewOrders.length}`}
          hint="Выдавать нельзя"
          tone={unpaidNewOrders.length > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="Выдано со склада"
          value={`${issuedOrders.length}`}
          hint="Остатки списаны, QR погашен"
          tone="success"
        />
      </div>

      {/* Unified Toolbar with QR Scan & Queue Switcher */}
      <div className="t-toolbar">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="t-tabs">
            <button
              type="button"
              onClick={() => setQueueTab('pending')}
              className={`t-tab ${queueTab === 'pending' ? 't-tab-active' : ''}`}
            >
              К выдаче ({pendingOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setQueueTab('issued')}
              className={`t-tab ${queueTab === 'issued' ? 't-tab-active' : ''}`}
            >
              Выдано ({issuedOrders.length})
            </button>
          </div>

          <div className="relative flex-1 min-w-[220px] max-w-md">
            <QrCode className="h-4 w-4 text-[#2F6BEA] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              ref={qrInputRef}
              type="text"
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
              onKeyDown={handleQueueKeyDown}
              placeholder="Пикните QR накладной или введите № (TM-1002 или 1002)"
              className="t-input w-full pl-8 pr-3 border-[#2F6BEA] font-medium"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="t-btn-primary"
          >
            <Camera className="h-4 w-4" />
            Сканировать QR
          </button>
        </div>
      </div>

      {/* High-Density Queue Table */}
      <div className="t-panel overflow-hidden">
        <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
          <table className="t-table t-table-stack">
            <thead>
              <tr>
                <th className="text-left w-28">№ Накладной</th>
                <th className="text-left">Клиент</th>
                <th className="text-left w-36">Время</th>
                <th className="text-center w-24">Поз / Ед</th>
                <th className="text-center w-36">Статус</th>
                <th className="text-right w-28">Сумма</th>
                <th className="text-right w-28">Действие</th>
              </tr>
            </thead>
            <tbody>
              {displayedOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-xs text-[#6E6E73]">
                    В этой очереди заказов нет
                  </td>
                </tr>
              ) : (
                displayedOrders.map((o, idx) => (
                  <tr
                    key={o.id}
                    onClick={() => setActiveIndex(idx)}
                    onDoubleClick={() => openOrderById(o.id)}
                    className={`cursor-pointer ${idx === activeIndex ? 't-row-active' : ''}`}
                  >
                    <td className="font-mono font-bold text-[#1D1D1F]">{o.order_number}</td>
                    <td className="font-semibold text-[#1D1D1F]">{o.client_name}</td>
                    <td className="text-xs text-[#6E6E73] tabular-nums whitespace-nowrap">
                      {formatWhen(o.created_at)}
                    </td>
                    <td className="text-center text-xs text-[#6E6E73] tabular-nums">
                      {o.items_count || 0} / {o.total_qty || 0}
                    </td>
                    <td className="text-center">
                      {o.status === 'ready' && (
                        <span className="t-badge badge-info">Готов к выдаче</span>
                      )}
                      {o.status === 'new' && (
                        <span className="t-badge badge-warning">Не оплачен</span>
                      )}
                      {o.status === 'issued' && (
                        <span className="t-badge badge-success">Выдано</span>
                      )}
                    </td>
                    <td className="text-right font-bold tabular-nums text-[#1D1D1F]">
                      {formatTenge(o.total_amount)}
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openOrderById(o.id);
                        }}
                        className={
                          o.status === 'issued'
                            ? 't-btn-secondary t-btn-sm'
                            : 't-btn-primary t-btn-sm'
                        }
                      >
                        {o.status === 'issued' ? 'Просмотр' : 'Проверить'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <BarcodeScannerModal
        open={scannerOpen}
        title="Сканировать QR-код накладной"
        hint="Наведите камеру на QR-код с накладной A4 или с экрана телефона клиента"
        onDetected={handleCode}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
}
