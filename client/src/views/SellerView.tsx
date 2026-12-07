import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Camera,
  CheckCircle2,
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
import { ApiError, apiFetch, formatTenge, getEffectivePrice } from '../lib/api';
import { enqueueOfflineOrderIdb, lookupProductFast, searchProductsFast } from '../lib/db';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { useHotkeys } from '../hooks/useHotkeys';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';
import { TarmaqModal } from '../components/ui';

interface CartLine {
  product: Product;
  qty: number;
  unitPrice: number;
  priceSource: 'custom' | 'bulk' | 'wholesale';
}

type FastPayMode = 'cashier' | 'cash' | 'kaspi' | 'card' | 'debt' | 'partial';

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
  const [scannerOpen, setScannerOpen] = useState(false);

  // Invoice draft
  const [cart, setCart] = useState<Record<number, number>>({});
  const [comment, setComment] = useState('');
  const [fastPayMode, setFastPayMode] = useState<FastPayMode>('cashier');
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

  useEffect(() => {
    scanInputRef.current?.focus();
  }, []);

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

  const signalScanError = useCallback(() => {
    setScanError((n) => n + 1);
    scanBeep();
  }, []);

  // Поле перерисовывается ради красной вспышки: возвращаем в него курсор
  useEffect(() => {
    if (scanError) scanInputRef.current?.focus();
  }, [scanError]);

  // «Очистить» стирает всю накладную: первое нажатие только спрашивает
  const [confirmClear, setConfirmClear] = useState(false);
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
        scanInputRef.current?.focus();
        return true;
      }
      return false;
    },
    [addProductQty]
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
        setActiveRowIdx((i) => Math.min(filteredProducts.length - 1, i + 1));
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredProducts.length > 0) {
        setActiveRowIdx((i) => Math.max(0, i - 1));
      }
      return;
    }
    if (e.key === 'Escape') {
      setScanQuery('');
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = scanQuery.trim();
      if (trimmed && handleBarcodeScan(trimmed)) {
        return;
      }
      const target = filteredProducts[activeRowIdx];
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

  const startNewInvoice = useCallback(() => {
    setCart({});
    setComment('');
    setFastPayMode('cashier');
    setScanQuery('');
    setLastOrderData(null);
    setSelectedClientId(0);
    scanInputRef.current?.focus();
    onNotify('info', 'Новая накладная (F2)', 'Поле сканирования готово к вводу');
  }, [onNotify]);

  const submitOrder = useCallback(
    async (openPrintAfter = false) => {
      if (cartLines.length === 0 || submitting) return;
      if ((fastPayMode === 'debt' || fastPayMode === 'partial') && !selectedClient) {
        onNotify('error', 'В долг можно только на клиента', 'Выберите клиента или добавьте нового');
        return;
      }
      setSubmitting(true);

      const payload: OfflineOrderPayload = {
        offline_id: `OFF-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        client_id: selectedClient?.id || null,
        client_name: selectedClient?.name || 'Разовый оптовый клиент',
        price_tier: selectedClient?.price_tier || 'wholesale',
        seller_name: sellerName.trim() || 'Менеджер',
        comment: comment.trim(),
        created_at: new Date().toISOString(),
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
        setCart({});
        setComment('');
        setSelectedClientId(0);
        onNotify(
          'warning',
          'Нет связи: накладная сохранена на устройстве',
          'Отправится сама, когда появится сеть. Оплату примите в кассе.'
        );
        setSubmitting(false);
        return;
      }

      try {
        if (fastPayMode !== 'cashier') {
          const paymentStatus =
            fastPayMode === 'debt'
              ? 'debt'
              : fastPayMode === 'partial'
              ? 'partial'
              : 'paid';
          const paymentMethod =
            fastPayMode === 'partial'
              ? 'mixed'
              : fastPayMode === 'debt'
              ? 'debt'
              : fastPayMode;

          created = await apiFetch<Created>(`/api/orders/${created.order.id}/payment`, {
            method: 'POST',
            body: JSON.stringify({
              payment_status: paymentStatus,
              payment_method: paymentMethod,
              paid_amount: fastPayMode === 'partial' ? Number(partialPaid) || 0 : undefined
            })
          });
        }
        onNotify(
          'success',
          `Накладная ${created.order.order_number} проведена`,
          `${created.order.client_name} • ${formatTenge(created.order.total_amount)}`
        );
      } catch (err) {
        // Накладная уже создана: повторно НЕ отправляем, оплату доводят в кассе
        onNotify(
          'warning',
          `Накладная ${created.order.order_number} создана, оплата не прошла`,
          err instanceof Error ? `${err.message}. Примите оплату в кассе.` : 'Примите оплату в кассе.'
        );
      }

      setCart({});
      setComment('');
      setFastPayMode('cashier');
      setPartialPaid('');
      setSelectedClientId(0);
      setLastOrderData(created);
      setSubmitting(false);
      await onOrdersChanged().catch(() => {});
      if (openPrintAfter) {
        setPrintOpen(true);
      } else {
        scanInputRef.current?.focus();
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
      onOrdersChanged,
      onOfflineQueued,
      onNotify
    ]
  );

  useHotkeys(
    {
      F2: startNewInvoice,
      F4: () => {
        if (cartLines.length === 0) {
          onNotify('warning', 'Добавьте товары в накладную');
          return;
        }
        payRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        payRef.current?.querySelector<HTMLButtonElement>('[role=radio]')?.focus();
      },
      F9: () => {
        if (cartLines.length > 0) {
          submitOrder(true);
        } else if (lastOrderData) {
          setPrintOpen(true);
        } else {
          onNotify('warning', 'Нет активной или сохранённой накладной для печати');
        }
      },
      Escape: () => {
        if (printOpen) setPrintOpen(false);
        else if (scannerOpen) setScannerOpen(false);
        else if (newClientModal) setNewClientModal(false);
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
      scanInputRef.current?.focus();
    } catch (err) {
      onNotify('error', 'Не удалось создать клиента', err instanceof Error ? err.message : undefined);
    }
  };

  // На телефоне/ТСД каталог показываем только при поиске: иначе он отодвигает накладную за экран
  const showCatalogOnMobile = scanQuery.trim() !== '' || category !== 'Все';

  const payModes: { id: FastPayMode; label: string }[] = [
    { id: 'cashier', label: 'В кассу' },
    { id: 'cash', label: 'Наличные' },
    { id: 'kaspi', label: 'Kaspi' },
    { id: 'card', label: 'Карта' },
    { id: 'debt', label: 'В долг' },
    { id: 'partial', label: 'Частично' }
  ];
  const payHint =
    fastPayMode === 'cashier'
      ? 'Покупатель оплатит на кассе. Накладная сразу появится у кассира.'
      : fastPayMode === 'debt'
      ? `Вся сумма добавится к долгу покупателя${selectedClient ? ` (сейчас ${formatTenge(selectedClient.debt)})` : ''}.`
      : fastPayMode === 'partial'
      ? 'Часть оплачена сейчас, остаток уйдёт в долг покупателя.'
      : 'Оплата принята сейчас. Заказ сразу уйдёт на склад к выдаче.';
  const mainActionLabel = !online
    ? 'Сохранить на устройстве'
    : fastPayMode === 'cashier'
    ? 'Отправить в кассу'
    : fastPayMode === 'debt'
    ? 'Оформить в долг'
    : 'Принять оплату';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* ЛЕВАЯ КОЛОНКА: шаг 1 и 2 */}
      <div className="lg:col-span-7 space-y-4 min-w-0">
        {/* Готовая накладная — подтверждение, как после перевода в Kaspi */}
        {lastOrderData && cartLines.length === 0 && (
          <div className="t-panel p-4 sm:p-5 flex flex-wrap items-center gap-4">
            <span className="h-12 w-12 rounded-full bg-[#E9F7EE] flex items-center justify-center shrink-0">
              <CheckCircle2 className="h-7 w-7 text-[#248A3D]" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[17px] font-bold tracking-tight">
                Накладная {lastOrderData.order.order_number} оформлена
              </div>
              <div className="text-[14px] text-[#6E6E73] truncate">
                {lastOrderData.order.client_name} ·{' '}
                <span className="font-semibold text-[#1D1D1F] tabular-nums">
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

        {/* Шаг 1. Покупатель */}
        <section className="t-panel p-4 sm:p-5 space-y-3" aria-labelledby="step-client">
          <div className="flex items-center justify-between gap-3">
            <h2 id="step-client" className="section-title flex items-center gap-2.5">
              <span className="step-num">1</span>
              Покупатель
            </h2>
            <button type="button" onClick={() => setNewClientModal(true)} className="t-btn-secondary t-btn-sm !text-[#2F6BEA]">
              <UserPlus className="h-4 w-4" />
              Новый
            </button>
          </div>
          <select
            id="seller-client"
            aria-label="Покупатель"
            value={selectedClient?.id || 0}
            onChange={(e) => setSelectedClientId(Number(e.target.value))}
            className={`t-select w-full !font-semibold ${selectedClient ? '' : '!text-[#6E6E73]'}`}
          >
            <option value={0}>Разовый покупатель (без долга)</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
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
              {selectedClient.phone && <span className="text-[#6E6E73]">{selectedClient.phone}</span>}
            </div>
          )}
          <div className="flex items-center gap-2 pt-1">
            <label htmlFor="seller-name" className="text-[13px] text-[#6E6E73] shrink-0">
              Продавец
            </label>
            <input
              id="seller-name"
              type="text"
              value={sellerName}
              onChange={(e) => setSellerName(e.target.value)}
              placeholder="Введите ваше имя один раз"
              className={`t-input flex-1 min-w-0 !h-9 !text-[14px] ${sellerName.trim() ? '' : '!bg-[#FFF4E5]'}`}
            />
          </div>
        </section>

        {/* Шаг 2. Товары */}
        <section className="t-panel overflow-hidden" aria-labelledby="step-goods">
          <div className="p-4 sm:p-5 space-y-3">
            <h2 id="step-goods" className="section-title flex items-center gap-2.5">
              <span className="step-num">2</span>
              Товары
            </h2>
            <div className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <Barcode className="h-5 w-5 text-[#6E6E73] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                  }}
                  onKeyDown={handleScanInputKeyDown}
                  autoFocus
                  placeholder="Сканируйте или введите название"
                  className={`t-input w-full !h-12 !pl-11 !text-[16px] ${scanError ? 'scan-error' : ''}`}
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
            <div className="t-tabs">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(cat);
                    setActiveRowIdx(0);
                  }}
                  className={`t-tab ${category === cat ? 't-tab-active' : ''}`}
                >
                  {cat}
                </button>
              ))}
            </div>
            {!showCatalogOnMobile && (
              <p className="lg:hidden text-[13px] text-[#6E6E73]">
                Наведите сканер на штрихкод — товар сам добавится в накладную. Или выберите категорию.
              </p>
            )}
          </div>

          <div
            className={`border-t border-[#E5E5EA] max-h-[55vh] lg:max-h-[calc(100vh-430px)] lg:min-h-[280px] overflow-auto ${
              showCatalogOnMobile ? '' : 'hidden lg:block'
            }`}
          >
            <table className="t-table">
              <thead>
                <tr>
                  <th className="text-left">Товар</th>
                  <th className="text-right">Цена</th>
                  <th className="text-right">
                    <span className="sr-only">Добавить</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="text-center py-10 text-[14px] text-[#6E6E73]">
                      Ничего не найдено. Проверьте название или штрихкод.
                    </td>
                  </tr>
                ) : (
                  filteredProducts.map((p, idx) => {
                    const { price, source } = getEffectivePrice(p, selectedClient, clientPrices);
                    const inCart = cart[p.id] || 0;
                    const isActive = idx === activeRowIdx;
                    const lowStock = p.stock <= 10;
                    return (
                      <tr
                        key={p.id}
                        ref={(el) => {
                          rowRefs.current[p.id] = el;
                        }}
                        onClick={() => setActiveRowIdx(idx)}
                        onDoubleClick={() => addProductQty(p, 1, 'unit')}
                        className={`cursor-pointer ${isActive ? 't-row-active' : ''}`}
                      >
                        <td className="w-full max-w-0">
                          <div className="font-medium text-[#1D1D1F] truncate">{p.name}</div>
                          <div className="text-[13px] text-[#6E6E73] flex items-center gap-1.5 whitespace-nowrap">
                            {p.shelf && <span>Полка {p.shelf}</span>}
                            {p.shelf && <span aria-hidden="true">·</span>}
                            <span className={lowStock ? 'text-[#D70015] font-medium' : ''}>
                              {lowStock ? `Осталось ${p.stock}` : `В наличии ${p.stock}`}
                            </span>
                            {inCart > 0 && <span className="t-badge badge-info !py-0.5">В накладной {inCart}</span>}
                          </div>
                        </td>
                        <td className="text-right tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-[#1D1D1F]">{formatTenge(price)}</div>
                          {source === 'custom' && <div className="text-[12px] font-medium text-[#B25000]">Спеццена</div>}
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
                            <button
                              type="button"
                              aria-label={`Добавить 1: ${p.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                addProductQty(p, 1, 'unit');
                              }}
                              className="h-9 w-9 rounded-full bg-[#2F6BEA] text-white inline-flex items-center justify-center hover:bg-[#1F57CC] cursor-pointer"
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
          <div className="hidden lg:block px-5 py-2.5 border-t border-[#E5E5EA] text-[12px] text-[#6E6E73]">
            <span className="kbd-chip-light">Enter</span> добавить 1 шт · <span className="kbd-chip-light">Shift+Enter</span>{' '}
            коробку · двойной щелчок — тоже 1 шт
          </div>
        </section>
      </div>

      {/* ПРАВАЯ КОЛОНКА: накладная и шаг 3 */}
      <div className="lg:col-span-5 lg:sticky lg:top-[72px] space-y-4 min-w-0">
        <section className="t-panel" aria-labelledby="cart-title">
          <div className="px-4 sm:px-5 pt-4 sm:pt-5 pb-3 flex items-center justify-between gap-3">
            <div>
              <h2 id="cart-title" className="section-title">Накладная</h2>
              <div className="text-[13px] text-[#6E6E73] tabular-nums">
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
                    scanInputRef.current?.focus();
                  } else {
                    setConfirmClear(true);
                  }
                }}
                className={confirmClear ? 't-btn-danger t-btn-sm !bg-[#D70015] !text-white' : 't-btn-secondary t-btn-sm !text-[#D70015]'}
              >
                {confirmClear ? 'Да, очистить всё' : 'Очистить'}
              </button>
            )}
          </div>

          {cartLines.length === 0 ? (
            /* Пустая накладная объясняет весь путь */
            <ol className="mx-4 sm:mx-5 mb-5 rounded-[14px] bg-[#F5F5F7] p-4 space-y-3 text-[14px]">
              <li className="flex gap-3">
                <span className="step-num !bg-[#D1D1D6] !text-[#1D1D1F]">1</span>
                Выберите покупателя или оставьте «разовый»
              </li>
              <li className="flex gap-3">
                <span className="step-num !bg-[#D1D1D6] !text-[#1D1D1F]">2</span>
                Отсканируйте товары — каждый скан добавляет 1 шт
              </li>
              <li className="flex gap-3">
                <span className="step-num !bg-[#D1D1D6] !text-[#1D1D1F]">3</span>
                Выберите оплату и отправьте накладную
              </li>
            </ol>
          ) : (
            <ul className="border-t border-[#E5E5EA] lg:max-h-[calc(100vh-560px)] lg:min-h-[140px] lg:overflow-auto">
              {cartLines.map((line) => {
                const flash = lastAdded?.id === line.product.id ? lastAdded.n : 0;
                return (
                  <li
                    key={`${line.product.id}-${flash}`}
                    ref={(el) => {
                      cartRowRefs.current[line.product.id] = el;
                    }}
                    className={`px-4 sm:px-5 py-3 border-b border-[#E5E5EA] last:border-b-0 flex items-center gap-3 ${
                      flash ? 'line-added' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-[15px] text-[#1D1D1F] truncate">{line.product.name}</div>
                      <div className="text-[13px] text-[#6E6E73] tabular-nums whitespace-nowrap">
                        {formatTenge(line.unitPrice)} × {line.qty} ={' '}
                        <span className="font-semibold text-[#1D1D1F]">{formatTenge(line.qty * line.unitPrice)}</span>
                      </div>
                    </div>
                    {/* Степпер в стиле iOS */}
                    <div className="flex items-center rounded-full bg-[#F2F2F7] p-0.5 shrink-0">
                      <button
                        type="button"
                        aria-label="Меньше на 1"
                        onClick={() => updateCartQty(line.product.id, line.qty - 1)}
                        className="h-9 w-9 rounded-full flex items-center justify-center text-[#1D1D1F] hover:bg-white cursor-pointer"
                      >
                        <Minus className="h-4 w-4" strokeWidth={2.5} />
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        aria-label={`Количество: ${line.product.name}`}
                        min={1}
                        value={line.qty}
                        onChange={(e) => updateCartQty(line.product.id, Number(e.target.value) || 0)}
                        className="w-12 h-9 bg-transparent text-center text-[16px] font-semibold tabular-nums focus:outline-none focus:bg-white rounded-full"
                      />
                      <button
                        type="button"
                        aria-label="Больше на 1"
                        onClick={() => updateCartQty(line.product.id, line.qty + 1)}
                        className="h-9 w-9 rounded-full flex items-center justify-center text-[#1D1D1F] hover:bg-white cursor-pointer"
                      >
                        <Plus className="h-4 w-4" strokeWidth={2.5} />
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={`Удалить: ${line.product.name}`}
                      onClick={() => updateCartQty(line.product.id, 0)}
                      className="h-9 w-9 rounded-full inline-flex items-center justify-center text-[#AEAEB2] hover:text-[#D70015] hover:bg-[#FDECEE] cursor-pointer shrink-0"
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
        <section ref={payRef} className="t-panel p-4 sm:p-5 space-y-3" aria-labelledby="step-pay">
          <h2 id="step-pay" className="section-title flex items-center gap-2.5">
            <span className="step-num">3</span>
            Оплата
          </h2>
          <div className="grid grid-cols-3 gap-0.5 rounded-[12px] bg-[#E9E9EE] p-0.5" role="radiogroup" aria-label="Способ оплаты">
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
                  className={`t-tab justify-center !h-10 disabled:opacity-35 disabled:cursor-not-allowed ${
                    fastPayMode === m.id ? 't-tab-active' : ''
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
          <p className="text-[13px] text-[#6E6E73] leading-snug">
            {payHint}
            {!selectedClient && ' «В долг» — только для выбранного покупателя.'}
          </p>
          {fastPayMode === 'partial' && (
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="seller-partial" className="text-[14px] text-[#1D1D1F]">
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
                className="t-input w-36 font-semibold tabular-nums"
              />
              <span className="t-badge badge-danger tabular-nums">
                В долг {formatTenge(Math.max(0, totalAmount - (Number(partialPaid) || 0)))}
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

        {/* Итог: на телефоне прилипает над таб-баром */}
        <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] lg:static z-20 -mx-3 sm:mx-0 lg:mx-0">
          <div className="bg-white sm:rounded-[18px] border-t border-[#E5E5EA] sm:border-0 px-4 sm:px-5 py-3 sm:py-4 shadow-[0_-6px_20px_rgba(0,0,0,0.06)] lg:shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[15px] text-[#6E6E73]">Итого к оплате</span>
              <span className="text-[28px] font-bold tracking-tight tabular-nums whitespace-nowrap">
                {formatTenge(totalAmount)}
              </span>
            </div>
            <button
              type="button"
              disabled={cartLines.length === 0 || submitting}
              onClick={() => submitOrder(false)}
              className="t-btn-primary w-full !h-[52px] !text-[17px] !rounded-[14px]"
            >
              {!online && <WifiOff className="h-5 w-5" />}
              {submitting ? 'Отправляем…' : mainActionLabel}
            </button>
            <button
              type="button"
              disabled={cartLines.length === 0 || submitting}
              onClick={() => submitOrder(true)}
              className="hidden sm:flex w-full items-center justify-center gap-2 h-9 text-[15px] font-medium text-[#2F6BEA] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <Printer className="h-4 w-4" />
              {mainActionLabel} и напечатать A4
              <span className="kbd-chip-light">F9</span>
            </button>
          </div>
        </div>
      </div>

      {/* Unified Tarmaq Modal for New Client */}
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
            <select
              value={ncTier}
              onChange={(e) => setNcTier(e.target.value as PriceTier)}
              className="t-select w-full"
            >
              <option value="wholesale">Опт (стандарт)</option>
              <option value="bulk">Крупный опт (скидка)</option>
            </select>
          </div>
        </form>
      </TarmaqModal>

      <BarcodeScannerModal
        open={scannerOpen}
        title="Сканер товара"
        onDetected={(code) => {
          if (!handleBarcodeScan(code)) {
            signalScanError();
            onNotify('error', 'Штрихкод не найден', `Кода «${code}» нет в каталоге`);
          }
        }}
        onClose={() => {
          setScannerOpen(false);
          scanInputRef.current?.focus();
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
            scanInputRef.current?.focus();
          }}
          onNotify={(title, detail) => onNotify('info', title, detail)}
        />
      )}
    </div>
  );
}
