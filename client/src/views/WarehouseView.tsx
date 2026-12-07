import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckSquare,
  PackageCheck,
  Printer,
  QrCode,
  ShieldAlert,
  Square
} from 'lucide-react';
import type { Client, Order, OrderItem, Product, Settings } from '../types';
import { apiFetch, ApiError, formatDateTime, formatTenge, paymentStatusMeta } from '../lib/api';
import { lookupProductFast } from '../lib/db';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';
import { KpiCard } from '../components/ui';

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
  const [warehouseStaff, setWarehouseStaff] = useState('Ерлан (Кладовщик)');
  const [issuing, setIssuing] = useState(false);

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

  const loadOrderByQrOrNumber = async (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    setScannerOpen(false);

    if (activeData && activeData.order.status !== 'issued') {
      const fastMatch = lookupProductFast(code);
      if (fastMatch) {
        const orderItem = activeData.items.find((it) => it.product_id === fastMatch.product.id);
        if (orderItem) {
          await toggleItemPicked(orderItem.id, orderItem.qty);
          onNotify('success', 'Товар подтверждён сканером', orderItem.product_name);
          return;
        }
      }
    }

    try {
      const res = await apiFetch<{
        order: Order;
        items: OrderItem[];
        client: Client | null;
        alreadyIssued: boolean;
      }>(`/api/orders/by-qr?code=${encodeURIComponent(code)}`);
      setQrInput('');
      setActiveData(res);
      if (res.alreadyIssued) {
        onNotify(
          'error',
          `ВНИМАНИЕ! Заказ ${res.order.order_number} уже выдан!`,
          `Повторная выдача запрещена (${formatDateTime(res.order.issued_at)})`
        );
      } else {
        onNotify('info', `Открыта накладная ${res.order.order_number}`, res.order.client_name);
      }
    } catch (err) {
      onNotify('error', 'Накладная не найдена', err instanceof Error ? err.message : undefined);
    }
  };

  useBarcodeWedge(loadOrderByQrOrNumber, !scannerOpen && !invoiceOpen);

  const openOrderById = async (orderId: number) => {
    try {
      const res = await apiFetch<{ order: Order; items: OrderItem[]; client: Client | null }>(
        `/api/orders/${orderId}`
      );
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
      // If user typed exact QR token or digits, try direct QR lookup; otherwise open highlighted row
      if (trimmed && (trimmed.includes(':') || /^\d+$/.test(trimmed) || /^(tm|qo)-/i.test(trimmed))) {
        loadOrderByQrOrNumber(trimmed);
      } else if (displayedOrders[activeIndex]) {
        openOrderById(displayedOrders[activeIndex].id);
      } else if (trimmed) {
        loadOrderByQrOrNumber(trimmed);
      }
    }
  };

  const toggleItemPicked = async (itemId: number, forcePickedQty?: number) => {
    if (!activeData || activeData.order.status === 'issued') return;
    try {
      const res = await apiFetch<{ order: Order; items: OrderItem[]; client: Client | null }>(
        `/api/orders/${activeData.order.id}/pick`,
        {
          method: 'POST',
          body: JSON.stringify({
            item_id: itemId,
            picked_qty: forcePickedQty
          })
        }
      );
      setActiveData({ ...res, alreadyIssued: res.order.status === 'issued' });
    } catch (err) {
      onNotify('error', 'Ошибка отметки', err instanceof Error ? err.message : undefined);
    }
  };

  const markAllPicked = async () => {
    if (!activeData || activeData.order.status === 'issued') return;
    try {
      const res = await apiFetch<{ order: Order; items: OrderItem[]; client: Client | null }>(
        `/api/orders/${activeData.order.id}/pick`,
        {
          method: 'POST',
          body: JSON.stringify({ mark_all: true })
        }
      );
      setActiveData({ ...res, alreadyIssued: res.order.status === 'issued' });
    } catch (err) {
      onNotify('error', 'Ошибка отметки', err instanceof Error ? err.message : undefined);
    }
  };

  const issueOrder = async () => {
    if (!activeData) return;
    setIssuing(true);
    try {
      const res = await apiFetch<{ order: Order; items: OrderItem[]; client: Client | null }>(
        `/api/orders/${activeData.order.id}/issue`,
        {
          method: 'POST',
          body: JSON.stringify({ issued_by: warehouseStaff.trim() || 'Кладовщик' })
        }
      );
      setActiveData({ ...res, alreadyIssued: true });
      await onRefreshAll();
      onNotify(
        'success',
        `Заказ ${res.order.order_number} ВЫДАН!`,
        'Остатки на складе списаны, QR заблокирован'
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_ISSUED') {
        onNotify('error', 'ПОВТОРНАЯ ВЫДАЧА ЗАПРЕЩЕНА!', err.message);
        await openOrderById(activeData.order.id);
      } else {
        onNotify('error', 'Не удалось выдать товар', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setIssuing(false);
    }
  };


  // Active Order Picking Screen
  if (activeData) {
    const { order, items, client } = activeData;
    const isIssued = order.status === 'issued';
    const isUnpaid = order.status === 'new' && order.payment_status === 'unpaid';
    const pickedCount = items.filter((it) => it.picked_qty >= it.qty).length;
    const payMeta = paymentStatusMeta(order.payment_status);

    return (
      <div className="space-y-3">
        {/* Unified Top Toolbar */}
        <div className="t-toolbar">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveData(null)}
              className="t-btn-secondary"
            >
              <ArrowLeft className="h-4 w-4" />
              К очереди склада
            </button>
            <span className="font-mono font-bold text-sm text-[#1D1D1F]">{order.order_number}</span>
            <span className={`t-badge ${payMeta.badgeClass}`}>{payMeta.label}</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setInvoiceOpen(true)}
              className="t-btn-secondary"
            >
              <Printer className="h-3.5 w-3.5 text-[#6E6E73]" />
              Накладная A4
            </button>
            {!isIssued && (
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="t-btn-primary"
              >
                <Camera className="h-4 w-4" />
                Пикнуть товар / QR
              </button>
            )}
          </div>
        </div>

        {isIssued && (
          <div className="rounded-lg border p-3.5 badge-danger flex items-start gap-3">
            <ShieldAlert className="h-6 w-6 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-extrabold">
                ПОВТОРНАЯ ВЫДАЧА ЗАПРЕЩЕНА!
              </div>
              <div className="text-xs mt-0.5">
                Накладная {order.order_number} уже выдана:{' '}
                <strong>{formatDateTime(order.issued_at)}</strong> ({order.issued_by || 'Кладовщик'}).
              </div>
            </div>
          </div>
        )}

        {isUnpaid && (
          <div className="rounded-lg border p-3.5 badge-warning flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-xs">Внимание: заказ ещё не оформлен в кассе!</div>
              <div className="text-xs mt-0.5">
                Клиент должен сначала оплатить заказ или оформить его в долг у кассира.
              </div>
            </div>
          </div>
        )}

        <div className="t-panel p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-[#1D1D1F]">{order.client_name}</div>
              <div className="text-xs text-[#6E6E73]">
                Создана: {formatDateTime(order.created_at)} • Менеджер: {order.seller_name}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-semibold text-[#6E6E73]">
                Сумма накладной
              </div>
              <div className="text-lg font-extrabold text-[#1D1D1F] tabular-nums">
                {formatTenge(order.total_amount)}
              </div>
            </div>
          </div>

          <div className="pt-1">
            <div className="flex items-center justify-between text-xs font-semibold text-[#6E6E73] mb-1">
              <span className="tabular-nums">
                Собрано позиций: {pickedCount} из {items.length}
              </span>
              {!isIssued && pickedCount < items.length && (
                <button
                  type="button"
                  onClick={markAllPicked}
                  className="text-[#2F6BEA] hover:underline cursor-pointer"
                >
                  Отметить всё собранным
                </button>
              )}
            </div>
            <div className="h-2 w-full rounded bg-[#E5E5EA] overflow-hidden">
              <div
                className={`h-full ${isIssued ? 'bg-[#248A3D]' : 'bg-[#2F6BEA]'}`}
                style={{
                  width: `${items.length > 0 ? Math.round((pickedCount / items.length) * 100) : 0}%`
                }}
              />
            </div>
          </div>
        </div>

        <div className="t-panel overflow-hidden">
          <table className="t-table">
            <thead>
              <tr>
                <th className="w-10 text-center">Сбор</th>
                <th className="w-24 text-center">Полка</th>
                <th className="text-left">Товар</th>
                <th className="text-left w-36">Штрихкод</th>
                <th className="text-right w-28">Кол-во</th>
                <th className="text-right w-24">Коробки</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const done = it.picked_qty >= it.qty;
                const boxes =
                  it.pack_size > 1 && it.qty >= it.pack_size
                    ? Math.floor(it.qty / it.pack_size)
                    : 0;
                const rem = boxes > 0 ? it.qty % it.pack_size : 0;
                return (
                  <tr
                    key={it.id}
                    onClick={() => !isIssued && toggleItemPicked(it.id)}
                    className={`${isIssued ? '' : 'cursor-pointer'} ${
                      done ? 'bg-[#E9F7EE]/50' : ''
                    }`}
                  >
                    <td className="text-center">
                      {done ? (
                        <CheckSquare className="h-4 w-4 text-[#248A3D] inline" />
                      ) : (
                        <Square className="h-4 w-4 text-[#6E6E73] inline" />
                      )}
                    </td>
                    <td className="text-center">
                      <span className="rounded bg-[#1D1D1F] px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                        {it.shelf || '—'}
                      </span>
                    </td>
                    <td
                      className={`font-semibold ${
                        done ? 'text-[#248A3D] line-through' : 'text-[#1D1D1F]'
                      }`}
                    >
                      {it.product_name}
                    </td>
                    <td className="font-mono text-xs text-[#6E6E73]">
                      {it.barcode || it.sku || '—'}
                    </td>
                    <td className="text-right font-extrabold tabular-nums text-[#1D1D1F]">
                      {it.qty} {it.unit}
                    </td>
                    <td className="text-right tabular-nums text-xs font-semibold text-[#2F6BEA]">
                      {boxes > 0 ? `${boxes} кор.${rem > 0 ? ` +${rem}` : ''}` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!isIssued && (
          <div className="t-panel p-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-[#6E6E73] shrink-0">Кладовщик:</label>
              <input
                value={warehouseStaff}
                onChange={(e) => setWarehouseStaff(e.target.value)}
                className="t-input w-full sm:w-52 font-medium"
              />
            </div>

            <button
              type="button"
              disabled={issuing}
              onClick={issueOrder}
              className="t-btn-success !h-10 !px-5 !text-sm font-bold"
            >
              <PackageCheck className="h-4 w-4" />
              {issuing ? 'Списание остатков...' : 'Выдать товар (Списать остатки)'}
            </button>
          </div>
        )}

        <BarcodeScannerModal
          open={scannerOpen}
          title="Сканировать QR накладной или штрихкод товара"
          onDetected={loadOrderByQrOrNumber}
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
          label="Ждут кассу"
          value={`${unpaidNewOrders.length}`}
          hint="Ещё не проведены кассиром"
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
                    <td className="text-xs text-[#6E6E73] tabular-nums">
                      {formatDateTime(o.created_at)}
                    </td>
                    <td className="text-center text-xs text-[#6E6E73] tabular-nums">
                      {o.items_count || 0} / {o.total_qty || 0}
                    </td>
                    <td className="text-center">
                      {o.status === 'ready' && (
                        <span className="t-badge badge-info">Готов к выдаче</span>
                      )}
                      {o.status === 'new' && (
                        <span className="t-badge badge-warning">Ждёт кассу</span>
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
                        {o.status === 'issued' ? 'Просмотр' : 'Собрать'}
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
        onDetected={loadOrderByQrOrNumber}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
}
