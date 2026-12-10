import { useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { useFreshKeys } from '../hooks/useFreshKeys';
import { OrderPayBadge, PayIcon, payIconModeOfMethod } from '../components/PayIcon';
import { FileText, History, Printer, QrCode, Search, SlidersHorizontal, UserPlus, Users, Wallet } from 'lucide-react';
import type { Client, ClientPrice, DebtTransaction, Order, OrderItem, PriceTier, Product, Settings } from '../types';
import {
  apiFetch,
  formatDateTime,
  formatTenge,
  formatWhen,
  hasPhysicalKeyboard,
  isToday,
  orderStatusMeta,
  orderVersion,
  passUrl,
  paymentMethodLabel
} from '../lib/api';
import { useHotkeys } from '../hooks/useHotkeys';
import { MAX_PRICE, cleanPhoneInput, phoneError } from '../lib/limits';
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

type OrderDetails = { order: Order; items: OrderItem[]; client: Client | null };
type PayChoice = 'cash' | 'kaspi' | 'card' | 'debt' | 'partial';

const PAY_CHOICES: { id: PayChoice; label: string }[] = [
  { id: 'cash', label: 'Наличные' },
  { id: 'kaspi', label: 'Kaspi' },
  { id: 'card', label: 'Карта' },
  { id: 'debt', label: 'В долг' },
  { id: 'partial', label: 'Частично' }
];

const STATUS_FILTERS = [
  { key: 'all', label: 'Все' },
  { key: 'new', label: 'К оплате' },
  { key: 'ready', label: 'К выдаче' },
  { key: 'issued', label: 'Выдано' },
  { key: 'debt', label: 'С долгом' }
] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number]['key'];

/** Как накладная оплачена сейчас — для формы «Изменить оплату» */
function currentChoice(order: Order): PayChoice | null {
  if (order.payment_status === 'debt') return 'debt';
  if (order.payment_status === 'partial') return 'partial';
  if (order.payment_status === 'paid') {
    return order.payment_method === 'kaspi' || order.payment_method === 'card' ? order.payment_method : 'cash';
  }
  return null;
}

const LEDGER_LABELS: Record<DebtTransaction['type'], string> = {
  order_debt: 'Покупка в долг',
  repayment: 'Погашение',
  adjustment: 'Списание долга'
};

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
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [onlyDebtors, setOnlyDebtors] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  // Строку подсвечиваем и открываем по Enter, только если её выбрали стрелками или что-то ввели в поиск
  const [navigated, setNavigated] = useState(false);

  const [selected, setSelected] = useState<OrderDetails | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  const [payChoice, setPayChoice] = useState<PayChoice | null>(null);
  const [partialPaid, setPartialPaid] = useState('');
  const [editingPayment, setEditingPayment] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  const partialRef = useRef<HTMLInputElement | null>(null);

  const [repayClient, setRepayClient] = useState<Client | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayMethod, setRepayMethod] = useState<'cash' | 'kaspi' | 'card'>('cash');
  const [repayNote, setRepayNote] = useState('');
  const [savingRepay, setSavingRepay] = useState(false);

  const [ledgerClient, setLedgerClient] = useState<Client | null>(null);
  const [ledgerRows, setLedgerRows] = useState<DebtTransaction[] | null>(null);

  const [pricesClient, setPricesClient] = useState<Client | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});
  const [priceSearch, setPriceSearch] = useState('');

  const [newClientOpen, setNewClientOpen] = useState(false);
  const [ncName, setNcName] = useState('');
  const [ncPhone, setNcPhone] = useState('');
  const [ncCity, setNcCity] = useState('');
  const [ncTier, setNcTier] = useState<PriceTier>('wholesale');

  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (hasPhysicalKeyboard()) searchRef.current?.focus();
  }, [tab]);

  useHotkeys(
    {
      F9: () => {
        if (selected) setInvoiceOpen(true);
      }
    },
    Boolean(selected)
  );

  const freshOrders = useFreshKeys(useMemo(() => orders.map((o) => String(o.id)), [orders]));
  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter === 'debt') {
        if (o.debt_amount <= 0 || o.status === 'cancelled') return false;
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
      return c.name.toLowerCase().includes(q) || c.city.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q);
    });
  }, [clients, onlyDebtors, search]);

  useEffect(() => {
    setActiveIndex(0);
    setNavigated(false);
  }, [tab, statusFilter, onlyDebtors, search]);
  const highlightIdx = navigated || search.trim() ? activeIndex : -1;

  const kpis = useMemo(() => {
    const active = orders.filter((o) => o.status !== 'cancelled');
    return {
      waiting: active.filter((o) => o.status === 'new').length,
      ready: active.filter((o) => o.status === 'ready').length,
      paidToday: active
        .filter((o) => o.paid_amount > 0 && isToday(o.processed_at || o.created_at))
        .reduce((s, o) => s + o.paid_amount, 0),
      totalDebt: clients.reduce((s, c) => s + (c.debt || 0), 0),
      debtors: clients.filter((c) => (c.debt || 0) > 0).length
    };
  }, [orders, clients]);

  // Накладная открыта, а её оплатили, выдали или отменили с другого устройства — подтягиваем свежие данные.
  // Срабатывает только когда меняется версия из общего списка, поэтому не зацикливается.
  const selectedRef = useRef<OrderDetails | null>(null);
  selectedRef.current = selected;
  const selectedId = selected?.order.id;
  const liveOrder = selectedId ? orders.find((o) => o.id === selectedId) : undefined;
  const liveSig = liveOrder ? orderVersion(liveOrder) : '';
  useEffect(() => {
    const current = selectedRef.current;
    if (!current || !liveSig || orderVersion(current.order) === liveSig) return;
    let cancelled = false;
    apiFetch<OrderDetails>(`/api/orders/${current.order.id}`)
      .then((fresh) => {
        if (!cancelled && selectedRef.current?.order.id === fresh.order.id) setSelected(fresh);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [liveSig]);

  const openOrder = async (orderId: number, printAfter = false) => {
    try {
      const data = await apiFetch<OrderDetails>(`/api/orders/${orderId}`);
      setSelected(data);
      setEditingPayment(false);
      setPayChoice(null);
      setPartialPaid('');
      if (printAfter) setInvoiceOpen(true);
    } catch (err) {
      onNotify('error', 'Не удалось открыть накладную', err instanceof Error ? err.message : undefined);
    }
  };

  const closeOrder = () => {
    setSelected(null);
    setEditingPayment(false);
    setPayChoice(null);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const listLen = tab === 'orders' ? filteredOrders.length : filteredClients.length;
    if (listLen === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      // Первое нажатие только показывает текущую строку, дальше — шаг вниз
      if (highlightIdx < 0) setNavigated(true);
      else setActiveIndex((i) => Math.min(listLen - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (highlightIdx < 0) setNavigated(true);
      else setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightIdx < 0) return;
      if (tab === 'orders') {
        const target = filteredOrders[highlightIdx];
        if (target) openOrder(target.id);
      } else {
        const target = filteredClients[highlightIdx];
        if (target) openLedger(target);
      }
    }
  };

  // ---------- Оплата накладной ----------
  const order = selected?.order;
  const total = order?.total_amount ?? 0;
  const partialSum = Number(partialPaid) || 0;
  const partialValid = partialSum > 0 && partialSum < total;
  const showPayForm = Boolean(order && order.status !== 'cancelled' && (order.payment_status === 'unpaid' || editingPayment));
  const unchanged =
    Boolean(order) &&
    order!.payment_status !== 'unpaid' &&
    payChoice === currentChoice(order!) &&
    (payChoice !== 'partial' || partialSum === order!.paid_amount);

  const payButtonLabel = !payChoice
    ? 'Выберите способ оплаты'
    : payChoice === 'debt'
    ? `Записать ${formatTenge(total)} в долг`
    : payChoice === 'partial'
    ? partialValid
      ? `Принять ${formatTenge(partialSum)}, остаток в долг`
      : 'Введите, сколько оплачено'
    : `Принять ${formatTenge(total)}`;

  const startEditPayment = () => {
    if (!order) return;
    const choice = currentChoice(order);
    setPayChoice(choice);
    setPartialPaid(choice === 'partial' ? String(order.paid_amount) : '');
    setEditingPayment(true);
  };

  const pickChoice = (choice: PayChoice) => {
    setPayChoice(choice);
    if (choice === 'partial') setTimeout(() => partialRef.current?.focus(), 0);
  };

  const confirmPayment = async () => {
    if (!order || !payChoice || savingPayment) return;
    if (payChoice === 'partial' && !partialValid) {
      partialRef.current?.focus();
      return;
    }
    const wasUnpaid = order.payment_status === 'unpaid';
    const body =
      payChoice === 'debt'
        ? { payment_status: 'debt', payment_method: 'debt' }
        : payChoice === 'partial'
        ? { payment_status: 'partial', payment_method: 'mixed', paid_amount: partialSum }
        : { payment_status: 'paid', payment_method: payChoice };

    setSavingPayment(true);
    try {
      const updated = await apiFetch<OrderDetails>(`/api/orders/${order.id}/payment`, {
        method: 'POST',
        body: JSON.stringify(body)
      });
      setSelected(updated);
      setEditingPayment(false);
      await onRefreshAll();
      const num = updated.order.order_number;
      if (!wasUnpaid) onNotify('success', `${num}: оплата изменена`);
      else if (payChoice === 'debt') onNotify('success', `${num} записана в долг`, 'Склад может выдавать товар');
      else onNotify('success', `${num} оплачена`, 'Склад может выдавать товар');
    } catch (err) {
      onNotify('error', 'Оплата не прошла', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingPayment(false);
    }
  };

  const cancelOrder = async () => {
    if (!order) return;
    const parts: string[] = [];
    if (order.paid_amount > 0) parts.push(`Клиент уже заплатил ${formatTenge(order.paid_amount)}. Верните ему деньги.`);
    if (order.debt_amount > 0) parts.push(`Долг ${formatTenge(order.debt_amount)} по этой накладной спишется.`);
    parts.push('Склад её не выдаст.');
    const ok = await confirmDialog({
      title: `Отменить накладную ${order.order_number}?`,
      message: parts.join(' '),
      confirmLabel: 'Отменить накладную',
      cancelLabel: 'Не отменять',
      danger: true
    });
    if (!ok) return;
    try {
      const updated = await apiFetch<OrderDetails>(`/api/orders/${order.id}/cancel`, { method: 'POST' });
      setSelected(updated);
      setEditingPayment(false);
      await onRefreshAll();
      onNotify('info', `Накладная ${updated.order.order_number} отменена`);
    } catch (err) {
      onNotify('error', 'Не удалось отменить', err instanceof Error ? err.message : undefined);
    }
  };

  // ---------- Клиенты ----------
  const openRepay = (client: Client) => {
    setRepayClient(client);
    setRepayAmount(String(Math.round(client.debt)));
    setRepayMethod('cash');
    setRepayNote('');
  };

  const repaySum = Number(repayAmount) || 0;
  const repayTooMuch = Boolean(repayClient) && repaySum > (repayClient?.debt ?? 0);
  const repayValid = repaySum > 0 && !repayTooMuch;

  const handleRepay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayClient || !repayValid || savingRepay) return;
    setSavingRepay(true);
    try {
      await apiFetch(`/api/clients/${repayClient.id}/repay`, {
        method: 'POST',
        body: JSON.stringify({
          amount: repaySum,
          payment_method: repayMethod,
          note: repayNote.trim() || 'Погашение долга'
        })
      });
      await onRefreshAll();
      const left = Math.max(0, repayClient.debt - repaySum);
      onNotify(
        'success',
        `Принято ${formatTenge(repaySum)}`,
        left > 0 ? `${repayClient.name}: осталось ${formatTenge(left)}` : `${repayClient.name}: долг закрыт`
      );
      setRepayClient(null);
    } catch (err) {
      onNotify('error', 'Не удалось принять оплату', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingRepay(false);
    }
  };

  const openLedger = async (client: Client) => {
    setLedgerClient(client);
    setLedgerRows(null);
    try {
      const res = await apiFetch<{ transactions: DebtTransaction[] }>(`/api/clients/${client.id}/ledger`);
      setLedgerRows(res.transactions);
    } catch {
      setLedgerRows([]);
    }
  };

  const customPriceOf = (clientId: number, productId: number) =>
    clientPrices.find((cp) => cp.client_id === clientId && cp.product_id === productId)?.custom_price;

  const openCustomPrices = (client: Client) => {
    setPricesClient(client);
    setPriceSearch('');
    const map: Record<number, string> = {};
    for (const cp of clientPrices) {
      if (cp.client_id === client.id) map[cp.product_id] = String(cp.custom_price);
    }
    setPriceDrafts(map);
  };

  const saveCustomPrice = async (productId: number) => {
    if (!pricesClient) return;
    const raw = (priceDrafts[productId] ?? '').trim();
    const next = raw && Number(raw) > 0 ? Number(raw) : null;
    if (next !== null && next > MAX_PRICE) {
      onNotify('error', `Цена не больше ${formatTenge(MAX_PRICE)}`);
      return;
    }
    const prev = customPriceOf(pricesClient.id, productId) ?? null;
    if (next === prev) return;
    try {
      await apiFetch(`/api/clients/${pricesClient.id}/prices`, {
        method: 'PUT',
        body: JSON.stringify({ product_id: productId, custom_price: next })
      });
      await onRefreshAll();
      onNotify('success', next === null ? 'Спеццена убрана' : `Спеццена ${formatTenge(next)} сохранена`);
    } catch (err) {
      onNotify('error', 'Цена не сохранилась', err instanceof Error ? err.message : undefined);
    }
  };

  const createClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ncName.trim()) return;
    const phoneProblem = phoneError(ncPhone);
    if (phoneProblem) {
      onNotify('error', phoneProblem);
      return;
    }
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
      onNotify('success', 'Клиент добавлен', ncName.trim());
      setNcName('');
      setNcPhone('');
      setNcCity('');
      setNcTier('wholesale');
    } catch (err) {
      onNotify('error', 'Клиент не добавлен', err instanceof Error ? err.message : undefined);
    }
  };

  const visiblePriceProducts = useMemo(() => {
    const q = priceSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.name.toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q));
  }, [products, priceSearch]);

  const orderClient = order?.client_id ? clients.find((c) => c.id === order.client_id) ?? null : null;

  return (
    <div className="space-y-3">
      <div className="kpi-strip grid-cols-2 lg:grid-cols-4" data-tour="office-kpi">
        <KpiCard
          label="Ждут оплаты"
          value={String(kpis.waiting)}
          hint="Склад не выдаст, пока не оплачено"
          tone={kpis.waiting > 0 ? 'warning' : 'default'}
        />
        <KpiCard label="К выдаче" value={String(kpis.ready)} hint="Оплачены, ждут склад" />
        <KpiCard label="Принято сегодня" value={formatTenge(kpis.paidToday)} />
        <KpiCard
          label="Долг клиентов"
          value={formatTenge(kpis.totalDebt)}
          hint={kpis.debtors > 0 ? `Должников: ${kpis.debtors}` : 'Никто не должен'}
          tone={kpis.totalDebt > 0 ? 'danger' : 'default'}
          progress={clients.length > 0 ? kpis.debtors / clients.length : 0}
        />
      </div>

      <div className="t-toolbar">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div data-tour="office-tabs" className="max-w-full overflow-x-auto no-scrollbar">
            <SegmentedControl
              label="Раздел заказов и клиентов"
              size="md"
              value={tab}
              onChange={(v) => setTab(v as 'orders' | 'clients')}
            >
              <SegmentedControlItem value="orders" label="Накладные" icon={<FileText className="h-3.5 w-3.5" />} />
              <SegmentedControlItem value="clients" label="Клиенты и долги" icon={<Users className="h-3.5 w-3.5" />} />
            </SegmentedControl>
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-md" data-tour="office-search">
            <Search className="h-4 w-4 text-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              aria-label={tab === 'orders' ? 'Поиск накладной' : 'Поиск клиента'}
              placeholder={tab === 'orders' ? 'Номер, клиент или продавец' : 'Название, город или телефон'}
              className="t-input w-full !pl-9"
            />
          </div>
        </div>

        {tab === 'orders' ? (
          <div className="max-w-full overflow-x-auto no-scrollbar">
            <div className="w-max">
              <SegmentedControl
                label="Фильтр статуса накладных"
                size="md"
                value={statusFilter}
                onChange={(v) => setStatusFilter(v as StatusFilter)}
              >
                {STATUS_FILTERS.map((f) => (
                  <SegmentedControlItem key={f.key} value={f.key} label={f.label} />
                ))}
              </SegmentedControl>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOnlyDebtors((v) => !v)}
              aria-pressed={onlyDebtors}
              className={`t-btn-secondary ${onlyDebtors ? 'is-on-danger' : ''}`}
            >
              Только должники ({kpis.debtors})
            </button>
            <button type="button" onClick={() => setNewClientOpen(true)} className="t-btn-primary">
              <UserPlus className="h-4 w-4" />
              Клиент
            </button>
          </div>
        )}
      </div>

      {tab === 'orders' ? (
        <div className="t-panel overflow-hidden" data-tour="office-list">
          <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
            <table className="t-table">
              <thead className="max-sm:hidden">
                <tr>
                  <th className="text-left">Накладная</th>
                  <th className="text-left">Клиент</th>
                  <th className="text-left max-[1360px]:hidden">Создана</th>
                  <th className="text-left">Статус</th>
                  <th className="text-left max-[1360px]:hidden">Оплата</th>
                  <th className="text-right">Сумма</th>
                  <th className="text-right max-[1360px]:hidden">Долг</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center !py-10 text-[14px] text-muted">
                      {search.trim() ? 'Ничего не найдено' : 'Здесь пока пусто'}
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((o, idx) => {
                    const st = orderStatusMeta(o.status);
                    const cancelled = o.status === 'cancelled';
                    return (
                      <tr
                        key={o.id}
                        onClick={() => {
                          setActiveIndex(idx);
                          openOrder(o.id);
                        }}
                        className={`cursor-pointer ${idx === highlightIdx ? 't-row-active' : ''} ${
                          freshOrders.has(String(o.id)) ? 'row-fresh' : ''
                        }`}
                      >
                        <td className={`font-semibold tabular-nums whitespace-nowrap max-sm:hidden ${cancelled ? 'text-muted' : 'text-ink'}`}>
                          {o.order_number}
                          <div className="min-[1360px]:hidden text-[12px] font-normal text-muted">{formatWhen(o.created_at)}</div>
                        </td>
                        <td className="w-full max-w-0 max-sm:!py-2.5">
                          <div className="sm:hidden text-[12px] text-muted tabular-nums">
                            {o.order_number} · {formatWhen(o.created_at)}
                          </div>
                          <div className={`truncate max-sm:font-semibold ${cancelled ? 'text-muted' : 'text-ink'}`}>{o.client_name}</div>
                          <div className="sm:hidden mt-1 flex flex-wrap gap-1">
                            <span className={`t-badge ${st.badgeClass}`}>{st.label}</span>
                            {!cancelled && <OrderPayBadge order={o} />}
                          </div>
                        </td>
                        <td data-l="Создана" className="text-[13px] text-muted tabular-nums whitespace-nowrap max-[1360px]:hidden">
                          {formatWhen(o.created_at)}
                        </td>
                        <td data-l="Статус" className="max-sm:hidden">
                          <div className="flex flex-col items-start gap-1">
                            <span className={`t-badge ${st.badgeClass} whitespace-nowrap`}>{st.label}</span>
                            {!cancelled && (
                              <span className="min-[1360px]:hidden">
                                <OrderPayBadge order={o} />
                              </span>
                            )}
                          </div>
                        </td>
                        <td data-l="Оплата" className="max-[1360px]:hidden">
                          {!cancelled && <OrderPayBadge order={o} />}
                        </td>
                        <td
                          data-l="Сумма"
                          className={`text-right font-semibold tabular-nums whitespace-nowrap ${
                            cancelled ? 'text-muted line-through' : 'text-ink'
                          }`}
                        >
                          <span className="inline-block max-w-[160px] truncate align-bottom" title={formatTenge(o.total_amount)}>
                            {formatTenge(o.total_amount)}
                          </span>
                          {o.debt_amount > 0 && !cancelled && (
                            <div className="min-[1360px]:hidden text-[12px] font-semibold text-danger">долг {formatTenge(o.debt_amount)}</div>
                          )}
                        </td>
                        <td data-l="Долг" className="text-right tabular-nums whitespace-nowrap font-semibold text-danger max-[1360px]:hidden">
                          {o.debt_amount > 0 && o.status !== 'cancelled' ? formatTenge(o.debt_amount) : ''}
                        </td>
                        <td className="text-right whitespace-nowrap max-sm:hidden">
                          <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => openOrder(o.id, true)}
                              aria-label={`Печать накладной ${o.order_number}`}
                              title="Печать A4"
                              className="t-btn-secondary t-btn-sm !px-2.5 max-[1360px]:hidden"
                            >
                              <Printer className="h-4 w-4 text-muted" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openOrder(o.id)}
                              className={`${o.status === 'new' ? 't-btn-primary' : 't-btn-secondary max-[1360px]:hidden'} t-btn-sm`}
                            >
                              {o.status === 'new' ? 'Принять оплату' : 'Открыть'}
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
        <div className="t-panel overflow-hidden" data-tour="office-list">
          <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
            <table className="t-table t-table-stack stack-one">
              <thead>
                <tr>
                  <th className="text-left">Клиент</th>
                  <th className="text-left max-xl:hidden">Город</th>
                  <th className="text-left">Телефон</th>
                  <th className="text-left max-xl:hidden">Цены</th>
                  <th className="text-right">Долг</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {filteredClients.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center !py-10 text-[14px] text-muted">
                      {search.trim() || onlyDebtors ? 'Никого не нашли' : 'Клиентов пока нет'}
                    </td>
                  </tr>
                ) : (
                  filteredClients.map((c, idx) => (
                    <tr
                      key={c.id}
                      onClick={() => setActiveIndex(idx)}
                      className={idx === highlightIdx ? 't-row-active' : ''}
                    >
                      <td className="text-ink">
                        <div className="font-semibold">{c.name}</div>
                        <div className="xl:hidden text-[12px] text-muted">
                          {[c.city, c.price_tier === 'bulk' ? 'Крупный опт' : 'Опт', c.custom_prices_count ? `спеццен: ${c.custom_prices_count}` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </td>
                      <td data-l="Город" className="text-[13px] text-muted max-xl:hidden">
                        {c.city}
                      </td>
                      <td data-l="Телефон" className="text-[13px] text-muted tabular-nums whitespace-nowrap">
                        {c.phone}
                      </td>
                      <td data-l="Цены" className="text-[13px] text-ink whitespace-nowrap max-xl:hidden">
                        {c.price_tier === 'bulk' ? 'Крупный опт' : 'Опт'}
                        {c.custom_prices_count ? (
                          <span className="text-muted"> · спеццен: {c.custom_prices_count}</span>
                        ) : null}
                      </td>
                      <td
                        data-l="Долг"
                        className={`text-right tabular-nums whitespace-nowrap ${
                          c.debt > 0 ? 'font-semibold text-danger' : 'text-muted'
                        }`}
                      >
                        {c.debt > 0 ? formatTenge(c.debt) : 'нет'}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {c.debt > 0 && (
                            <button type="button" onClick={() => openRepay(c)} className="t-btn-primary t-btn-sm">
                              <Wallet className="h-4 w-4" />
                              Погасить
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openCustomPrices(c)}
                            aria-label={`Цены: ${c.name}`}
                            title="Свои цены клиента"
                            className="t-btn-secondary t-btn-sm max-xl:!px-2.5"
                          >
                            <SlidersHorizontal className="h-4 w-4 text-muted" />
                            <span className="max-xl:hidden">Цены</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openLedger(c)}
                            aria-label={`История: ${c.name}`}
                            title="История долга и оплат"
                            className="t-btn-secondary t-btn-sm max-xl:!px-2.5"
                          >
                            <History className="h-4 w-4 text-muted" />
                            <span className="max-xl:hidden">История</span>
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

      {/* Накладная */}
      <TarmaqModal
        open={Boolean(selected && !invoiceOpen && !qrOpen)}
        title={order ? `Накладная ${order.order_number}` : ''}
        subtitle={order?.client_name}
        icon={<FileText className="h-5 w-5" />}
        maxWidthClass="max-w-2xl"
        onClose={closeOrder}
        footer={
          order && (
            <div className="w-full flex flex-wrap items-center justify-between gap-2 max-sm:flex-col-reverse max-sm:items-stretch">
              {order.status === 'new' || order.status === 'ready' ? (
                <button type="button" onClick={cancelOrder} className="t-btn-danger max-sm:!bg-transparent max-sm:!h-10">
                  Отменить накладную
                </button>
              ) : (
                <span className="max-sm:hidden" />
              )}
              <div className="flex flex-wrap gap-2 max-sm:grid max-sm:grid-cols-2">
                <button type="button" onClick={() => setQrOpen(true)} className="t-btn-secondary">
                  <QrCode className="h-4 w-4 text-muted" />
                  QR для клиента
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceOpen(true)}
                  className={order.payment_status === 'unpaid' && order.status !== 'cancelled' ? 't-btn-secondary' : 't-btn-primary'}
                >
                  <Printer className="h-4 w-4" />
                  Печать A4
                </button>
              </div>
            </div>
          )
        }
      >
        {selected && order && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
              <span>
                {formatDateTime(order.created_at)} · продавец {order.seller_name}
              </span>
              <span className={`t-badge ${orderStatusMeta(order.status).badgeClass}`}>
                {orderStatusMeta(order.status).label}
              </span>
            </div>

            {order.status === 'cancelled' ? (
              <div className="rounded-[14px] bg-fill px-4 py-3 text-[14px] text-muted">
                Накладная отменена. Склад её не выдаст.
              </div>
            ) : showPayForm ? (
              <section className="rounded-[16px] border border-line p-4 space-y-3" aria-labelledby="office-pay-title">
                <div className="flex items-baseline justify-between gap-3">
                  <h4 id="office-pay-title" className="text-[15px] font-semibold text-ink">
                    {editingPayment ? 'Изменить оплату' : 'Как платит клиент'}
                  </h4>
                  <span className="text-[24px] font-bold tracking-tight tabular-nums text-ink whitespace-nowrap">
                    {formatTenge(total)}
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-0.5 rounded-[12px] bg-fill-2 p-0.5" role="radiogroup" aria-label="Способ оплаты">
                  {PAY_CHOICES.map((m) => {
                    const needsClient = (m.id === 'debt' || m.id === 'partial') && !order.client_id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="radio"
                        aria-checked={payChoice === m.id}
                        disabled={needsClient || savingPayment}
                        title={needsClient ? 'Только для клиента из базы' : undefined}
                        onClick={() => pickChoice(m.id)}
                        className={`t-tab justify-center gap-1.5 !h-11 !px-2 disabled:opacity-35 disabled:cursor-not-allowed ${
                          m.id === 'debt' || m.id === 'partial' ? 'col-span-3' : 'col-span-2'
                        } ${payChoice === m.id ? 't-tab-active' : ''}`}
                      >
                        <PayIcon mode={m.id} className="h-[18px] w-[18px] shrink-0" />
                        {m.label}
                      </button>
                    );
                  })}
                </div>
                {!order.client_id && (
                  <p className="text-[13px] text-muted">
                    «В долг» и «Частично» недоступны разовому покупателю.
                  </p>
                )}
                {payChoice === 'debt' && (
                  <p className="text-[13px] text-muted">
                    Вся сумма добавится к долгу клиента
                    {orderClient && orderClient.debt > 0 ? ` (сейчас ${formatTenge(orderClient.debt)})` : ''}.
                  </p>
                )}
                {payChoice === 'partial' && (
                  <div className="flex flex-wrap items-center gap-3">
                    <label htmlFor="office-partial" className="text-[14px] text-ink">
                      Оплачено сейчас
                    </label>
                    <input
                      id="office-partial"
                      ref={partialRef}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={total - 1}
                      value={partialPaid}
                      onChange={(e) => setPartialPaid(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          confirmPayment();
                        }
                      }}
                      className={`t-input w-36 font-semibold tabular-nums ${partialValid ? '' : 'field-attention'}`}
                    />
                    <span className="text-[13px] text-muted tabular-nums">
                      {partialSum >= total
                        ? 'Это вся сумма. Выберите способ оплаты'
                        : `в долг ${formatTenge(Math.max(0, total - partialSum))}`}
                    </span>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={confirmPayment}
                    disabled={!payChoice || savingPayment || unchanged || (payChoice === 'partial' && !partialValid)}
                    className="t-btn-primary flex-1 !h-11"
                  >
                    {savingPayment ? 'Проводим…' : payButtonLabel}
                  </button>
                  {editingPayment && (
                    <button
                      type="button"
                      onClick={() => setEditingPayment(false)}
                      disabled={savingPayment}
                      className="t-btn-secondary !h-11"
                    >
                      Отмена
                    </button>
                  )}
                </div>
              </section>
            ) : (
              <section className="rounded-[16px] border border-line px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13px] text-muted">Оплата</div>
                  <div className="text-[15px] font-semibold text-ink tabular-nums flex items-center gap-2 mt-0.5">
                    <OrderPayBadge order={order} showUnpaid />
                    {order.payment_status === 'paid' && <span>{formatTenge(order.paid_amount)}</span>}
                    {order.payment_status === 'debt' && (
                      <span className="text-danger">{formatTenge(order.debt_amount)}</span>
                    )}
                    {order.payment_status === 'partial' && (
                      <span>
                        {formatTenge(order.paid_amount)} ·{' '}
                        <span className="text-danger">в долг {formatTenge(order.debt_amount)}</span>
                      </span>
                    )}
                  </div>
                  {order.status === 'issued' && order.debt_amount > 0 && (
                    <div className="text-[12px] text-muted mt-0.5">Товар выдан. Долг гасится во вкладке «Клиенты и долги»</div>
                  )}
                </div>
                {order.status !== 'issued' ? (
                  <button type="button" onClick={startEditPayment} className="t-btn-secondary">
                    Изменить оплату
                  </button>
                ) : (
                  orderClient &&
                  orderClient.debt > 0 &&
                  order.debt_amount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        closeOrder();
                        openRepay(orderClient);
                      }}
                      className="t-btn-secondary"
                    >
                      <Wallet className="h-4 w-4 text-muted" />
                      Погасить долг
                    </button>
                  )
                )}
              </section>
            )}

            <div className="rounded-[14px] border border-line overflow-hidden">
              <table className="t-table">
                <thead>
                  <tr>
                    <th className="text-left">Товар</th>
                    <th className="text-left w-16 hidden sm:table-cell">Полка</th>
                    <th className="text-right w-20 hidden sm:table-cell">Кол-во</th>
                    <th className="text-right w-24 hidden sm:table-cell">Цена</th>
                    <th className="text-right w-28">Сумма</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.items.map((it) => (
                    <tr key={it.id}>
                      <td className="text-ink">
                        {it.product_name}
                        <div className="sm:hidden text-[13px] text-muted tabular-nums">
                          {it.qty} {it.unit} × {formatTenge(it.unit_price)}
                        </div>
                      </td>
                      <td className="hidden sm:table-cell">{it.shelf && <span className="t-shelf">{it.shelf}</span>}</td>
                      <td className="text-right tabular-nums whitespace-nowrap hidden sm:table-cell">
                        {it.qty} {it.unit}
                      </td>
                      <td className="text-right tabular-nums text-muted whitespace-nowrap hidden sm:table-cell">
                        {formatTenge(it.unit_price)}
                      </td>
                      <td className="text-right tabular-nums font-semibold text-ink whitespace-nowrap">
                        {formatTenge(it.line_total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {order.comment && (
              <div className="text-[14px] text-ink">
                <span className="text-muted">Комментарий: </span>
                {order.comment}
              </div>
            )}
          </div>
        )}
      </TarmaqModal>

      {selected && (
        <InvoiceA4Modal
          open={invoiceOpen}
          order={selected.order}
          items={selected.items}
          client={selected.client}
          settings={settings}
          onSettingsSaved={() => void onRefreshAll()}
          onClose={() => setInvoiceOpen(false)}
          onNotify={(title, detail) => onNotify('info', title, detail)}
        />
      )}

      {/* QR-пропуск */}
      <TarmaqModal
        open={Boolean(selected && qrOpen)}
        title="QR для клиента"
        subtitle={order ? `Накладная ${order.order_number}` : undefined}
        icon={<QrCode className="h-5 w-5" />}
        maxWidthClass="max-w-sm"
        onClose={() => setQrOpen(false)}
        footer={
          order && (
            <a href={passUrl(order.qr_token)} target="_blank" rel="noreferrer" className="t-btn-secondary w-full">
              Открыть страницу клиента
            </a>
          )
        }
      >
        {order && (
          <div className="text-center space-y-3">
            <p className="text-[14px] text-muted">Клиент фотографирует код и показывает его на складе</p>
            <div className="flex justify-center">
              <div className="rounded-[14px] border border-line p-3 bg-white">
                <QrCodeImg value={passUrl(order.qr_token)} size={200} alt={`QR накладной ${order.order_number}`} />
              </div>
            </div>
          </div>
        )}
      </TarmaqModal>

      {/* Погашение долга */}
      <TarmaqModal
        open={Boolean(repayClient)}
        title="Погашение долга"
        subtitle={repayClient?.name}
        icon={<Wallet className="h-5 w-5" />}
        maxWidthClass="max-w-md"
        onClose={() => setRepayClient(null)}
        footer={
          <>
            <button type="button" onClick={() => setRepayClient(null)} className="t-btn-secondary">
              Отмена
            </button>
            <button type="submit" form="repay-debt-form" disabled={!repayValid || savingRepay} className="t-btn-primary">
              {savingRepay ? 'Сохраняем…' : repayValid ? `Принять ${formatTenge(repaySum)}` : 'Принять'}
            </button>
          </>
        }
      >
        {repayClient && (
          <form id="repay-debt-form" onSubmit={handleRepay} className="space-y-4">
            <div className="flex items-baseline justify-between rounded-[14px] bg-fill px-4 py-3">
              <span className="text-[14px] text-muted">Долг сейчас</span>
              <span className="text-[20px] font-bold tabular-nums text-danger">{formatTenge(repayClient.debt)}</span>
            </div>
            <div>
              <label htmlFor="repay-amount" className="t-label">
                Сколько принимаем, ₸
              </label>
              <input
                id="repay-amount"
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={Math.round(repayClient.debt)}
                value={repayAmount}
                onChange={(e) => setRepayAmount(e.target.value)}
                className={`t-input w-full font-semibold tabular-nums ${repayTooMuch ? '!border-danger' : ''}`}
              />
              <div className={`mt-1.5 text-[13px] tabular-nums ${repayTooMuch ? 'text-danger' : 'text-muted'}`}>
                {repayTooMuch
                  ? `Больше долга. Максимум ${formatTenge(repayClient.debt)}`
                  : repaySum > 0 && repaySum < repayClient.debt
                  ? `Останется ${formatTenge(repayClient.debt - repaySum)}`
                  : repaySum > 0
                  ? 'Долг будет закрыт полностью'
                  : ' '}
              </div>
            </div>
            <div>
              <span className="t-label">Способ оплаты</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'cash', label: 'Наличные' },
                    { id: 'kaspi', label: 'Kaspi' },
                    { id: 'card', label: 'Карта' }
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setRepayMethod(m.id)}
                    className={`h-10 rounded-[10px] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      repayMethod === m.id ? 'bg-navy text-white' : 'bg-fill text-ink hover:bg-fill-2'
                    }`}
                  >
                    <PayIcon mode={m.id} className="h-4 w-4" />
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="repay-note" className="t-label">
                Комментарий
              </label>
              <input
                id="repay-note"
                value={repayNote}
                onChange={(e) => setRepayNote(e.target.value)}
                placeholder="Необязательно"
                className="t-input w-full"
              />
            </div>
          </form>
        )}
      </TarmaqModal>

      {/* История долга */}
      <TarmaqModal
        open={Boolean(ledgerClient)}
        title="История долга"
        subtitle={ledgerClient?.name}
        icon={<History className="h-5 w-5" />}
        maxWidthClass="max-w-lg"
        onClose={() => setLedgerClient(null)}
      >
        {ledgerClient && (
          <div className="space-y-3">
            <div className="flex items-baseline justify-between rounded-[14px] bg-fill px-4 py-3">
              <span className="text-[14px] text-muted">Долг сейчас</span>
              <span
                className={`text-[18px] font-bold tabular-nums ${ledgerClient.debt > 0 ? 'text-danger' : 'text-ink'}`}
              >
                {ledgerClient.debt > 0 ? formatTenge(ledgerClient.debt) : 'Нет долга'}
              </span>
            </div>
            {ledgerRows === null ? (
              <div className="py-8 text-center text-[14px] text-muted">Загружаем…</div>
            ) : ledgerRows.length === 0 ? (
              <div className="py-8 text-center text-[14px] text-muted">Операций с долгом не было</div>
            ) : (
              <ul className="divide-y divide-line">
                {ledgerRows.map((tx) => {
                  const plus = tx.type === 'order_debt';
                  return (
                    <li key={tx.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <div className="text-[14px] text-ink truncate">{tx.note || LEDGER_LABELS[tx.type]}</div>
                        <div className="text-[12px] text-muted tabular-nums flex items-center gap-1.5">
                          {tx.type === 'repayment' && tx.payment_method && (
                            <PayIcon mode={payIconModeOfMethod(tx.payment_method)} className="h-3.5 w-3.5" />
                          )}
                          <span className="truncate">
                            {formatDateTime(tx.created_at)}
                            {tx.type === 'repayment' && tx.payment_method && ` · ${paymentMethodLabel(tx.payment_method)}`}
                          </span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-[15px] font-semibold tabular-nums ${
                          plus ? 'text-danger' : tx.type === 'repayment' ? 'text-success' : 'text-muted'
                        }`}
                      >
                        {plus ? '+' : '−'}
                        {formatTenge(tx.amount)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </TarmaqModal>

      {/* Спеццены */}
      <TarmaqModal
        open={Boolean(pricesClient)}
        title="Цены для клиента"
        subtitle={
          pricesClient
            ? `${pricesClient.name} · ${pricesClient.price_tier === 'bulk' ? 'крупный опт' : 'опт'}`
            : undefined
        }
        icon={<SlidersHorizontal className="h-5 w-5" />}
        maxWidthClass="max-w-2xl"
        onClose={() => setPricesClient(null)}
      >
        {pricesClient && (
          <div className="space-y-3">
            <p className="text-[13px] text-muted">
              Впишите свою цену — она сохранится, когда уйдёте из поля. Пустое поле — обычная цена из прайса.
            </p>
            <div className="relative">
              <Search className="h-4 w-4 text-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={priceSearch}
                onChange={(e) => setPriceSearch(e.target.value)}
                placeholder="Найти товар"
                aria-label="Найти товар"
                className="t-input w-full !pl-9"
              />
            </div>
            <div className="rounded-[14px] border border-line overflow-hidden">
              <table className="t-table">
                <thead>
                  <tr>
                    <th className="text-left">Товар</th>
                    <th className="text-right w-28">По прайсу</th>
                    <th className="text-right w-36">Своя цена</th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePriceProducts.map((p) => {
                    const base = pricesClient.price_tier === 'bulk' ? p.bulk_price : p.wholesale_price;
                    const saved = customPriceOf(pricesClient.id, p.id);
                    return (
                      <tr key={p.id}>
                        <td className="text-ink">{p.name}</td>
                        <td
                          className={`text-right tabular-nums whitespace-nowrap ${
                            saved !== undefined ? 'text-muted line-through' : 'text-muted'
                          }`}
                        >
                          {formatTenge(base)}
                        </td>
                        <td className="text-right">
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={MAX_PRICE}
                            data-clamp
                            aria-label={`Своя цена: ${p.name}`}
                            value={priceDrafts[p.id] ?? ''}
                            onChange={(e) => setPriceDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                            onBlur={() => saveCustomPrice(p.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            }}
                            placeholder="—"
                            className={`t-input !h-9 w-28 text-right tabular-nums ${
                              saved !== undefined ? 'font-semibold text-accent' : ''
                            }`}
                          />
                        </td>
                      </tr>
                    );
                  })}
                  {visiblePriceProducts.length === 0 && (
                    <tr>
                      <td colSpan={3} className="text-center !py-8 text-[14px] text-muted">
                        Ничего не найдено
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </TarmaqModal>

      {/* Новый клиент */}
      <TarmaqModal
        open={newClientOpen}
        title="Новый клиент"
        icon={<UserPlus className="h-5 w-5" />}
        maxWidthClass="max-w-md"
        onClose={() => setNewClientOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setNewClientOpen(false)} className="t-btn-secondary">
              Отмена
            </button>
            <button type="submit" form="office-new-client-form" disabled={!ncName.trim()} className="t-btn-primary">
              Добавить
            </button>
          </>
        }
      >
        <form id="office-new-client-form" onSubmit={createClient} className="space-y-3">
          <div>
            <label htmlFor="nc-name" className="t-label">
              ИП или ТОО
            </label>
            <input
              id="nc-name"
              required
              autoFocus
              value={ncName}
              onChange={(e) => setNcName(e.target.value)}
              placeholder="ИП «Береке»"
              className="t-input w-full"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="nc-phone" className="t-label">
                Телефон
              </label>
              <input
                id="nc-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={ncPhone}
                onChange={(e) => setNcPhone(cleanPhoneInput(e.target.value))}
                placeholder="+7 707 123 45 67"
                aria-invalid={ncPhone.trim() !== '' && phoneError(ncPhone) !== null}
                className="t-input w-full tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="nc-city" className="t-label">
                Город
              </label>
              <input
                id="nc-city"
                value={ncCity}
                onChange={(e) => setNcCity(e.target.value)}
                placeholder="Алматы"
                className="t-input w-full"
              />
            </div>
          </div>
          <div>
            <span className="t-label">Цены</span>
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
