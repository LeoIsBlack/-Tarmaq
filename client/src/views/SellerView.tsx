import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { iosBack } from '../lib/iosNavigation';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import {
  Barcode,
  Camera,
  Check,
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
  Product,
  Settings
} from '../types';
import {
  ApiError,
  apiFetch,
  formatTenge,
  getEffectivePrice,
  goodsCount,
  hasPhysicalKeyboard,
  lowStockLimit,
  paymentMeta,
  productLabel,
  stockHint,
  showName
} from '../lib/api';
import { enqueueOfflineOrderIdb, lookupAllFast, searchProductsFast, type CodeMatch } from '../lib/db';
import { chooseDialog } from '../components/ConfirmDialog';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { MAX_LINE_QTY, MAX_ORDER_TOTAL, barcodeError, normalizeBarcode } from '../lib/limits';
import { haptic } from '../lib/haptics';
import { HoldButton, stepTo, useNumberPop } from '../components/HoldButton';
import { formatPhone, useAccess } from '../lib/auth';
import { RollingText } from '../components/RollingText';
import { EmptyState, MoreRow, useListPart } from '../components/ui';
import { emptyProductDraft, type ProductCardDraft } from '../lib/productDraft';
import { useHotkeys } from '../hooks/useHotkeys';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { PayIcon, payIconModeOfOrder } from '../components/PayIcon';
import { InvoiceA4Modal } from '../components/InvoiceA4Modal';
import { NewClientSheet } from '../components/NewClientSheet';
import { NewProductSheet } from '../components/NewProductSheet';
import { UnknownCodeSheet } from '../components/UnknownCodeSheet';
import { Select } from '../components/Select';

interface CartLine {
  product: Product;
  qty: number;
  unitPrice: number;
  priceSource: 'custom' | 'bulk' | 'wholesale';
}

// later — клиент заплатит потом: накладная уходит на склад «Ждёт оплаты», склад её не выдаст
type FastPayMode = 'cash' | 'kaspi' | 'card' | 'debt' | 'partial' | 'later';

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

/** Начатая накладная: остаётся, когда из «Продажи» выходят на главный экран или в другой раздел */
export interface SaleDraft {
  cart: Record<number, number>;
  order: number[];
  clientId: number;
  comment: string;
  payMode: FastPayMode | null;
  partialPaid: string;
}

interface SellerViewProps {
  isActive?: boolean;
  products: Product[];
  clients: Client[];
  clientPrices: ClientPrice[];
  settings: Settings;
  online: boolean;
  quickAddSignal?: { product: Product; nonce: number } | null;
  draft: MutableRefObject<SaleDraft | null>;
  onClientsChanged: () => Promise<void>;
  onProductsChanged: () => Promise<void>;
  onOrdersChanged: () => Promise<void>;
  onOfflineQueued: () => void;
  /** Вызывается до отправки: по offline_id приложение узнаёт свою накладную в общих уведомлениях */
  onOrderSubmitting: (offlineId: string) => void;
  onNotify: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    detail?: string,
    action?: { label: string; run: () => void }
  ) => void;
}

export function SellerView({
  isActive = true,
  products,
  clients,
  clientPrices,
  settings,
  online,
  quickAddSignal,
  draft,
  onClientsChanged,
  onProductsChanged,
  onOrdersChanged,
  onOfflineQueued,
  onOrderSubmitting,
  onNotify
}: SellerViewProps) {
  // 0 = разовый клиент. Клиента выбирают явно: иначе накладная (и долг!) уходит первому в списке.
  const [selectedClientId, setSelectedClientId] = useState<number>(() => draft.current?.clientId ?? 0);
  // Кто продаёт: вошёл под своим именем — оно уже известно. Имя спрашиваем, только если входа по паролю нет
  const [typedName, setTypedName] = useState(() => {
    try {
      return localStorage.getItem('qazopt.sellerName') || '';
    } catch {
      return '';
    }
  });
  const [scanError, setScanError] = useState(0);
  const [lastAdded, setLastAdded] = useState<{ id: number; n: number; delta: number } | null>(null);
  const [removingIds, setRemovingIds] = useState<Record<number, boolean>>({});
  const [scanQuery, setScanQuery] = useState('');
  const [category, setCategory] = useState('Все');
  const [activeRowIdx, setActiveRowIdx] = useState(0);
  // Enter из пустого поля ничего не добавляет: ТСД иногда присылает лишний Enter, а случайный товар в накладной — ошибка.
  // Строка каталога выбрана, только если её отметили стрелками/касанием или ввели запрос.
  const [rowPicked, setRowPicked] = useState(false);
  const rowActive = rowPicked || scanQuery.trim() !== '';
  const [scannerOpen, setScannerOpen] = useState(false);

  // Invoice draft
  const [cart, setCart] = useState<Record<number, number>>(() => draft.current?.cart ?? {});
  const cartRef = useRef(cart);
  cartRef.current = cart;
  const [comment, setComment] = useState(() => draft.current?.comment ?? '');
  // Способ оплаты выбирают явно: случайные «наличные» по умолчанию опаснее одного лишнего нажатия
  const [fastPayMode, setFastPayMode] = useState<FastPayMode | null>(() => draft.current?.payMode ?? null);
  const [partialPaid, setPartialPaid] = useState(() => draft.current?.partialPaid ?? '');
  const [submitting, setSubmitting] = useState(false);

  const [newClientModal, setNewClientModal] = useState(false);

  // Отсканировали товар, которого нет в каталоге: с доступом к ценам — заводим его тут же, без доступа — показываем, что это
  const acc = useAccess();
  const sellerName = acc.staff?.name || typedName;
  const [newProduct, setNewProduct] = useState<ProductCardDraft | null>(null);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);

  // Сохранённая накладная и окно печати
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
  const processedQuickNonceRef = useRef<number>(0);

  // На телефоне фокус в поле открыл бы экранную клавиатуру; сканер ТСД работает и без фокуса
  const focusScan = useCallback(() => {
    if (hasPhysicalKeyboard()) scanInputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (isActive) focusScan();
  }, [focusScan, isActive]);

  useEffect(() => {
    try {
      localStorage.setItem('qazopt.sellerName', typedName);
    } catch {
      // storage unavailable
    }
  }, [typedName]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );
  const selectedClientRef = useRef(selectedClient);
  selectedClientRef.current = selectedClient;
  const clientPricesRef = useRef(clientPrices);
  clientPricesRef.current = clientPrices;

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
  const isWide = useMediaQuery('(min-width: 64rem)');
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

  // «24*» перед штрихкодом или названием — добавить сразу 24 шт
  const qtyPrefix = useMemo(() => {
    const m = scanQuery.match(/^\s*(\d{1,5})\s*[*×]\s*(.*)$/);
    return m ? { n: Math.max(1, Number(m[1])), rest: m[2] } : null;
  }, [scanQuery]);
  const searchText = qtyPrefix ? qtyPrefix.rest : scanQuery;

  const filteredProducts = useMemo(
    () => category === 'Все' && !searchText.trim() ? products : searchProductsFast(products, searchText, category, false).items,
    [products, searchText, category]
  );

  // Каталог в тысячи товаров показываем частями: иначе на ТСД каждая буква в поиске тормозит
  const goods = useListPart(filteredProducts, `${category}|${searchText}`, 100, 24);

  useEffect(() => {
    setActiveRowIdx((prev) => {
      if (filteredProducts.length === 0) return 0;
      return Math.min(prev, filteredProducts.length - 1);
    });
  }, [filteredProducts.length]);

  useEffect(() => {
    if (!rowActive) return;
    const active = filteredProducts[activeRowIdx];
    if (active && rowRefs.current[active.id]) {
      rowRefs.current[active.id]?.scrollIntoView({ block: 'nearest' });
    }
  }, [rowActive, activeRowIdx, filteredProducts]);

  // Порядок строк = порядок добавления. Object.entries сортирует числовые ключи по возрастанию,
  // из-за чего новая позиция с меньшим id «впрыгивала» наверх и сдвигала остальные строки.
  const cartOrderRef = useRef<number[]>(draft.current?.order ?? []);
  const cartLines: CartLine[] = useMemo(() => {
    const present = new Set(Object.keys(cart).map(Number));
    const order = cartOrderRef.current.filter((id) => present.has(id));
    for (const id of present) if (!order.includes(id)) order.push(id);
    cartOrderRef.current = order;
    const lines: CartLine[] = [];
    for (const id of order) {
      const qty = cart[id];
      if (!qty || qty <= 0) continue;
      const idStr = String(id);
      const product = products.find((p) => p.id === Number(idStr));
      if (!product) continue;
      const { price, source } = getEffectivePrice(product, selectedClient, clientPrices);
      lines.push({ product, qty, unitPrice: price, priceSource: source });
    }
    return lines;
  }, [cart, products, selectedClient, clientPrices]);

  // Пока накладная отправляется, черновика нет: вернувшись в раздел, её не отправят второй раз
  const sending = useRef(false);
  /** Меняется с каждой новой накладной: «Вернуть» от прошлой уже не действует */
  const invoiceNo = useRef(0);
  const wasActiveRef = useRef(isActive);
  useEffect(() => {
    if (isActive && !wasActiveRef.current) {
      const d = draft.current;
      cartOrderRef.current = d?.order ? [...d.order] : [];
      setCart(d?.cart ? { ...d.cart } : {});
      setSelectedClientId(d?.clientId ?? 0);
      setComment(d?.comment ?? '');
      setFastPayMode(d?.payMode ?? null);
      setPartialPaid(d?.partialPaid ?? '');
    }
    wasActiveRef.current = isActive;
  }, [isActive, draft]);
  useEffect(() => {
    if (!isActive || sending.current) return;
    const started = Object.keys(cart).length > 0 || selectedClientId !== 0 || comment.trim() !== '';
    draft.current = started
      ? { cart, order: cartOrderRef.current, clientId: selectedClientId, comment, payMode: fastPayMode, partialPaid }
      : null;
  }, [isActive, cart, selectedClientId, comment, fastPayMode, partialPaid, draft]);

  const totalAmount = useMemo(
    () => cartLines.reduce((acc, line) => acc + line.qty * line.unitPrice, 0),
    [cartLines]
  );

  const totalUnits = useMemo(
    () => cartLines.reduce((acc, line) => acc + line.qty, 0),
    [cartLines]
  );

  // Сколько штук товара можно держать в накладной: не больше остатка и чтобы сумма не превысила предел
  const qtyLimitRef = useRef<(product: Product) => { limit: number; byMoney: boolean }>(() => ({ limit: 0, byMoney: false }));
  qtyLimitRef.current = (product: Product) => {
    const stockLimit = lineLimit(product);
    const price = getEffectivePrice(product, selectedClient, clientPrices).price;
    const others = cartLines.reduce(
      (acc, line) => (line.product.id === product.id ? acc : acc + line.qty * line.unitPrice),
      0
    );
    const moneyLimit = price > 0 ? Math.max(0, Math.floor((MAX_ORDER_TOTAL - others) / price)) : Infinity;
    return { limit: Math.min(stockLimit, moneyLimit), byMoney: moneyLimit < stockLimit };
  };
  const limitMessage = (product: Product, limit: number, byMoney: boolean) =>
    byMoney
      ? `Сумма накладной не больше ${formatTenge(MAX_ORDER_TOTAL)}`
      : limit <= 0
      ? 'Нет на складе'
      : `На складе только ${limit.toLocaleString('ru-RU')} ${product.unit}`;

  const addProductQty = useCallback(
    (product: Product, addQty: number, matchType?: 'box' | 'unit') => {
      const have = cartRef.current[product.id] || 0;
      const { limit, byMoney } = qtyLimitRef.current(product);
      if (have >= limit) {
        signalScanError();
        onNotify('error', limitMessage(product, limit, byMoney), product.name);
        return;
      }
      const nextQty = Math.min(limit, have + addQty);
      cartRef.current = { ...cartRef.current, [product.id]: nextQty };
      setCart((prev) => ({ ...prev, [product.id]: nextQty }));
      if (nextQty < have + addQty) {
        onNotify(
          'info',
          `Добавлено до ${nextQty.toLocaleString('ru-RU')} ${product.unit}`,
          `${product.name}. ${limitMessage(product, limit, byMoney)}`
        );
        setLastAdded((prev) => ({ id: product.id, n: (prev?.n || 0) + 1, delta: nextQty - have }));
        return;
      }
      // Успешный скан: подсвечиваем строку в накладной и показываем тактильный индикатор +N
      setLastAdded((prev) => ({ id: product.id, n: (prev?.n || 0) + 1, delta: nextQty - have }));
      if (matchType === 'box') {
        onNotify('info', `+1 кор. (${addQty} ${product.unit})`, product.name);
      }
    },
    [onNotify, signalScanError]
  );

  useEffect(() => {
    if (quickAddSignal && quickAddSignal.nonce !== processedQuickNonceRef.current) {
      processedQuickNonceRef.current = quickAddSignal.nonce;
      addProductQty(quickAddSignal.product, 1, 'unit');
    }
  }, [quickAddSignal, addProductQty]);

  useEffect(() => {
    if (lastAdded) {
      cartRowRefs.current[lastAdded.id]?.scrollIntoView({ block: 'nearest' });
    }
  }, [lastAdded]);

  const handleBarcodeScan = useCallback(
    (rawCode: string, times = 1) => {
      const code = normalizeBarcode(rawCode.trim());
      if (!code) return false;
      const matches = lookupAllFast(code);
      if (matches.length === 0) return false;
      const take = (m: CodeMatch) => {
        addProductQty(m.product, m.suggestedQty * times, m.matchType);
        focusScan();
      };
      setScanQuery('');
      setScannerOpen(false);
      if (matches.length === 1) {
        take(matches[0]);
        return true;
      }
      // Один штрихкод у оригинала и копии — продавец выбирает, что держит в руках
      void chooseDialog<CodeMatch>({
        title: 'Какой это товар?',
        message: `Штрихкод ${code} у ${goodsCount(matches.length, 'gen')}`,
        options: matches.map((m) => ({
          value: m,
          label: productLabel(m.product),
          image: m.product.photo || '',
          hint: stockHint(m.product),
          side: formatTenge(getEffectivePrice(m.product, selectedClientRef.current, clientPricesRef.current).price)
        }))
      }).then((m) => {
        if (m) take(m);
        else focusScan();
      });
      return true;
    },
    [addProductQty, focusScan]
  );

  const handleUnknownCode = (raw: string) => {
    signalScanError();
    const code = normalizeBarcode(raw);
    if (!online || barcodeError(code)) {
      onNotify('error', 'Штрихкод не найден', `Кода «${code || raw}» нет в каталоге`);
      return;
    }
    setScanQuery('');
    // Товар у продавца в руках, значит хотя бы один на складе есть
    if (acc.canPrice) setNewProduct({ ...emptyProductDraft(), barcode: code, stock: '1' });
    else setUnknownCode(code);
  };
  const scanOrAsk = (code: string) => {
    setNewProduct(null);
    setUnknownCode(null);
    if (!handleBarcodeScan(code)) handleUnknownCode(code);
  };

  useBarcodeWedge(scanOrAsk, isActive && !newClientModal && !printOpen && !newProduct && !unknownCode);

  const handleScanInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredProducts.length > 0) {
        // Первое нажатие только показывает текущую строку, дальше — шаг вниз
        if (!rowActive) setRowPicked(true);
        else setActiveRowIdx((i) => Math.min(goods.shown.length - 1, i + 1));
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
      const trimmed = searchText.trim();
      const times = qtyPrefix?.n ?? 1;
      if (trimmed && handleBarcodeScan(trimmed, times)) {
        return;
      }
      const target = rowActive ? filteredProducts[activeRowIdx] : undefined;
      if (target) {
        const qtyToAdd = (e.shiftKey ? Math.max(1, target.pack_size || 1) : 1) * times;
        addProductQty(target, qtyToAdd, e.shiftKey && target.pack_size > 1 ? 'box' : 'unit');
        if (scanQuery.trim()) setScanQuery('');
      } else if (/^\d{8,14}$/.test(normalizeBarcode(trimmed))) {
        handleUnknownCode(trimmed);
      } else if (trimmed) {
        signalScanError();
        onNotify('error', 'Товар не найден', `По запросу «${trimmed}» нет совпадений`);
      }
    }
  };

  const updateCartQty = (product: Product, qty: number) => {
    const { limit, byMoney } = qtyLimitRef.current(product);
    const have = cartRef.current[product.id] || 0;
    let target = qty;
    if (qty > limit && qty > have) {
      target = Math.max(have, limit);
      onNotify('info', limitMessage(product, limit, byMoney), product.name);
    }
    if (target <= 0) {
      if (have <= 0) return;
      haptic('remove');
      // Убрали сразу много одним касанием: ошибку можно тут же вернуть
      if (have > 1) {
        const order = cartOrderRef.current;
        const invoice = invoiceNo.current;
        onNotify('info', `Удалено ${have.toLocaleString('ru-RU')} ${product.unit}`, productLabel(product), {
          label: 'Вернуть',
          run: () => {
            if (invoice !== invoiceNo.current) return;
            cartOrderRef.current = order;
            cartRef.current = { ...cartRef.current, [product.id]: have };
            setCart((prev) => ({ ...prev, [product.id]: have }));
          }
        });
      }
      // Строка успевает плавно сложиться (200 мс, см. .cart-item-exit), и только потом уходит из состояния
      setRemovingIds((prev) => ({ ...prev, [product.id]: true }));
      window.setTimeout(() => {
        delete cartRef.current[product.id];
        setCart((prev) => {
          const next = { ...prev };
          delete next[product.id];
          return next;
        });
        setRemovingIds((prev) => {
          const next = { ...prev };
          delete next[product.id];
          return next;
        });
      }, 200);
      return;
    }
    if (target > have) {
      setLastAdded((prev) => ({ id: product.id, n: (prev?.n || 0) + 1, delta: target - have }));
    }
    cartRef.current = { ...cartRef.current, [product.id]: target };
    setCart((prev) => ({ ...prev, [product.id]: target }));
  };

  /** «+» и «−»: size — шаг удержания. Удержание «−» останавливается на 1 — убрать товар можно только отдельным нажатием */
  const stepCart = (product: Product, dir: 1 | -1, size: number, held: boolean): boolean => {
    const have = cartRef.current[product.id] || 0;
    if (dir < 0) {
      if (have <= 0 || (held && have <= 1)) return false;
      updateCartQty(product, held ? Math.max(1, stepTo(have, -1, size)) : have - 1);
      return true;
    }
    const { limit } = qtyLimitRef.current(product);
    if (have >= limit) return false;
    if (held) updateCartQty(product, Math.min(limit, stepTo(have, 1, size)));
    else addProductQty(product, 1, 'unit');
    return true;
  };

  const resetDraft = useCallback(() => {
    invoiceNo.current += 1;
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
      if (totalAmount > MAX_ORDER_TOTAL) {
        onNotify('error', `Сумма накладной не больше ${formatTenge(MAX_ORDER_TOTAL)}`, 'Уменьшите количество');
        return;
      }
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
      const kept = draft.current;
      sending.current = true;
      draft.current = null;

      const payload: OfflineOrderPayload = {
        offline_id: `OFF-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        client_id: selectedClient?.id || null,
        client_name: selectedClient?.name || 'Разовый покупатель',
        price_tier: selectedClient?.price_tier || 'wholesale',
        seller_name: sellerName.trim() || 'Менеджер',
        comment: comment.trim(),
        created_at: new Date().toISOString(),
        payment:
          fastPayMode === 'later'
            ? undefined
            : {
                payment_status:
                  fastPayMode === 'debt' ? 'debt' : fastPayMode === 'partial' ? 'partial' : 'paid',
                payment_method:
                  fastPayMode === 'partial' ? 'mixed' : fastPayMode === 'debt' ? 'debt' : fastPayMode,
                paid_amount: fastPayMode === 'partial' ? partialSum : undefined
              },
        items: cartLines.map((line) => ({
          product_id: line.product.id,
          product_name: productLabel(line.product),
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
          sending.current = false;
          draft.current = kept;
          setSubmitting(false);
          return;
        }
        // Нет связи: накладная ещё не создана, сохраняем её на устройстве
        await enqueueOfflineOrderIdb(payload);
        onOfflineQueued();
        sending.current = false;
        resetDraft();
        onNotify(
          'warning',
          'Нет связи: накладная сохранена на устройстве',
          fastPayMode === 'later'
            ? 'Накладная уйдёт на склад, когда появится сеть. Тогда и распечатайте.'
            : 'Оплата записана. Накладная уйдёт на склад, когда появится сеть.'
        );
        setSubmitting(false);
        return;
      }

      onNotify(
        'success',
        `Накладная ${created.order.order_number} отправлена на склад`,
        `${created.order.client_name}, ${formatTenge(created.order.total_amount)}${
          created.order.payment_status === 'unpaid' ? ', ждёт оплаты' : ''
        }`
      );

      sending.current = false;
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
    isActive
  );

  const payModes: { id: FastPayMode; label: string }[] = [
    { id: 'cash', label: 'Наличные' },
    { id: 'kaspi', label: 'Kaspi' },
    { id: 'card', label: 'Карта' },
    { id: 'debt', label: 'В долг' },
    { id: 'partial', label: 'Частично' },
    { id: 'later', label: 'Позже' }
  ];
  const partialSum = Number(partialPaid) || 0;
  const partialValid = partialSum > 0 && partialSum < totalAmount;
  const partialFull = partialSum > 0 && partialSum >= totalAmount;
  // Пояснение нужно только там, где есть последствия: долг
  const payHint =
    fastPayMode === 'debt'
      ? `Вся сумма добавится к долгу покупателя${selectedClient && selectedClient.debt > 0 ? ` (сейчас ${formatTenge(selectedClient.debt)})` : ''}.`
      : fastPayMode === 'partial'
      ? partialFull
        ? 'Это вся сумма. Выберите, чем заплатили.'
        : 'Остаток добавится к долгу покупателя.'
      : fastPayMode === 'later'
      ? 'Склад увидит «Ждёт оплаты» и не выдаст товар, пока оплату не примут в «Заказах».'
      : !selectedClient
      ? '«В долг» и «Частично» доступны только покупателю из списка.'
      : '';
  const mainActionLabel = cartLines.length === 0
    ? 'Добавьте товары'
    : !online
    ? 'Сохранить на устройстве'
    : !fastPayMode
    ? 'Выберите способ оплаты'
    : 'Отправить на склад';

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
    <section className="t-panel p-4 sm:p-5 space-y-3" aria-labelledby={`step-client${sfx}`}>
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
          { value: 0, label: 'Разовый покупатель', hint: 'Без долга' },
          ...clients.map((c) => ({
            value: c.id,
            label: c.name,
            hint: [formatPhone(c.phone), c.debt > 0 ? `долг ${formatTenge(c.debt)}` : ''].filter(Boolean).join(', ') || undefined,
            search: c.phone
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
          {selectedClient.phone && <span className="text-muted tabular-nums">{formatPhone(selectedClient.phone)}</span>}
        </div>
      )}
      {!acc.staff && (
        <div className={`items-center gap-2 pt-1 ${sfx && sellerNameSaved ? 'hidden' : 'flex'}`}>
          <label htmlFor={`seller-name${sfx}`} className="text-[13px] text-muted shrink-0">
            Продавец
          </label>
          <input
            id={`seller-name${sfx}`}
            type="text"
            value={typedName}
            maxLength={60}
            onChange={(e) => setTypedName(e.target.value)}
            placeholder="Ваше имя"
            className={`t-input flex-1 min-w-0 !h-9 !text-[14px] ${typedName.trim() ? '' : '!bg-warning-soft'}`}
          />
        </div>
      )}
    </section>
  );

  return (
    <div className="screen-fill lg:grid lg:grid-cols-12 gap-4 lg:items-start">
      {/* ЛЕВАЯ КОЛОНКА: шаг 1 и 2 */}
      <div className="screen-fill lg:col-span-7 space-y-4 min-w-0">
        {/* Готовая накладная — подтверждение, как после перевода в Kaspi */}
        {lastOrderData && cartLines.length === 0 && (
          <div key={lastOrderData.order.id} className="t-panel sent-panel p-4 sm:p-5 flex flex-wrap items-center gap-4">
            <span className="h-12 w-12 rounded-full bg-success-soft flex items-center justify-center shrink-0">
              {/* Галочка рисуется одним росчерком — как подтверждение перевода */}
              <svg viewBox="0 0 28 28" className="sent-check h-7 w-7 text-success" aria-hidden="true">
                <circle cx="14" cy="14" r="11.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
                <path d="M8.6 14.4l3.6 3.6 7.2-7.6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <div className="min-w-0 grow basis-[240px]">
              <div className="text-[17px] font-bold tracking-tight">
                Накладная {lastOrderData.order.order_number} на складе
              </div>
              <div className="text-[14px] text-muted flex items-center gap-1.5 min-w-0">
                <span className="mr-1.5 font-semibold text-ink tabular-nums shrink-0">
                  {formatTenge(lastOrderData.order.total_amount)}
                </span>
                <PayIcon mode={payIconModeOfOrder(lastOrderData.order)} className="h-4 w-4" />
                <span className="truncate">
                  {lastOrderData.order.payment_status === 'unpaid' ? 'Ждёт оплаты' : paymentMeta(lastOrderData.order).label}
                </span>
              </div>
            </div>
            <div className="flex gap-2 w-full sm:w-auto">
              <button type="button" onClick={() => setPrintOpen(true)} className="t-btn-secondary flex-1 sm:flex-none">
                <Printer className="h-4 w-4" />
                Напечатать
              </button>
              <button type="button" onClick={startNewInvoice} className="t-btn-primary flex-1 sm:flex-none">
                Новая продажа
              </button>
            </div>
          </div>
        )}

        {/* Шаг 1. Покупатель (на телефоне он внутри окна накладной) */}
        {isWide && renderClient('')}

        {/* Шаг 2. Товары */}
        <section
          // Телефон: поиск и категории лежат на фоне, как в остальных разделах, белая панель — только список
          className={`t-panel overflow-hidden max-sm:overflow-visible max-sm:rounded-none max-sm:bg-transparent ${
            stepState.goods === 'current' ? 'step-current-lg' : ''
          }`}
          aria-labelledby="step-goods"
        >
          <div className="on-ground max-sm:pb-3 sm:p-5 space-y-3">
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
                  placeholder="Код или товар"
                  className={`t-input w-full !h-12 !pl-10 !text-[16px] ${scanError ? 'scan-error' : ''}`}
                />
              </div>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                aria-label="Сканировать камерой"
                className="t-btn-secondary !h-12 shrink-0 !px-3.5"
              >
                <Camera className="h-5 w-5" />
                <span className="max-sm:hidden">Камера</span>
              </button>
            </div>
            <div className="t-chips max-lg:!flex-nowrap max-lg:overflow-x-auto max-lg:-mx-3 max-lg:px-3 max-lg:sm:-mx-5 max-lg:sm:px-5 max-lg:-my-1.5 max-lg:py-1.5 no-scrollbar">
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
            className="border-t border-line max-sm:border-t-0 max-sm:rounded-[14px] max-sm:bg-surface max-sm:overflow-hidden lg:max-h-[calc(100vh-430px)] lg:min-h-[280px] lg:overflow-auto"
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
                    <td colSpan={3} className="!p-0">
                      <EmptyState
                        title={products.length === 0 ? 'В каталоге пока нет товаров' : 'По вашему запросу товары не найдены'}
                        hint={
                          products.length === 0
                            ? 'Добавьте товары через «Приёмку» или раздел «Товары», чтобы оформлять продажи.'
                            : 'Проверьте название или штрихкод либо сбросьте выбранную категорию.'
                        }
                        actions={
                          (scanQuery.trim() || category !== 'Все') && products.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setScanQuery('');
                                setCategory('Все');
                                scanInputRef.current?.focus();
                              }}
                              className="t-btn-secondary"
                            >
                              Сбросить поиск
                            </button>
                          ) : undefined
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  goods.shown.map((p, idx) => {
                    const { price, source } = getEffectivePrice(p, selectedClient, clientPrices);
                    const inCart = cart[p.id] || 0;
                    const isActive = rowActive && idx === activeRowIdx;
                    const stockClass = p.stock <= 0 ? 'text-danger font-medium' : p.stock <= lowStockLimit(p) ? 'text-warning font-medium' : '';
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
                        onDoubleClick={(e) => {
                          // Два быстрых «+» — это два шага, а не ещё и двойной щелчок по строке
                          if (!(e.target as HTMLElement).closest('button, input')) addProductQty(p, 1, 'unit');
                        }}
                        className={`sale-row cursor-pointer ${isActive ? 't-row-active' : ''}`}
                      >
                        <td className="w-full max-w-0">
                          <div className="col-span-2 font-medium text-ink line-clamp-2 leading-snug" title={productLabel(p)}>
                            {showName(p.name)}
                            {p.variant && <span className="t-badge badge-neutral !py-0 ml-1.5 align-[1px]">{p.variant}</span>}
                          </div>
                          {/* Телефон: цена, полка и остаток — одной строкой, чтобы на экран помещалось больше товаров */}
                          <div className="text-[13px] text-muted flex flex-wrap items-center gap-x-2 sm:gap-x-1.5 gap-y-1 sm:mt-0.5">
                            <span className="sm:hidden text-[15px] font-semibold text-ink tabular-nums whitespace-nowrap">
                              {formatTenge(price)}
                              {source === 'custom' && <span className="ml-1 text-[12px] font-medium text-accent">спеццена</span>}
                            </span>
                            {p.shelf && <span className="t-shelf" title="Полка">{p.shelf}</span>}
                            <span className={stockClass}>
                              {p.stock <= 0
                                ? 'Нет на складе'
                                : p.stock <= 10
                                ? `Осталось ${p.stock}`
                                : <><span className="max-sm:hidden">В наличии </span>{p.stock.toLocaleString('ru-RU')}<span className="sm:hidden"> {p.unit}</span></>}
                            </span>
                            {inCart > 0 && <span className="hidden lg:inline-flex t-badge badge-info !py-0.5 whitespace-nowrap">В накладной {inCart.toLocaleString('ru-RU')}</span>}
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
                                  haptic('tap');
                                  addProductQty(p, p.pack_size, 'box');
                                }}
                                className="hidden sm:inline-flex max-lg:order-1 t-btn-secondary t-btn-sm tabular-nums whitespace-nowrap"
                              >
                                Кор. ×{p.pack_size}
                              </button>
                            )}
                            {/* Резервируем ширину двух кнопок, но создаём счётчик только для товаров в накладной. */}
                            {!isWide && (
                              <span
                                aria-hidden={inCart > 0 ? undefined : true}
                                className={`w-22 inline-flex items-center rounded-full bg-accent-soft text-accent ${inCart > 0 ? '' : 'invisible'}`}
                              >
                                {inCart > 0 && (
                                  <>
                                    <HoldButton
                                      aria-label={inCart === 1 ? `Убрать: ${p.name}` : `Меньше на 1: ${p.name}`}
                                      onStep={(size, held) => stepCart(p, -1, size, held)}
                                      className="h-11 w-11 rounded-full inline-flex items-center justify-center cursor-pointer"
                                    >
                                      {inCart === 1 ? <Trash2 className="h-4 w-4" /> : <Minus className="h-4 w-4" strokeWidth={2.5} />}
                                    </HoldButton>
                                    <span onClick={(e) => e.stopPropagation()}>
                                      <QtyInput
                                        value={inCart}
                                        label={`Количество: ${p.name}`}
                                        onCommit={(qty) => updateCartQty(p, qty)}
                                        className="w-11 h-11 bg-transparent text-center text-[16px] font-semibold tabular-nums text-accent focus:outline-none focus:bg-white rounded-full"
                                      />
                                    </span>
                                  </>
                                )}
                              </span>
                            )}
                            <HoldButton
                              aria-label={`Добавить 1: ${p.name}`}
                              onStep={(size, held) => stepCart(p, 1, size, held)}
                              disabled={inCart >= qtyLimitRef.current(p).limit}
                              title={
                                inCart >= qtyLimitRef.current(p).limit
                                  ? limitMessage(p, qtyLimitRef.current(p).limit, qtyLimitRef.current(p).byMoney)
                                  : undefined
                              }
                              className="max-lg:order-2 h-11 w-11 lg:h-9 lg:w-9 rounded-full bg-accent text-white inline-flex items-center justify-center hover:bg-accent-hover cursor-pointer shrink-0 disabled:bg-fill-2 disabled:text-faint disabled:cursor-not-allowed"
                            >
                              <Plus className="h-5 w-5" strokeWidth={2.5} />
                            </HoldButton>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
                <MoreRow rest={goods.rest} onMore={goods.more} colSpan={3} />
              </tbody>
            </table>
          </div>
          <div className="desktop-hotkey flex flex-wrap gap-x-5 gap-y-1 px-5 py-2.5 border-t border-line text-[12px] text-muted">
            <span>
              <span className="kbd-chip-light">Enter</span> добавит 1 шт
            </span>
            <span>
              <span className="kbd-chip-light">Shift+Enter</span> коробку
            </span>
            <span>
              <span className="kbd-chip-light">24*</span> перед штрихкодом добавит 24 шт
            </span>
          </div>
        </section>

        {/* Телефон: накладная свёрнута в строку над нижним меню */}
        {cartLines.length > 0 && (
          <div className="lg:hidden screen-bar">
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className="w-full h-14 rounded-[16px] bg-accent text-white pl-3 pr-3 flex items-center gap-3 shadow-[0_8px_24px_rgba(15,30,54,0.18)] cursor-pointer active:scale-[0.99] transition-transform"
            >
              <span className="h-8 min-w-8 px-2 rounded-full bg-white/20 text-[15px] font-bold tabular-nums inline-flex items-center justify-center">
                {cartLines.length}
              </span>
              <span className="text-[16px] font-semibold">Накладная</span>
              <span className="ml-auto text-[18px] font-bold tabular-nums whitespace-nowrap">
                <RollingText text={formatTenge(totalAmount)} />
              </span>
              <ChevronRight className="h-5 w-5 opacity-80" />
            </button>
          </div>
        )}
      </div>

      {/* ПРАВАЯ КОЛОНКА: накладная и шаг 3. На телефоне — окно на весь экран */}
      {(isWide || sheetOpen) && <div
        className={`lg:col-span-5 lg:sticky lg:top-[73px] lg:space-y-4 min-w-0 lg:block ${
          sheetOpen ? 'kb-fit max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:flex max-lg:flex-col max-lg:bg-[var(--bg-main)] ios-sheet' : 'max-lg:hidden'
        }`}
        role={sheetOpen ? 'dialog' : undefined}
        data-fullscreen-page={sheetOpen ? '' : undefined}
        aria-label={sheetOpen ? 'Накладная' : undefined}
      >
        <div className="lg:hidden safe-top shrink-0 bg-white border-b border-line">
          <div className="relative h-14 flex items-center px-1">
            <button
              type="button"
              onClick={() => iosBack(() => setSheetOpen(false))}
              className="h-11 pl-1 pr-3 inline-flex items-center text-[16px] text-accent cursor-pointer"
            >
              <ChevronLeft className="h-6 w-6" />
              Товары
            </button>
            <span className="absolute left-1/2 -translate-x-1/2 text-[17px] font-semibold">Накладная</span>
          </div>
        </div>
        <div className="max-lg:flex-1 max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:p-3 flex flex-col gap-3 lg:gap-4">
        {!isWide && renderClient('-m')}
        <section className="t-panel max-lg:order-2" aria-labelledby="cart-title">
          <div className="px-4 sm:px-5 pt-4 sm:pt-5 pb-3 min-h-[68px] flex items-center justify-between gap-3">
            <div>
              <h2 id="cart-title" className="section-title">Накладная</h2>
              <div className="text-[13px] text-muted tabular-nums">
                {cartLines.length === 0 ? 'Пока пусто' : `${goodsCount(cartLines.length)}, ${totalUnits.toLocaleString('ru-RU')} шт`}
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
                const isFlashing = lastAdded?.id === line.product.id;
                const flashNonce = isFlashing ? lastAdded.n : 0;
                const flashDelta = isFlashing ? lastAdded.delta : 0;
                const isRemoving = Boolean(removingIds[line.product.id]);
                return (
                  <li
                    key={line.product.id}
                    ref={(el) => {
                      cartRowRefs.current[line.product.id] = el;
                    }}
                    className={`cart-item-enter cart-line px-4 sm:px-5 py-3 border-b border-line last:border-b-0 ${
                      isRemoving ? 'cart-item-exit' : isFlashing ? 'line-added' : ''
                    }`}
                  >
                    <div className="cart-line-name flex items-center gap-1.5 min-w-0">
                      <div className="font-medium text-[15px] text-ink line-clamp-3 leading-snug" title={productLabel(line.product)}>
                        {showName(productLabel(line.product))}
                      </div>
                      {flashNonce > 0 && flashDelta > 0 && (
                        <span
                          key={flashNonce}
                          className="delta-chip shrink-0 inline-flex items-center rounded-full bg-accent text-white px-2 py-0.5 text-[11px] font-bold tabular-nums"
                        >
                          +{flashDelta}
                        </span>
                      )}
                    </div>
                    <div className="cart-line-sum min-w-0">
                      <div className="text-[13px] text-muted tabular-nums [overflow-wrap:anywhere]">
                        <span className="whitespace-nowrap">{formatTenge(line.unitPrice)} × {line.qty.toLocaleString('ru-RU')}</span>{' '}
                        <span className="whitespace-nowrap">= <span className="font-semibold text-ink">{formatTenge(line.qty * line.unitPrice)}</span></span>
                      </div>
                      {line.qty > line.product.stock && (
                        <div className="text-[12px] font-medium text-warning">
                          {line.product.stock > 0 ? `На складе только ${line.product.stock} ${line.product.unit}` : 'На складе нет. Уточните у кладовщика'}
                        </div>
                      )}
                    </div>
                    {/* Степпер в стиле iOS: нажали — один шаг, держат — счёт бежит */}
                    <div className="cart-line-qty flex items-center rounded-full bg-fill p-0.5">
                      <HoldButton
                        aria-label="Меньше на 1"
                        disabled={line.qty <= 1}
                        onStep={(size, held) => stepCart(line.product, -1, size, held)}
                        className="h-11 w-11 rounded-full flex items-center justify-center text-ink hover:bg-white cursor-pointer disabled:text-faint disabled:hover:bg-transparent disabled:cursor-not-allowed"
                      >
                        <Minus className="h-4 w-4" strokeWidth={2.5} />
                      </HoldButton>
                      <QtyInput
                        value={line.qty}
                        label={`Количество: ${line.product.name}`}
                        onCommit={(qty) => updateCartQty(line.product, qty)}
                      />
                      <HoldButton
                        aria-label="Больше на 1"
                        disabled={line.qty >= qtyLimitRef.current(line.product).limit}
                        onStep={(size, held) => stepCart(line.product, 1, size, held)}
                        className="h-11 w-11 rounded-full flex items-center justify-center text-ink hover:bg-white cursor-pointer disabled:text-faint disabled:hover:bg-transparent disabled:cursor-not-allowed"
                      >
                        <Plus className="h-4 w-4" strokeWidth={2.5} />
                      </HoldButton>
                    </div>
                    <button
                      type="button"
                      aria-label={`Удалить из накладной: ${line.product.name}`}
                      title="Убрать из накладной"
                      onClick={() => updateCartQty(line.product, 0)}
                      className="cart-line-del inline-flex h-11 w-11 -mr-1.5 lg:mr-0 rounded-full items-center justify-center text-muted hover:text-danger hover:bg-danger-soft active:text-danger active:bg-danger-soft cursor-pointer"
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
          className={`t-panel p-4 sm:p-5 space-y-3 max-lg:order-1 scroll-mt-3 ${stepState.pay === 'current' ? 'step-current-lg' : ''}`}
          aria-labelledby="step-pay"
        >
          <h2 id="step-pay" className="section-title flex items-center gap-2.5">
            <StepNum n={3} state={stepState.pay} />
            Оплата
            {stepState.pay === 'current' && fastPayMode === 'partial' && !partialFull && <span className="step-hint">Введите сумму</span>}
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
                  className={`t-tab pay-tile justify-center disabled:opacity-35 disabled:cursor-not-allowed col-span-2 ${
                    fastPayMode === m.id ? 't-tab-active' : ''
                  }`}
                >
                  <PayIcon mode={m.id} className="h-5 w-5 shrink-0" />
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
              {!partialFull && (
                <span className="t-badge badge-danger tabular-nums">В долг {formatTenge(totalAmount - partialSum)}</span>
              )}
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="seller-comment" className="t-label !mb-1">
              Комментарий к накладной <span className="font-normal text-faint">(необязательно)</span>
            </label>
            <input
              id="seller-comment"
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Отгрузить через задние ворота"
              className="t-input w-full"
            />
          </div>
        </section>

        </div>

        {/* Итог: на телефоне — низ окна накладной */}
        <div className="shrink-0">
          <div className="bg-white lg:rounded-[14px] border-t border-line lg:border px-4 lg:px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] lg:py-4 shadow-[0_-6px_20px_rgba(0,0,0,0.06)] lg:shadow-none space-y-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[15px] text-muted whitespace-nowrap shrink-0">Итого к оплате</span>
              <span
                className={`min-w-0 text-right font-bold tracking-tight tabular-nums [overflow-wrap:anywhere] ${
                  formatTenge(totalAmount).length > 14 ? 'text-[22px]' : formatTenge(totalAmount).length > 10 ? 'text-[28px] max-[340px]:text-[22px]' : 'text-[28px]'
                }`}
              >
                <RollingText text={formatTenge(totalAmount)} />
              </span>
            </div>
            <button
              type="button"
              disabled={cartLines.length === 0 || submitting}
              onClick={() => submitOrder(false)}
              className={`${cartLines.length === 0 ? 't-btn-secondary' : fastPayMode || !online ? 't-btn-primary' : 't-btn-secondary !text-accent'} w-full !h-[52px] !text-[17px] !rounded-[14px] ${readyToSubmit ? 'btn-ready' : ''}`}
            >
              {!online && <WifiOff className="h-5 w-5" />}
              {submitting ? 'Отправляем…' : mainActionLabel}
            </button>
            <button
              type="button"
              disabled={cartLines.length === 0 || submitting || !payDone}
              onClick={() => submitOrder(true)}
              className={`${online ? 'flex' : 'hidden'} w-full items-center justify-center gap-2 h-9 text-[15px] font-medium text-accent disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed`}
            >
              <Printer className="h-4 w-4" />
              Отправить и напечатать
            </button>
          </div>
        </div>
      </div>}

      <NewClientSheet
        open={newClientModal}
        onClose={() => {
          setNewClientModal(false);
          focusScan();
        }}
        onRefresh={onClientsChanged}
        onCreated={(c) => setSelectedClientId(c.id)}
        onNotify={onNotify}
      />

      <NewProductSheet
        start={newProduct}
        products={products}
        categoryNames={categories.slice(1)}
        submitLabel="Создать и добавить"
        onClose={() => {
          setNewProduct(null);
          focusScan();
        }}
        onSaved={onProductsChanged}
        onCreated={(p) => {
          if (p.stock > 0) addProductQty(p, 1, 'unit');
          else onNotify('info', 'В накладную не добавлен: на складе 0', 'Укажите остаток в карточке товара');
        }}
        onNextScan={scanOrAsk}
        onNotify={onNotify}
      />

      <UnknownCodeSheet
        code={unknownCode}
        onClose={() => {
          setUnknownCode(null);
          focusScan();
        }}
        onNextScan={scanOrAsk}
      />

      <BarcodeScannerModal
        open={scannerOpen}
        title="Сканер товара"
        onDetected={(code) => {
          setScannerOpen(false);
          scanOrAsk(code);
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
  return <span className={`step-num max-lg:!hidden ${state === 'todo' ? 'step-num-todo' : ''}`}>{n}</span>;
}

/**
 * Количество в накладной. Пока продавец печатает, значение живёт в черновике:
 * пустое поле не удаляет товар, а возвращает прежнее число. Удаляет только корзина.
 */
/** Сколько штук можно положить в накладную: не больше остатка и не больше лимита строки */
function lineLimit(product: Product): number {
  return Math.min(MAX_LINE_QTY, Math.max(0, Math.floor(product.stock || 0)));
}

function QtyInput({
  value,
  label,
  onCommit,
  className = 'w-14 h-9 bg-transparent text-center text-[16px] font-semibold tabular-nums focus:outline-none focus:bg-white rounded-full'
}: {
  value: number;
  label: string;
  onCommit: (qty: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useNumberPop(ref, value);
  const commit = () => {
    if (draft === null) return;
    const qty = Math.floor(Number(draft));
    // Вписали 0 — товар убирают из накладной; пустое поле ничего не меняет
    if (draft.trim() !== '' && Number.isFinite(qty) && qty >= 0 && qty !== value) onCommit(Math.min(qty, MAX_LINE_QTY));
    setDraft(null);
  };
  return (
    <input
      ref={ref}
      type="number"
      inputMode="numeric"
      aria-label={label}
      min={0}
      max={MAX_LINE_QTY}
      data-clamp
      value={draft ?? value}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          // сохранит onBlur — иначе значение применялось дважды
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setDraft(null);
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={className}
    />
  );
}
