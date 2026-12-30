import { useDetailLoader } from '../hooks/useDetailLoader';
import { soldToday, useSalesDay } from '../hooks/useSalesDay';
import { Text } from '@astryxdesign/core/Text';
import { SectionSearch } from '../components/SectionSearch';
import { SectionEmptyArt, SectionHero, SectionSummary } from '../components/SectionHero';
import { flushSync } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { useFreshKeys } from '../hooks/useFreshKeys';
import { OrderPayBadge, PayIcon, payIconModeOfMethod } from '../components/PayIcon';
import { ChevronRight, Plus, Printer, X } from 'lucide-react';
import type { Client, ClientPrice, DebtTransaction, Order, OrderItem, Product, SectionStart, Settings } from '../types';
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
  paymentMethodLabel,
  plural,
  productLabel,
  whenInline,
  showName
} from '../lib/api';
import { formatPhone } from '../lib/auth';
import { matchesPhone, matchesProduct, searchTokens } from '../lib/search';
import { useHotkeys } from '../hooks/useHotkeys';
import { MAX_PRICE } from '../lib/limits';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';
import { QrCodeImg } from '../components/QrCodeImg';
import { EmptyState, FormGroup, FormRow, KpiCard, MoreRow, TarmaqModal, useIsPhone, useListPart } from '../components/ui';
import { InlineListSkeleton, ScreenSkeleton } from '../components/StoreSkeleton';
import { NewClientSheet } from '../components/NewClientSheet';
import { Select } from '../components/Select';
import { confirmDialog } from '../components/ConfirmDialog';

interface OfficeViewProps {
  isActive?: boolean;
  start?: SectionStart | null;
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
  { value: 'all', label: 'Все накладные' },
  { value: 'new', label: 'Ждут оплаты' },
  { value: 'ready', label: 'К выдаче' },
  { value: 'today', label: 'Оплачены сегодня' },
  { value: 'issued', label: 'Выданы' },
  { value: 'debt', label: 'С долгом' }
] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number]['value'] | NonNullable<SectionStart['salesFilter']>;

const paidToday = (o: Order) => o.status !== 'cancelled' && o.paid_amount > 0 && isToday(o.processed_at || o.created_at);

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
  isActive = true,
  start,
  orders,
  clients,
  products,
  clientPrices,
  settings,
  onRefreshAll,
  onNotify
}: OfficeViewProps) {
  const isPhone = useIsPhone();
  const [tab, setTab] = useState<'orders' | 'clients'>(start?.view === 'debtors' || start?.clientId ? 'clients' : 'orders');
  const day = useSalesDay();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(start?.salesFilter ?? 'all');
  const [onlyDebtors, setOnlyDebtors] = useState(start?.view === 'debtors');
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

  // Карточка клиента: долг, телефон, свои цены и история
  const [cardId, setCardId] = useState<number | null>(start?.clientId ?? null);
  const cardClient = clients.find((c) => c.id === cardId) ?? null;
  const [ledgerRows, setLedgerRows] = useState<DebtTransaction[] | null>(null);

  const [pricesClient, setPricesClient] = useState<Client | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});
  const [priceSearch, setPriceSearch] = useState('');

  const [newClientOpen, setNewClientOpen] = useState(false);

  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isActive && hasPhysicalKeyboard()) searchRef.current?.focus({ preventScroll: true });
  }, [tab, isActive]);

  useHotkeys(
    {
      F9: () => {
        if (selected) setInvoiceOpen(true);
      }
    },
    isActive && Boolean(selected)
  );

  const freshOrders = useFreshKeys(useMemo(() => orders.map((o) => String(o.id)), [orders]));
  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q && statusFilter === 'all') return orders;
    return orders.filter((o) => {
      if (statusFilter === 'sales-paid' || statusFilter === 'sales-debt') {
        if (!soldToday(o, day) || (statusFilter === 'sales-paid' ? o.paid_amount : o.debt_amount) <= 0) return false;
      } else if (statusFilter === 'debt') {
        if (o.debt_amount <= 0 || o.status === 'cancelled') return false;
      } else if (statusFilter === 'today') {
        if (!paidToday(o)) return false;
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
  }, [orders, statusFilter, search, day]);
  const orderPage = useListPart(filteredOrders, `${statusFilter}|${search}`, 100, 24);
  const salesTotal = useMemo(() => {
    if (statusFilter !== 'sales-paid' && statusFilter !== 'sales-debt') return null;
    const field = statusFilter === 'sales-paid' ? 'paid_amount' : 'debt_amount';
    return filteredOrders.reduce((sum, o) => sum + o[field], 0);
  }, [filteredOrders, statusFilter]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q && !onlyDebtors) return clients;
    return clients.filter((c) => {
      if (onlyDebtors && (c.debt || 0) <= 0) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        matchesPhone(c.phone, q)
      );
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
      paidToday: active.filter(paidToday).reduce((s, o) => s + o.paid_amount, 0),
      totalDebt: clients.reduce((s, c) => s + (c.debt || 0), 0),
      debtors: clients.filter((c) => (c.debt || 0) > 0).length
    };
  }, [orders, clients, day]);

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

  /** Нажали на показатель: накладные этого вида; ещё раз — снова все */
  const toggleOrders = (filter: StatusFilter) => {
    setSearch('');
    setStatusFilter(!search && tab === 'orders' && statusFilter === filter ? 'all' : filter);
    setTab('orders');
  };

  const { opening, load, cancel } = useDetailLoader<OrderDetails>(isActive);
  const openOrder = async (orderId: number, printAfter = false) => {
    try {
      const data = await load(`/api/orders/${orderId}`);
      if (!data) return;
      setSelected(data);
      setEditingPayment(false);
      setPayChoice(null);
      setPartialPaid('');
      if (printAfter) setInvoiceOpen(true);
    } catch (err) {
      onNotify('error', 'Не удалось открыть накладную', err instanceof Error ? err.message : undefined);
    }
  };

  const startOrder = useRef(start?.orderId);
  useEffect(() => {
    const id = startOrder.current;
    if (id) void openOrder(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const closeOrder = () => {
    cancel();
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
        if (target) openCard(target);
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
    flushSync(() => setPayChoice(choice));
    if (choice === 'partial') partialRef.current?.focus({ preventScroll: true });
  };

  const confirmPayment = async () => {
    if (!order || !payChoice || savingPayment) return;
    if (payChoice === 'partial' && !partialValid) {
      partialRef.current?.focus({ preventScroll: true });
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
      if (cardId === repayClient.id) void loadLedger(repayClient.id);
    } catch (err) {
      onNotify('error', 'Не удалось принять оплату', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingRepay(false);
    }
  };

  const loadLedger = async (clientId: number) => {
    try {
      const res = await apiFetch<{ transactions: DebtTransaction[] }>(`/api/clients/${clientId}/ledger`);
      setLedgerRows(res.transactions);
    } catch {
      setLedgerRows([]);
    }
  };
  const openCard = (client: Client) => {
    setCardId(client.id);
    setLedgerRows(null);
    void loadLedger(client.id);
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

  const visiblePriceProducts = useMemo(() => {
    if (!pricesClient) return [];
    const tokens = searchTokens(priceSearch);
    return tokens.length ? products.filter((p) => matchesProduct(p, tokens)) : products;
  }, [products, priceSearch, pricesClient]);

  const debtSelected = !search && tab === 'clients' && onlyDebtors;
  const orderClient = order?.client_id ? clients.find((c) => c.id === order.client_id) ?? null : null;

  return (
    <div className="space-y-3">
      {/* Число и есть фильтр: нажали — в списке ровно эти накладные или клиенты */}
      <SectionSummary>
        <SectionHero
          main={{
            label: 'Заказы',
            value: orders.length,
            hint: 'Показать все накладные',
            onClick: () => toggleOrders('all')
          }}
          caption={plural(orders.length, 'накладная', 'накладные', 'накладных')}
          illustration={{ src: '/brand/orders.webp', width: 720, height: 480 }}
          metrics={[
            {
              label: 'Ждут оплаты',
              value: kpis.waiting,
              hint: 'Склад пока не выдаст',
              selected: !search && tab === 'orders' && statusFilter === 'new',
              onClick: () => toggleOrders('new')
            },
            {
              label: 'К выдаче',
              value: kpis.ready,
              hint: 'Оплачены, ждут склад',
              selected: !search && tab === 'orders' && statusFilter === 'ready',
              onClick: () => toggleOrders('ready')
            }
          ]}
        />
        <section className="kpi-strip grid-cols-2 lg:grid-cols-1">
          <KpiCard
            label="Принято сегодня"
            value={formatTenge(kpis.paidToday)}
            hint="Наличные, Kaspi и карта"
            selected={!search && tab === 'orders' && statusFilter === 'today'}
            onClick={() => toggleOrders('today')}
          />
          <KpiCard
            label="Долг клиентов"
            value={formatTenge(kpis.totalDebt)}
            hint={kpis.debtors > 0 ? `Должников: ${kpis.debtors}` : 'Никто не должен'}
            selected={debtSelected}
            onClick={() => {
              setSearch('');
              setOnlyDebtors(!debtSelected);
              setTab('clients');
            }}
          />
        </section>
      </SectionSummary>

      <div className="t-toolbar @container">
        <div className="max-sm:w-full">
          <SegmentedControl
            label="Раздел заказов и клиентов"
            size="md"
            layout={isPhone ? 'fill' : 'hug'}
            value={tab}
            onChange={(v) => {
              setTab(v as 'orders' | 'clients');
              setSearch('');
            }}
          >
            <SegmentedControlItem value="orders" label="Накладные" />
            <SegmentedControlItem value="clients" label="Клиенты" />
          </SegmentedControl>
        </div>

        <SectionSearch
          active={isActive}
          inputRef={searchRef}
          label={tab === 'orders' ? 'Поиск накладной' : 'Поиск клиента'}
          placeholder={isPhone ? 'Поиск' : tab === 'orders' ? 'Номер или клиент' : 'Имя или телефон'}
          hints={tab === 'orders' ? ['Номер', 'Клиент'] : ['Имя', 'Телефон']}
          value={search}
          onChange={setSearch}
          onKeyDown={handleSearchKeyDown}
        />

        {tab === 'orders' && salesTotal !== null ? (
          <button type="button" onClick={() => setStatusFilter('all')}
            className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl bg-accent-soft px-3 py-2 text-left text-accent-hover sm:w-auto">
            <Text size="sm" color="inherit" weight="medium" className="mr-auto">
              {statusFilter === 'sales-paid' ? 'Оплачено' : 'В долг'} · сегодня
            </Text>
            <Text color="inherit" weight="semibold" hasTabularNumbers className="wrap-anywhere">{formatTenge(salesTotal)}</Text>
            <X className="size-4 shrink-0" aria-hidden />
            <Text className="sr-only">Сбросить фильтр</Text>
          </button>
        ) : tab === 'orders' ? (
          <Select<StatusFilter>
            ariaLabel="Какие накладные показать"
            title="Какие накладные показать"
            value={statusFilter}
            onChange={setStatusFilter}
            className="w-1/2 sm:w-48"
            options={STATUS_FILTERS.map(option => isPhone && option.value === 'all'
              ? { ...option, label: 'Все статусы' }
              : option)}
          />
        ) : (
          <>
            {!isPhone && (
              <Select<'all' | 'debtors'>
                ariaLabel="Каких клиентов показать"
                value={onlyDebtors ? 'debtors' : 'all'}
                onChange={(v) => setOnlyDebtors(v === 'debtors')}
                className="w-[190px]"
                options={[
                  { value: 'all', label: 'Все клиенты' },
                  { value: 'debtors', label: 'Только должники' }
                ]}
              />
            )}
            <button
              type="button"
              onClick={() => setNewClientOpen(true)}
              className="t-btn-primary"
            >
              <Plus className="h-5 w-5 sm:h-4 sm:w-4" />
              <span className="sm:hidden">Добавить</span>
              <span className="max-sm:hidden">Новый клиент</span>
            </button>
          </>
        )}
      </div>

      {tab === 'orders' ? (
        <div className="t-panel overflow-hidden">
          <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
            <table className="t-table">
              <thead className="max-sm:hidden">
                <tr>
                  <th className="text-left">Накладная</th>
                  <th className="text-left">Клиент</th>
                  <th className="text-left max-[1440px]:hidden">Создана</th>
                  <th className="text-left">Статус</th>
                  <th className="text-left max-[1440px]:hidden">Оплата</th>
                  <th className="text-right">Сумма</th>
                  <th className="text-right max-[1440px]:hidden">Долг</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="!p-0">
                      <EmptyState
                        art={!search.trim() && <SectionEmptyArt />}
                        title={
                          search.trim()
                            ? 'Накладные по запросу не найдены'
                            : orders.length === 0
                            ? 'Заказов пока нет'
                            : 'В этом статусе накладных нет'
                        }
                        hint={
                          search.trim()
                            ? 'Проверьте номер документа или имя покупателя либо сбросьте фильтр.'
                            : orders.length === 0
                            ? 'Оформленные в разделе «Новая продажа» заказы сразу появятся здесь для оплаты и печати.'
                            : 'Переключите фильтр на «Все накладные», чтобы увидеть остальные документы.'
                        }
                        actions={
                          search.trim() || statusFilter !== 'all' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setSearch('');
                                setStatusFilter('all');
                              }}
                              className="t-btn-secondary"
                            >
                              Показать все накладные
                            </button>
                          ) : undefined
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  orderPage.shown.map((o, idx) => {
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
                          <div className="min-[1440px]:hidden text-[12px] font-normal text-muted">{formatWhen(o.created_at)}</div>
                        </td>
                        <td className="w-full max-w-0 max-sm:!py-2.5 max-sm:!pl-4">
                          <div className="sm:hidden flex gap-x-2 text-[12px] text-muted tabular-nums">
                            <span>{o.order_number}</span>
                            <span>{formatWhen(o.created_at)}</span>
                          </div>
                          <div className={`line-clamp-2 break-words max-sm:font-semibold ${cancelled ? 'text-muted' : 'text-ink'}`}>{o.client_name}</div>
                          {o.items_count != null && o.total_qty != null && (
                            <Text hasTabularNumbers className="mt-0.5 block text-xs leading-snug text-muted">
                              {o.items_count.toLocaleString('ru-RU')} поз. · {o.total_qty.toLocaleString('ru-RU')} шт.
                            </Text>
                          )}
                          <div className="sm:hidden mt-1 flex flex-wrap gap-1">
                            <span className={`t-badge ${st.badgeClass}`}>{st.label}</span>
                            {!cancelled && <OrderPayBadge order={o} />}
                          </div>
                        </td>
                        <td data-l="Создана" className="text-[13px] text-muted tabular-nums whitespace-nowrap max-[1440px]:hidden">
                          {formatWhen(o.created_at)}
                        </td>
                        <td data-l="Статус" className="max-sm:hidden">
                          <div className="flex flex-col items-start gap-1">
                            <span className={`t-badge ${st.badgeClass} whitespace-nowrap`}>{st.label}</span>
                            {!cancelled && (
                              <span className="min-[1440px]:hidden">
                                <OrderPayBadge order={o} />
                              </span>
                            )}
                          </div>
                        </td>
                        <td data-l="Оплата" className="max-[1440px]:hidden">
                          {!cancelled && <OrderPayBadge order={o} />}
                        </td>
                        <td
                          data-l="Сумма"
                          className={`text-right font-semibold tabular-nums whitespace-nowrap max-sm:!pr-4 ${
                            cancelled ? 'text-muted line-through' : 'text-ink'
                          }`}
                        >
                          <span className="inline-block max-w-[160px] max-sm:max-w-[124px] truncate align-bottom" title={formatTenge(o.total_amount)}>
                            {formatTenge(o.total_amount)}
                          </span>
                          {o.debt_amount > 0 && !cancelled && (
                            <div className="min-[1440px]:hidden text-[12px] font-semibold text-danger">долг {formatTenge(o.debt_amount)}</div>
                          )}
                        </td>
                        <td data-l="Долг" className="text-right tabular-nums whitespace-nowrap font-semibold text-danger max-[1440px]:hidden">
                          {o.debt_amount > 0 && o.status !== 'cancelled' ? formatTenge(o.debt_amount) : ''}
                        </td>
                        <td className="text-right whitespace-nowrap max-sm:hidden">
                          <ChevronRight className="lg:hidden h-5 w-5 text-faint inline-block" aria-hidden="true" />
                          <div className="max-lg:hidden inline-flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => openOrder(o.id, true)}
                              aria-label={`Печать накладной ${o.order_number}`}
                              title="Напечатать накладную"
                              className="t-btn-secondary !min-h-11 !px-3 !text-[13px] max-[1440px]:hidden"
                            >
                              <Printer className="h-4 w-4 text-muted" />
                              <span>Печать</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openOrder(o.id)}
                              className={`t-btn-secondary !min-h-11 !px-3.5 !text-[13px] ${o.status === 'new' ? 'is-tint' : ''}`}
                            >
                              {o.status === 'new' ? 'Принять оплату' : 'Открыть'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
                <MoreRow rest={orderPage.rest} onMore={orderPage.more} colSpan={8} />
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="t-panel overflow-hidden">
          <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
            <table className="t-table">
              <thead className="max-sm:hidden">
                <tr>
                  <th className="text-left">Клиент</th>
                  <th className="text-left max-[1200px]:hidden">Город</th>
                  <th className="text-left">Телефон</th>
                  <th className="text-left max-[1200px]:hidden">Цены</th>
                  <th className="text-right">Долг</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {filteredClients.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="!p-0">
                      <EmptyState
                        title={
                          search.trim()
                            ? 'Покупатель не найден'
                            : onlyDebtors
                            ? 'Должников сейчас нет'
                            : 'Список клиентов пока пуст'
                        }
                        hint={
                          search.trim()
                            ? 'Проверьте имя или телефон либо добавьте нового постоянного покупателя.'
                            : onlyDebtors
                            ? 'Все клиенты рассчитались по своим накладным.'
                            : 'Добавьте покупателя, чтобы вести расчёты в долг и закреплять индивидуальные цены.'
                        }
                        actions={
                          <>
                            {(search.trim() || onlyDebtors) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSearch('');
                                  setOnlyDebtors(false);
                                }}
                                className="t-btn-secondary"
                              >
                                Показать всех клиентов
                              </button>
                            )}
                            {(!onlyDebtors || search.trim()) && (
                              <button type="button" onClick={() => setNewClientOpen(true)} className="t-btn-primary">
                                <Plus className="h-4 w-4" />
                                Добавить клиента
                              </button>
                            )}
                          </>
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  filteredClients.map((c, idx) => {
                    const prices = c.price_tier === 'bulk' ? 'Крупный опт' : 'Опт';
                    return (
                      <tr
                        key={c.id}
                        onClick={() => {
                          setActiveIndex(idx);
                          openCard(c);
                        }}
                        className={`cursor-pointer ${idx === highlightIdx ? 't-row-active' : ''}`}
                      >
                        <td className="text-ink max-sm:w-full max-sm:max-w-0 max-sm:!py-2.5">
                          <div className="font-semibold leading-snug max-sm:line-clamp-2">{c.name}</div>
                          <div className="min-[1201px]:hidden truncate text-[13px] text-muted">
                            {[c.city, prices.toLowerCase(), c.custom_prices_count ? `своих цен: ${c.custom_prices_count}` : '']
                              .filter(Boolean)
                              .join(', ')}
                          </div>
                        </td>
                        <td className="text-[13px] text-muted max-[1200px]:hidden">{c.city}</td>
                        <td className="text-[13px] text-muted tabular-nums whitespace-nowrap max-sm:hidden">{formatPhone(c.phone)}</td>
                        <td className="text-[13px] text-ink whitespace-nowrap max-[1200px]:hidden">
                          {prices}
                          {c.custom_prices_count ? <span className="text-muted">, своих цен: {c.custom_prices_count}</span> : null}
                        </td>
                        <td
                          className={`text-right tabular-nums whitespace-nowrap ${
                            c.debt > 0 ? 'font-semibold text-danger' : 'text-[13px] text-muted'
                          }`}
                        >
                          {c.debt > 0 ? formatTenge(c.debt) : 'не должен'}
                        </td>
                        <td className="text-right whitespace-nowrap max-sm:!pl-0">
                          <div className="inline-flex items-center gap-2">
                            {c.debt > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openRepay(c);
                                }}
                                className="t-btn-secondary t-btn-sm is-tint max-sm:hidden"
                              >
                                Принять оплату
                              </button>
                            )}
                            <ChevronRight className="h-4 w-4 text-faint" aria-hidden="true" />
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
      )}

      {/* Накладная */}
      <TarmaqModal
        open={Boolean((opening || selected) && !invoiceOpen && !qrOpen)}
        grouped
        title={order ? `Накладная ${order.order_number}` : 'Накладная'}
        subtitle={order?.client_name}
        maxWidthClass="max-w-xl"
        onClose={closeOrder}
        footer={
          order &&
          (showPayForm ? (
            <>
              {editingPayment && (
                <button
                  type="button"
                  onClick={() => setEditingPayment(false)}
                  disabled={savingPayment}
                  className="t-btn-secondary !bg-fill-2"
                >
                  Не менять
                </button>
              )}
              <button
                type="button"
                onClick={confirmPayment}
                disabled={!payChoice || savingPayment || unchanged || (payChoice === 'partial' && !partialValid)}
                className="t-btn-primary tabular-nums"
              >
                {savingPayment ? 'Проводим…' : payButtonLabel}
              </button>
            </>
          ) : (
            <>
              {order.status !== 'cancelled' && (
                <button type="button" onClick={() => setQrOpen(true)} className="t-btn-secondary !bg-fill-2">
                  QR для клиента
                </button>
              )}
              <button type="button" onClick={() => setInvoiceOpen(true)} className="t-btn-primary">
                <Printer className="h-4 w-4" />
                Напечатать
              </button>
            </>
          ))
        }
      >
        {opening && !selected && <ScreenSkeleton immediate label="Открываем накладную…" />}
        {selected && order && (
          <div className="form-stack">
            {order.status === 'cancelled' ? (
              <div className="form-box px-4 py-3.5 text-[15px] text-muted">Накладная отменена. Склад её не выдаст.</div>
            ) : showPayForm ? (
              <FormGroup
                title={editingPayment ? 'Изменить оплату' : 'Как платит клиент'}
                note={
                  !order.client_id
                    ? '«В долг» и «Частично» недоступны разовому покупателю.'
                    : payChoice === 'debt'
                    ? `Вся сумма добавится к долгу клиента${
                        orderClient && orderClient.debt > 0 ? `, сейчас он ${formatTenge(orderClient.debt)}` : ''
                      }.`
                    : payChoice === 'partial'
                    ? partialSum >= total
                      ? 'Это вся сумма. Выберите, чем заплатили.'
                      : `В долг запишется ${formatTenge(Math.max(0, total - partialSum))}.`
                    : undefined
                }
              >
                <div className="px-4 pt-3.5 pb-4">
                  <div className="text-[30px] font-bold leading-9 tracking-tight tabular-nums text-ink">{formatTenge(total)}</div>
                  <div className="mt-3 grid grid-cols-6 gap-0.5 rounded-[12px] bg-fill-2 p-0.5" role="radiogroup" aria-label="Способ оплаты">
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
                          className={`t-tab justify-center ${isPhone ? 'pay-tile' : 'gap-1.5 !h-11 !px-2'} disabled:opacity-35 disabled:cursor-not-allowed ${
                            m.id === 'debt' || m.id === 'partial' ? 'col-span-3' : 'col-span-2'
                          } ${payChoice === m.id ? 't-tab-active' : ''}`}
                        >
                          <PayIcon mode={m.id} className="h-[18px] w-[18px] shrink-0" />
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {payChoice === 'partial' && (
                  <FormRow label="Оплачено сейчас, ₸" htmlFor="office-partial">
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
                      placeholder="Введите сумму"
                      className="t-input w-full tabular-nums !font-semibold"
                    />
                  </FormRow>
                )}
              </FormGroup>
            ) : (
              <FormGroup
                note={
                  order.status === 'issued' && order.debt_amount > 0
                    ? 'Товар выдан. Когда клиент принесёт деньги, примите оплату долга.'
                    : undefined
                }
              >
                <div className="flex items-center gap-3 px-4 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-[30px] font-bold leading-9 tracking-tight tabular-nums text-ink">{formatTenge(total)}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[15px] tabular-nums">
                      <OrderPayBadge order={order} showUnpaid />
                      {order.payment_status === 'partial' && <span className="text-ink">оплачено {formatTenge(order.paid_amount)}</span>}
                      {order.debt_amount > 0 && <span className="font-semibold text-danger">в долг {formatTenge(order.debt_amount)}</span>}
                    </div>
                  </div>
                  <span className={`t-badge shrink-0 ${orderStatusMeta(order.status).badgeClass}`}>{orderStatusMeta(order.status).label}</span>
                </div>
                {order.status !== 'issued' ? (
                  <button type="button" onClick={startEditPayment} className="form-more font-medium text-accent">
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
                      className="form-more font-medium text-accent"
                    >
                      Принять оплату долга
                    </button>
                  )
                )}
              </FormGroup>
            )}

            <FormGroup title={`Товары: ${selected.items.length}`}>
              {selected.items.map((it) => (
                <div key={it.id} className="form-item">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] leading-snug text-ink">{showName(it.product_name)}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-2 text-[13px] text-muted tabular-nums">
                      {it.shelf && <span className="t-shelf">{it.shelf}</span>}
                      {it.qty.toLocaleString('ru-RU')} {it.unit} × {formatTenge(it.unit_price)}
                    </span>
                  </span>
                  <span className="shrink-0 text-[15px] font-semibold tabular-nums text-ink">{formatTenge(it.line_total)}</span>
                </div>
              ))}
            </FormGroup>

            <FormGroup>
              <div className="form-item text-[15px]">
                <span className="text-ink">Создана</span>
                <span className="ml-auto text-right text-muted tabular-nums">{formatDateTime(order.created_at)}</span>
              </div>
              <div className="form-item text-[15px]">
                <span className="text-ink">Продавец</span>
                <span className="ml-auto min-w-0 truncate text-right text-muted">{order.seller_name}</span>
              </div>
              {order.comment && (
                <div className="form-item items-start text-[15px]">
                  <span className="text-ink">Комментарий</span>
                  <span className="ml-auto min-w-0 text-right text-muted [overflow-wrap:anywhere]">{order.comment}</span>
                </div>
              )}
            </FormGroup>

            {(showPayForm || order.status === 'new' || order.status === 'ready') && (
              <FormGroup>
                {showPayForm && (
                  <>
                    <button type="button" onClick={() => setQrOpen(true)} className="form-more font-medium text-accent">
                      QR для клиента
                    </button>
                    <button type="button" onClick={() => setInvoiceOpen(true)} className="form-more font-medium text-accent">
                      Напечатать
                    </button>
                  </>
                )}
                {(order.status === 'new' || order.status === 'ready') && (
                  <button type="button" onClick={cancelOrder} className="form-more font-medium text-danger">
                    Отменить накладную
                  </button>
                )}
              </FormGroup>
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
          onClose={() => setInvoiceOpen(false)}
          onNotify={(title, detail) => onNotify('info', title, detail)}
        />
      )}

      {/* QR-пропуск */}
      <TarmaqModal
        open={Boolean(selected && qrOpen)}
        grouped
        title="QR для клиента"
        subtitle={order ? `Накладная ${order.order_number}` : undefined}
        maxWidthClass="max-w-sm"
        onClose={() => setQrOpen(false)}
        footer={
          order && (
            <a href={passUrl(order.qr_token)} target="_blank" rel="noreferrer" className="t-btn-secondary !bg-fill-2 w-full">
              Открыть страницу клиента
            </a>
          )
        }
      >
        {order && (
          <FormGroup note="Клиент фотографирует код и показывает его на складе.">
            <div className="flex justify-center py-6">
              <QrCodeImg value={passUrl(order.qr_token)} size={220} alt={`QR накладной ${order.order_number}`} />
            </div>
          </FormGroup>
        )}
      </TarmaqModal>

      {/* Карточка клиента */}
      <TarmaqModal
        open={Boolean(cardClient) && !repayClient && !pricesClient}
        grouped
        title={cardClient?.name ?? ''}
        subtitle={cardClient ? [cardClient.city, cardClient.price_tier === 'bulk' ? 'крупный опт' : 'опт'].filter(Boolean).join(', ') : undefined}
        maxWidthClass="max-w-lg"
        onClose={() => setCardId(null)}
        footer={
          cardClient &&
          cardClient.debt > 0 && (
            <button type="button" onClick={() => openRepay(cardClient)} className="t-btn-primary">
              Принять оплату долга
            </button>
          )
        }
      >
        {cardClient && (
          <div className="form-stack">
            <FormGroup>
              <div className="px-4 pt-3.5 pb-3">
                <div className="text-[13px] text-muted">Долг</div>
                <div
                  className={`text-[30px] font-bold leading-9 tracking-tight tabular-nums ${cardClient.debt > 0 ? 'text-danger' : 'text-ink'}`}
                >
                  {cardClient.debt > 0 ? formatTenge(cardClient.debt) : 'Не должен'}
                </div>
              </div>
              {cardClient.phone && (
                <a href={`tel:${cardClient.phone.replace(/[^+\d]/g, '')}`} className="form-more">
                  <span className="text-ink">Телефон</span>
                  <span className="ml-auto tabular-nums text-accent">{formatPhone(cardClient.phone)}</span>
                </a>
              )}
              <button type="button" onClick={() => openCustomPrices(cardClient)} className="form-more">
                <span className="text-ink">Свои цены</span>
                <span className="ml-auto text-muted">{cardClient.custom_prices_count || 'нет'}</span>
                <ChevronRight className="h-4 w-4 text-faint" aria-hidden="true" />
              </button>
            </FormGroup>

            <FormGroup title="Долг и оплаты">
              {ledgerRows === null ? (
                <InlineListSkeleton label="Загружаем расчёты с клиентом…" rows={3} />
              ) : ledgerRows.length === 0 ? (
                <div className="px-4 py-8 text-center text-[15px] text-muted">В долг ничего не брал</div>
              ) : (
                ledgerRows.map((tx) => (
                  <div key={tx.id} className="form-item">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] text-ink">{tx.note || LEDGER_LABELS[tx.type]}</span>
                      <span className="flex items-center gap-1.5 text-[13px] text-muted tabular-nums">
                        {tx.type === 'repayment' && tx.payment_method && (
                          <PayIcon mode={payIconModeOfMethod(tx.payment_method)} className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate">
                          {tx.type === 'repayment' && tx.payment_method
                            ? `${paymentMethodLabel(tx.payment_method)}, ${whenInline(tx.created_at)}`
                            : formatWhen(tx.created_at)}
                        </span>
                      </span>
                    </span>
                    <span
                      className={`shrink-0 text-[15px] font-semibold tabular-nums ${
                        tx.type === 'order_debt' ? 'text-danger' : tx.type === 'repayment' ? 'text-success' : 'text-muted'
                      }`}
                    >
                      {tx.type === 'order_debt' ? '+' : '−'}
                      {formatTenge(tx.amount)}
                    </span>
                  </div>
                ))
              )}
            </FormGroup>
          </div>
        )}
      </TarmaqModal>

      {/* Клиент принёс деньги */}
      <TarmaqModal
        open={Boolean(repayClient)}
        grouped
        title="Оплата долга"
        subtitle={repayClient?.name}
        maxWidthClass="max-w-md"
        onClose={() => setRepayClient(null)}
        footer={
          <>
            <button type="button" onClick={() => setRepayClient(null)} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
              Отмена
            </button>
            <button type="submit" form="repay-debt-form" disabled={!repayValid || savingRepay} className="t-btn-primary tabular-nums">
              {savingRepay ? 'Сохраняем…' : repayValid ? `Принять ${formatTenge(repaySum)}` : 'Принять'}
            </button>
          </>
        }
      >
        {repayClient && (
          <form id="repay-debt-form" noValidate onSubmit={handleRepay} className="form-stack">
            <FormGroup
              note={
                repayTooMuch ? (
                  <span className="text-danger">Это больше долга. Можно принять до {formatTenge(repayClient.debt)}.</span>
                ) : repaySum > 0 && repaySum < repayClient.debt ? (
                  `Останется должен ${formatTenge(repayClient.debt - repaySum)}.`
                ) : repaySum > 0 ? (
                  'Долг закроется полностью.'
                ) : (
                  'Введите, сколько клиент принёс.'
                )
              }
            >
              <div className="form-item text-[15px]">
                <span className="text-ink">Долг сейчас</span>
                <span className="ml-auto font-semibold tabular-nums text-danger">{formatTenge(repayClient.debt)}</span>
              </div>
              <FormRow label="Принимаем, ₸" htmlFor="repay-amount">
                <input
                  id="repay-amount"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={Math.round(repayClient.debt)}
                  value={repayAmount}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setRepayAmount(e.target.value)}
                  className={`t-input w-full tabular-nums !font-semibold ${repayTooMuch ? '!text-danger' : ''}`}
                />
              </FormRow>
            </FormGroup>
            <FormGroup title="Чем платит">
              <div className="p-3">
                <div className="grid grid-cols-3 gap-0.5 rounded-[12px] bg-fill-2 p-0.5" role="radiogroup" aria-label="Чем платит">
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
                      role="radio"
                      aria-checked={repayMethod === m.id}
                      onClick={() => setRepayMethod(m.id)}
                      className={`t-tab justify-center ${isPhone ? 'pay-tile' : 'gap-1.5 !h-11 !px-2'} ${repayMethod === m.id ? 't-tab-active' : ''}`}
                    >
                      <PayIcon mode={m.id} className="h-[18px] w-[18px] shrink-0" />
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
              <FormRow label="Комментарий" htmlFor="repay-note">
                <input
                  id="repay-note"
                  value={repayNote}
                  maxLength={200}
                  onChange={(e) => setRepayNote(e.target.value)}
                  placeholder="Необязательно"
                  className="t-input w-full"
                />
              </FormRow>
            </FormGroup>
          </form>
        )}
      </TarmaqModal>

      {/* Свои цены клиента */}
      <TarmaqModal
        open={Boolean(pricesClient)}
        grouped
        title="Свои цены"
        subtitle={pricesClient ? `${pricesClient.name}, ${pricesClient.price_tier === 'bulk' ? 'крупный опт' : 'опт'}` : undefined}
        maxWidthClass="max-w-xl"
        onClose={() => setPricesClient(null)}
        onEscape={() => {
          if (!priceSearch) return false;
          setPriceSearch('');
          return true;
        }}
      >
        {pricesClient && (
          <div className="form-stack">
            <SectionSearch
              label="Найти товар"
              placeholder="Название или код"
              value={priceSearch}
              onChange={setPriceSearch}
              className="flex-none"
              inputClassName="bg-surface!"
            />
            <FormGroup note="Впишите цену, и она сохранится сразу. Если поле пустое, берётся цена из прайса.">
              {visiblePriceProducts.map((p) => {
                const base = pricesClient.price_tier === 'bulk' ? p.bulk_price : p.wholesale_price;
                const saved = customPriceOf(pricesClient.id, p.id);
                return (
                  <div key={p.id} className="form-item">
                    <label htmlFor={`cp-${p.id}`} className="min-w-0 flex-1">
                      <span className="block text-[15px] leading-snug text-ink">{showName(productLabel(p))}</span>
                      <span className={`block text-[13px] text-muted tabular-nums ${saved !== undefined ? 'line-through' : ''}`}>
                        {formatTenge(base)}
                      </span>
                    </label>
                    <div className="flex flex-col items-end gap-0.5 shrink-0">
                      <span className="text-[11px] font-medium text-muted">Своя цена, ₸</span>
                      <input
                        id={`cp-${p.id}`}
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
                        placeholder={String(base)}
                        className={`t-input w-28 text-right tabular-nums ${saved !== undefined ? '!font-semibold text-accent' : ''}`}
                      />
                    </div>
                  </div>
                );
              })}
              {visiblePriceProducts.length === 0 && (
                <EmptyState
                  title="Товар не найден"
                  hint="Проверьте название или очистите строку поиска выше."
                  actions={
                    priceSearch.trim() ? (
                      <button type="button" onClick={() => setPriceSearch('')} className="t-btn-secondary">
                        Очистить поиск
                      </button>
                    ) : undefined
                  }
                />
              )}
            </FormGroup>
          </div>
        )}
      </TarmaqModal>

      <NewClientSheet open={newClientOpen} onClose={() => setNewClientOpen(false)} onRefresh={onRefreshAll} onNotify={onNotify} />
    </div>
  );
}
