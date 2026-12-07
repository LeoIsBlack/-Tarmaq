import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  BookOpen,
  CreditCard,
  FileText,
  History,
  Printer,
  QrCode,
  Search,
  Smartphone,
  SlidersHorizontal,
  UserPlus,
  Users,
  Wallet,
  XCircle
} from 'lucide-react';
import type {
  Client,
  ClientPrice,
  DebtTransaction,
  Order,
  OrderItem,
  PriceTier,
  Product,
  Settings
} from '../types';
import {
  apiFetch,
  formatDateTime,
  formatWhen,
  formatTenge,
  orderStatusMeta,
  paymentMethodLabel,
  paymentStatusMeta
} from '../lib/api';
import { useHotkeys } from '../hooks/useHotkeys';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';
import { QrCodeImg } from '../components/QrCodeImg';
import { KpiCard, TarmaqModal } from '../components/ui';
import { Segmented } from '../components/Select';
import { confirmDialog } from '../components/ConfirmDialog';

interface OfficeViewProps {
  orders: Order[];
  clients: Client[];
  products: Product[];
  clientPrices: ClientPrice[];
  settings: Settings;
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function OfficeView({
  orders,
  clients,
  products,
  clientPrices,
  settings,
  onRefreshAll,
  onNotify
}: OfficeViewProps) {
  const [tab, setTab] = useState<'orders' | 'clients'>('orders');
  const [statusFilter, setStatusFilter] = useState<'all' | 'new' | 'ready' | 'issued' | 'debt'>('all');
  const [onlyDebtors, setOnlyDebtors] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const [selectedOrderData, setSelectedOrderData] = useState<{
    order: Order;
    items: OrderItem[];
    client: Client | null;
  } | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [qrPassModalOpen, setQrPassModalOpen] = useState(false);

  const [payMode, setPayMode] = useState<'paid' | 'debt' | 'partial'>('paid');
  const [payMethod, setPayMethod] = useState<'cash' | 'kaspi' | 'card' | 'debt' | 'mixed'>('cash');
  const [partialPaid, setPartialPaid] = useState<string>('');
  const [savingPayment, setSavingPayment] = useState(false);

  const [repayClient, setRepayClient] = useState<Client | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayMethod, setRepayMethod] = useState('cash');
  const [repayNote, setRepayNote] = useState('');

  const [ledgerClient, setLedgerClient] = useState<Client | null>(null);
  const [ledgerRows, setLedgerRows] = useState<DebtTransaction[]>([]);

  const [pricesClient, setPricesClient] = useState<Client | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});

  const [newClientOpen, setNewClientOpen] = useState(false);
  const [ncName, setNcName] = useState('');
  const [ncPhone, setNcPhone] = useState('');
  const [ncCity, setNcCity] = useState('');
  const [ncTier, setNcTier] = useState<PriceTier>('wholesale');

  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    searchRef.current?.focus();
  }, [tab]);

  useHotkeys(
    {
      F9: () => {
        if (selectedOrderData) setInvoiceOpen(true);
      }
    },
    Boolean(selectedOrderData)
  );

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter === 'debt') {
        if (o.payment_status !== 'debt' && o.payment_status !== 'partial') return false;
      } else if (statusFilter !== 'all' && o.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        o.order_number.toLowerCase().includes(q) ||
        o.client_name.toLowerCase().includes(q) ||
        o.seller_name.toLowerCase().includes(q)
      );
    });
  }, [orders, statusFilter, search]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter((c) => {
      if (onlyDebtors && (c.debt || 0) <= 0) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
      );
    });
  }, [clients, onlyDebtors, search]);

  useEffect(() => {
    setActiveIndex(0);
  }, [tab, statusFilter, onlyDebtors, search]);

  const kpis = useMemo(() => {
    const newCount = orders.filter((o) => o.status === 'new').length;
    const readyCount = orders.filter((o) => o.status === 'ready').length;
    const paidSum = orders
      .filter((o) => o.status !== 'cancelled')
      .reduce((s, o) => s + (o.paid_amount || 0), 0);
    const totalDebt = clients.reduce((sum, c) => sum + (c.debt || 0), 0);
    const debtorsCount = clients.filter((c) => (c.debt || 0) > 0).length;
    return { newCount, readyCount, paidSum, totalDebt, debtorsCount };
  }, [orders, clients]);

  const openOrder = async (orderId: number, openInvoiceAfter = false) => {
    try {
      const data = await apiFetch<{ order: Order; items: OrderItem[]; client: Client | null }>(
        `/api/orders/${orderId}`
      );
      setSelectedOrderData(data);
      if (data.order.payment_status === 'debt') {
        setPayMode('debt');
        setPayMethod('debt');
      } else if (data.order.payment_status === 'partial') {
        setPayMode('partial');
        setPayMethod('mixed');
        setPartialPaid(String(data.order.paid_amount));
      } else {
        setPayMode('paid');
        setPayMethod((data.order.payment_method as 'cash' | 'kaspi' | 'card') || 'cash');
        setPartialPaid(String(Math.round(data.order.total_amount / 2)));
      }
      if (openInvoiceAfter) {
        setInvoiceOpen(true);
      }
    } catch (err) {
      onNotify('error', 'Ошибка загрузки заказа', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const listLen = tab === 'orders' ? filteredOrders.length : filteredClients.length;
    if (listLen === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(listLen - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (tab === 'orders') {
        const target = filteredOrders[activeIndex];
        if (target) openOrder(target.id);
      } else {
        const target = filteredClients[activeIndex];
        if (target) openLedger(target);
      }
    }
  };

  const applyPayment = async (
    mode: 'paid' | 'debt' | 'partial',
    method: 'cash' | 'kaspi' | 'card' | 'debt' | 'mixed',
    paidNum?: number
  ) => {
    if (!selectedOrderData) return;
    setSavingPayment(true);
    try {
      const updated = await apiFetch<{ order: Order; items: OrderItem[]; client: Client | null }>(
        `/api/orders/${selectedOrderData.order.id}/payment`,
        {
          method: 'POST',
          body: JSON.stringify({
            payment_status: mode,
            payment_method: method,
            paid_amount: paidNum
          })
        }
      );
      setSelectedOrderData(updated);
      await onRefreshAll();
      onNotify(
        'success',
        `Оплата по ${updated.order.order_number} проведена`,
        'Заказ готов к выдаче на складе'
      );
    } catch (err) {
      onNotify('error', 'Не удалось провести оплату', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingPayment(false);
    }
  };

  const cancelOrder = async () => {
    if (!selectedOrderData) return;
    const ok = await confirmDialog({
      title: `Отменить заказ ${selectedOrderData.order.order_number}?`,
      message: 'Долг клиента по этому заказу будет списан. Действие нельзя отменить.',
      confirmLabel: 'Отменить заказ',
      cancelLabel: 'Назад',
      danger: true
    });
    if (!ok) return;
    try {
      const updated = await apiFetch<{ order: Order; items: OrderItem[]; client: Client | null }>(
        `/api/orders/${selectedOrderData.order.id}/cancel`,
        { method: 'POST' }
      );
      setSelectedOrderData(updated);
      await onRefreshAll();
      onNotify('info', `Заказ ${updated.order.order_number} отменён`);
    } catch (err) {
      onNotify('error', 'Ошибка отмены', err instanceof Error ? err.message : undefined);
    }
  };

  const handleRepay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayClient) return;
    const amount = Number(repayAmount);
    if (!amount || amount <= 0) return;

    try {
      await apiFetch(`/api/clients/${repayClient.id}/repay`, {
        method: 'POST',
        body: JSON.stringify({
          amount,
          payment_method: repayMethod,
          note: repayNote.trim() || 'Погашение долга в офисе'
        })
      });
      await onRefreshAll();
      onNotify('success', `Долг погашен на ${formatTenge(amount)}`, repayClient.name);
      setRepayClient(null);
      setRepayAmount('');
      setRepayNote('');
    } catch (err) {
      onNotify('error', 'Ошибка погашения', err instanceof Error ? err.message : undefined);
    }
  };

  const openLedger = async (client: Client) => {
    setLedgerClient(client);
    try {
      const res = await apiFetch<{ transactions: DebtTransaction[] }>(
        `/api/clients/${client.id}/ledger`
      );
      setLedgerRows(res.transactions);
    } catch {
      setLedgerRows([]);
    }
  };

  const openCustomPrices = (client: Client) => {
    setPricesClient(client);
    const map: Record<number, string> = {};
    for (const cp of clientPrices) {
      if (cp.client_id === client.id) {
        map[cp.product_id] = String(cp.custom_price);
      }
    }
    setPriceDrafts(map);
  };

  const saveCustomPrice = async (productId: number) => {
    if (!pricesClient) return;
    const val = priceDrafts[productId];
    try {
      await apiFetch(`/api/clients/${pricesClient.id}/prices`, {
        method: 'PUT',
        body: JSON.stringify({
          product_id: productId,
          custom_price: val && Number(val) > 0 ? Number(val) : null
        })
      });
      await onRefreshAll();
      onNotify('success', 'Спеццена сохранена');
    } catch (err) {
      onNotify('error', 'Ошибка сохранения цены', err instanceof Error ? err.message : undefined);
    }
  };

  const createClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ncName.trim()) return;
    try {
      await apiFetch('/api/clients', {
        method: 'POST',
        body: JSON.stringify({
          name: ncName.trim(),
          phone: ncPhone.trim(),
          city: ncCity.trim(),
          price_tier: ncTier
        })
      });
      await onRefreshAll();
      setNewClientOpen(false);
      setNcName('');
      setNcPhone('');
      setNcCity('');
      onNotify('success', 'Клиент добавлен');
    } catch (err) {
      onNotify('error', 'Ошибка создания клиента', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-3">
      {/* Unified KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Не оплачены"
          value={`${kpis.newCount}`}
          hint="Склад их не выдаст"
          tone={kpis.newCount > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="К выдаче на складе"
          value={`${kpis.readyCount}`}
          hint="Оформлены и ждут отгрузки"
          tone="accent"
        />
        <KpiCard
          label="Принято оплат"
          value={formatTenge(kpis.paidSum)}
          hint="Наличные, Kaspi, карта"
          tone="success"
        />
        <KpiCard
          label="Общий долг клиентов"
          value={formatTenge(kpis.totalDebt)}
          hint={`Должников: ${kpis.debtorsCount} из ${clients.length}`}
          tone={kpis.totalDebt > 0 ? 'danger' : 'success'}
        />
      </div>

      {/* Unified Toolbar */}
      <div className="t-toolbar">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="t-tabs">
            <button
              type="button"
              onClick={() => setTab('orders')}
              className={`t-tab ${tab === 'orders' ? 't-tab-active' : ''}`}
            >
              <FileText className="h-3.5 w-3.5" />
              Накладные ({orders.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('clients')}
              className={`t-tab ${tab === 'clients' ? 't-tab-active' : ''}`}
            >
              <Users className="h-3.5 w-3.5" />
              Клиенты и долги ({clients.length})
            </button>
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="h-4 w-4 text-[#6E6E73] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={
                tab === 'orders'
                  ? 'Поиск по № накладной, клиенту, менеджеру...'
                  : 'Поиск по названию ИП/ТОО, городу, телефону...'
              }
              className="t-input w-full pl-8 pr-3 bg-[#F5F5F7] focus:bg-white"
            />
          </div>
        </div>

        {tab === 'orders' ? (
          <div className="t-tabs overflow-x-auto">
            {[
              { key: 'all', label: 'Все' },
              { key: 'new', label: 'Не оплачены' },
              { key: 'ready', label: 'К выдаче' },
              { key: 'issued', label: 'Выдано' },
              { key: 'debt', label: 'Долги' }
            ].map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setStatusFilter(f.key as typeof statusFilter)}
                className={`t-tab ${statusFilter === f.key ? 't-tab-active' : ''}`}
              >
                {f.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOnlyDebtors((v) => !v)}
              className={onlyDebtors ? 't-badge badge-danger !h-9 !px-3 cursor-pointer' : 't-btn-secondary'}
            >
              Только с долгом ({kpis.debtorsCount})
            </button>
            <button
              type="button"
              onClick={() => setNewClientOpen(true)}
              className="t-btn-primary"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Клиент
            </button>
          </div>
        )}
      </div>

      {/* Main High-Density Table */}
      {tab === 'orders' ? (
        <div className="t-panel overflow-hidden">
          <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
            <table className="t-table t-table-stack">
              <thead>
                <tr>
                  <th className="text-left w-28">№ Накладной</th>
                  <th className="text-left">Клиент</th>
                  <th className="text-left w-36">Дата</th>
                  <th className="text-center w-20">Поз / Ед</th>
                  <th className="text-center w-28">Статус</th>
                  <th className="text-center w-36">Оплата</th>
                  <th className="text-right w-28">Сумма</th>
                  <th className="text-right w-24">Долг</th>
                  <th className="text-right w-36">Действия</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="text-center py-8 text-xs text-[#6E6E73]">
                      Накладных по выбранному фильтру нет
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((o, idx) => {
                    const stMeta = orderStatusMeta(o.status);
                    const payMeta = paymentStatusMeta(o.payment_status);
                    const isActive = idx === activeIndex;
                    return (
                      <tr
                        key={o.id}
                        onClick={() => setActiveIndex(idx)}
                        onDoubleClick={() => openOrder(o.id)}
                        className={`cursor-pointer ${isActive ? 't-row-active' : ''}`}
                      >
                        <td className="font-mono font-bold text-[#1D1D1F]">{o.order_number}</td>
                        <td className="font-semibold text-[#1D1D1F] max-w-[240px] truncate">
                          {o.client_name}
                        </td>
                        <td className="text-xs text-[#6E6E73] tabular-nums whitespace-nowrap">
                          {formatWhen(o.created_at)}
                        </td>
                        <td className="text-center text-xs text-[#6E6E73] tabular-nums">
                          {o.items_count || 0} / {o.total_qty || 0}
                        </td>
                        <td className="text-center">
                          <span className={`t-badge ${stMeta.badgeClass}`}>{stMeta.label}</span>
                        </td>
                        <td className="text-center">
                          <span className={`t-badge ${payMeta.badgeClass}`}>{payMeta.label}</span>
                        </td>
                        <td className="text-right font-bold text-[#1D1D1F] tabular-nums whitespace-nowrap">
                          {formatTenge(o.total_amount)}
                        </td>
                        <td
                          className={`text-right tabular-nums whitespace-nowrap ${
                            o.debt_amount > 0 ? 'font-semibold text-[#D70015]' : 'text-[#C7C7CC]'
                          }`}
                        >
                          {o.debt_amount > 0 ? formatTenge(o.debt_amount) : '—'}
                        </td>
                        <td className="text-right">
                          <div
                            className="inline-flex items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => openOrder(o.id, true)}
                              title="Печать A4"
                              className="t-btn-secondary t-btn-sm !px-2"
                            >
                              <Printer className="h-3.5 w-3.5 text-[#6E6E73]" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openOrder(o.id)}
                              className="t-btn-primary t-btn-sm"
                            >
                              {o.status === 'new' ? 'Оплата' : 'Открыть'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="t-panel overflow-hidden">
          <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
            <table className="t-table t-table-stack stack-one">
              <thead>
                <tr>
                  <th className="text-left">Клиент (ИП / ТОО)</th>
                  <th className="text-left w-32">Город</th>
                  <th className="text-left w-40">Телефон</th>
                  <th className="text-center w-32">Прайс</th>
                  <th className="text-right w-32">Текущий долг</th>
                  <th className="text-right w-64">Действия</th>
                </tr>
              </thead>
              <tbody>
                {filteredClients.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-8 text-xs text-[#6E6E73]">
                      Клиенты не найдены
                    </td>
                  </tr>
                ) : (
                  filteredClients.map((c, idx) => (
                    <tr
                      key={c.id}
                      onClick={() => setActiveIndex(idx)}
                      className={idx === activeIndex ? 't-row-active' : ''}
                    >
                      <td className="font-semibold text-[#1D1D1F]">{c.name}</td>
                      <td className="text-xs text-[#6E6E73]">{c.city || '—'}</td>
                      <td className="font-mono text-xs text-[#6E6E73]">{c.phone || '—'}</td>
                      <td className="text-center">
                        <span
                          className={`t-badge ${
                            c.price_tier === 'bulk' ? 'badge-info' : 'badge-neutral'
                          }`}
                        >
                          {c.price_tier === 'bulk' ? 'Крупный опт' : 'Опт'}
                        </span>
                      </td>
                      <td
                        className={`text-right tabular-nums font-bold ${
                          c.debt > 0 ? 'text-[#D70015]' : 'text-[#248A3D]'
                        }`}
                      >
                        {formatTenge(c.debt)}
                      </td>
                      <td className="text-right">
                        <div className="inline-flex items-center gap-1">
                          {c.debt > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setRepayClient(c);
                                setRepayAmount(String(Math.round(c.debt)));
                              }}
                              className="t-btn-success t-btn-sm"
                            >
                              <Wallet className="h-3 w-3" />
                              Погасить
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openCustomPrices(c)}
                            className="t-btn-secondary t-btn-sm"
                          >
                            <SlidersHorizontal className="h-3 w-3 text-[#6E6E73]" />
                            Цены{c.custom_prices_count ? ` (${c.custom_prices_count})` : ''}
                          </button>
                          <button
                            type="button"
                            onClick={() => openLedger(c)}
                            className="t-btn-secondary t-btn-sm"
                          >
                            <History className="h-3 w-3 text-[#6E6E73]" />
                            История
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Order Detail Modal */}
      <TarmaqModal
        open={Boolean(selectedOrderData && !invoiceOpen && !qrPassModalOpen)}
        title={selectedOrderData ? `Накладная ${selectedOrderData.order.order_number}` : ''}
        subtitle={selectedOrderData?.order.client_name}
        icon={<FileText className="h-4 w-4" />}
        maxWidthClass="max-w-2xl"
        onClose={() => setSelectedOrderData(null)}
        footer={
          selectedOrderData && (
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              {selectedOrderData.order.status !== 'issued' &&
              selectedOrderData.order.status !== 'cancelled' ? (
                <button type="button" onClick={cancelOrder} className="t-btn-danger">
                  <XCircle className="h-4 w-4" />
                  Отменить заказ
                </button>
              ) : (
                <div />
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setQrPassModalOpen(true)}
                  className="t-btn-secondary"
                >
                  <QrCode className="h-4 w-4 text-[#6E6E73]" />
                  QR для клиента
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceOpen(true)}
                  className="t-btn-primary"
                >
                  <Printer className="h-4 w-4" />
                  Накладная A4 (F9)
                </button>
              </div>
            </div>
          )
        }
      >
        {selectedOrderData && (
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E6E73]">
              <span>
                {formatDateTime(selectedOrderData.order.created_at)} • Менеджер:{' '}
                <strong className="text-[#1D1D1F]">{selectedOrderData.order.seller_name}</strong>
              </span>
              <span
                className={`t-badge ${orderStatusMeta(selectedOrderData.order.status).badgeClass}`}
              >
                {orderStatusMeta(selectedOrderData.order.status).label}
              </span>
            </div>

            <div className="border border-[#E5E5EA] rounded-md overflow-hidden">
              <table className="t-table">
                <thead>
                  <tr>
                    <th className="text-left">Товар</th>
                    <th className="text-center">Полка</th>
                    <th className="text-right">Кол-во</th>
                    <th className="text-right">Цена</th>
                    <th className="text-right">Сумма</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedOrderData.items.map((it) => (
                    <tr key={it.id}>
                      <td className="font-medium text-[#1D1D1F]">{it.product_name}</td>
                      <td className="text-center font-mono text-xs text-[#6E6E73]">
                        {it.shelf || '—'}
                      </td>
                      <td className="text-right tabular-nums font-semibold">
                        {it.qty} {it.unit}
                      </td>
                      <td className="text-right tabular-nums text-[#6E6E73]">
                        {formatTenge(it.unit_price)}
                      </td>
                      <td className="text-right tabular-nums font-bold text-[#1D1D1F]">
                        {formatTenge(it.line_total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#F5F5F7] border border-[#E5E5EA] px-3 py-2.5">
              <div className="text-xs text-[#6E6E73] flex items-center gap-2">
                <span>Оплата:</span>
                <span
                  className={`t-badge ${
                    paymentStatusMeta(selectedOrderData.order.payment_status).badgeClass
                  }`}
                >
                  {paymentStatusMeta(selectedOrderData.order.payment_status).label}
                </span>
                {selectedOrderData.order.debt_amount > 0 && (
                  <span className="t-badge badge-danger tabular-nums">
                    Долг: {formatTenge(selectedOrderData.order.debt_amount)}
                  </span>
                )}
              </div>
              <div className="text-lg font-extrabold text-[#1D1D1F] tabular-nums">
                {formatTenge(selectedOrderData.order.total_amount)}
              </div>
            </div>

            {selectedOrderData.order.status !== 'cancelled' && (
              <div className="rounded-md border border-[#E5E5EA] p-3 space-y-2.5">
                <div className="text-[11px] font-bold text-[#6E6E73]">
                  Приём оплаты и разрешение отгрузки со склада
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    disabled={savingPayment}
                    onClick={() => {
                      setPayMode('paid');
                      setPayMethod('cash');
                      applyPayment('paid', 'cash');
                    }}
                    className={
                      payMode === 'paid' && payMethod === 'cash'
                        ? 't-badge badge-success !h-9 justify-center cursor-pointer'
                        : 't-btn-secondary'
                    }
                  >
                    <Banknote className="h-4 w-4" />
                    Наличные
                  </button>
                  <button
                    type="button"
                    disabled={savingPayment}
                    onClick={() => {
                      setPayMode('paid');
                      setPayMethod('kaspi');
                      applyPayment('paid', 'kaspi');
                    }}
                    className={
                      payMode === 'paid' && payMethod === 'kaspi'
                        ? 't-badge badge-success !h-9 justify-center cursor-pointer'
                        : 't-btn-secondary'
                    }
                  >
                    <Smartphone className="h-4 w-4" />
                    Kaspi
                  </button>
                  <button
                    type="button"
                    disabled={savingPayment}
                    onClick={() => {
                      setPayMode('paid');
                      setPayMethod('card');
                      applyPayment('paid', 'card');
                    }}
                    className={
                      payMode === 'paid' && payMethod === 'card'
                        ? 't-badge badge-success !h-9 justify-center cursor-pointer'
                        : 't-btn-secondary'
                    }
                  >
                    <CreditCard className="h-4 w-4" />
                    Карта
                  </button>
                  <button
                    type="button"
                    disabled={savingPayment}
                    onClick={() => {
                      setPayMode('debt');
                      setPayMethod('debt');
                      applyPayment('debt', 'debt');
                    }}
                    className={
                      payMode === 'debt'
                        ? 't-badge badge-danger !h-9 justify-center cursor-pointer'
                        : 't-btn-secondary'
                    }
                  >
                    <BookOpen className="h-4 w-4" />
                    В долг
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E5E5EA]">
                  <span className="text-xs font-medium text-[#6E6E73]">Частично:</span>
                  <input
                    type="number"
                    min={0}
                    max={selectedOrderData.order.total_amount}
                    value={partialPaid}
                    onChange={(e) => setPartialPaid(e.target.value)}
                    placeholder="Оплачено сейчас (₸)"
                    className="t-input !h-8 w-40 font-semibold tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={savingPayment}
                    onClick={() => {
                      setPayMode('partial');
                      setPayMethod('mixed');
                      applyPayment('partial', 'mixed', Number(partialPaid) || 0);
                    }}
                    className="t-btn-dark !h-8"
                  >
                    Принять часть, остаток в долг
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </TarmaqModal>

      {/* A4 Invoice Modal */}
      {selectedOrderData && (
        <InvoiceA4Modal
          open={invoiceOpen}
          order={selectedOrderData.order}
          items={selectedOrderData.items}
          client={selectedOrderData.client}
          settings={settings}
          onClose={() => setInvoiceOpen(false)}
          onNotify={(title, detail) => onNotify('info', title, detail)}
        />
      )}

      {/* QR Pass Modal */}
      <TarmaqModal
        open={Boolean(selectedOrderData && qrPassModalOpen)}
        title="QR-пропуск на склад"
        subtitle={selectedOrderData?.order.order_number}
        icon={<QrCode className="h-4 w-4" />}
        maxWidthClass="max-w-sm"
        onClose={() => setQrPassModalOpen(false)}
        footer={
          selectedOrderData && (
            <a
              href={`/pass/${encodeURIComponent(selectedOrderData.order.qr_token)}`}
              target="_blank"
              rel="noreferrer"
              className="t-btn-primary w-full"
            >
              Открыть экран клиента
            </a>
          )
        }
      >
        {selectedOrderData && (
          <div className="text-center space-y-2.5">
            <div className="flex justify-center">
              <div className="rounded-md border border-[#E5E5EA] p-2.5 bg-white">
                <QrCodeImg
                  value={`${window.location.origin}/pass/${encodeURIComponent(
                    selectedOrderData.order.qr_token
                  )}`}
                  size={196}
                />
              </div>
            </div>
            <div className="font-mono text-xs text-[#6E6E73]">
              {selectedOrderData.order.qr_token}
            </div>
          </div>
        )}
      </TarmaqModal>

      {/* Repay Debt Modal */}
      <TarmaqModal
        open={Boolean(repayClient)}
        title="Погашение долга"
        subtitle={repayClient?.name}
        icon={<Wallet className="h-4 w-4" />}
        maxWidthClass="max-w-md"
        onClose={() => setRepayClient(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setRepayClient(null)}
              className="t-btn-secondary"
            >
              Отмена
            </button>
            <button type="submit" form="repay-debt-form" className="t-btn-success">
              Зачесть оплату
            </button>
          </>
        }
      >
        {repayClient && (
          <form id="repay-debt-form" onSubmit={handleRepay} className="space-y-3">
            <div className="rounded-md border px-3 py-2 text-xs badge-danger">
              Текущий долг: <strong className="tabular-nums">{formatTenge(repayClient.debt)}</strong>
            </div>
            <div>
              <label className="t-label">Сумма оплаты (₸)</label>
              <input
                type="number"
                required
                min={1}
                value={repayAmount}
                onChange={(e) => setRepayAmount(e.target.value)}
                className="t-input w-full font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="t-label">Способ оплаты</label>
              <Segmented
                ariaLabel="Способ оплаты"
                value={repayMethod}
                onChange={setRepayMethod}
                options={[
                  { value: 'cash', label: 'Наличные' },
                  { value: 'kaspi', label: 'Kaspi' },
                  { value: 'card', label: 'Карта' }
                ]}
              />
            </div>
            <div>
              <label className="t-label">Комментарий</label>
              <input
                value={repayNote}
                onChange={(e) => setRepayNote(e.target.value)}
                placeholder="Внёс оплату за прошлую неделю"
                className="t-input w-full"
              />
            </div>
          </form>
        )}
      </TarmaqModal>

      {/* Debt Ledger Modal */}
      <TarmaqModal
        open={Boolean(ledgerClient)}
        title="История взаиморасчётов"
        subtitle={ledgerClient?.name}
        icon={<History className="h-4 w-4" />}
        maxWidthClass="max-w-lg"
        onClose={() => setLedgerClient(null)}
      >
        {ledgerClient && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-md bg-[#F5F5F7] border border-[#E5E5EA] px-3 py-2 text-xs">
              <span className="text-[#6E6E73]">Текущий баланс долга</span>
              <strong className="text-[#D70015] tabular-nums text-sm">
                {formatTenge(ledgerClient.debt)}
              </strong>
            </div>
            <div className="border border-[#E5E5EA] rounded-md overflow-hidden">
              <table className="t-table">
                <thead>
                  <tr>
                    <th className="text-left">Операция</th>
                    <th className="text-left w-36">Дата</th>
                    <th className="text-right w-28">Сумма</th>
                  </tr>
                </thead>
                <tbody>
                  {ledgerRows.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-8 text-center text-xs text-[#6E6E73]">
                        Операций нет
                      </td>
                    </tr>
                  ) : (
                    ledgerRows.map((tx) => (
                      <tr key={tx.id}>
                        <td className="text-xs">
                          <div className="font-semibold text-[#1D1D1F]">{tx.note || tx.type}</div>
                          {tx.payment_method && (
                            <div className="text-[11px] text-[#6E6E73]">
                              {paymentMethodLabel(tx.payment_method)}
                            </div>
                          )}
                        </td>
                        <td className="text-xs text-[#6E6E73] tabular-nums">
                          {formatDateTime(tx.created_at)}
                        </td>
                        <td
                          className={`text-right font-bold tabular-nums ${
                            tx.type === 'repayment' ? 'text-[#248A3D]' : 'text-[#D70015]'
                          }`}
                        >
                          {tx.type === 'repayment' ? '−' : '+'}
                          {formatTenge(tx.amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </TarmaqModal>

      {/* Custom Client Prices Modal */}
      <TarmaqModal
        open={Boolean(pricesClient)}
        title="Индивидуальные спеццены"
        subtitle={pricesClient?.name}
        icon={<SlidersHorizontal className="h-4 w-4" />}
        maxWidthClass="max-w-2xl"
        onClose={() => setPricesClient(null)}
      >
        {pricesClient && (
          <div className="space-y-2.5">
            <div className="text-xs text-[#6E6E73]">
              Оставьте поле пустым, чтобы действовала базовая колонка клиента (
              <strong className="text-[#1D1D1F]">
                {pricesClient.price_tier === 'bulk' ? 'Крупный опт' : 'Опт'}
              </strong>
              ).
            </div>
            <div className="border border-[#E5E5EA] rounded-md overflow-hidden">
              <table className="t-table">
                <thead>
                  <tr>
                    <th className="text-left">Товар</th>
                    <th className="text-right">Опт</th>
                    <th className="text-right">Крупн.</th>
                    <th className="text-right">Своя цена</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td className="font-medium text-[#1D1D1F]">{p.name}</td>
                      <td className="text-right tabular-nums text-[#6E6E73]">
                        {formatTenge(p.wholesale_price)}
                      </td>
                      <td className="text-right tabular-nums text-[#6E6E73]">
                        {formatTenge(p.bulk_price)}
                      </td>
                      <td className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            value={priceDrafts[p.id] ?? ''}
                            onChange={(e) =>
                              setPriceDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                            }
                            placeholder="₸"
                            className="t-input !h-7 w-24 text-xs font-semibold tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => saveCustomPrice(p.id)}
                            className="t-btn-primary t-btn-sm"
                          >
                            OK
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </TarmaqModal>

      {/* New Client Modal */}
      <TarmaqModal
        open={newClientOpen}
        title="Новый оптовый клиент"
        icon={<UserPlus className="h-4 w-4" />}
        maxWidthClass="max-w-md"
        onClose={() => setNewClientOpen(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setNewClientOpen(false)}
              className="t-btn-secondary"
            >
              Отмена
            </button>
            <button type="submit" form="office-new-client-form" className="t-btn-primary">
              Создать клиента
            </button>
          </>
        }
      >
        <form id="office-new-client-form" onSubmit={createClient} className="space-y-3">
          <div>
            <label className="t-label">ИП / ТОО *</label>
            <input
              required
              autoFocus
              value={ncName}
              onChange={(e) => setNcName(e.target.value)}
              placeholder="ИП «Береке»"
              className="t-input w-full"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="t-label">Телефон</label>
              <input
                value={ncPhone}
                onChange={(e) => setNcPhone(e.target.value)}
                placeholder="+7 (707) ..."
                className="t-input w-full"
              />
            </div>
            <div>
              <label className="t-label">Город</label>
              <input
                value={ncCity}
                onChange={(e) => setNcCity(e.target.value)}
                placeholder="Алматы"
                className="t-input w-full"
              />
            </div>
          </div>
          <div>
            <label className="t-label">Колонка цен</label>
            <Segmented<PriceTier>
              ariaLabel="Колонка цен"
              value={ncTier}
              onChange={setNcTier}
              options={[
                { value: 'wholesale', label: 'Опт' },
                { value: 'bulk', label: 'Крупный опт' }
              ]}
            />
          </div>
        </form>
      </TarmaqModal>
    </div>
  );
}
