import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  Printer,
  Trash2,
  UserPlus,
  WifiOff
} from 'lucide-react';
import type {
  Client,
  ClientPrice,
  OfflineOrderPayload,
  Order,
  OrderItem,
  PriceTier,
  Product,
  Settings
} from '../types';
import { ApiError, apiFetch, formatTenge, getEffectivePrice, hasPhysicalKeyboard, paymentMeta } from '../lib/api';
import { enqueueOfflineOrderIdb, lookupProductFast, searchProductsFast } from '../lib/db';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { useHotkeys } from '../hooks/useHotkeys';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';
import { TarmaqModal } from '../components/ui';
import { Segmented, Select } from '../components/Select';

interface CartLine {
  product: Product;
  qty: number;
  unitPrice: number;
  priceSource: 'custom' | 'bulk' | 'wholesale';
}

type FastPayMode = 'cash' | 'kaspi' | 'card' | 'debt' | 'partial';

let beepCtx: AudioContext | null = null;
/** Низкий гудок и вибрация при ошибке скана: ТСД сам пищит при чтении, но не знает, что товара нет в каталоге. */
function scanBeep() {
  try {
    beepCtx = beepCtx || new AudioContext();
    const osc = beepCtx.createOscillator();
    const gain = beepCtx.createGain();
    osc.type = 'square';
    osc.frequency.value = 220;
    gain.gain.value = 0.06;
    osc.connect(gain);
    gain.connect(beepCtx.destination);
    osc.start();
    osc.stop(beepCtx.currentTime + 0.35);
  } catch {
    // audio unavailable
  }
  try {
    navigator.vibrate?.([120, 60, 120]);
  } catch {
    // vibration unavailable
  }
}

interface SellerViewProps {
  products: Product[];
  clients: Client[];
  clientPrices: ClientPrice[];
  settings: Settings;
  online: boolean;
  onClientsChanged: () => Promise<void>;
  onOrdersChanged: () => Promise<void>;
  onOfflineQueued: () => void;
  /** Вызывается до отправки: по offline_id приложение узнаёт свою накладную в общих уведомлениях */
  onOrderSubmitting: (offlineId: string) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function SellerView({
  products,
  clients,
  clientPrices,
  settings,
  online,
  onClientsChanged,
  onOrdersChanged,
  onOfflineQueued,
  onOrderSubmitting,
  onNotify
}: SellerViewProps) {
  // 0 = разовый клиент. Клиента выбирают явно: иначе накладная (и долг!) уходит первому в списке.
  const [selectedClientId, setSelectedClientId] = useState<number>(0);
  const [sellerName, setSellerName] = useState(() => {
    try {
      return localStorage.getItem('qazopt.sellerName') || '';
    } catch {
      return '';
    }
  });
  const [scanError, setScanError] = useState(0);
  const [lastAdded, setLastAdded] = useState<{ id: number; n: number } | null>(null);
  const [scanQuery, setScanQuery] = useState('');
  const [category, setCategory] = useState('Все');
  const [activeRowIdx, setActiveRowIdx] = useState(0);
  // Enter из пустого поля ничего не добавляет: ТСД иногда присылает лишний Enter, а случайный товар в накладной — ошибка.
  // Строка каталога выбрана, только если её отметили стрелками/касанием или ввели запрос.
  const [rowPicked, setRowPicked] = useState(false);
  const rowActive = rowPicked || scanQuery.trim() !== '';
  const [scannerOpen, setScannerOpen] = useState(false);

  // Invoice draft
  const [cart, setCart] = useState<Record<number, number>>({});
  const [comment, setComment] = useState('');
  // Способ оплаты выбирают явно: случайные «наличные» по умолчанию опаснее одного лишнего нажатия
  const [fastPayMode, setFastPayMode] = useState<FastPayMode | null>(null);
  const [partialPaid, setPartialPaid] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // New client modal
  const [newClientModal, setNewClientModal] = useState(false);
  const [ncName, setNcName] = useState('');
  const [ncPhone, setNcPhone] = useState('');
  const [ncCity, setNcCity] = useState('');
  const [ncTier, setNcTier] = useState<PriceTier>('wholesale');

  // Saved order & A4 print modal
  const [lastOrderData, setLastOrderData] = useState<{
    order: Order;
    items: OrderItem[];
    client: Client | null;
  } | null>(null);
  const [printOpen, setPrintOpen] = useState(false);

  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const partialInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});
  const cartRowRefs = useRef<Record<number, HTMLLIElement | null>>({});
  const payRef = useRef<HTMLElement | null>(null);

  // На телефоне фокус в поле открыл бы экранную клавиатуру; сканер ТСД работает и без фокуса
  const focusScan = useCallback(() => {
    if (hasPhysicalKeyboard()) scanInputRef.current?.focus();
  }, []);

  useEffect(() => {
    focusScan();
  }, [focusScan]);

  useEffect(() => {
    try {
      localStorage.setItem('qazopt.sellerName', sellerName);
    } catch {
      // storage unavailable
    }
  }, [sellerName]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );

  // Покупателя сменили на разового — «в долг» больше не к кому записать
  useEffect(() => {
    if (!selectedClient && (fastPayMode === 'debt' || fastPayMode === 'partial')) {
      setFastPayMode(null);
    }
  }, [selectedClient, fastPayMode]);

  const signalScanError = useCallback(() => {
    setScanError((n) => n + 1);
    scanBeep();
  }, []);

  // Поле перерисовывается ради красной вспышки: возвращаем в него курсор
  useEffect(() => {
    if (scanError) focusScan();
  }, [scanError, focusScan]);

  // «Очистить» стирает всю накладную: первое нажатие только спрашивает
  const [confirmClear, setConfirmClear] = useState(false);
  // Телефон: накладная и оплата открываются окном поверх каталога
  const [sheetOpen, setSheetOpen] = useState(false);
  // Имя продавца вводят один раз: в окне накладной поле показываем, только пока оно пустое
  const [sellerNameSaved, setSellerNameSaved] = useState(false);
  useEffect(() => {
    if (sheetOpen) setSellerNameSaved(sellerName.trim() !== '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetOpen]);
  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 3000);
    return () => clearTimeout(t);
  }, [confirmClear]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.category) set.add(p.category);
    }
    return ['Все', ...Array.from(set)];
  }, [products]);

  const { items: filteredProducts } = useMemo(
    () => searchProductsFast(products, scanQuery, category, false),
    [products, scanQuery, category]
  );

  useEffect(() => {
    setActiveRowIdx((prev) => {
      if (filteredProducts.length === 0) return 0;
      return Math.min(prev, filteredProducts.length - 1);
    });
  }, [filteredProducts.length]);

  useEffect(() => {
    const active = filteredProducts[activeRowIdx];
    if (active && rowRefs.current[active.id]) {
      rowRefs.current[active.id]?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeRowIdx, filteredProducts]);

  const cartLines: CartLine[] = useMemo(() => {
    const lines: CartLine[] = [];
    for (const [idStr, qty] of Object.entries(cart)) {
      if (qty <= 0) continue;
      const product = products.find((p) => p.id === Number(idStr));
      if (!product) continue;
      const { price, source } = getEffectivePrice(product, selectedClient, clientPrices);
      lines.push({ product, qty, unitPrice: price, priceSource: source });
    }
    return lines;
  }, [cart, products, selectedClient, clientPrices]);

  const totalAmount = useMemo(
    () => cartLines.reduce((acc, line) => acc + line.qty * line.unitPrice, 0),
    [cartLines]
  );

  const totalUnits = useMemo(
    () => cartLines.reduce((acc, line) => acc + line.qty, 0),
    [cartLines]
  );

  const addProductQty = useCallback(
    (product: Product, addQty: number, matchType?: 'box' | 'unit') => {
      setCart((prev) => ({
        ...prev,
        [product.id]: (prev[product.id] || 0) + addQty
      }));
      // Успешный скан: подсвечиваем строку в накладной, без всплывающего уведомления на каждый товар
      setLastAdded((prev) => ({ id: product.id, n: (prev?.n || 0) + 1 }));
      if (matchType === 'box') {
        onNotify('info', `+1 кор. (${addQty} ${product.unit})`, product.name);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (lastAdded) {
      cartRowRefs.current[lastAdded.id]?.scrollIntoView({ block: 'nearest' });
    }
  }, [lastAdded]);

  const handleBarcodeScan = useCallback(
    (rawCode: string) => {
      const code = rawCode.trim();
      if (!code) return false;
      const match = lookupProductFast(code);
      if (match) {
        addProductQty(match.product, match.suggestedQty, match.matchType);
        setScanQuery('');
        setScannerOpen(false);
        focusScan();
        return true;
      }
      return false;
    },
    [addProductQty, focusScan]
  );

  useBarcodeWedge(
    (code) => {
      if (!handleBarcodeScan(code)) {
        signalScanError();
        onNotify('error', 'Штрихкод не найден', `Кода «${code}» нет в каталоге`);
      }
    },
    !newClientModal && !printOpen
  );

  const handleScanInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredProducts.length > 0) {
        // Первое нажатие только показывает текущую строку, дальше — шаг вниз
        if (!rowActive) setRowPicked(true);
        else setActiveRowIdx((i) => Math.min(filteredProducts.length - 1, i + 1));
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredProducts.length > 0) {
        if (!rowActive) setRowPicked(true);
        else setActiveRowIdx((i) => Math.max(0, i - 1));
      }
      return;
    }
    if (e.key === 'Escape') {
      setScanQuery('');
      setRowPicked(false);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = scanQuery.trim();
      if (trimmed && handleBarcodeScan(trimmed)) {
        return;
      }
      const target = rowActive ? filteredProducts[activeRowIdx] : undefined;
      if (target) {
        const qtyToAdd = e.shiftKey ? Math.max(1, target.pack_size || 1) : 1;
        addProductQty(target, qtyToAdd, e.shiftKey && target.pack_size > 1 ? 'box' : 'unit');
        if (trimmed) setScanQuery('');
      } else if (trimmed) {
        signalScanError();
        onNotify('error', 'Товар не найден', `По запросу «${trimmed}» нет совпадений`);
      }
    }
  };

  const updateCartQty = (productId: number, qty: number) => {
    setCart((prev) => {
      const next = { ...prev };
      if (qty <= 0) {
        delete next[productId];
      } else {
        next[productId] = qty;
      }
      return next;
    });
  };

  const resetDraft = useCallback(() => {
    setCart({});
    setComment('');
    setFastPayMode(null);
    setPartialPaid('');
    setSelectedClientId(0);
  }, []);

  const startNewInvoice = useCallback(() => {
    resetDraft();
    setScanQuery('');
    setLastOrderData(null);
    focusScan();
  }, [resetDraft, focusScan]);

  const goToPayment = useCallback(() => {
    payRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    payRef.current?.querySelector<HTMLButtonElement>('[role=radio]:not(:disabled)')?.focus();
  }, []);

  const submitOrder = useCallback(
    async (openPrintAfter = false) => {
      if (cartLines.length === 0 || submitting) return;
      if (!fastPayMode) {
        onNotify('warning', 'Выберите способ оплаты');
        goToPayment();
        return;
      }
      if ((fastPayMode === 'debt' || fastPayMode === 'partial') && !selectedClient) {
        onNotify('error', 'В долг можно только на клиента', 'Выберите клиента или добавьте нового');
        return;
      }
      const partialSum = Number(partialPaid) || 0;
      if (fastPayMode === 'partial' && (partialSum <= 0 || partialSum >= totalAmount)) {
        onNotify('error', 'Проверьте сумму', 'Оплачено сейчас должно быть больше нуля и меньше итога');
        partialInputRef.current?.focus();
        return;
      }
      setSubmitting(true);

      const payload: OfflineOrderPayload = {
        offline_id: `OFF-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        client_id: selectedClient?.id || null,
        client_name: selectedClient?.name || 'Разовый покупатель',
        price_tier: selectedClient?.price_tier || 'wholesale',
        seller_name: sellerName.trim() || 'Менеджер',
        comment: comment.trim(),
        created_at: new Date().toISOString(),
        payment: {
          payment_status:
            fastPayMode === 'debt' ? 'debt' : fastPayMode === 'partial' ? 'partial' : 'paid',
          payment_method:
            fastPayMode === 'partial' ? 'mixed' : fastPayMode === 'debt' ? 'debt' : fastPayMode,
          paid_amount: fastPayMode === 'partial' ? partialSum : undefined
        },
        items: cartLines.map((line) => ({
          product_id: line.product.id,
          product_name: line.product.name,
          sku: line.product.sku || '',
          barcode: line.product.barcode || '',
          shelf: line.product.shelf || '',
          unit: line.product.unit,
          pack_size: line.product.pack_size,
          qty: line.qty,
          unit_price: line.unitPrice
        }))
      };

      type Created = { order: Order; items: OrderItem[]; client: Client | null };
      let created: Created;
      onOrderSubmitting(payload.offline_id);
      try {
        if (!online) {
          throw new Error('OFFLINE');
        }
        created = await apiFetch<Created>('/api/orders', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
      } catch (err) {
        if (err instanceof ApiError) {
          // Сервер ответил отказом: в очередь не кладём (иначе отказ повторится), корзину сохраняем
          onNotify('error', 'Накладная не проведена', err.message);
          setSubmitting(false);
          return;
        }
        // Нет связи: накладная ещё не создана, сохраняем её на устройстве
        await enqueueOfflineOrderIdb(payload);
        onOfflineQueued();
        resetDraft();
        onNotify(
          'warning',
          'Нет связи: накладная сохранена на устройстве',
          'Оплата записана. Отправится сама, когда появится сеть — тогда и распечатайте.'
        );
        setSubmitting(false);
        return;
      }

      onNotify(
        'success',
        `Накладная ${created.order.order_number} оформлена`,
        `${created.order.client_name} · ${formatTenge(created.order.total_amount)}`
      );

      resetDraft();
      setLastOrderData(created);
      setSubmitting(false);
      await onOrdersChanged().catch(() => {});
      if (openPrintAfter) {
        setPrintOpen(true);
      } else {
        focusScan();
      }
    },
    [
      cartLines,
      submitting,
      selectedClient,
      sellerName,
      comment,
      online,
      fastPayMode,
      partialPaid,
      totalAmount,
      resetDraft,
      goToPayment,
      focusScan,
      onOrdersChanged,
      onOfflineQueued,
      onOrderSubmitting,
      onNotify
    ]
  );

  useHotkeys(
    {
      F2: startNewInvoice,
      F4: () => {
        if (cartLines.length === 0) {
          onNotify('warning', 'Сначала добавьте товары');
          return;
        }
        goToPayment();
      },
      F9: () => {
        if (cartLines.length > 0) {
          submitOrder(online);
        } else if (lastOrderData) {
          setPrintOpen(true);
        } else {
          onNotify('warning', 'Печатать нечего: накладная пуста');
        }
      },
      Escape: () => {
        if (printOpen) setPrintOpen(false);
        else if (scannerOpen) setScannerOpen(false);
        else if (newClientModal) setNewClientModal(false);
        else if (sheetOpen) setSheetOpen(false);
      }
    },
    true
  );

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ncName.trim()) return;
    try {
      const res = await apiFetch<{ client: Client }>('/api/clients', {
        method: 'POST',
        body: JSON.stringify({
          name: ncName.trim(),
          phone: ncPhone.trim(),
          city: ncCity.trim(),
          price_tier: ncTier
        })
      });
      await onClientsChanged();
      setSelectedClientId(res.client.id);
      setNewClientModal(false);
      setNcName('');
      setNcPhone('');
      setNcCity('');
      onNotify('success', 'Клиент добавлен', res.client.name);
      focusScan();
    } catch (err) {
      onNotify('error', 'Не удалось создать клиента', err instanceof Error ? err.message : undefined);
    }
  };

  const payModes: { id: FastPayMode; label: string }[] = [
    { id: 'cash', label: 'Наличные' },
    { id: 'kaspi', label: 'Kaspi' },
    { id: 'card', label: 'Карта' },
    { id: 'debt', label: 'В долг' },
    { id: 'partial', label: 'Частично' }
  ];
  // Пояснение нужно только там, где есть последствия: долг
  const payHint =
    fastPayMode === 'debt'
      ? `Вся сумма добавится к долгу покупателя${selectedClient && selectedClient.debt > 0 ? ` (сейчас ${formatTenge(selectedClient.debt)})` : ''}.`
      : fastPayMode === 'partial'
      ? 'Остаток добавится к долгу покупателя.'
      : !selectedClient
      ? '«В долг» и «Частично» — только для покупателя из списка.'
      : '';
  const partialSum = Number(partialPaid) || 0;
  const partialValid = partialSum > 0 && partialSum < totalAmount;
  const mainActionLabel = !online
    ? 'Сохранить на устройстве'
    : !fastPayMode
    ? 'Выберите способ оплаты'
    : fastPayMode === 'debt'
    ? 'Оформить в долг и печатать'
    : 'Принять оплату и печатать';

  // Что продавцу сделать сейчас: этот шаг мягко подсвечивается
  const goodsDone = cartLines.length > 0;
  const payDone = goodsDone && fastPayMode !== null && (fastPayMode !== 'partial' || partialValid);
  const stepState = {
    client: selectedClient ? 'done' : 'todo',
    goods: goodsDone ? 'done' : 'current',
    pay: payDone ? 'done' : goodsDone ? 'current' : 'todo'
  } as const;
  const readyToSubmit = payDone && !submitting;

  // Накладная опустела (оформили или очистили) — окно больше не нужно
  useEffect(() => {
    if (cartLines.length === 0) setSheetOpen(false);
  }, [cartLines.length]);

  // Пока окно открыто, страница под ним не прокручивается
  useEffect(() => {
    if (!sheetOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [sheetOpen]);

  const renderClient = (sfx: string) => (
    <section className="t-panel p-4 sm:p-5 space-y-3" aria-labelledby={`step-client${sfx}`} data-tour="seller-client">
      <div className="flex items-center justify-between gap-3">
        <h2 id={`step-client${sfx}`} className="section-title flex items-center gap-2.5">
          <StepNum n={1} state={stepState.client} />
          Покупатель
        </h2>
        <button type="button" onClick={() => setNewClientModal(true)} className="t-btn-secondary t-btn-sm !text-accent">
          <UserPlus className="h-4 w-4" />
          Новый
        </button>
      </div>
      <Select
        id={`seller-client${sfx}`}
        ariaLabel="Покупатель"
        title="Покупатель"
        value={selectedClient?.id || 0}
        onChange={(v) => setSelectedClientId(v)}
        muted={!selectedClient}
        searchable={clients.length > 5}
        className="w-full !font-semibold"
        options={[
          { value: 0, label: 'Разовый покупатель (без долга)' },
          ...clients.map((c) => ({
            value: c.id,
            label: c.name,
            hint: [c.phone, c.debt > 0 ? `долг ${formatTenge(c.debt)}` : ''].filter(Boolean).join(' · ') || undefined
          }))
        ]}
      />
      {selectedClient && (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className={`t-badge ${selectedClient.price_tier === 'bulk' ? 'badge-info' : 'badge-neutral'}`}>
            Цены: {selectedClient.price_tier === 'bulk' ? 'крупный опт' : 'опт'}
          </span>
          {selectedClient.debt > 0 ? (
            <span className="t-badge badge-danger tabular-nums">Долг {formatTenge(selectedClient.debt)}</span>
          ) : (
            <span className="t-badge badge-success">Долгов нет</span>
          )}
          {selectedClient.phone && <span className="text-muted">{selectedClient.phone}</span>}
        </div>
      )}
      <div className={`items-center gap-2 pt-1 ${sfx && sellerNameSaved ? 'hidden' : 'flex'}`}>
        <label htmlFor={`seller-name${sfx}`} className="text-[13px] text-muted shrink-0">
          Продавец
        </label>
        <input
          id={`seller-name${sfx}`}
          type="text"
          value={sellerName}
          onChange={(e) => setSellerName(e.target.value)}
          placeholder="Введите ваше имя один раз"
          className={`t-input flex-1 min-w-0 !h-9 !text-[14px] ${sellerName.trim() ? '' : '!bg-warning-soft'}`}
        />
      </div>
    </section>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* ЛЕВАЯ КОЛОНКА: шаг 1 и 2 */}
      <div className="lg:col-span-7 space-y-4 min-w-0">
        {/* Готовая накладная — подтверждение, как после перевода в Kaspi */}
        {lastOrderData && cartLines.length === 0 && (
          <div className="t-panel p-4 sm:p-5 flex flex-wrap items-center gap-4">
            <span className="h-12 w-12 rounded-full bg-success-soft flex items-center justify-center shrink-0">
              <CheckCircle2 className="h-7 w-7 text-success" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[17px] font-bold tracking-tight">
                Накладная {lastOrderData.order.order_number} оформлена
              </div>
              <div className="text-[14px] text-muted truncate">
                {paymentMeta(lastOrderData.order).label} · {lastOrderData.order.client_name} ·{' '}
                <span className="font-semibold text-ink tabular-nums">
                  {formatTenge(lastOrderData.order.total_amount)}
                </span>
              </div>
            </div>
            <div className="flex gap-2 w-full sm:w-auto">
              <button type="button" onClick={() => setPrintOpen(true)} className="t-btn-secondary flex-1 sm:flex-none">
                <Printer className="h-4 w-4" />
                Печать A4
              </button>
              <button type="button" onClick={startNewInvoice} className="t-btn-primary flex-1 sm:flex-none">
                Новая продажа
              </button>
            </div>
          </div>
        )}

        {/* Шаг 1. Покупатель (на телефоне он внутри окна накладной) */}
        <div className="hidden lg:block">{renderClient('')}</div>

        {/* Шаг 2. Товары */}
        <section
          className={`t-panel overflow-hidden ${stepState.goods === 'current' ? 'step-current' : ''}`}
          aria-labelledby="step-goods"
          data-tour="seller-goods"
        >
          <div className="p-4 sm:p-5 space-y-3">
            <h2 id="step-goods" className="section-title flex items-center gap-2.5 max-lg:sr-only">
              <StepNum n={2} state={stepState.goods} />
              Товары
            </h2>
            <div className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <Barcode className="h-5 w-5 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  key={scanError}
                  id="seller-scan"
                  aria-label="Штрихкод или название товара"
                  ref={scanInputRef}
                  type="text"
                  inputMode="search"
                  autoComplete="off"
                  value={scanQuery}
                  onChange={(e) => {
                    setScanQuery(e.target.value);
                    setActiveRowIdx(0);
                    setRowPicked(false);
                  }}
                  onKeyDown={handleScanInputKeyDown}
                  placeholder="Штрихкод или название"
                  className={`t-input w-full !h-12 !pl-10 !text-[16px] ${scanError ? 'scan-error' : ''}`}
                />
              </div>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                aria-label="Сканировать камерой"
                className="t-btn-secondary !h-12 shrink-0 !px-4"
              >
                <Camera className="h-5 w-5" />
                <span className="hidden sm:inline">Камера</span>
              </button>
            </div>
            <div className="t-chips max-lg:!flex-nowrap max-lg:overflow-x-auto max-lg:-mx-4 max-lg:px-4 max-lg:sm:-mx-5 max-lg:sm:px-5 no-scrollbar">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(cat);
                    setActiveRowIdx(0);
                    setRowPicked(false);
                  }}
                  className={`t-chip shrink-0 ${category === cat ? 't-chip-active' : ''}`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div
            className="border-t border-line lg:max-h-[calc(100vh-430px)] lg:min-h-[280px] lg:overflow-auto"
          >
            <table className="t-table">
              <thead className="max-sm:hidden">
                <tr>
                  <th className="text-left">Товар</th>
                  <th className="text-right hidden sm:table-cell">Цена</th>
                  <th className="text-right">
                    <span className="sr-only">Добавить</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="text-center py-10 text-[14px] text-muted">
                      Ничего не найдено. Проверьте название или штрихкод.
                    </td>
                  </tr>
                ) : (
                  filteredProducts.map((p, idx) => {
                    const { price, source } = getEffectivePrice(p, selectedClient, clientPrices);
                    const inCart = cart[p.id] || 0;
                    const isActive = rowActive && idx === activeRowIdx;
                    const stockClass = p.stock <= 0 ? 'text-danger font-medium' : p.stock <= 10 ? 'text-warning font-medium' : '';
                    return (
                      <tr
                        key={p.id}
                        ref={(el) => {
                          rowRefs.current[p.id] = el;
                        }}
                        onClick={() => {
                          setActiveRowIdx(idx);
                          setRowPicked(true);
                        }}
                        onDoubleClick={() => addProductQty(p, 1, 'unit')}
                        className={`cursor-pointer ${isActive ? 't-row-active' : ''}`}
                      >
                        <td className="w-full max-w-0">
                          <div className="font-medium text-ink line-clamp-2 sm:truncate leading-snug">{p.name}</div>
                          <div className="sm:hidden mt-0.5 font-semibold text-ink tabular-nums">
                            {formatTenge(price)}
                            {source === 'custom' && <span className="ml-1.5 text-[12px] font-medium text-accent">спеццена</span>}
                          </div>
                          <div className="text-[13px] text-muted flex items-center gap-1.5 whitespace-nowrap overflow-hidden">
                            {p.shelf && <span><span className="max-sm:hidden">Полка </span>{p.shelf}</span>}
                            {p.shelf && <span aria-hidden="true">·</span>}
                            <span className={stockClass}>
                              {p.stock <= 0
                                ? 'Нет на складе'
                                : p.stock <= 10
                                ? `Осталось ${p.stock}`
                                : <><span className="max-sm:hidden">В наличии </span>{p.stock.toLocaleString('ru-RU')}<span className="sm:hidden"> {p.unit}</span></>}
                            </span>
                            {inCart > 0 && <span className="hidden lg:inline-flex t-badge badge-info !py-0.5">В накладной {inCart}</span>}
                          </div>
                        </td>
                        <td className="text-right tabular-nums whitespace-nowrap hidden sm:table-cell">
                          <div className="font-semibold text-ink">{formatTenge(price)}</div>
                          {source === 'custom' && <div className="text-[12px] font-medium text-accent">Спеццена</div>}
                        </td>
                        <td className="text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {p.pack_size > 1 && (
                              <button
                                type="button"
                                title={`Коробка = ${p.pack_size} ${p.unit}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  addProductQty(p, p.pack_size, 'box');
                                }}
                                className="hidden sm:inline-flex t-btn-secondary t-btn-sm tabular-nums"
                              >
                                Кор. ×{p.pack_size}
                              </button>
                            )}
                            {inCart > 0 && (
                              <span className="lg:hidden inline-flex items-center rounded-full bg-accent-soft text-accent">
                                <button
                                  type="button"
                                  aria-label={inCart === 1 ? `Убрать: ${p.name}` : `Меньше на 1: ${p.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    updateCartQty(p.id, inCart - 1);
                                  }}
                                  className="h-10 w-10 rounded-full inline-flex items-center justify-center cursor-pointer"
                                >
                                  {inCart === 1 ? <Trash2 className="h-4 w-4" /> : <Minus className="h-4 w-4" strokeWidth={2.5} />}
                                </button>
                                <span className="min-w-[1.75rem] text-center text-[16px] font-semibold tabular-nums">{inCart}</span>
                              </span>
                            )}
                            <button
                              type="button"
                              aria-label={`Добавить 1: ${p.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                addProductQty(p, 1, 'unit');
                              }}
                              className="h-10 w-10 lg:h-9 lg:w-9 rounded-full bg-accent text-white inline-flex items-center justify-center hover:bg-accent-hover cursor-pointer shrink-0"
                            >
                              <Plus className="h-5 w-5" strokeWidth={2.5} />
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
          <div className="hidden lg:block px-5 py-2.5 border-t border-line text-[12px] text-muted">
            <span className="kbd-chip-light">Enter</span> добавить 1 шт · <span className="kbd-chip-light">Shift+Enter</span>{' '}
            коробку · двойной щелчок — тоже 1 шт
          </div>
        </section>

        {/* Телефон: накладная свёрнута в строку над нижним меню */}
        {cartLines.length > 0 && (
          <div className="lg:hidden sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px)+10px)] z-20">
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              data-tour="seller-cart-bar"
              className="w-full h-14 rounded-[16px] bg-accent text-white pl-3 pr-3 flex items-center gap-3 shadow-[0_8px_24px_rgba(47,107,234,0.35)] cursor-pointer active:scale-[0.99] transition-transform"
            >
              <span className="h-8 min-w-8 px-2 rounded-full bg-white/20 text-[15px] font-bold tabular-nums inline-flex items-center justify-center">
                {cartLines.length}
              </span>
              <span className="text-[16px] font-semibold">Накладная</span>
              <span className="ml-auto text-[18px] font-bold tabular-nums whitespace-nowrap">{formatTenge(totalAmount)}</span>
              <ChevronRight className="h-5 w-5 opacity-80" />
            </button>
          </div>
        )}
      </div>

      {/* ПРАВАЯ КОЛОНКА: накладная и шаг 3. На телефоне — окно на весь экран */}
      <div
        className={`lg:col-span-5 lg:sticky lg:top-[72px] lg:space-y-4 min-w-0 lg:block ${
          sheetOpen ? 'max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:flex max-lg:flex-col max-lg:bg-[var(--bg-main)] sheet-in' : 'max-lg:hidden'
        }`}
        role={sheetOpen ? 'dialog' : undefined}
        aria-label={sheetOpen ? 'Накладная' : undefined}
      >
        <div className="lg:hidden safe-top shrink-0 bg-white border-b border-line">
          <div className="relative h-14 flex items-center px-1">
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              className="h-11 pl-1 pr-3 inline-flex items-center text-[16px] text-accent cursor-pointer"
            >
              <ChevronLeft className="h-6 w-6" />
              Товары
            </button>
            <span className="absolute left-1/2 -translate-x-1/2 text-[17px] font-semibold">Накладная</span>
          </div>
        </div>
        <div className="max-lg:flex-1 max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:p-3 flex flex-col gap-3 lg:gap-4">
        <div className="lg:hidden">{renderClient('-m')}</div>
        <section className="t-panel max-lg:order-2" aria-labelledby="cart-title" data-tour="seller-cart">
          <div className="px-4 sm:px-5 pt-4 sm:pt-5 pb-3 flex items-center justify-between gap-3">
            <div>
              <h2 id="cart-title" className="section-title">Накладная</h2>
              <div className="text-[13px] text-muted tabular-nums">
                {cartLines.length === 0 ? 'Пока пусто' : `${cartLines.length} поз. · ${totalUnits} шт`}
              </div>
            </div>
            {cartLines.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (confirmClear) {
                    setCart({});
                    setConfirmClear(false);
                    focusScan();
                  } else {
                    setConfirmClear(true);
                  }
                }}
                className={confirmClear ? 't-btn-danger t-btn-sm !bg-danger !text-white' : 't-btn-secondary t-btn-sm !text-danger'}
              >
                {confirmClear ? 'Да, очистить всё' : 'Очистить'}
              </button>
            )}
          </div>

          {cartLines.length === 0 ? (
            <p className="mx-4 sm:mx-5 mb-5 rounded-[14px] bg-fill px-4 py-6 text-center text-[14px] text-muted">
              Отсканированные товары появятся здесь
            </p>
          ) : (
            <ul className="border-t border-line lg:max-h-[calc(100vh-560px)] lg:min-h-[140px] lg:overflow-auto">
              {cartLines.map((line) => {
                const flash = lastAdded?.id === line.product.id ? lastAdded.n : 0;
                return (
                  <li
                    key={`${line.product.id}-${flash}`}
                    ref={(el) => {
                      cartRowRefs.current[line.product.id] = el;
                    }}
                    className={`px-4 sm:px-5 py-3 border-b border-line last:border-b-0 flex items-center gap-2 lg:gap-3 ${
                      flash ? 'line-added' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-[15px] text-ink line-clamp-2 lg:truncate leading-snug">{line.product.name}</div>
                      <div className="text-[13px] text-muted tabular-nums whitespace-nowrap">
                        {formatTenge(line.unitPrice)} × {line.qty} ={' '}
                        <span className="font-semibold text-ink">{formatTenge(line.qty * line.unitPrice)}</span>
                      </div>
                      {line.qty > line.product.stock && (
                        <div className="text-[12px] font-medium text-warning">
                          {line.product.stock > 0 ? `На складе только ${line.product.stock} ${line.product.unit}` : 'На складе нет — уточните у кладовщика'}
                        </div>
                      )}
                    </div>
                    {/* Степпер в стиле iOS */}
                    <div className="flex items-center rounded-full bg-fill p-0.5 shrink-0">
                      <button
                        type="button"
                        aria-label={line.qty === 1 ? `Удалить: ${line.product.name}` : 'Меньше на 1'}
                        onClick={() => updateCartQty(line.product.id, line.qty - 1)}
                        className="h-10 w-10 lg:h-9 lg:w-9 rounded-full flex items-center justify-center text-ink hover:bg-white cursor-pointer"
                      >
                        {line.qty === 1 ? (
                          <Trash2 className="h-4 w-4 lg:hidden" />
                        ) : null}
                        <Minus className={`h-4 w-4 ${line.qty === 1 ? 'max-lg:hidden' : ''}`} strokeWidth={2.5} />
                      </button>
                      <QtyInput
                        value={line.qty}
                        label={`Количество: ${line.product.name}`}
                        onCommit={(qty) => updateCartQty(line.product.id, qty)}
                      />
                      <button
                        type="button"
                        aria-label="Больше на 1"
                        onClick={() => updateCartQty(line.product.id, line.qty + 1)}
                        className="h-10 w-10 lg:h-9 lg:w-9 rounded-full flex items-center justify-center text-ink hover:bg-white cursor-pointer"
                      >
                        <Plus className="h-4 w-4" strokeWidth={2.5} />
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={`Удалить: ${line.product.name}`}
                      onClick={() => updateCartQty(line.product.id, 0)}
                      className="hidden lg:inline-flex h-9 w-9 rounded-full items-center justify-center text-faint hover:text-danger hover:bg-danger-soft cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-[18px] w-[18px]" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Шаг 3. Оплата */}
        <section
          ref={payRef}
          className={`t-panel p-4 sm:p-5 space-y-3 max-lg:order-1 scroll-mt-3 ${stepState.pay === 'current' ? 'step-current' : ''}`}
          aria-labelledby="step-pay"
          data-tour="seller-pay"
        >
          <h2 id="step-pay" className="section-title flex items-center gap-2.5">
            <StepNum n={3} state={stepState.pay} />
            Оплата
            {stepState.pay === 'current' && (
              <span className="step-hint">{fastPayMode === 'partial' ? 'Введите сумму' : 'Выберите способ'}</span>
            )}
          </h2>
          <div className="grid grid-cols-6 gap-0.5 rounded-[12px] bg-fill-2 p-0.5" role="radiogroup" aria-label="Способ оплаты">
            {payModes.map((m) => {
              const needsClient = (m.id === 'debt' || m.id === 'partial') && !selectedClient;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={fastPayMode === m.id}
                  disabled={needsClient}
                  title={needsClient ? 'Сначала выберите покупателя' : undefined}
                  onClick={() => {
                    setFastPayMode(m.id);
                    if (m.id === 'partial') setTimeout(() => partialInputRef.current?.focus(), 0);
                  }}
                  className={`t-tab justify-center !h-10 !px-2 disabled:opacity-35 disabled:cursor-not-allowed ${
                    m.id === 'debt' || m.id === 'partial' ? 'col-span-3' : 'col-span-2'
                  } ${fastPayMode === m.id ? 't-tab-active' : ''
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
          {payHint && <p className="text-[13px] text-muted leading-snug">{payHint}</p>}
          {fastPayMode === 'partial' && (
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="seller-partial" className="text-[14px] text-ink">
                Оплачено сейчас
              </label>
              <input
                id="seller-partial"
                ref={partialInputRef}
                type="number"
                inputMode="numeric"
                min={0}
                max={totalAmount}
                value={partialPaid}
                onChange={(e) => setPartialPaid(e.target.value)}
                className={`t-input w-36 font-semibold tabular-nums ${partialValid ? '' : 'field-attention'}`}
              />
              <span className="t-badge badge-danger tabular-nums">
                В долг {formatTenge(Math.max(0, totalAmount - partialSum))}
              </span>
            </div>
          )}
          <input
            id="seller-comment"
            aria-label="Комментарий к накладной"
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Комментарий (необязательно)"
            className="t-input w-full"
          />
        </section>

        </div>

        {/* Итог: на телефоне — низ окна накладной */}
        <div className="shrink-0">
          <div className="bg-white lg:rounded-[18px] border-t border-line lg:border-0 px-4 lg:px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] lg:py-4 shadow-[0_-6px_20px_rgba(0,0,0,0.06)] lg:shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[15px] text-muted">Итого к оплате</span>
              <span className="text-[28px] font-bold tracking-tight tabular-nums whitespace-nowrap">
                {formatTenge(totalAmount)}
              </span>
            </div>
            <button
              type="button"
              disabled={cartLines.length === 0 || submitting}
              onClick={() => submitOrder(online)}
              data-tour="submit"
              className={`${fastPayMode || !online ? 't-btn-primary' : 't-btn-secondary !text-accent'} w-full !h-[52px] !text-[17px] !rounded-[14px] ${readyToSubmit ? 'btn-ready' : ''}`}
            >
              {!online ? <WifiOff className="h-5 w-5" /> : !submitting && fastPayMode && <Printer className="h-5 w-5" />}
              {submitting ? 'Отправляем…' : mainActionLabel}
            </button>
            <button
              type="button"
              disabled={cartLines.length === 0 || submitting || !fastPayMode}
              onClick={() => submitOrder(false)}
              className={`${online ? 'hidden sm:flex' : 'hidden'} w-full items-center justify-center h-9 text-[15px] font-medium text-accent disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed`}
            >
              Оформить без печати
            </button>
          </div>
        </div>
      </div>

      <TarmaqModal
        open={newClientModal}
        title="Новый оптовый клиент"
        icon={<UserPlus className="h-4 w-4" />}
        maxWidthClass="max-w-md"
        onClose={() => setNewClientModal(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setNewClientModal(false)}
              className="t-btn-secondary"
            >
              Отмена
            </button>
            <button type="submit" form="seller-new-client-form" className="t-btn-primary">
              Сохранить клиента
            </button>
          </>
        }
      >
        <form id="seller-new-client-form" onSubmit={handleCreateClient} className="space-y-3">
          <div>
            <label className="t-label">Название / ИП / ТОО *</label>
            <input
              required
              autoFocus
              value={ncName}
              onChange={(e) => setNcName(e.target.value)}
              placeholder="ИП «Достык»"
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

      <BarcodeScannerModal
        open={scannerOpen}
        title="Сканер товара"
        onDetected={(code) => {
          if (!handleBarcodeScan(code)) {
            setScannerOpen(false);
            signalScanError();
            onNotify('error', 'Штрихкод не найден', `Кода «${code}» нет в каталоге`);
          }
        }}
        onClose={() => {
          setScannerOpen(false);
          focusScan();
        }}
      />

      {lastOrderData && (
        <InvoiceA4Modal
          open={printOpen}
          order={lastOrderData.order}
          items={lastOrderData.items}
          client={lastOrderData.client}
          settings={settings}
          onClose={() => {
            setPrintOpen(false);
            focusScan();
          }}
          onNotify={(title, detail) => onNotify('info', title, detail)}
        />
      )}
    </div>
  );
}

function StepNum({ n, state }: { n: number; state: 'done' | 'current' | 'todo' }) {
  if (state === 'done') {
    return (
      <span className="step-num step-num-done max-lg:!hidden" aria-label={`Шаг ${n} выполнен`}>
        <Check className="h-3.5 w-3.5" strokeWidth={3} />
      </span>
    );
  }
  return <span className={`step-num max-lg:!hidden ${state === 'current' ? 'step-num-current' : ''}`}>{n}</span>;
}

/**
 * Количество в накладной. Пока продавец печатает, значение живёт в черновике:
 * пустое поле не удаляет товар, а возвращает прежнее число. Удаляет только корзина.
 */
function QtyInput({ value, label, onCommit }: { value: number; label: string; onCommit: (qty: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const qty = Math.floor(Number(draft));
    if (Number.isFinite(qty) && qty > 0 && qty !== value) onCommit(Math.min(qty, 99999));
    setDraft(null);
  };
  return (
    <input
      type="number"
      inputMode="numeric"
      aria-label={label}
      min={1}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setDraft(null);
          (e.target as HTMLInputElement).blur();
        }
      }}
      className="w-14 h-9 bg-transparent text-center text-[16px] font-semibold tabular-nums focus:outline-none focus:bg-white rounded-full"
    />
  );
}
