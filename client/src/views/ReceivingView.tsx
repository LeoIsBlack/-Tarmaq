import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import {
  ArrowLeft,
  Barcode,
  BookOpen,
  Building2,
  Camera,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  History,
  Loader2,
  Minus,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  ScanLine,
  Search,
  Send,
  Sparkles,
  Tag,
  Trash2,
  Truck,
  Wallet
} from 'lucide-react';
import type { Product, Receipt, ReceiptDetails, ReceiptItem, Supplier, SupplierTransaction } from '../types';
import {
  ApiError,
  apiFetch,
  formatDateTime,
  formatTenge,
  formatWhen,
  hasPhysicalKeyboard,
  markupPercent,
  paymentMethodLabel,
  productLabel
} from '../lib/api';
import { MAX_PACK, MAX_PRICE, cleanBarcodeInput, cleanPhoneInput, normalizeBarcode, phoneError } from '../lib/limits';
import { KpiCard, TarmaqModal } from '../components/ui';
import { Select } from '../components/Select';
import { ScanButton } from '../components/ScanButton';
import { confirmDialog } from '../components/ConfirmDialog';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { BarcodePickerModal, type BarcodeCandidate } from '../components/BarcodePickerModal';
import { Banner } from '../components/ui21st/Banner';
import { PayIcon, payIconModeOfMethod } from '../components/PayIcon';
import { ExpiryInput } from '../components/ExpiryInput';
import { UnitPicker } from '../components/UnitPicker';
import { CreatableSelect } from '../components/CreatableSelect';
import { VariantPicker } from '../components/VariantPicker';
import { ProductCardModal, productToDraft, type ProductCardDraft } from '../components/ProductCardModal';
import { compressImageFile } from '../lib/photo';
import { suggestUnit, unitsSummary } from '../lib/units';
import { CatalogPickerModal } from '../components/CatalogPickerModal';
import { findSimilarProducts, type BarcodeLookup } from '../lib/productMatch';
import { getStaffToken, useAccess } from '../lib/auth';

interface ReceivingViewProps {
  receipts: Receipt[];
  suppliers: Supplier[];
  products: Product[];
  onRefreshAll: () => Promise<void>;
  onPrintLabels: (items: { productId: number; qty: number }[]) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

/** Опт «красивой» суммой: от 100 ₸ — до десятков */
function roundPrice(x: number): number {
  if (!Number.isFinite(x) || x <= 0) return 0;
  return x >= 100 ? Math.round(x / 10) * 10 : Math.round(x);
}

type TopTab = 'receipts' | 'suppliers';
type ReceiptFilter = 'all' | 'open' | 'review' | 'posted';
type PayMode = 'debt' | 'full' | 'partial';

const STATUS_META: Record<Receipt['status'], { label: string; badge: string }> = {
  open: { label: 'На складе', badge: 'badge-info' },
  review: { label: 'Ждёт офис', badge: 'badge-warning' },
  posted: { label: 'Проведена', badge: 'badge-success' },
  cancelled: { label: 'Отменена', badge: 'badge-neutral' }
};

const SUPPLIER_TX_LABELS: Record<SupplierTransaction['type'], string> = {
  receipt: 'Приёмка товара',
  payment: 'Оплата поставщику',
  adjustment: 'Начальный долг'
};

const PAY_METHODS: { id: 'cash' | 'kaspi' | 'card' | 'transfer'; label: string }[] = [
  { id: 'cash', label: 'Наличные' },
  { id: 'kaspi', label: 'Kaspi' },
  { id: 'card', label: 'Карта' },
  { id: 'transfer', label: 'Перевод' }
];

const STAFF_KEY = 'tarmaq.receivingStaff';
const loadStaff = () => {
  try {
    return localStorage.getItem(STAFF_KEY) || '';
  } catch {
    return '';
  }
};
const saveStaff = (v: string) => {
  try {
    localStorage.setItem(STAFF_KEY, v);
  } catch {
    /* ignore */
  }
};

/** Инлайн-поле числа: можно спокойно стереть и набрать заново, сохраняется по blur/Enter */
function InlineNumInput({
  value,
  placeholder,
  disabled,
  ariaLabel,
  className = '',
  onCommit
}: {
  value: number | null;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel: string;
  className?: string;
  onCommit: (next: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const display = draft !== null ? draft : value !== null && value > 0 ? String(value) : '';

  const commit = () => {
    if (draft === null) return;
    const trimmed = draft.trim();
    if (trimmed === '') {
      setDraft(null);
      if (value !== null && value !== 0) onCommit(null);
      return;
    }
    const n = Number(trimmed);
    setDraft(null);
    if (Number.isFinite(n) && n >= 0 && n !== value) {
      onCommit(n);
    }
  };

  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      max={MAX_PRICE}
      disabled={disabled}
      value={display}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(null);
      }}
      className={`t-input !h-9 !px-2 text-right tabular-nums text-[13px] ${className}`}
    />
  );
}

export function ReceivingView({
  receipts,
  suppliers,
  products,
  onRefreshAll,
  onPrintLabels,
  onNotify
}: ReceivingViewProps) {
  const [topTab, setTopTab] = useState<TopTab>('receipts');
  const [receiptFilter, setReceiptFilter] = useState<ReceiptFilter>('all');
  const [search, setSearch] = useState('');
  const [onlyDebtSuppliers, setOnlyDebtSuppliers] = useState(false);

  // Открытая приёмка
  const [active, setActive] = useState<ReceiptDetails | null>(null);
  const [loadingActive, setLoadingActive] = useState(false);
  const [scanInput, setScanInput] = useState('');
  // Подсказки под полем скана: открыты ли и какая строка выбрана стрелками
  const [hitsOpen, setHitsOpen] = useState(false);
  const [hitIndex, setHitIndex] = useState(-1);
  const [lastScanId, setLastScanId] = useState<number | null>(null);
  const acc = useAccess();
  // Склад не видит закуп и не проводит: цены проверяет и проводит офис
  const costs = acc.seesCosts;
  const [staffName, setStaffName] = useState(() => acc.staff?.name || loadStaff());
  const scanRef = useRef<HTMLInputElement | null>(null);

  // Модалка создания / правки шапки приёмки
  const [receiptFormOpen, setReceiptFormOpen] = useState(false);
  const [rfEditId, setRfEditId] = useState<number | null>(null);
  const [rfSupplierId, setRfSupplierId] = useState('');
  const [rfDoc, setRfDoc] = useState('');
  const [rfComment, setRfComment] = useState('');
  const [savingReceiptForm, setSavingReceiptForm] = useState(false);

  // Модалка «Новый товар в приёмку»
  const [newItemOpen, setNewItemOpen] = useState(false);
  const [niName, setNiName] = useState('');
  const [niVariant, setNiVariant] = useState('');
  const [niBrand, setNiBrand] = useState('');
  const [niBarcode, setNiBarcode] = useState('');
  const [niBoxBarcode, setNiBoxBarcode] = useState('');
  const [niPack, setNiPack] = useState('1');
  const [niUnit, setNiUnit] = useState('шт');
  // Пока человек сам не выбрал единицу, её подставляем по явным словам в названии («развес», «метраж»)
  const [niUnitTouched, setNiUnitTouched] = useState(false);
  // null — добавляем новый товар; число — правим уже добавленную строку нового товара
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  // Карточка товара из каталога, открытая прямо из приёмки
  const [catalogDraft, setCatalogDraft] = useState<ProductCardDraft | null>(null);
  // Фото в окне нового товара: выбранное (ещё не загружено) и уже сохранённое у строки
  const [niPhotoPending, setNiPhotoPending] = useState<string | null>(null);
  const [niPhotoExisting, setNiPhotoExisting] = useState('');
  const niPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [niCategory, setNiCategory] = useState('');
  const [niShelf, setNiShelf] = useState('');
  const [niQty, setNiQty] = useState('1');
  const [niCost, setNiCost] = useState('');
  const [savingNewItem, setSavingNewItem] = useState(false);
  // Автоподсказки в окне нового товара: поиск по штрихкоду, что подставлено само, свой штрихкод
  const [niLookup, setNiLookup] = useState<{
    code: string;
    status: 'loading' | 'found' | 'none' | 'offline';
    data?: BarcodeLookup;
  } | null>(null);
  const [niAuto, setNiAuto] = useState<Set<string>>(() => new Set());
  const [niBarcodeGenerated, setNiBarcodeGenerated] = useState(false);
  const [generatingBarcode, setGeneratingBarcode] = useState(false);
  const [niDupDismissed, setNiDupDismissed] = useState(false);
  const [niPhotoLoading, setNiPhotoLoading] = useState(false);
  // Каждое открытие окна — новая «сессия»: поздний ответ от прошлого товара не попадёт в новый
  const niSession = useRef(0);
  const niLatest = useRef({ name: '', brand: '', variant: '', category: '', shelf: '', pack: '1', photo: false, unitTouched: false });
  niLatest.current = {
    name: niName,
    brand: niBrand,
    variant: niVariant,
    category: niCategory,
    shelf: niShelf,
    pack: niPack,
    photo: Boolean(niPhotoPending || niPhotoExisting),
    unitTouched: niUnitTouched
  };
  const unmarkAuto = (field: string) =>
    setNiAuto((prev) => {
      if (!prev.has(field)) return prev;
      const next = new Set(prev);
      next.delete(field);
      return next;
    });
  const autoTag = (field: string) =>
    niAuto.has(field) ? (
      <span className="ml-1.5 text-[11px] font-semibold text-accent" title="Подставлено само — проверьте">
        · подставлено
      </span>
    ) : null;
  // Окно «Из каталога»
  const [pickerOpen, setPickerOpen] = useState(false);

  const niUnitSuggestion = useMemo(() => suggestUnit(niName, niCategory, products), [niName, niCategory, products]);
  const categoryOptions = useMemo(
    () =>
      Array.from(new Set(products.map((p) => (p.category || '').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'ru')
      ),
    [products]
  );
  useEffect(() => {
    if (niUnitTouched) return;
    setNiUnit(niUnitSuggestion?.strong ? niUnitSuggestion.unit : 'шт');
  }, [niUnitSuggestion, niUnitTouched]);

  // Живость списка: какая строка только что пополнилась и на сколько, какие строки уходят
  const [scanFlash, setScanFlash] = useState<{ id: number; n: number; delta: number } | null>(null);
  const [removingItemIds, setRemovingItemIds] = useState<Set<number>>(() => new Set());
  const itemRowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});
  const itemCardRefs = useRef<Record<number, HTMLLIElement | null>>({});
  // Карточки на телефоне/ТСД: какая раскрыта (цены, партия) и кнопки ± без задержки сети
  const [expandedItemId, setExpandedItemId] = useState<number | null>(null);
  const [pendingQty, setPendingQty] = useState<Record<number, number>>({});
  const pendingQtyRef = useRef<Record<number, number>>({});
  const qtyTimers = useRef<Record<number, number>>({});
  const seenItemIds = useRef<Set<number> | null>(null);
  const flashRow = useCallback((id: number, delta: number) => {
    setLastScanId(id);
    setScanFlash((prev) => ({ id, n: (prev?.n || 0) + 1, delta }));
    try {
      navigator.vibrate?.(25);
    } catch {
      /* нет вибро */
    }
  }, []);

  // Модалка выбора при совпадении штрихкода (оригинал / копия)
  const [ambiguous, setAmbiguous] = useState<{ code: string; times: number; candidates: BarcodeCandidate[] } | null>(
    null
  );

  // Модалка проведения приёмки (оплата поставщику)
  const [postOpen, setPostOpen] = useState(false);
  const [postPayMode, setPostPayMode] = useState<PayMode>('debt');
  const [postPaidAmount, setPostPaidAmount] = useState('');
  const [postPayMethod, setPostPayMethod] = useState<'cash' | 'kaspi' | 'card' | 'transfer'>('cash');
  const [posting, setPosting] = useState(false);

  // Поставщики: создание/правка, оплата долга, история
  const [supFormOpen, setSupFormOpen] = useState(false);
  const [sfId, setSfId] = useState<number | null>(null);
  const [sfName, setSfName] = useState('');
  const [sfBin, setSfBin] = useState('');
  const [sfPhone, setSfPhone] = useState('');
  const [sfCity, setSfCity] = useState('');
  const [sfNotes, setSfNotes] = useState('');
  const [sfDebt, setSfDebt] = useState('');
  const [savingSup, setSavingSup] = useState(false);

  const [paySup, setPaySup] = useState<Supplier | null>(null);
  const [paySupAmount, setPaySupAmount] = useState('');
  const [paySupMethod, setPaySupMethod] = useState<'cash' | 'kaspi' | 'card' | 'transfer'>('cash');
  const [paySupNote, setPaySupNote] = useState('');
  const [savingPaySup, setSavingPaySup] = useState(false);

  const [ledgerSup, setLedgerSup] = useState<{
    supplier: Supplier;
    transactions: SupplierTransaction[];
    receipts: Partial<Receipt>[];
  } | null>(null);

  const openReceipt = useCallback(
    async (id: number) => {
      setLoadingActive(true);
      try {
        const data = await apiFetch<ReceiptDetails>(`/api/receipts/${id}`);
        setActive(data);
        setLastScanId(null);
      } catch (err) {
        onNotify('error', 'Не удалось открыть приёмку', err instanceof Error ? err.message : undefined);
      } finally {
        setLoadingActive(false);
      }
    },
    [onNotify]
  );

  // Живое обновление открытой приёмки при SSE-обновлении списка
  const activeId = active?.receipt.id;
  const liveReceipt = activeId ? receipts.find((r) => r.id === activeId) : undefined;
  const liveSig = liveReceipt
    ? `${liveReceipt.status}:${liveReceipt.items_count}:${liveReceipt.total_qty}:${liveReceipt.total_cost}:${liveReceipt.supplier_id}`
    : '';
  useEffect(() => {
    if (!activeId || !liveSig) return;
    let cancelled = false;
    apiFetch<ReceiptDetails>(`/api/receipts/${activeId}`)
      .then((fresh) => {
        if (!cancelled) setActive(fresh);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeId, liveSig]);

  const kpis = useMemo(() => {
    const openCnt = receipts.filter((r) => r.status === 'open').length;
    const reviewCnt = receipts.filter((r) => r.status === 'review').length;
    const posted = receipts.filter((r) => r.status === 'posted');
    const postedSum = posted.reduce((s, r) => s + (r.total_cost || 0), 0);
    const supplierDebt = suppliers.reduce((s, x) => s + (x.debt || 0), 0);
    const debtors = suppliers.filter((x) => (x.debt || 0) > 0).length;
    return { openCnt, reviewCnt, postedCnt: posted.length, postedSum, supplierDebt, debtors };
  }, [receipts, suppliers]);

  const filteredReceipts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return receipts.filter((r) => {
      if (receiptFilter !== 'all' && r.status !== receiptFilter) return false;
      if (!q) return true;
      return (
        r.receipt_number.toLowerCase().includes(q) ||
        r.supplier_name.toLowerCase().includes(q) ||
        r.supplier_doc.toLowerCase().includes(q) ||
        r.comment.toLowerCase().includes(q)
      );
    });
  }, [receipts, receiptFilter, search]);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (onlyDebtSuppliers && (s.debt || 0) <= 0) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.city.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.bin.includes(q)
      );
    });
  }, [suppliers, onlyDebtSuppliers, search]);

  // Штрихкод (или «5*штрихкод») — это скан, а не поиск по названию
  const isCodeQuery = /^\d{8,}$/.test(normalizeBarcode(scanInput.trim())) || /^\d+\s*[*×]\s*\d{8,}$/.test(scanInput.trim());
  const quickCatalogHits = useMemo(() => {
    const q = scanInput.trim().toLowerCase();
    if (!q || /^\d{8,}$/.test(q)) return [];
    // Каждое слово может стоять где угодно: «сок яблоко» найдёт «Сок Gracio Яблоко 1 л»
    const tokens = q.split(/\s+/).filter(Boolean);
    return products
      .filter((p) => {
        const hay = [p.name, p.brand, p.variant, p.sku, p.barcode].filter(Boolean).join(' ').toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 6);
  }, [products, scanInput]);

  // ---------- Работа со строками приёмки ----------
  const resetNiHelpers = () => {
    niSession.current += 1;
    setNiLookup(null);
    setNiAuto(new Set());
    setNiBarcodeGenerated(false);
    setNiDupDismissed(false);
    setNiPhotoLoading(false);
  };

  const openNewProductModal = (prefillCode = '', prefillName = '') => {
    resetNiHelpers();
    setNiName(prefillName);
    setNiVariant('');
    setNiBrand('');
    setNiBarcode(prefillCode);
    setNiBoxBarcode('');
    setNiPack('1');
    setNiUnit('шт');
    setNiUnitTouched(false);
    setNiCategory('');
    setNiShelf('');
    setNiQty('1');
    setNiCost('');
    setNiPhotoPending(null);
    setNiPhotoExisting('');
    setEditingItemId(null);
    setNewItemOpen(true);
  };

  // Новый товар уже в приёмке: то же окно, но с его данными — можно поправить до проведения
  const openEditNewItem = (it: ReceiptItem) => {
    resetNiHelpers();
    setNiName(it.product_name);
    setNiVariant(it.variant || '');
    setNiBrand(it.brand || '');
    setNiBarcode(it.barcode || '');
    setNiBoxBarcode(it.box_barcode || '');
    setNiPack(String(it.pack_size || 1));
    setNiUnit(it.unit || 'шт');
    setNiUnitTouched(true);
    setNiCategory(it.category || '');
    setNiShelf(it.shelf || '');
    setNiQty(String(it.qty || 1));
    setNiCost(it.cost_price ? String(it.cost_price) : '');
    setNiPhotoPending(null);
    setNiPhotoExisting(it.photo || '');
    setEditingItemId(it.id);
    setNewItemOpen(true);
  };

  /** Фото по адресу (наша база или открытая база через сервер) → сжатое, как будто выбрали файл */
  const loadPhotoFromUrl = async (url: string, session: number) => {
    setNiPhotoLoading(true);
    try {
      const token = getStaffToken();
      const res = await fetch(url, token ? { headers: { 'X-Tarmaq-Token': token } } : undefined);
      if (!res.ok) return;
      const blob = await res.blob();
      const data = await compressImageFile(new File([blob], 'photo.jpg', { type: blob.type || 'image/jpeg' }));
      if (niSession.current !== session || niLatest.current.photo) return;
      setNiPhotoPending(data);
      setNiAuto((prev) => new Set(prev).add('photo'));
    } catch {
      /* без фото — не страшно */
    } finally {
      if (niSession.current === session) setNiPhotoLoading(false);
    }
  };

  /** Подставить найденное в пустые поля. force — по кнопке «Подставить»: заменить и то, что уже введено */
  const applyLookup = (d: BarcodeLookup, force = false) => {
    const cur = niLatest.current;
    const marked: string[] = [];
    const put = (field: string, value: string | undefined, current: string, set: (v: string) => void) => {
      const v = (value || '').trim();
      if (!v || (!force && current.trim()) || v === current.trim()) return;
      set(v);
      marked.push(field);
    };
    put('name', d.name, cur.name, setNiName);
    put('brand', d.brand, cur.brand, setNiBrand);
    // Свои данные из другой приёмки — им можно верить больше: вариант, категория, полка, коробка, единица
    if (d.source === 'receipt') {
      put('variant', d.variant, cur.variant, setNiVariant);
      put('category', d.category, cur.category, setNiCategory);
      put('shelf', d.shelf, cur.shelf, setNiShelf);
      if (d.pack_size && d.pack_size > 1 && (force || cur.pack === '1' || !cur.pack)) {
        setNiPack(String(d.pack_size));
        marked.push('pack');
      }
      if (d.unit && (force || !cur.unitTouched)) {
        setNiUnit(d.unit);
        setNiUnitTouched(true);
      }
    }
    if (marked.length) setNiAuto((prev) => new Set([...prev, ...marked]));
    const photoUrl = d.source === 'receipt' ? d.photo : d.image;
    if (photoUrl && (force || !cur.photo)) {
      if (force) setNiPhotoPending(null);
      void loadPhotoFromUrl(photoUrl, niSession.current);
    }
  };

  // Незнакомый штрихкод в окне нового товара — сами ищем название, бренд и фото
  const niCode = normalizeBarcode(niBarcode);
  const niCodeLookupable = newItemOpen && editingItemId === null && !niBarcodeGenerated && /^\d{8,14}$/.test(niCode);
  useEffect(() => {
    if (!niCodeLookupable) return;
    const session = niSession.current;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      setNiLookup({ code: niCode, status: 'loading' });
      try {
        const d = await apiFetch<BarcodeLookup>(`/api/barcode-lookup/${niCode}`);
        if (cancelled || niSession.current !== session) return;
        setNiLookup({ code: niCode, status: d.found ? 'found' : d.offline ? 'offline' : 'none', data: d });
        if (d.found) applyLookup(d);
      } catch {
        if (!cancelled && niSession.current === session) setNiLookup({ code: niCode, status: 'offline' });
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // applyLookup читает свежие значения через niLatest — зависеть от него не нужно
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [niCodeLookupable, niCode]);

  /** Штрихкод сменили — то, что подставилось от старого кода и не правилось руками, убираем */
  const clearAutoFilled = () => {
    // Фото или ответ от старого кода, который ещё в пути, сюда уже не попадёт
    niSession.current += 1;
    setNiPhotoLoading(false);
    if (niAuto.size === 0) return;
    if (niAuto.has('name')) setNiName('');
    if (niAuto.has('brand')) setNiBrand('');
    if (niAuto.has('variant')) setNiVariant('');
    if (niAuto.has('category')) setNiCategory('');
    if (niAuto.has('shelf')) setNiShelf('');
    if (niAuto.has('pack')) setNiPack('1');
    if (niAuto.has('photo')) setNiPhotoPending(null);
    setNiAuto(new Set());
  };

  const generateNiBarcode = async () => {
    if (generatingBarcode) return;
    setGeneratingBarcode(true);
    try {
      const { barcode } = await apiFetch<{ barcode: string }>('/api/products/generate-barcode', { method: 'POST' });
      setNiBarcodeGenerated(true);
      setNiBarcode(barcode);
      if (niLookup) clearAutoFilled();
      setNiLookup(null);
    } catch (err) {
      onNotify('error', 'Не удалось создать штрихкод', err instanceof Error ? err.message : undefined);
    } finally {
      setGeneratingBarcode(false);
    }
  };

  // Дубли: похожее название в каталоге или штрихкод, который уже есть у товара
  const niSimilar = useMemo(
    () => (newItemOpen && editingItemId === null ? findSimilarProducts(niName, products) : []),
    [newItemOpen, editingItemId, niName, products]
  );
  const niCodeOwner = useMemo(() => {
    if (!newItemOpen || !/^\d{8,14}$/.test(niCode)) return null;
    return (
      products.find(
        (p) => p.barcode === niCode || p.box_barcode === niCode || (p.extra_barcodes || []).some((e) => e.code === niCode)
      ) || null
    );
  }, [newItemOpen, niCode, products]);

  // Нашли «тот же» товар по названию, а штрихкод у него другой (новая упаковка) — предложим запомнить код
  const bindCode = editingItemId === null && !niCodeOwner && !niBarcodeGenerated && /^\d{8,14}$/.test(niCode);
  const addAsExisting = async (p: Product) => {
    const qty = Math.max(1, Math.floor(Number(niQty) || 1));
    if (bindCode) {
      try {
        await apiFetch(`/api/products/${p.id}/barcodes`, { method: 'POST', body: JSON.stringify({ code: niCode, qty: 1 }) });
        onNotify('info', `Штрихкод ${niCode} привязан`, `Теперь скан сразу добавит «${productLabel(p)}»`);
        void onRefreshAll();
      } catch (err) {
        onNotify('warning', 'Штрихкод не привязался', err instanceof Error ? err.message : undefined);
      }
    }
    await addExistingProduct(p, qty);
    setNewItemOpen(false);
  };

  const reloadActive = async () => {
    if (!active) return;
    try {
      setActive(await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}`));
    } catch {
      /* обновится по живому каналу */
    }
  };

  // Фото прямо из строки приёмки: новый товар — к строке, товар из каталога — в его карточку
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const photoTargetRef = useRef<ReceiptItem | null>(null);
  const [uploadingPhotoId, setUploadingPhotoId] = useState<number | null>(null);
  const pickPhotoFor = (it: ReceiptItem) => {
    photoTargetRef.current = it;
    photoInputRef.current?.click();
  };
  const handlePhotoPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const it = photoTargetRef.current;
    if (!file || !it || !active) return;
    setUploadingPhotoId(it.id);
    try {
      const data = await compressImageFile(file);
      if (it.product_id) {
        await apiFetch(`/api/products/${it.product_id}/photo`, { method: 'POST', body: JSON.stringify({ data }) });
        await reloadActive();
        void onRefreshAll();
      } else {
        setActive(
          await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/items/${it.id}/photo`, {
            method: 'POST',
            body: JSON.stringify({ data })
          })
        );
      }
      onNotify('success', 'Фото добавлено', it.product_name);
    } catch (err) {
      onNotify('error', 'Фото не загрузилось', err instanceof Error ? err.message : undefined);
    } finally {
      setUploadingPhotoId(null);
    }
  };

  const scanToReceipt = useCallback(
    async (raw: string, productId?: number, forcedTimes?: number) => {
      if (!active || (active.receipt.status !== 'open' && active.receipt.status !== 'review')) return;
      let text = raw.trim();
      let times = forcedTimes ?? 1;
      if (!forcedTimes) {
        const m = text.match(/^\s*(\d{1,5})\s*[*×]\s*(.+)$/);
        if (m) {
          times = Math.max(1, Number(m[1]) || 1);
          text = m[2].trim();
        }
      }
      const code = normalizeBarcode(text);
      if (!code) return;
      await flushPendingQty();
      try {
        const res = await apiFetch<ReceiptDetails & { scanned_item_id: number; scanned_units: number }>(
          `/api/receipts/${active.receipt.id}/scan`,
          {
            method: 'POST',
            body: JSON.stringify({ code, times, ...(productId ? { product_id: productId } : {}) })
          }
        );
        setActive(res);
        flashRow(res.scanned_item_id, res.scanned_units);
        setScanInput('');
        const item = res.items.find((x) => x.id === res.scanned_item_id);
        if (item) {
          onNotify('success', `+${res.scanned_units} ${item.unit}`, `${item.product_name} (всего ${item.qty})`);
        }
      } catch (err) {
        try {
          navigator.vibrate?.([60, 40, 60]);
        } catch {
          /* нет вибро */
        }
        if (err instanceof ApiError && err.code === 'AMBIGUOUS') {
          const payload = err.payload as {
            candidates?: {
              product_id: number;
              name: string;
              variant?: string;
              brand?: string;
              photo?: string;
              qty?: number;
              stock?: number;
              unit?: string;
            }[];
          };
          const list: BarcodeCandidate[] = (payload?.candidates || []).map((c) => ({
            id: c.product_id,
            name: c.name,
            variant: c.variant,
            brand: c.brand,
            photo: c.photo,
            stock: c.stock,
            unit: c.unit,
            suggestedQty: c.qty
          }));
          setAmbiguous({ code, times, candidates: list });
          return;
        }
        if (err instanceof ApiError && err.code === 'UNKNOWN_CODE') {
          setScanInput('');
          openNewProductModal(code);
          onNotify('info', `Штрихкод ${code} не найден`, 'Добавьте как новый товар прямо в эту приёмку');
          return;
        }
        onNotify('error', 'Ошибка сканирования', err instanceof Error ? err.message : undefined);
      }
    },
    [active, onNotify, flashRow]
  );

  const isEditable = active && (active.receipt.status === 'open' || active.receipt.status === 'review');
  useBarcodeWedge(
    (code) => void scanToReceipt(code),
    // Пока открыто любое окно поверх приёмки, скан не должен молча добавлять строки под ним
    Boolean(isEditable && !newItemOpen && !receiptFormOpen && !postOpen && !ambiguous && !catalogDraft && !pickerOpen)
  );

  /** Окно «Из каталога»: всё выбранное — одним запросом */
  const addFromCatalog = async (lines: { product: Product; qty: number }[]): Promise<boolean> => {
    if (!active || lines.length === 0) return false;
    await flushPendingQty();
    try {
      const res = await apiFetch<ReceiptDetails & { item_ids: number[] }>(`/api/receipts/${active.receipt.id}/items/batch`, {
        method: 'POST',
        body: JSON.stringify({ lines: lines.map((l) => ({ product_id: l.product.id, qty: l.qty })) })
      });
      setActive(res);
      const lastId = res.item_ids[res.item_ids.length - 1];
      if (lastId) flashRow(lastId, lines[lines.length - 1].qty);
      const units = lines.reduce((s, l) => s + l.qty, 0);
      onNotify(
        'success',
        lines.length === 1 ? `+${lines[0].qty} ${lines[0].product.unit}` : `Добавлено ${lines.length} поз.`,
        lines.length === 1 ? productLabel(lines[0].product) : `всего ${units.toLocaleString('ru-RU')} ед.`
      );
      return true;
    } catch (err) {
      onNotify('error', 'Не удалось добавить товары', err instanceof Error ? err.message : undefined);
      return false;
    }
  };

  const addExistingProduct = async (p: Product, qty = 1) => {
    if (!active) return;
    await flushPendingQty();
    try {
      const res = await apiFetch<ReceiptDetails & { scanned_item_id: number }>(
        `/api/receipts/${active.receipt.id}/items`,
        {
          method: 'POST',
          body: JSON.stringify({ product_id: p.id, qty })
        }
      );
      setActive(res);
      flashRow(res.scanned_item_id, qty);
      setScanInput('');
      if (hasPhysicalKeyboard()) scanRef.current?.focus();
    } catch (err) {
      onNotify('error', 'Не удалось добавить товар', err instanceof Error ? err.message : undefined);
    }
  };

  /** Загрузить фото к строке нового товара. Если фото не прошло — товар всё равно сохранён, просто без фото */
  const uploadNewItemPhoto = async (
    receiptId: number,
    itemId: number,
    data: string,
    fallback: ReceiptDetails
  ): Promise<ReceiptDetails> => {
    try {
      return await apiFetch<ReceiptDetails>(`/api/receipts/${receiptId}/items/${itemId}/photo`, {
        method: 'POST',
        body: JSON.stringify({ data })
      });
    } catch (err) {
      onNotify('warning', 'Товар сохранён, но фото не загрузилось', err instanceof Error ? err.message : undefined);
      return fallback;
    }
  };

  const addNewProductItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || !niName.trim() || savingNewItem) return;
    setSavingNewItem(true);
    if (editingItemId !== null) {
      try {
        const res = await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/items/${editingItemId}`, {
          method: 'PUT',
          body: JSON.stringify({
            product_name: niName.trim(),
            variant: niVariant.trim(),
            brand: niBrand.trim(),
            barcode: normalizeBarcode(niBarcode),
            box_barcode: normalizeBarcode(niBoxBarcode),
            pack_size: Math.max(1, Math.min(MAX_PACK, Math.floor(Number(niPack) || 1))),
            unit: niUnit.trim() || 'шт',
            category: niCategory.trim(),
            shelf: niShelf.trim(),
            qty: Math.max(0, Math.floor(Number(niQty) || 0)),
            cost_price: Number(niCost) || 0
          })
        });
        setActive(niPhotoPending ? await uploadNewItemPhoto(active.receipt.id, editingItemId, niPhotoPending, res) : res);
        flashRow(editingItemId, 0);
        setNewItemOpen(false);
        onNotify('success', 'Товар изменён', niName.trim());
      } catch (err) {
        onNotify('error', 'Не сохранилось', err instanceof Error ? err.message : undefined);
      } finally {
        setSavingNewItem(false);
      }
      return;
    }
    try {
      const res = await apiFetch<ReceiptDetails & { scanned_item_id: number }>(
        `/api/receipts/${active.receipt.id}/items`,
        {
          method: 'POST',
          body: JSON.stringify({
            qty: Math.max(1, Math.floor(Number(niQty) || 1)),
            new_product: {
              name: niName.trim(),
              variant: niVariant.trim(),
              brand: niBrand.trim(),
              barcode: normalizeBarcode(niBarcode),
              box_barcode: normalizeBarcode(niBoxBarcode),
              pack_size: Math.max(1, Math.min(MAX_PACK, Math.floor(Number(niPack) || 1))),
              unit: niUnit.trim() || 'шт',
              category: niCategory.trim(),
              shelf: niShelf.trim(),
              cost_price: Number(niCost) || 0
            }
          })
        }
      );
      setActive(
        niPhotoPending ? await uploadNewItemPhoto(active.receipt.id, res.scanned_item_id, niPhotoPending, res) : res
      );
      flashRow(res.scanned_item_id, Math.max(1, Math.floor(Number(niQty) || 1)));
      setNewItemOpen(false);
      onNotify('success', 'Новый товар добавлен в приёмку', niName.trim());
    } catch (err) {
      onNotify('error', 'Не удалось добавить товар', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingNewItem(false);
    }
  };

  const patchItem = async (itemId: number, patch: Record<string, unknown>) => {
    if (!active) return;
    try {
      const res = await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/items/${itemId}`, {
        method: 'PUT',
        body: JSON.stringify(patch)
      });
      setActive(res);
    } catch (err) {
      onNotify('error', 'Не сохранилось', err instanceof Error ? err.message : undefined);
    }
  };

  /** Отправить отложенные ± сразу — перед сканом или добавлением, чтобы скан не затёрся старым числом */
  const flushPendingQty = async () => {
    const ids = Object.keys(pendingQtyRef.current).map(Number);
    if (ids.length === 0) return;
    for (const id of ids) {
      window.clearTimeout(qtyTimers.current[id]);
      delete qtyTimers.current[id];
    }
    for (const id of ids) {
      const q = pendingQtyRef.current[id];
      if (q !== undefined) await patchItem(id, { qty: q });
    }
    pendingQtyRef.current = {};
    setPendingQty({});
  };

  /** ± на карточке: число меняется сразу, на сервер уходит итог после паузы (частые нажатия = один запрос) */
  const stepQty = (it: ReceiptItem, delta: number) => {
    const base = pendingQtyRef.current[it.id] ?? it.qty;
    const next = Math.max(0, base + delta);
    pendingQtyRef.current = { ...pendingQtyRef.current, [it.id]: next };
    setPendingQty(pendingQtyRef.current);
    if (delta > 0) flashRow(it.id, delta);
    window.clearTimeout(qtyTimers.current[it.id]);
    qtyTimers.current[it.id] = window.setTimeout(async () => {
      delete qtyTimers.current[it.id];
      await patchItem(it.id, { qty: next });
      if (pendingQtyRef.current[it.id] === next) {
        const rest = { ...pendingQtyRef.current };
        delete rest[it.id];
        pendingQtyRef.current = rest;
        setPendingQty(rest);
      }
    }, 450);
  };

  const deleteItem = async (item: ReceiptItem) => {
    if (!active || removingItemIds.has(item.id)) return;
    // Строка сначала плавно гаснет (180 мс, .receipt-row-exit), потом уходит из списка
    setRemovingItemIds((prev) => new Set(prev).add(item.id));
    await new Promise((r) => window.setTimeout(r, 180));
    try {
      const res = await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/items/${item.id}`, {
        method: 'DELETE'
      });
      setActive(res);
    } catch (err) {
      onNotify('error', 'Не удалось удалить строку', err instanceof Error ? err.message : undefined);
    } finally {
      setRemovingItemIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  // Какие строки уже были на экране: только новые плавно появляются (при открытии приёмки список не мигает)
  const seenReceiptId = useRef<number | null>(null);
  useEffect(() => {
    seenItemIds.current = active ? new Set(active.items.map((i) => i.id)) : null;
    seenReceiptId.current = active ? active.receipt.id : null;
  }, [active]);
  // Открыли другую приёмку (или вернулись к той же) — старая подсветка скана не должна вспыхнуть снова
  const activeReceiptId = active?.receipt.id ?? null;
  useEffect(() => {
    setScanFlash(null);
  }, [activeReceiptId]);

  // Отсканированная строка в длинном списке — плавно подкручиваем к ней, порядок строк не меняем
  useEffect(() => {
    if (!scanFlash) return;
    itemRowRefs.current[scanFlash.id]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    itemCardRefs.current[scanFlash.id]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [scanFlash]);

  // ---------- Действия с приёмкой ----------
  const openCreateReceipt = () => {
    setRfEditId(null);
    setRfSupplierId(suppliers[0] ? String(suppliers[0].id) : '');
    setRfDoc('');
    setRfComment('');
    setReceiptFormOpen(true);
  };

  const openEditReceiptHeader = () => {
    if (!active) return;
    setRfEditId(active.receipt.id);
    setRfSupplierId(active.receipt.supplier_id ? String(active.receipt.supplier_id) : '');
    setRfDoc(active.receipt.supplier_doc || '');
    setRfComment(active.receipt.comment || '');
    setReceiptFormOpen(true);
  };

  const submitReceiptForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingReceiptForm) return;
    setSavingReceiptForm(true);
    try {
      const payload = {
        supplier_id: rfSupplierId ? Number(rfSupplierId) : null,
        supplier_doc: rfDoc.trim(),
        comment: rfComment.trim(),
        user_name: staffName.trim()
      };
      const res = rfEditId
        ? await apiFetch<ReceiptDetails>(`/api/receipts/${rfEditId}`, { method: 'PUT', body: JSON.stringify(payload) })
        : await apiFetch<ReceiptDetails>('/api/receipts', { method: 'POST', body: JSON.stringify(payload) });
      setReceiptFormOpen(false);
      setActive(res);
      await onRefreshAll();
      onNotify('success', rfEditId ? 'Реквизиты обновлены' : `Открыта приёмка ${res.receipt.receipt_number}`);
    } catch (err) {
      onNotify('error', 'Не удалось сохранить', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingReceiptForm(false);
    }
  };

  const handleSubmitToOffice = async () => {
    if (!active) return;
    try {
      const res = await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ user_name: staffName.trim() })
      });
      setActive(res);
      await onRefreshAll();
      onNotify('success', 'Передано в офис', `${res.receipt.receipt_number} ждёт проверки цен и проведения`);
    } catch (err) {
      onNotify('error', 'Не удалось передать', err instanceof Error ? err.message : undefined);
    }
  };

  const handleReopenToWarehouse = async () => {
    if (!active) return;
    try {
      const res = await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/reopen`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      setActive(res);
      await onRefreshAll();
      onNotify('info', 'Возвращено на склад', 'Кладовщик может досчитать и отсканировать товар');
    } catch (err) {
      onNotify('error', 'Не удалось вернуть', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCancelReceipt = async () => {
    if (!active) return;
    const ok = await confirmDialog({
      title: `Отменить приёмку ${active.receipt.receipt_number}?`,
      message: 'Остатки на складе не изменятся. Черновик перейдёт в отменённые.',
      confirmLabel: 'Отменить приёмку',
      danger: true
    });
    if (!ok) return;
    try {
      const res = await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/cancel`, { method: 'POST' });
      setActive(res);
      await onRefreshAll();
      onNotify('info', `Приёмка ${res.receipt.receipt_number} отменена`);
    } catch (err) {
      onNotify('error', 'Не удалось отменить', err instanceof Error ? err.message : undefined);
    }
  };

  const handleUnpostReceipt = async (force = false) => {
    if (!active) return;
    if (!force) {
      const ok = await confirmDialog({
        title: `Отменить проведение ${active.receipt.receipt_number}?`,
        message: 'Остатки на складе и долг поставщику уменьшатся обратно, а движение запишется в историю.',
        confirmLabel: 'Отменить проведение',
        danger: true
      });
      if (!ok) return;
    }
    try {
      const res = await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/unpost`, {
        method: 'POST',
        body: JSON.stringify({ force, user_name: staffName.trim() })
      });
      setActive(res);
      await onRefreshAll();
      onNotify('info', `Проведение ${res.receipt.receipt_number} отменено`, 'Остатки возвращены назад');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NEGATIVE_STOCK' && !force) {
        const ok2 = await confirmDialog({
          title: 'Часть товара уже продана',
          message: `${err.message}. Всё равно отменить приёмку (остаток уйдёт в минус)?`,
          confirmLabel: 'Да, списать в минус',
          danger: true
        });
        if (ok2) await handleUnpostReceipt(true);
        return;
      }
      onNotify('error', 'Не удалось отменить проведение', err instanceof Error ? err.message : undefined);
    }
  };

  const openPostModal = () => {
    if (!active) return;
    setPostPayMode(active.receipt.supplier_id ? 'debt' : 'full');
    setPostPaidAmount('');
    setPostPayMethod('cash');
    setPostOpen(true);
  };

  const executePost = async (allowZeroCost = false) => {
    if (!active || posting) return;
    const total = active.receipt.total_cost || 0;
    const paid =
      postPayMode === 'full' ? total : postPayMode === 'partial' ? Math.max(0, Number(postPaidAmount) || 0) : 0;
    setPosting(true);
    try {
      const res = await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/post`, {
        method: 'POST',
        body: JSON.stringify({
          user_name: staffName.trim(),
          paid_amount: paid,
          payment_method: postPayMethod,
          allow_zero_cost: allowZeroCost
        })
      });
      setPostOpen(false);
      setActive(res);
      await onRefreshAll();
      onNotify(
        'success',
        `Приёмка ${res.receipt.receipt_number} проведена`,
        `Остатки обновлены, сумма ${formatTenge(res.receipt.total_cost)}`
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ZERO_COST' && !allowZeroCost) {
        setPosting(false);
        const ok = await confirmDialog({
          title: 'Не везде указана закупочная цена',
          message: `${err.message}. Всё равно провести приёмку с нулевым закупом?`,
          confirmLabel: 'Провести всё равно',
          cancelLabel: 'Указать цены'
        });
        if (ok) await executePost(true);
        return;
      }
      onNotify('error', 'Не удалось провести приёмку', err instanceof Error ? err.message : undefined);
    } finally {
      setPosting(false);
    }
  };

  // ---------- Поставщики ----------
  const openSupplierModal = (s?: Supplier) => {
    setSfId(s?.id ?? null);
    setSfName(s?.name || '');
    setSfBin(s?.bin || '');
    setSfPhone(s?.phone || '');
    setSfCity(s?.city || '');
    setSfNotes(s?.notes || '');
    setSfDebt('');
    setSupFormOpen(true);
  };

  const saveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sfName.trim() || savingSup) return;
    const pErr = phoneError(sfPhone);
    if (pErr) {
      onNotify('error', pErr);
      return;
    }
    setSavingSup(true);
    try {
      const payload: Record<string, unknown> = {
        name: sfName.trim(),
        bin: sfBin.trim(),
        phone: sfPhone.trim(),
        city: sfCity.trim(),
        notes: sfNotes.trim()
      };
      if (!sfId && sfDebt.trim()) payload.debt = Number(sfDebt) || 0;
      if (sfId) {
        await apiFetch(`/api/suppliers/${sfId}`, { method: 'PUT', body: JSON.stringify(payload) });
        onNotify('success', 'Поставщик обновлён', sfName.trim());
      } else {
        await apiFetch('/api/suppliers', { method: 'POST', body: JSON.stringify(payload) });
        onNotify('success', 'Поставщик добавлен', sfName.trim());
      }
      setSupFormOpen(false);
      await onRefreshAll();
    } catch (err) {
      onNotify('error', 'Не удалось сохранить поставщика', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingSup(false);
    }
  };

  const submitSupplierPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paySup || savingPaySup) return;
    const amount = Number(paySupAmount) || 0;
    if (amount <= 0) {
      onNotify('error', 'Укажите сумму оплаты');
      return;
    }
    setSavingPaySup(true);
    try {
      await apiFetch(`/api/suppliers/${paySup.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          amount,
          payment_method: paySupMethod,
          note: paySupNote.trim() || 'Оплата поставщику'
        })
      });
      setPaySup(null);
      await onRefreshAll();
      onNotify('success', `Оплачено ${formatTenge(amount)}`, paySup.name);
    } catch (err) {
      onNotify('error', 'Оплата не прошла', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingPaySup(false);
    }
  };

  const openSupplierLedger = async (s: Supplier) => {
    try {
      const res = await apiFetch<{
        supplier: Supplier;
        transactions: SupplierTransaction[];
        receipts: Partial<Receipt>[];
      }>(`/api/suppliers/${s.id}/ledger`);
      setLedgerSup(res);
    } catch (err) {
      onNotify('error', 'Не удалось загрузить историю', err instanceof Error ? err.message : undefined);
    }
  };

  // ==================== ОТКРЫТАЯ ПРИЁМКА ====================
  if (active) {
    const { receipt, items } = active;
    const statusMeta = STATUS_META[receipt.status];
    const editable = receipt.status === 'open' || receipt.status === 'review';
    const isPosted = receipt.status === 'posted';
    const lastScannedItem = lastScanId !== null ? items.find((it) => it.id === lastScanId) ?? null : null;
    // Штуки с килограммами не складываем: «120 шт · 15 кг»
    const totalUnits = unitsSummary(items);
    const missingPricesCount = items.filter((it) => !it.product_id && !(it.new_wholesale_price && it.new_wholesale_price > 0)).length;
    const missingExpiryCount = items.filter((it) => Boolean(it.track_expiry) && !it.expiry_date).length;

    return (
      <div className="space-y-3 pb-6">
        {/* Шапка приёмки */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActive(null)}
            className="t-btn-secondary !px-3 !bg-white !border !border-line hover:!bg-fill-2"
            aria-label="К списку приёмок"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Все приёмки</span>
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[20px] font-bold tracking-tight tabular-nums">{receipt.receipt_number}</span>
              <span className={`t-badge ${statusMeta.badge}`}>{statusMeta.label}</span>
              {receipt.supplier_doc && (
                <span className="text-[12px] text-muted tabular-nums">накл. {receipt.supplier_doc}</span>
              )}
            </div>
            <div className="text-[13px] text-muted truncate">
              {receipt.supplier_name || 'Без поставщика (ввод остатков)'} · {items.length} поз. · {totalUnits}
              {costs && (
                <>
                  {' · '}
                  <span className="font-semibold text-ink tabular-nums">{formatTenge(receipt.total_cost)}</span>
                </>
              )}
            </div>
          </div>

          {editable && (
            <label className="hidden xl:flex items-center gap-2 h-11 text-[13px] text-muted shrink-0">
              Принимает
              <input
                value={staffName}
                onChange={(e) => {
                  setStaffName(e.target.value);
                  saveStaff(e.target.value);
                }}
                placeholder="Имя"
                maxLength={40}
                className="t-input w-32 !bg-white !border !border-line"
              />
            </label>
          )}

          {editable && (
            <button
              type="button"
              onClick={openEditReceiptHeader}
              className="t-btn-secondary !bg-white !border !border-line hover:!bg-fill-2"
            >
              <Pencil className="h-4 w-4" />
              <span className="hidden sm:inline">Поставщик</span>
            </button>
          )}

          {isPosted && acc.canPrice && (
            <button
              type="button"
              onClick={() => void handleUnpostReceipt(false)}
              className="t-btn-danger"
              title="Отменить проведение и списать принятые остатки назад"
            >
              <RotateCcw className="h-4 w-4" />
              <span className="hidden sm:inline">Отменить проведение</span>
            </button>
          )}

          {isPosted && items.some((it) => it.product_id) && (
            <button
              type="button"
              onClick={() =>
                onPrintLabels(
                  items
                    .filter((it) => it.product_id && it.qty > 0)
                    .map((it) => ({ productId: it.product_id!, qty: Math.min(100, it.qty) }))
                )
              }
              className="t-btn-primary"
            >
              <Tag className="h-4 w-4" />
              Этикетки на приход
            </button>
          )}
        </div>

        {/* Статус-баннеры */}
        {receipt.status === 'review' && !acc.canPrice && (
          <Banner variant="info" size="default" icon={<ClipboardCheck className="h-5 w-5 text-accent" />}>
            <div className="font-semibold text-ink">Отправлено в офис</div>
            <div className="text-[13px] text-muted mt-0.5">
              Офис проверит цены и проведёт приёмку. Забыли товар — нажмите «Вернуть на склад» и досканируйте.
            </div>
          </Banner>
        )}
        {receipt.status === 'review' && acc.canPrice && (
          <Banner variant="warning" size="default" icon={<ClipboardCheck className="h-5 w-5 text-warning" />}>
            <div className="font-semibold text-ink">Склад закончил — проверьте закупочные и оптовые цены</div>
            <div className="text-[13px] text-muted mt-0.5">
              {receipt.submitted_by ? `Сдал: ${receipt.submitted_by} · ` : ''}
              {formatDateTime(receipt.submitted_at)}. При проведении остатки вырастут, а долг запишется поставщику.
            </div>
          </Banner>
        )}

        {isPosted && (
          <Banner variant="success" size="default" icon={<CheckCircle2 className="h-5 w-5 text-success" />}>
            <div className="font-semibold text-ink">
              Проведена {formatDateTime(receipt.posted_at)}
              {receipt.posted_by ? ` · ${receipt.posted_by}` : ''}
            </div>
            {costs && (
            <div className="text-[13px] text-muted mt-0.5 tabular-nums">
              Итого: {formatTenge(receipt.total_cost)} · Оплачено: {formatTenge(receipt.paid_amount)}
              {receipt.total_cost - receipt.paid_amount > 0 && (
                <span className="text-danger font-medium">
                  {' '}
                  · В долг поставщику: {formatTenge(receipt.total_cost - receipt.paid_amount)}
                </span>
              )}
            </div>
            )}
          </Banner>
        )}

        {receipt.status === 'cancelled' && (
          <Banner variant="danger" size="default">
            <div className="font-semibold text-danger">Приёмка отменена — остатки не изменялись</div>
          </Banner>
        )}

        {/* Панель сканирования и добавления товара */}
        {editable && (
          <div className="t-toolbar !items-start">
            <div className="relative flex-1 sm:flex-none sm:w-[300px] 2xl:w-[360px] min-w-[220px]">
              <ScanLine className="h-4 w-4 text-accent absolute left-3 top-3 pointer-events-none" />
              <input
                ref={scanRef}
                type="search"
                value={scanInput}
                onChange={(e) => {
                  setScanInput(e.target.value);
                  setHitsOpen(true);
                  setHitIndex(-1);
                }}
                onFocus={() => setHitsOpen(true)}
                onBlur={() => setHitsOpen(false)}
                onKeyDown={(e) => {
                  const q = scanInput.trim();
                  const showing = hitsOpen && q !== '' && !isCodeQuery;
                  if (e.key === 'Escape' && showing) {
                    e.preventDefault();
                    e.stopPropagation();
                    setHitsOpen(false);
                    return;
                  }
                  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && showing && quickCatalogHits.length > 0) {
                    e.preventDefault();
                    const n = quickCatalogHits.length;
                    setHitIndex((i) => (e.key === 'ArrowDown' ? (i + 1) % n : i <= 0 ? n - 1 : i - 1));
                    return;
                  }
                  if (e.key !== 'Enter' || !q) return;
                  e.preventDefault();
                  if (isCodeQuery) {
                    void scanToReceipt(scanInput);
                  } else if (hitIndex >= 0 && quickCatalogHits[hitIndex]) {
                    void addExistingProduct(quickCatalogHits[hitIndex], 1);
                  } else if (quickCatalogHits.length === 1) {
                    // Добавляем сам только единственное совпадение — иначе легко принять не тот товар
                    void addExistingProduct(quickCatalogHits[0], 1);
                  } else if (quickCatalogHits.length > 1) {
                    setHitsOpen(true);
                    setHitIndex(0);
                  } else {
                    void scanToReceipt(scanInput);
                  }
                }}
                placeholder="Штрихкод или название"
                aria-label="Скан штрихкода или поиск товара по названию"
                aria-expanded={hitsOpen && scanInput.trim() !== '' && !isCodeQuery}
                className="t-input w-full !pl-9"
              />
              {hitsOpen && scanInput.trim() !== '' && !isCodeQuery && (
                <div
                  // Клик по подсказке не должен сначала закрыть список через blur поля
                  onMouseDown={(e) => e.preventDefault()}
                  className="absolute left-0 right-0 top-[44px] z-30 rounded-[12px] border border-line bg-white shadow-[0_12px_32px_rgba(0,0,0,0.12)] divide-y divide-line overflow-hidden"
                >
                  {quickCatalogHits.map((p, i) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void addExistingProduct(p, 1)}
                      onMouseEnter={() => setHitIndex(i)}
                      className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 cursor-pointer ${
                        hitIndex === i ? 'bg-accent-soft/70' : 'hover:bg-accent-soft/60'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-ink truncate">{productLabel(p)}</div>
                        <div className="text-[12px] text-muted truncate tabular-nums">
                          {[p.barcode, p.shelf ? `полка ${p.shelf}` : '', `остаток ${p.stock} ${p.unit}`]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      <span className="t-btn-secondary t-btn-sm shrink-0">+ 1 {p.unit}</span>
                    </button>
                  ))}
                  {quickCatalogHits.length === 0 && (
                    <div className="px-3.5 py-2.5 text-[13px] text-muted">В каталоге нет «{scanInput.trim().slice(0, 40)}»</div>
                  )}
                  <div className="flex items-center gap-1 bg-fill/60 px-2 py-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setHitsOpen(false);
                        setPickerOpen(true);
                      }}
                      className="h-8 px-2.5 rounded-[8px] text-[13px] font-semibold text-accent hover:bg-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <BookOpen className="h-4 w-4" />
                      Весь каталог
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const name = scanInput.trim();
                        setHitsOpen(false);
                        setScanInput('');
                        openNewProductModal('', name);
                      }}
                      className="ml-auto h-8 px-2.5 rounded-[8px] text-[13px] font-semibold text-ink hover:bg-white inline-flex items-center gap-1.5 cursor-pointer min-w-0"
                    >
                      <PackagePlus className="h-4 w-4 shrink-0" />
                      <span className="truncate">Новый «{scanInput.trim().slice(0, 24)}»</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <ScanButton onCode={(code) => void scanToReceipt(code)} title="Сканировать камерой" />

            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="t-btn-secondary flex-1 sm:flex-none"
              title="Выбрать товары из номенклатуры списком"
            >
              <BookOpen className="h-4 w-4" />
              Из каталога
            </button>

            <button type="button" onClick={() => openNewProductModal('')} className="t-btn-secondary flex-1 sm:flex-none">
              <PackagePlus className="h-4 w-4" />
              Новый товар
            </button>

            {/* Полезное место вместо пустого поля: что только что пикнули, или короткая подсказка */}
            {lastScannedItem ? (
              <div
                key={scanFlash?.n ?? 0}
                className="cart-item-enter hidden xl:flex flex-1 min-w-[180px] items-center gap-2.5 rounded-[12px] bg-fill/70 px-3 h-11"
              >
                <span className="h-8 w-8 rounded-[8px] bg-white border border-line/60 overflow-hidden shrink-0 flex items-center justify-center">
                  {lastScannedItem.photo ? (
                    <img src={lastScannedItem.photo} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <Package className="h-4 w-4 text-faint" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-ink truncate">{lastScannedItem.product_name}</span>
                  <span className="block text-[12px] text-muted tabular-nums truncate">
                    Последний скан
                    {scanFlash?.id === lastScannedItem.id && scanFlash.delta > 0 && (
                      <span className="text-accent font-semibold"> · +{scanFlash.delta} {lastScannedItem.unit}</span>
                    )}{' '}
                    · всего {lastScannedItem.qty.toLocaleString('ru-RU')} {lastScannedItem.unit}
                  </span>
                </span>
              </div>
            ) : (
              <div className="hidden xl:flex flex-1 min-w-[180px] items-center h-11 px-1 text-[13px] text-muted leading-snug">
                Каждый скан — +1. Сразу 5 шт: наберите 5*штрихкод.
              </div>
            )}

          </div>
        )}

        {/* Телефон и ТСД: карточки вместо широкой таблицы — крупное количество, цены по нажатию */}
        <ul className="md:hidden space-y-2">
          {items.length === 0 ? (
            <li className="t-panel px-4 py-10 text-center text-[14px] text-muted">
              Отсканируйте первый товар или выберите его «Из каталога»
            </li>
          ) : (
            items.map((it) => {
              const isNew = !it.product_id;
              const qty = pendingQty[it.id] ?? it.qty;
              const needsPrice = isNew && !(it.new_wholesale_price && it.new_wholesale_price > 0);
              const needsExpiry = Boolean(it.track_expiry) && !it.expiry_date;
              const isFlash = scanFlash?.id === it.id;
              const isEntering =
                seenReceiptId.current === receipt.id && seenItemIds.current !== null && !seenItemIds.current.has(it.id);
              const isOpen = expandedItemId === it.id;
              const wholesale = it.new_wholesale_price || it.current_wholesale || 0;
              const starterPrice = editable && needsPrice && it.cost_price > 0 ? roundPrice(it.cost_price * 1.25) : null;
              const boxes = it.pack_size > 1 ? Math.floor(qty / it.pack_size) : 0;
              const rem = boxes > 0 ? qty % it.pack_size : 0;
              return (
                <li
                  key={it.id}
                  ref={(el) => {
                    itemCardRefs.current[it.id] = el;
                  }}
                  className={[
                    'receipt-card t-panel p-3',
                    lastScanId === it.id ? 'ring-2 ring-accent/30' : '',
                    isFlash ? (scanFlash!.n % 2 ? 'receipt-row-flash-a' : 'receipt-row-flash-b') : '',
                    isEntering ? 'receipt-row-enter' : '',
                    removingItemIds.has(it.id) ? 'receipt-row-exit' : ''
                  ].join(' ')}
                >
                  <div className="flex items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => editable && pickPhotoFor(it)}
                      disabled={!editable || uploadingPhotoId === it.id}
                      aria-label={it.photo ? `Заменить фото: ${it.product_name}` : `Добавить фото: ${it.product_name}`}
                      className={`h-11 w-11 shrink-0 rounded-[10px] overflow-hidden flex items-center justify-center ${
                        it.photo ? 'border border-line/60' : 'border border-dashed border-line-strong bg-fill'
                      } ${uploadingPhotoId === it.id ? 'opacity-50' : ''}`}
                    >
                      {it.photo ? (
                        <img src={it.photo} alt="" className="h-full w-full object-cover" />
                      ) : editable ? (
                        <Camera className="h-4 w-4 text-muted" />
                      ) : (
                        <Package className="h-4 w-4 text-faint" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isNew) {
                          if (editable) openEditNewItem(it);
                        } else {
                          const p = products.find((x) => x.id === it.product_id);
                          if (p) setCatalogDraft(productToDraft(p));
                        }
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span className="block text-[15px] font-semibold leading-snug text-ink line-clamp-2">
                        {it.product_name}
                        {isNew && <span className="t-badge badge-info ml-1.5 align-middle">Новый</span>}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted tabular-nums">
                        {it.shelf && <span className="t-shelf !h-[18px] !text-[11px]">{it.shelf}</span>}
                        {it.variant && !it.product_name.includes(it.variant) && <span>{it.variant}</span>}
                        {it.current_stock !== null && <span>было {it.current_stock} {it.unit}</span>}
                      </span>
                    </button>
                    {editable && (
                      <button
                        type="button"
                        onClick={() => void deleteItem(it)}
                        aria-label={`Удалить строку ${it.product_name}`}
                        className="h-9 w-9 shrink-0 rounded-full inline-flex items-center justify-center text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="mt-2.5 flex items-center gap-2">
                    {editable ? (
                      <span className="relative inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => stepQty(it, -1)}
                          disabled={qty <= 0}
                          aria-label="Меньше на 1"
                          className="h-11 w-11 rounded-[10px] bg-fill text-ink flex items-center justify-center active:bg-fill-2 disabled:opacity-40 cursor-pointer"
                        >
                          <Minus className="h-5 w-5" />
                        </button>
                        <InlineNumInput
                          value={qty}
                          ariaLabel={`Количество: ${it.product_name}`}
                          className="!h-11 w-[72px] !text-[17px] font-bold text-center"
                          onCommit={(n) => void patchItem(it.id, { qty: Math.max(0, Math.floor(n || 0)) })}
                        />
                        <button
                          type="button"
                          onClick={() => stepQty(it, 1)}
                          aria-label="Больше на 1"
                          className="h-11 w-11 rounded-[10px] bg-accent text-white flex items-center justify-center active:opacity-80 cursor-pointer"
                        >
                          <Plus className="h-5 w-5" />
                        </button>
                        {isFlash && scanFlash!.delta > 0 && (
                          <span
                            key={scanFlash!.n}
                            className="delta-chip absolute -top-2.5 left-[60px] inline-flex items-center rounded-full bg-accent text-white px-1.5 text-[11px] font-bold tabular-nums"
                          >
                            +{scanFlash!.delta}
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-[17px] font-bold tabular-nums">{qty.toLocaleString('ru-RU')}</span>
                    )}
                    <span className="text-[13px] text-muted">
                      {it.unit}
                      {boxes > 0 && (
                        <span className="block text-[11px] tabular-nums">
                          {boxes} кор.{rem > 0 ? ` + ${rem}` : ''}
                        </span>
                      )}
                    </span>
                    {editable && it.pack_size > 1 && (
                      <button
                        type="button"
                        onClick={() => stepQty(it, it.pack_size)}
                        title={`+1 коробка (${it.pack_size} ${it.unit})`}
                        className="h-11 px-2.5 rounded-[10px] bg-fill text-[13px] font-semibold tabular-nums text-ink active:bg-fill-2 cursor-pointer"
                      >
                        +{it.pack_size}
                      </button>
                    )}
                    {costs && (
                      <span className="ml-auto text-right text-[14px] font-semibold tabular-nums">
                        {it.cost_price > 0 ? formatTenge(qty * it.cost_price) : ''}
                      </span>
                    )}
                  </div>

                  {it.track_expiry ? (
                    <div className="mt-2">
                      <ExpiryInput
                        value={it.expiry_date || ''}
                        label={`Срок годности: ${it.product_name}`}
                        productName={it.product_name}
                        rememberKey={it.product_id ? `p${it.product_id}` : it.barcode || it.product_name}
                        isDisabled={!editable}
                        isRequired={needsExpiry && editable}
                        showPresets
                        onChange={(next) => {
                          if (next !== (it.expiry_date || '')) void patchItem(it.id, { expiry_date: next });
                        }}
                      />
                    </div>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => setExpandedItemId(isOpen ? null : it.id)}
                    aria-expanded={isOpen}
                    className="mt-2 flex w-full items-center gap-2 rounded-[8px] py-1 text-left text-[12px] text-muted tabular-nums cursor-pointer"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {acc.canPrice ? (
                        <>
                          Закуп {it.cost_price > 0 ? formatTenge(it.cost_price) : '—'} · Опт{' '}
                          {wholesale > 0 ? formatTenge(wholesale) : '—'}
                          {needsPrice && <span className="text-danger font-semibold"> · нужен опт</span>}
                        </>
                      ) : it.track_expiry ? (
                        'Партия'
                      ) : (
                        'Срок годности и партия'
                      )}
                      {it.batch ? ` · партия ${it.batch}` : ''}
                    </span>
                    <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {isOpen && (
                    <div className="mt-1 grid grid-cols-2 gap-2">
                      {acc.canPrice && (
                      <>
                      <label className="block">
                        <span className="t-label !mb-1 !text-[12px]">Закуп за 1 {it.unit}, ₸</span>
                        <InlineNumInput
                          value={it.cost_price}
                          placeholder="0"
                          disabled={!editable}
                          ariaLabel={`Закупочная цена: ${it.product_name}`}
                          className="w-full !h-10"
                          onCommit={(n) => void patchItem(it.id, { cost_price: n ?? 0 })}
                        />
                      </label>
                      <label className="block">
                        <span className="t-label !mb-1 !text-[12px]">Опт за 1 {it.unit}, ₸</span>
                        <InlineNumInput
                          value={it.new_wholesale_price}
                          placeholder={it.current_wholesale ? String(it.current_wholesale) : 'Обязательно'}
                          disabled={!editable}
                          ariaLabel={`Оптовая цена: ${it.product_name}`}
                          className={`w-full !h-10 ${needsPrice && editable ? '!bg-danger-soft/70' : ''}`}
                          onCommit={(n) => void patchItem(it.id, { new_wholesale_price: n })}
                        />
                      </label>
                      {starterPrice && (
                        <button
                          type="button"
                          onClick={() => void patchItem(it.id, { new_wholesale_price: starterPrice })}
                          className="col-span-2 inline-flex items-center justify-center gap-1 rounded-full bg-accent-soft px-2 py-1.5 text-[12px] font-semibold text-accent tabular-nums cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" />
                          Опт +25 % → {formatTenge(starterPrice)}
                        </button>
                      )}
                      </>
                      )}
                      {!it.track_expiry && (
                        <div className="col-span-2">
                          <ExpiryInput
                            value={it.expiry_date || ''}
                            label={`Срок годности: ${it.product_name}`}
                            productName={it.product_name}
                            rememberKey={it.product_id ? `p${it.product_id}` : it.barcode || it.product_name}
                            isDisabled={!editable}
                            onChange={(next) => {
                              if (next !== (it.expiry_date || '')) void patchItem(it.id, { expiry_date: next });
                            }}
                          />
                        </div>
                      )}
                      <input
                        disabled={!editable}
                        defaultValue={it.batch || ''}
                        placeholder="Партия (необязательно)"
                        maxLength={40}
                        onBlur={(e) => {
                          if (e.target.value.trim() !== (it.batch || '')) void patchItem(it.id, { batch: e.target.value.trim() });
                        }}
                        aria-label={`Партия: ${it.product_name}`}
                        className="t-input col-span-2 !h-10 text-[13px]"
                      />
                    </div>
                  )}
                </li>
              );
            })
          )}
        </ul>

        {/* Таблица позиций приёмки (планшет и компьютер) */}
        <div className="t-panel overflow-hidden hidden md:block">
          <div className="overflow-x-auto">
            <table className="t-table">
              <thead>
                <tr>
                  <th className="text-left min-w-[200px]">Товар</th>
                  <th className="text-right w-[170px]">Кол-во</th>
                  {acc.canPrice && (
                    <>
                      <th className="text-right w-[125px]" title="Закупочная цена одной единицы товара">
                        Закуп за 1 ед., ₸
                      </th>
                      <th className="text-right w-[150px]" title="Оптовая цена продажи одной единицы товара">
                        Опт за 1 ед., ₸
                      </th>
                    </>
                  )}
                  <th className="text-left w-[180px]">Срок / партия</th>
                  {acc.canPrice && <th className="text-right w-[110px]">Сумма</th>}
                  {editable && <th className="w-px" />}
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={(editable ? 7 : 6) - (acc.canPrice ? 0 : 3)} className="text-center !py-12 text-[14px] text-muted">
                      Отсканируйте первый товар или найдите его в поле выше
                    </td>
                  </tr>
                ) : (
                  items.map((it) => {
                    const isNew = !it.product_id;
                    const effectiveWholesale = it.new_wholesale_price || it.current_wholesale || 0;
                    const mk = markupPercent(effectiveWholesale, it.cost_price);
                    const prevCost = it.current_purchase || 0;
                    const costDiff = prevCost > 0 && it.cost_price > 0 ? it.cost_price - prevCost : 0;
                    const boxes = it.pack_size > 1 ? Math.floor(it.qty / it.pack_size) : 0;
                    const rem = boxes > 0 ? it.qty % it.pack_size : 0;
                    const needsPrice = isNew && !(it.new_wholesale_price && it.new_wholesale_price > 0);
                    const needsExpiry = Boolean(it.track_expiry) && !it.expiry_date;
                    const isFlash = scanFlash?.id === it.id;
                    const isEntering =
                      seenReceiptId.current === receipt.id && seenItemIds.current !== null && !seenItemIds.current.has(it.id);
                    const isLeaving = removingItemIds.has(it.id);
                    // Подсказка опта: для старого товара — с той же наценкой, что была; для нового — +25 %
                    const keepMarkupPrice =
                      editable && !it.new_wholesale_price && it.cost_price > 0 && prevCost > 0 && costDiff !== 0 && it.current_wholesale
                        ? roundPrice((it.cost_price * it.current_wholesale) / prevCost)
                        : null;
                    const starterPrice = editable && needsPrice && it.cost_price > 0 ? roundPrice(it.cost_price * 1.25) : null;

                    return (
                      <tr
                        key={it.id}
                        ref={(el) => {
                          itemRowRefs.current[it.id] = el;
                        }}
                        className={[
                          lastScanId === it.id ? 'bg-accent-soft/45' : '',
                          isFlash ? (scanFlash!.n % 2 ? 'receipt-row-flash-a' : 'receipt-row-flash-b') : '',
                          isEntering ? 'receipt-row-enter' : '',
                          isLeaving ? 'receipt-row-exit' : ''
                        ].join(' ')}
                      >
                        <td>
                          <div className="flex items-start gap-2.5 min-w-0">
                            {editable ? (
                              <button
                                type="button"
                                onClick={() => pickPhotoFor(it)}
                                disabled={uploadingPhotoId === it.id}
                                title={it.photo ? 'Заменить фото' : 'Добавить фото'}
                                aria-label={it.photo ? `Заменить фото: ${it.product_name}` : `Добавить фото: ${it.product_name}`}
                                className={`group h-10 w-10 rounded-[8px] overflow-hidden shrink-0 hidden sm:flex flex-col items-center justify-center mt-0.5 cursor-pointer transition-colors ${
                                  it.photo
                                    ? 'border border-line/60 hover:ring-2 hover:ring-accent/40'
                                    : 'border border-dashed border-line-strong bg-fill hover:border-accent hover:bg-accent-soft/60'
                                } ${uploadingPhotoId === it.id ? 'opacity-50' : ''}`}
                              >
                                {it.photo ? (
                                  <img src={it.photo} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  <>
                                    <Camera className="h-4 w-4 text-muted group-hover:text-accent" />
                                    <span className="text-[9px] font-semibold leading-none mt-0.5 text-muted group-hover:text-accent">
                                      Фото
                                    </span>
                                  </>
                                )}
                              </button>
                            ) : (
                              <span className="h-10 w-10 rounded-[8px] bg-fill border border-line/60 overflow-hidden shrink-0 hidden sm:flex items-center justify-center mt-0.5">
                                {it.photo ? (
                                  <img src={it.photo} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  <Package className="h-4 w-4 text-faint" />
                                )}
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {isNew ? (
                                  editable ? (
                                    <button
                                      type="button"
                                      onClick={() => openEditNewItem(it)}
                                      title="Изменить название, штрихкод, единицу, вариант…"
                                      className="group inline-flex items-center gap-1 text-left font-semibold text-ink leading-snug hover:text-accent cursor-pointer"
                                    >
                                      {it.product_name}
                                      <Pencil className="h-3.5 w-3.5 text-faint group-hover:text-accent shrink-0" />
                                    </button>
                                  ) : (
                                    <span className="font-semibold text-ink leading-snug">{it.product_name}</span>
                                  )
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const p = products.find((x) => x.id === it.product_id);
                                      if (p) setCatalogDraft(productToDraft(p));
                                      else onNotify('info', 'Товара уже нет в каталоге', it.product_name);
                                    }}
                                    title="Открыть карточку товара"
                                    className="group inline-flex items-center gap-1 text-left font-semibold text-ink leading-snug hover:text-accent cursor-pointer"
                                  >
                                    {it.product_name}
                                    <Pencil className="h-3.5 w-3.5 text-faint group-hover:text-accent shrink-0" />
                                  </button>
                                )}
                                {isNew && <span className="t-badge badge-info">Новый</span>}
                                {it.variant && !it.product_name.includes(it.variant) && (
                                  <span className="t-badge badge-neutral">{it.variant}</span>
                                )}
                              </div>
                              <div className="text-[12px] text-muted tabular-nums flex items-center gap-1.5 flex-wrap mt-0.5">
                                {it.shelf && <span className="t-shelf !h-[18px] !text-[11px]">{it.shelf}</span>}
                                {it.barcode && <span>{it.barcode}</span>}
                                {it.current_stock !== null && <span>· было {it.current_stock} {it.unit}</span>}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="text-right align-top">
                          <div className="flex items-center justify-end gap-1">
                            <span className="relative inline-flex">
                              <InlineNumInput
                                value={it.qty}
                                disabled={!editable}
                                ariaLabel={`Количество: ${it.product_name}`}
                                className="w-20 font-semibold"
                                onCommit={(n) => void patchItem(it.id, { qty: Math.max(0, Math.floor(n || 0)) })}
                              />
                              {isFlash && scanFlash!.delta > 0 && (
                                <span
                                  key={scanFlash!.n}
                                  className="delta-chip absolute -top-2.5 right-1 inline-flex items-center rounded-full bg-accent text-white px-1.5 text-[11px] font-bold tabular-nums"
                                >
                                  +{scanFlash!.delta}
                                </span>
                              )}
                            </span>
                            <span className="w-8 text-left text-[12px] text-muted truncate" title={it.unit}>
                              {it.unit}
                            </span>
                            {editable && it.pack_size > 1 && (
                              <button
                                type="button"
                                onClick={() => void patchItem(it.id, { qty: it.qty + it.pack_size })}
                                title={`Добавить 1 коробку (+${it.pack_size} ${it.unit})`}
                                className="h-9 px-2 rounded-[8px] bg-fill hover:bg-fill-2 text-[12px] font-semibold text-ink tabular-nums cursor-pointer shrink-0"
                              >
                                +{it.pack_size}
                              </button>
                            )}
                          </div>
                          {boxes > 0 && (
                            <div className="text-[11px] text-muted tabular-nums mt-0.5">
                              {boxes} кор.{rem > 0 ? ` + ${rem} ${it.unit}` : ''}
                            </div>
                          )}
                        </td>

                        {acc.canPrice && (
                        <>
                        <td className="text-right align-top">
                          <InlineNumInput
                            value={it.cost_price}
                            placeholder="0"
                            disabled={!editable}
                            ariaLabel={`Закупочная цена: ${it.product_name}`}
                            className={`w-28 ${it.cost_price <= 0 && editable ? '!bg-warning-soft/70' : ''}`}
                            onCommit={(n) => void patchItem(it.id, { cost_price: n ?? 0 })}
                          />
                          {prevCost > 0 && (
                            <div
                              className={`text-[11px] tabular-nums mt-0.5 ${
                                costDiff > 0 ? 'text-danger' : costDiff < 0 ? 'text-success' : 'text-muted'
                              }`}
                            >
                              {costDiff === 0
                                ? `как раньше`
                                : `${costDiff > 0 ? '+' : ''}${formatTenge(costDiff)} от ${prevCost}`}
                            </div>
                          )}
                        </td>

                        <td className="text-right align-top">
                          <InlineNumInput
                            value={it.new_wholesale_price}
                            placeholder={it.current_wholesale ? String(it.current_wholesale) : 'Обязательно'}
                            disabled={!editable}
                            ariaLabel={`Оптовая цена: ${it.product_name}`}
                            className={`w-28 ${needsPrice && editable ? '!bg-danger-soft/70 ring-1 ring-danger/40' : ''}`}
                            onCommit={(n) => void patchItem(it.id, { new_wholesale_price: n })}
                          />
                          <div className="text-[11px] tabular-nums mt-0.5">
                            {mk !== null ? (
                              <span
                                className={
                                  mk < 0 ? 'text-danger font-semibold' : mk > 300 ? 'text-warning font-semibold' : 'text-success font-medium'
                                }
                                title={mk > 300 ? 'Очень большая наценка — проверьте, не ошиблись ли в цене' : undefined}
                              >
                                наценка {mk > 0 ? `+${mk}%` : `${mk}%`}
                                {mk > 300 && ' · проверьте'}
                              </span>
                            ) : it.current_wholesale ? (
                              <span className="text-muted">опт {formatTenge(it.current_wholesale)}</span>
                            ) : (
                              <span className="text-danger">укажите опт</span>
                            )}
                          </div>
                          {(keepMarkupPrice || starterPrice) && (
                            <button
                              type="button"
                              onClick={() => void patchItem(it.id, { new_wholesale_price: keepMarkupPrice || starterPrice })}
                              title={
                                keepMarkupPrice
                                  ? 'Закуп изменился — пересчитать опт с прежней наценкой'
                                  : 'Поставить опт с наценкой 25 %'
                              }
                              className="mt-1 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent-soft-2 tabular-nums whitespace-nowrap cursor-pointer"
                            >
                              <Sparkles className="h-3 w-3" />
                              {keepMarkupPrice ? 'та же наценка' : '+25 %'} → {formatTenge(keepMarkupPrice || starterPrice!)}
                            </button>
                          )}
                        </td>
                        </>
                        )}

                        <td className="align-top">
                          <ExpiryInput
                            value={it.expiry_date || ''}
                            label={`Срок годности: ${it.product_name}`}
                            productName={it.product_name}
                            rememberKey={it.product_id ? `p${it.product_id}` : it.barcode || it.product_name}
                            isDisabled={!editable}
                            isRequired={needsExpiry && editable}
                            showPresets={Boolean(it.track_expiry)}
                            onChange={(next) => {
                              if (next !== (it.expiry_date || '')) void patchItem(it.id, { expiry_date: next });
                            }}
                          />
                          <input
                            disabled={!editable}
                            defaultValue={it.batch || ''}
                            placeholder="Партия (опц.)"
                            onBlur={(e) => {
                              if (e.target.value.trim() !== (it.batch || '')) {
                                void patchItem(it.id, { batch: e.target.value.trim() });
                              }
                            }}
                            aria-label={`Партия: ${it.product_name}`}
                            className="mt-1 w-full bg-transparent text-[11px] text-muted placeholder:text-faint focus:outline-none focus:text-ink"
                          />
                        </td>

                        {acc.canPrice && (
                        <td className="text-right font-semibold tabular-nums whitespace-nowrap align-top pt-3">
                          {formatTenge(it.qty * it.cost_price)}
                          {it.qty > 0 && it.cost_price > 0 && (
                            <div className="text-[11px] font-normal text-muted mt-0.5">
                              {it.qty.toLocaleString('ru-RU')} {it.unit} × {formatTenge(it.cost_price)}
                            </div>
                          )}
                        </td>
                        )}

                        {editable && (
                          <td className="text-right align-top pt-2">
                            <button
                              type="button"
                              onClick={() => void deleteItem(it)}
                              aria-label={`Удалить строку ${it.product_name}`}
                              className="h-8 w-8 rounded-full inline-flex items-center justify-center text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Нижняя панель проведения */}
        {editable && (
          <div className="t-panel p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-[13px] text-muted">
                Позиций: <span className="font-semibold text-ink tabular-nums">{items.length}</span> · Количество:{' '}
                <span className="font-semibold text-ink tabular-nums">{totalUnits}</span>
              </div>
              {costs && (
                <div className="text-[22px] font-bold tracking-tight tabular-nums">
                  Итого: <span key={receipt.total_cost} className="receipt-total-tick">{formatTenge(receipt.total_cost)}</span>
                </div>
              )}
              {((acc.canPrice && missingPricesCount > 0) || missingExpiryCount > 0) && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-danger font-medium">
                  {acc.canPrice && missingPricesCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const first = items.find((it) => !it.product_id && !(it.new_wholesale_price && it.new_wholesale_price > 0));
                        if (first) {
                          flashRow(first.id, 0);
                          setExpandedItemId(first.id);
                        }
                      }}
                      className="underline decoration-dotted underline-offset-2 hover:text-ink cursor-pointer"
                    >
                      Укажите цену опта для {missingPricesCount} нов. поз. →
                    </button>
                  )}
                  {missingExpiryCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const first = items.find((it) => Boolean(it.track_expiry) && !it.expiry_date);
                        if (first) flashRow(first.id, 0);
                      }}
                      className="underline decoration-dotted underline-offset-2 hover:text-ink cursor-pointer"
                    >
                      Укажите срок годности для {missingExpiryCount} поз. →
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={handleCancelReceipt} className="t-btn-danger">
                Отменить
              </button>
              {receipt.status === 'open' ? (
                <>
                  {acc.canPrice && (
                    <button
                      type="button"
                      disabled={items.length === 0}
                      onClick={openPostModal}
                      className="t-btn-secondary"
                    >
                      Провести сразу
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={items.length === 0}
                    onClick={handleSubmitToOffice}
                    className="t-btn-primary"
                  >
                    <Send className="h-4 w-4" />
                    Передать в офис
                  </button>
                </>
              ) : (
                <>
                  <button type="button" onClick={handleReopenToWarehouse} className="t-btn-secondary">
                    <RotateCcw className="h-4 w-4" />
                    Вернуть на склад
                  </button>
                  {acc.canPrice && (
                    <button
                      type="button"
                      disabled={items.length === 0 || missingPricesCount > 0 || missingExpiryCount > 0}
                      onClick={openPostModal}
                      className="t-btn-success"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Провести приёмку
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Выбор фото для строки приёмки (камера телефона или файл) */}
        <input ref={photoInputRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoPicked} />

        {/* Карточка товара из каталога прямо из приёмки: название, штрихкоды, фото, вариант */}
        <ProductCardModal
          draft={catalogDraft}
          categoryNames={categoryOptions}
          onClose={() => setCatalogDraft(null)}
          onSaved={async () => {
            await onRefreshAll();
            await reloadActive();
          }}
          onNotify={onNotify}
        />

        <CatalogPickerModal
          open={pickerOpen}
          products={products}
          inReceipt={items.reduce<Record<number, number>>((m, it) => {
            if (it.product_id) m[it.product_id] = (m[it.product_id] || 0) + it.qty;
            return m;
          }, {})}
          onClose={() => setPickerOpen(false)}
          onAdd={addFromCatalog}
          onCreateNew={({ name, code }) => {
            setPickerOpen(false);
            openNewProductModal(code || '', name || '');
          }}
        />

        {/* Модалка: Новый товар в приёмку */}
        <TarmaqModal
          open={newItemOpen}
          onClose={() => setNewItemOpen(false)}
          title={editingItemId !== null ? 'Изменить новый товар' : 'Новый товар в приёмку'}
          subtitle={
            editingItemId !== null
              ? 'Можно править до проведения — потом изменения делаются в карточке товара'
              : 'Появится в каталоге при проведении документа'
          }
          icon={editingItemId !== null ? <Pencil className="h-5 w-5" /> : <PackagePlus className="h-5 w-5" />}
          maxWidthClass="max-w-lg"
          dirty={niAuto.size > 0}
          footer={
            <>
              <button type="button" onClick={() => setNewItemOpen(false)} className="t-btn-secondary">
                Отмена
              </button>
              <button
                type="submit"
                form="new-receipt-item-form"
                disabled={savingNewItem || !niName.trim()}
                className="t-btn-primary"
              >
                {savingNewItem ? 'Сохраняем…' : editingItemId !== null ? 'Сохранить' : 'Добавить в приёмку'}
              </button>
            </>
          }
        >
          <form id="new-receipt-item-form" onSubmit={addNewProductItem} className="space-y-3">
            {/* Подсказка по штрихкоду: ищем сами, подставляем в пустые поля */}
            {niLookup && niLookup.code === niCode && editingItemId === null && (
              <div
                className={`flex items-start gap-2.5 rounded-[12px] px-3 py-2.5 text-[13px] ${
                  niLookup.status === 'found' ? 'bg-accent-soft/70' : 'bg-fill/70'
                }`}
              >
                {niLookup.status === 'loading' ? (
                  <Loader2 className="h-4 w-4 mt-0.5 shrink-0 text-accent animate-spin" />
                ) : (
                  <Sparkles className={`h-4 w-4 mt-0.5 shrink-0 ${niLookup.status === 'found' ? 'text-accent' : 'text-faint'}`} />
                )}
                <div className="min-w-0 flex-1">
                  {niLookup.status === 'loading' && <span className="text-muted">Ищем товар по штрихкоду {niCode}…</span>}
                  {niLookup.status === 'found' && niLookup.data && (
                    <>
                      <div className="font-semibold text-ink truncate">
                        {niLookup.data.name}
                        {niLookup.data.brand ? <span className="font-normal text-muted"> · {niLookup.data.brand}</span> : null}
                      </div>
                      <div className="text-[12px] text-muted">
                        {niLookup.data.source === 'receipt'
                          ? `Этот же новый товар ${niLookup.data.source_label} — взяли его данные`
                          : `Нашли в базе ${niLookup.data.source_label}. Подставили в пустые поля — проверьте`}
                      </div>
                    </>
                  )}
                  {niLookup.status === 'none' && (
                    <span className="text-muted">В открытых базах такого штрихкода нет — заполните вручную, в следующий раз подскажем свой</span>
                  )}
                  {niLookup.status === 'offline' && (
                    <span className="text-muted">Нет связи с базой товаров — заполните вручную</span>
                  )}
                </div>
                {niLookup.status === 'found' &&
                  niLookup.data &&
                  ((niLookup.data.name && niLookup.data.name !== niName.trim()) ||
                    (!niPhotoPending && !niPhotoExisting && (niLookup.data.image || niLookup.data.photo))) && (
                    <button
                      type="button"
                      onClick={() => applyLookup(niLookup.data!, true)}
                      className="shrink-0 h-8 px-2.5 rounded-[8px] bg-white text-[12px] font-semibold text-accent hover:bg-accent-soft cursor-pointer"
                    >
                      Подставить
                    </button>
                  )}
              </div>
            )}

            <div>
              <label htmlFor="ni-name" className="t-label">
                Название товара *{autoTag('name')}
              </label>
              <div className="flex items-center gap-3">
                <input
                  ref={niPhotoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      setNiPhotoPending(await compressImageFile(file));
                      unmarkAuto('photo');
                    } catch (err) {
                      onNotify('error', 'Фото не подходит', err instanceof Error ? err.message : undefined);
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => niPhotoInputRef.current?.click()}
                  title={niPhotoPending || niPhotoExisting ? 'Заменить фото' : 'Добавить фото'}
                  aria-label={niPhotoPending || niPhotoExisting ? 'Заменить фото' : 'Добавить фото'}
                  className="group relative h-14 w-14 shrink-0 rounded-[12px] overflow-hidden border border-dashed border-line-strong bg-fill hover:border-accent hover:bg-accent-soft/60 flex flex-col items-center justify-center cursor-pointer transition-colors"
                >
                  {niPhotoPending || niPhotoExisting ? (
                    <img src={niPhotoPending || niPhotoExisting} alt="" className="h-full w-full object-cover" />
                  ) : niPhotoLoading ? (
                    <Loader2 className="h-5 w-5 text-accent animate-spin" />
                  ) : (
                    <>
                      <Camera className="h-5 w-5 text-muted group-hover:text-accent" />
                      <span className="text-[10px] font-semibold text-muted group-hover:text-accent">Фото</span>
                    </>
                  )}
                  {niAuto.has('photo') && niPhotoPending && (
                    <span className="absolute inset-x-0 bottom-0 bg-accent/90 text-white text-[9px] font-semibold leading-[14px] text-center">
                      из базы
                    </span>
                  )}
                </button>
                <input
                  id="ni-name"
                  required
                  autoFocus
                  value={niName}
                  onChange={(e) => {
                    setNiName(e.target.value);
                    unmarkAuto('name');
                    setNiDupDismissed(false);
                  }}
                  placeholder="Например: Сок Gracio Яблоко 1 л"
                  maxLength={200}
                  className="t-input w-full"
                />
              </div>
            </div>
            {/* Такой товар уже есть — добавить его вместо дубля */}
            {editingItemId === null && !niDupDismissed && (niCodeOwner || niSimilar.length > 0) && (
              <div className="rounded-[12px] border border-warning/40 bg-warning-soft/50 px-3 py-2.5 space-y-2">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                  <span className="flex-1">
                    {niCodeOwner ? `Штрихкод ${niCode} уже есть в каталоге` : 'Похоже, такой товар уже есть в каталоге'}
                    {bindCode && (
                      <span className="block text-[12px] font-normal text-muted">
                        Если это он — добавим его и запомним новый штрихкод
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNiDupDismissed(true)}
                    className="text-[12px] font-medium text-muted hover:text-ink cursor-pointer"
                  >
                    Это другой
                  </button>
                </div>
                {(niCodeOwner ? [niCodeOwner] : niSimilar).map((p) => (
                  <div key={p.id} className="flex items-center gap-2.5">
                    <span className="h-9 w-9 shrink-0 rounded-[8px] bg-white border border-line/60 overflow-hidden flex items-center justify-center">
                      {p.photo ? <img src={p.photo} alt="" className="h-full w-full object-cover" /> : <Package className="h-4 w-4 text-faint" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-ink">{productLabel(p)}</span>
                      <span className="block truncate text-[12px] text-muted tabular-nums">
                        остаток {p.stock} {p.unit}
                        {p.barcode ? ` · ${p.barcode}` : ''}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void addAsExisting(p)}
                      title={bindCode ? `Добавить его и запомнить штрихкод ${niCode} — следующий скан сразу найдёт товар` : 'Добавить этот товар'}
                      className="t-btn-secondary t-btn-sm shrink-0 !bg-white"
                    >
                      + {Math.max(1, Math.floor(Number(niQty) || 1))} {p.unit}
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ni-brand" className="t-label">
                  Бренд{autoTag('brand')}
                </label>
                <input
                  id="ni-brand"
                  value={niBrand}
                  maxLength={80}
                  onChange={(e) => {
                    setNiBrand(e.target.value);
                    unmarkAuto('brand');
                  }}
                  className="t-input w-full"
                />
              </div>
              <div>
                <label htmlFor="ni-variant" className="t-label">
                  Вариант{autoTag('variant')}
                </label>
                <VariantPicker
                  id="ni-variant"
                  value={niVariant}
                  onChange={(v) => {
                    setNiVariant(v);
                    unmarkAuto('variant');
                  }}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ni-barcode" className="t-label">Штрихкод штуки</label>
                <div className="relative">
                  <input
                    id="ni-barcode"
                    inputMode="numeric"
                    value={niBarcode}
                    onChange={(e) => {
                      const next = cleanBarcodeInput(e.target.value);
                      if (niLookup && normalizeBarcode(next) !== niLookup.code) {
                        clearAutoFilled();
                        setNiLookup(null);
                      }
                      setNiBarcode(next);
                      setNiBarcodeGenerated(false);
                    }}
                    placeholder="Отсканируйте"
                    className={`t-input w-full tabular-nums ${!niBarcode ? '!pr-[92px]' : ''}`}
                  />
                  {!niBarcode && (
                    <button
                      type="button"
                      onClick={() => void generateNiBarcode()}
                      disabled={generatingBarcode}
                      title="Создать свой штрихкод 487… — потом напечатаете этикетку"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 px-2 rounded-[8px] bg-fill hover:bg-accent-soft text-[12px] font-semibold text-accent inline-flex items-center gap-1 cursor-pointer"
                    >
                      {generatingBarcode ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Barcode className="h-3.5 w-3.5" />}
                      Создать
                    </button>
                  )}
                </div>
                <div className="mt-1 text-[11px] text-muted">
                  {niBarcodeGenerated
                    ? 'Свой код — напечатайте этикетку после проведения'
                    : !niBarcode
                    ? 'Нет кода — создадим сами при проведении'
                    : ''}
                </div>
              </div>
              <div>
                <label htmlFor="ni-box-barcode" className="t-label">Штрихкод коробки</label>
                <input
                  id="ni-box-barcode"
                  inputMode="numeric"
                  value={niBoxBarcode}
                  onChange={(e) => setNiBoxBarcode(cleanBarcodeInput(e.target.value))}
                  placeholder="Если есть"
                  className="t-input w-full tabular-nums"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="ni-qty" className="t-label">Количество *</label>
                <input
                  id="ni-qty"
                  type="number"
                  min={1}
                  required
                  value={niQty}
                  onChange={(e) => setNiQty(e.target.value)}
                  className="t-input w-full tabular-nums font-semibold"
                />
              </div>
              <div>
                <label htmlFor="ni-unit" className="t-label">Единица</label>
                <UnitPicker
                  id="ni-unit"
                  value={niUnit}
                  suggestion={niUnitSuggestion}
                  autoApplied={!niUnitTouched && Boolean(niUnitSuggestion?.strong)}
                  onChange={(u) => {
                    setNiUnitTouched(true);
                    setNiUnit(u);
                  }}
                />
              </div>
              <div>
                <label htmlFor="ni-pack" className="t-label">
                  В коробке, {niUnit.trim() || 'шт'}
                  {autoTag('pack')}
                </label>
                <input
                  id="ni-pack"
                  type="number"
                  min={1}
                  max={MAX_PACK}
                  value={niPack}
                  onChange={(e) => {
                    setNiPack(e.target.value);
                    unmarkAuto('pack');
                  }}
                  className="t-input w-full tabular-nums"
                />
              </div>
            </div>
            <div className={`grid grid-cols-1 gap-3 ${costs ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
              {costs && (
              <div>
                <label htmlFor="ni-cost" className="t-label">Закуп за 1 {niUnit.trim() || 'шт'}, ₸</label>
                <input
                  id="ni-cost"
                  type="number"
                  min={0}
                  value={niCost}
                  onChange={(e) => setNiCost(e.target.value)}
                  placeholder="Офис заполнит"
                  className="t-input w-full tabular-nums"
                />
                {Number(niCost) > 0 && Number(niQty) > 0 && (
                  <div className="mt-1 text-[12px] text-muted tabular-nums">
                    Сумма: {formatTenge(Number(niCost) * Math.floor(Number(niQty)))}
                  </div>
                )}
              </div>
              )}
              <div>
                <label htmlFor="ni-cat" className="t-label">
                  Категория{autoTag('category')}
                </label>
                <CreatableSelect
                  id="ni-cat"
                  ariaLabel="Категория"
                  title="Категория"
                  value={niCategory}
                  onChange={(v) => {
                    setNiCategory(v);
                    unmarkAuto('category');
                  }}
                  options={categoryOptions.map((c) => ({ value: c }))}
                  emptyLabel="Без категории"
                  newLabel="+ Новая категория…"
                />
              </div>
              <div>
                <label htmlFor="ni-shelf" className="t-label">
                  Полка{autoTag('shelf')}
                </label>
                <input
                  id="ni-shelf"
                  value={niShelf}
                  onChange={(e) => {
                    setNiShelf(e.target.value);
                    unmarkAuto('shelf');
                  }}
                  placeholder="А-01"
                  className="t-input w-full"
                />
              </div>
            </div>
          </form>
        </TarmaqModal>

        {/* Модалка проведения и оплаты поставщику */}
        <TarmaqModal
          open={postOpen}
          onClose={() => setPostOpen(false)}
          title={`Провести ${receipt.receipt_number}`}
          subtitle={`${receipt.supplier_name || 'Без поставщика'} · ${items.length} поз. · ${totalUnits}`}
          icon={<CheckCircle2 className="h-5 w-5" />}
          maxWidthClass="max-w-md"
          footer={
            <>
              <button type="button" onClick={() => setPostOpen(false)} className="t-btn-secondary">
                Отмена
              </button>
              <button type="button" disabled={posting} onClick={() => void executePost(false)} className="t-btn-success">
                {posting ? 'Проводим…' : 'Провести и обновить склад'}
              </button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="rounded-[12px] bg-fill/80 px-4 py-3 flex items-center justify-between">
              <span className="text-[14px] text-muted">Сумма приёмки</span>
              <span className="text-[20px] font-bold tabular-nums text-ink">{formatTenge(receipt.total_cost)}</span>
            </div>

            <div>
              <div className="t-label">Расчёт с поставщиком</div>
              <SegmentedControl
                label="Оплата поставщику"
                size="md"
                layout="fill"
                value={postPayMode}
                onChange={(v) => setPostPayMode(v as PayMode)}
              >
                <SegmentedControlItem value="debt" label="В долг" isDisabled={!receipt.supplier_id} />
                <SegmentedControlItem value="full" label="Оплачено" />
                <SegmentedControlItem value="partial" label="Частично" isDisabled={!receipt.supplier_id} />
              </SegmentedControl>
              {!receipt.supplier_id && (
                <div className="text-[12px] text-muted mt-1.5">
                  Чтобы записать долг, сначала укажите поставщика в шапке приёмки.
                </div>
              )}
            </div>

            {postPayMode === 'partial' && (
              <div>
                <label className="t-label">Сколько оплатили сейчас, ₸</label>
                <input
                  type="number"
                  min={0}
                  max={receipt.total_cost}
                  value={postPaidAmount}
                  onChange={(e) => setPostPaidAmount(e.target.value)}
                  placeholder="0"
                  className="t-input w-full tabular-nums font-semibold"
                />
                <div className="text-[12px] text-muted mt-1 tabular-nums">
                  В долг пойдёт: {formatTenge(Math.max(0, receipt.total_cost - (Number(postPaidAmount) || 0)))}
                </div>
              </div>
            )}

            {postPayMode !== 'debt' && (
              <div>
                <div className="t-label">Способ оплаты</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {PAY_METHODS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPostPayMethod(m.id)}
                      className={`h-10 rounded-[10px] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        postPayMethod === m.id ? 'bg-navy text-white' : 'bg-fill text-ink hover:bg-fill-2'
                      }`}
                    >
                      <PayIcon mode={m.id} className="h-4 w-4" />
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </TarmaqModal>

        {/* Выбор товара при одинаковом штрихкоде */}
        <BarcodePickerModal
          open={Boolean(ambiguous)}
          code={ambiguous?.code || ''}
          subtitle="Выберите, какой именно вариант пришёл от поставщика"
          candidates={ambiguous?.candidates || []}
          onPick={(cand) => {
            if (!ambiguous) return;
            const { code, times } = ambiguous;
            setAmbiguous(null);
            void scanToReceipt(code, cand.id, times);
          }}
          onClose={() => setAmbiguous(null)}
        />

        {/* Модалка редактирования шапки */}
        <TarmaqModal
          open={receiptFormOpen}
          onClose={() => setReceiptFormOpen(false)}
          title={rfEditId ? `Реквизиты ${receipt.receipt_number}` : 'Новая приёмка'}
          maxWidthClass="max-w-md"
          footer={
            <>
              <button type="button" onClick={() => setReceiptFormOpen(false)} className="t-btn-secondary">
                Отмена
              </button>
              <button type="submit" form="receipt-header-form" disabled={savingReceiptForm} className="t-btn-primary">
                {savingReceiptForm ? 'Сохраняем…' : 'Сохранить'}
              </button>
            </>
          }
        >
          <form id="receipt-header-form" onSubmit={submitReceiptForm} className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="t-label !mb-0">Поставщик</label>
                <button
                  type="button"
                  onClick={() => {
                    setReceiptFormOpen(false);
                    openSupplierModal();
                  }}
                  className="text-[12px] font-semibold text-accent hover:underline cursor-pointer"
                >
                  + Новый поставщик
                </button>
              </div>
              <Select
                ariaLabel="Поставщик"
                value={rfSupplierId}
                onChange={setRfSupplierId}
                options={[
                  { value: '', label: 'Без поставщика (ввод остатков)' },
                  ...suppliers.map((s) => ({ value: String(s.id), label: s.name }))
                ]}
              />
            </div>
            <div>
              <label className="t-label">№ накладной поставщика</label>
              <input
                value={rfDoc}
                onChange={(e) => setRfDoc(e.target.value)}
                placeholder="Например: №482 от 09.12"
                className="t-input w-full"
              />
            </div>
            <div>
              <label className="t-label">Комментарий</label>
              <input
                value={rfComment}
                onChange={(e) => setRfComment(e.target.value)}
                placeholder="Машина, водитель, особенности поставки"
                className="t-input w-full"
              />
            </div>
          </form>
        </TarmaqModal>
      </div>
    );
  }

  // ==================== СПИСОК ПРИЁМОК И ПОСТАВЩИКОВ ====================
  return (
    <div className="space-y-3">
      <div className={`kpi-strip grid-cols-2 ${costs ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <KpiCard
          label="На складе"
          value={String(kpis.openCnt)}
          hint="Идёт сканирование"
          progress={
            kpis.openCnt + kpis.reviewCnt > 0 ? kpis.reviewCnt / (kpis.openCnt + kpis.reviewCnt) : undefined
          }
        />
        <KpiCard
          label="Ждут офис"
          value={String(kpis.reviewCnt)}
          hint="Проверить цены и провести"
          tone={kpis.reviewCnt > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="Проведено"
          value={String(kpis.postedCnt)}
          hint={costs && kpis.postedSum > 0 ? `На ${formatTenge(kpis.postedSum)}` : kpis.postedCnt > 0 ? 'Остатки обновлены' : 'Ещё нет приходов'}
          tone="success"
        />
        {costs && (
          <KpiCard
            label="Долг поставщикам"
            value={formatTenge(kpis.supplierDebt)}
            hint={kpis.debtors > 0 ? `Поставщиков с долгом: ${kpis.debtors}` : 'Всё оплачено'}
            tone={kpis.supplierDebt > 0 ? 'danger' : 'default'}
          />
        )}
      </div>

      <div className="t-toolbar">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          {costs && (
          <div className="max-w-full overflow-x-auto no-scrollbar">
            <div className="w-max">
              <SegmentedControl
                label="Раздел приёмки и поставщиков"
                size="md"
                value={topTab}
                onChange={(v) => setTopTab(v as TopTab)}
              >
                <SegmentedControlItem value="receipts" label="Приёмки" icon={<Truck className="h-3.5 w-3.5" />} />
                <SegmentedControlItem
                  value="suppliers"
                  label="Поставщики и долги"
                  icon={<Building2 className="h-3.5 w-3.5" />}
                />
              </SegmentedControl>
            </div>
          </div>
          )}

          <div className="relative flex-1 min-w-[180px] max-w-md">
            <Search className="h-4 w-4 text-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={topTab === 'receipts' ? 'Поиск приёмки' : 'Поиск поставщика'}
              placeholder={topTab === 'receipts' ? 'Номер ПР, поставщик или накладная' : 'Название, БИН, город или телефон'}
              className="t-input w-full !pl-9"
            />
          </div>
        </div>

        {topTab === 'receipts' ? (
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <div className="max-w-full overflow-x-auto no-scrollbar">
              <div className="w-max">
                <SegmentedControl
                  label="Фильтр статуса приёмок"
                  size="md"
                  value={receiptFilter}
                  onChange={(v) => setReceiptFilter(v as ReceiptFilter)}
                >
                  <SegmentedControlItem value="all" label="Все" />
                  <SegmentedControlItem value="open" label="Склад" />
                  <SegmentedControlItem value="review" label="Офис" />
                  <SegmentedControlItem value="posted" label="Проведено" />
                </SegmentedControl>
              </div>
            </div>
            <button type="button" onClick={openCreateReceipt} className="t-btn-primary">
              <Plus className="h-4 w-4" />
              Приёмка
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOnlyDebtSuppliers((v) => !v)}
              aria-pressed={onlyDebtSuppliers}
              className={`t-btn-secondary ${onlyDebtSuppliers ? 'is-on-danger' : ''}`}
            >
              С долгом ({kpis.debtors})
            </button>
            <button type="button" onClick={() => openSupplierModal()} className="t-btn-primary">
              <Plus className="h-4 w-4" />
              Поставщик
            </button>
          </div>
        )}
      </div>

      {topTab === 'receipts' ? (
        <div className="t-panel overflow-hidden">
          <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
            <table className="t-table">
              <thead className="max-sm:hidden">
                <tr>
                  <th className="text-left">Приёмка</th>
                  <th className="text-left">Поставщик</th>
                  <th className="text-left max-lg:hidden">Создана</th>
                  <th className="text-left">Статус</th>
                  <th className="text-right max-sm:hidden">Позиций</th>
                  {costs && <th className="text-right">Сумма</th>}
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {filteredReceipts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center !py-12 text-[14px] text-muted">
                      {receipts.length === 0
                        ? 'Приёмок ещё нет. Нажмите «+ Приёмка», чтобы принять поставку или ввести остатки'
                        : 'Ничего не найдено'}
                    </td>
                  </tr>
                ) : (
                  filteredReceipts.map((r) => {
                    const meta = STATUS_META[r.status];
                    return (
                      <tr
                        key={r.id}
                        onClick={() => void openReceipt(r.id)}
                        className="cursor-pointer"
                      >
                        <td className="font-semibold tabular-nums whitespace-nowrap">
                          <div>{r.receipt_number}</div>
                          {r.supplier_doc && (
                            <div className="text-[11px] font-normal text-muted">{r.supplier_doc}</div>
                          )}
                        </td>
                        <td>
                          <div className="font-medium text-ink">{r.supplier_name || 'Без поставщика'}</div>
                          <div className="sm:hidden text-[12px] text-muted mt-0.5 flex items-center gap-1.5 flex-wrap">
                            <span className={`t-badge ${meta.badge}`}>{meta.label}</span>
                            <span>{r.items_count || 0} поз.</span>
                          </div>
                        </td>
                        <td className="text-[13px] text-muted whitespace-nowrap max-lg:hidden">
                          {formatWhen(r.created_at)}
                        </td>
                        <td className="max-sm:hidden">
                          <span className={`t-badge ${meta.badge}`}>{meta.label}</span>
                          {(r.new_count || 0) > 0 && r.status !== 'posted' && (
                            <span className="ml-1.5 text-[11px] text-accent font-medium">+{r.new_count} нов.</span>
                          )}
                        </td>
                        <td className="text-right tabular-nums text-[13px] text-muted whitespace-nowrap max-sm:hidden">
                          {r.items_count || 0} поз. · {r.total_qty || 0} шт
                        </td>
                        {costs && (
                          <td className="text-right font-semibold tabular-nums whitespace-nowrap">
                            {formatTenge(r.total_cost)}
                          </td>
                        )}
                        <td className="text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={loadingActive}
                            onClick={(e) => {
                              e.stopPropagation();
                              void openReceipt(r.id);
                            }}
                            className={r.status === 'review' && acc.canPrice ? 't-btn-primary t-btn-sm' : 't-btn-secondary t-btn-sm'}
                          >
                            {r.status === 'review' && acc.canPrice ? 'Проверить' : r.status === 'open' ? 'Принимать' : 'Открыть'}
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
      ) : (
        <div className="t-panel overflow-hidden">
          <div className="lg:max-h-[calc(100vh-280px)] lg:overflow-auto">
            <table className="t-table">
              <thead className="max-sm:hidden">
                <tr>
                  <th className="text-left">Поставщик</th>
                  <th className="text-left max-lg:hidden">БИН / город</th>
                  <th className="text-left max-md:hidden">Телефон</th>
                  <th className="text-right max-lg:hidden">Приёмок</th>
                  <th className="text-right">Наш долг</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {filteredSuppliers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center !py-12 text-[14px] text-muted">
                      Поставщиков нет
                    </td>
                  </tr>
                ) : (
                  filteredSuppliers.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <div className="font-semibold text-ink">{s.name}</div>
                        {s.notes && <div className="text-[12px] text-muted truncate max-w-xs">{s.notes}</div>}
                      </td>
                      <td className="text-[13px] text-muted max-lg:hidden tabular-nums">
                        {[s.bin, s.city].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="text-[13px] text-ink max-md:hidden tabular-nums">{s.phone || '—'}</td>
                      <td className="text-right tabular-nums text-[13px] text-muted max-lg:hidden">
                        {s.receipts_count || 0}
                      </td>
                      <td
                        className={`text-right font-semibold tabular-nums whitespace-nowrap ${
                          s.debt > 0 ? 'text-danger' : 'text-muted font-normal'
                        }`}
                      >
                        {s.debt > 0 ? formatTenge(s.debt) : 'нет'}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {s.debt > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPaySup(s);
                                setPaySupAmount(String(Math.round(s.debt)));
                                setPaySupMethod('cash');
                                setPaySupNote('');
                              }}
                              className="t-btn-primary t-btn-sm"
                            >
                              <Wallet className="h-3.5 w-3.5" />
                              Оплатить
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void openSupplierLedger(s)}
                            className="t-btn-secondary t-btn-sm"
                          >
                            <History className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">История</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openSupplierModal(s)}
                            aria-label={`Изменить ${s.name}`}
                            className="t-btn-secondary t-btn-sm !px-2.5"
                          >
                            <Pencil className="h-3.5 w-3.5" />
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

      {/* Модалка новой приёмки */}
      <TarmaqModal
        open={receiptFormOpen}
        onClose={() => setReceiptFormOpen(false)}
        title="Новая приёмка"
        subtitle="Склад отсканирует товар, затем офис проверит цены и проведёт"
        icon={<Truck className="h-5 w-5" />}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setReceiptFormOpen(false)} className="t-btn-secondary">
              Отмена
            </button>
            <button type="submit" form="create-receipt-form" disabled={savingReceiptForm} className="t-btn-primary">
              {savingReceiptForm ? 'Создаём…' : 'Начать приёмку'}
            </button>
          </>
        }
      >
        <form id="create-receipt-form" onSubmit={submitReceiptForm} className="space-y-3">
          <div>
            <label className="t-label">Поставщик</label>
            <Select
              ariaLabel="Поставщик"
              value={rfSupplierId}
              onChange={setRfSupplierId}
              options={[
                { value: '', label: 'Без поставщика (ввод остатков)' },
                ...suppliers.map((s) => ({ value: String(s.id), label: s.name }))
              ]}
            />
          </div>
          <div>
            <label className="t-label">№ накладной поставщика</label>
            <input
              value={rfDoc}
              onChange={(e) => setRfDoc(e.target.value)}
              placeholder="Например: №482 от 09.12"
              className="t-input w-full"
            />
          </div>
          <div>
            <label className="t-label">Кто принимает</label>
            <input
              value={staffName}
              onChange={(e) => {
                setStaffName(e.target.value);
                saveStaff(e.target.value);
              }}
              placeholder="Имя кладовщика или менеджера"
              className="t-input w-full"
            />
          </div>
          <div>
            <label className="t-label">Комментарий</label>
            <input
              value={rfComment}
              onChange={(e) => setRfComment(e.target.value)}
              placeholder="Необязательно"
              className="t-input w-full"
            />
          </div>
        </form>
      </TarmaqModal>

      {/* Модалка поставщика */}
      <TarmaqModal
        open={supFormOpen}
        onClose={() => setSupFormOpen(false)}
        title={sfId ? 'Изменить поставщика' : 'Новый поставщик'}
        icon={<Building2 className="h-5 w-5" />}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setSupFormOpen(false)} className="t-btn-secondary">
              Отмена
            </button>
            <button type="submit" form="supplier-form" disabled={savingSup || !sfName.trim()} className="t-btn-primary">
              {savingSup ? 'Сохраняем…' : 'Сохранить'}
            </button>
          </>
        }
      >
        <form id="supplier-form" onSubmit={saveSupplier} className="space-y-3">
          <div>
            <label className="t-label">Название *</label>
            <input required autoFocus value={sfName} onChange={(e) => setSfName(e.target.value)} className="t-input w-full" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="t-label">БИН / ИИН (12 цифр)</label>
              <input
                inputMode="numeric"
                maxLength={12}
                value={sfBin}
                onChange={(e) => setSfBin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                className="t-input w-full tabular-nums"
              />
            </div>
            <div>
              <label className="t-label">Город</label>
              <input value={sfCity} onChange={(e) => setSfCity(e.target.value)} className="t-input w-full" />
            </div>
          </div>
          <div>
            <label className="t-label">Телефон</label>
            <input
              type="tel"
              value={sfPhone}
              onChange={(e) => setSfPhone(cleanPhoneInput(e.target.value))}
              placeholder="+7 701 123 45 67"
              className="t-input w-full tabular-nums"
            />
          </div>
          {!sfId && (
            <div>
              <label className="t-label">Начальный долг (если уже должны), ₸</label>
              <input
                type="number"
                min={0}
                value={sfDebt}
                onChange={(e) => setSfDebt(e.target.value)}
                placeholder="0"
                className="t-input w-full tabular-nums"
              />
            </div>
          )}
          <div>
            <label className="t-label">Примечание</label>
            <input value={sfNotes} onChange={(e) => setSfNotes(e.target.value)} className="t-input w-full" />
          </div>
        </form>
      </TarmaqModal>

      {/* Модалка оплаты поставщику */}
      <TarmaqModal
        open={Boolean(paySup)}
        onClose={() => setPaySup(null)}
        title="Оплата поставщику"
        subtitle={paySup ? `${paySup.name} · долг ${formatTenge(paySup.debt)}` : undefined}
        icon={<Wallet className="h-5 w-5" />}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button type="button" onClick={() => setPaySup(null)} className="t-btn-secondary">
              Отмена
            </button>
            <button type="submit" form="pay-supplier-form" disabled={savingPaySup} className="t-btn-primary">
              {savingPaySup ? 'Записываем…' : 'Провести оплату'}
            </button>
          </>
        }
      >
        <form id="pay-supplier-form" onSubmit={submitSupplierPay} className="space-y-3">
          <div>
            <label className="t-label">Сумма, ₸</label>
            <input
              type="number"
              min={1}
              max={paySup?.debt || MAX_PRICE}
              required
              autoFocus
              value={paySupAmount}
              onChange={(e) => setPaySupAmount(e.target.value)}
              className="t-input w-full tabular-nums font-semibold"
            />
          </div>
          <div>
            <div className="t-label">Способ оплаты</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {PAY_METHODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPaySupMethod(m.id)}
                  className={`h-10 rounded-[10px] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    paySupMethod === m.id ? 'bg-navy text-white' : 'bg-fill text-ink hover:bg-fill-2'
                  }`}
                >
                  <PayIcon mode={m.id} className="h-4 w-4" />
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="t-label">Комментарий</label>
            <input
              value={paySupNote}
              onChange={(e) => setPaySupNote(e.target.value)}
              placeholder="Например: расчёт за прошлую поставку"
              className="t-input w-full"
            />
          </div>
        </form>
      </TarmaqModal>

      {/* Модалка истории расчётов с поставщиком */}
      <TarmaqModal
        open={Boolean(ledgerSup)}
        onClose={() => setLedgerSup(null)}
        title={ledgerSup?.supplier.name || 'История поставщика'}
        subtitle={ledgerSup ? `Текущий долг: ${formatTenge(ledgerSup.supplier.debt)}` : undefined}
        icon={<History className="h-5 w-5" />}
        maxWidthClass="max-w-lg"
      >
        {ledgerSup && (
          <div className="space-y-3">
            {ledgerSup.transactions.length === 0 ? (
              <div className="py-10 text-center text-[14px] text-muted">Операций ещё не было</div>
            ) : (
              <div className="rounded-[12px] border border-line overflow-hidden">
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left">Дата</th>
                      <th className="text-left">Операция</th>
                      <th className="text-right">Сумма</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledgerSup.transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="text-[12px] text-muted tabular-nums whitespace-nowrap">
                          {formatDateTime(tx.created_at)}
                        </td>
                        <td>
                          <div className="text-[13px] font-medium text-ink flex items-center gap-1.5">
                            {tx.payment_method && (
                              <PayIcon mode={payIconModeOfMethod(tx.payment_method)} className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {SUPPLIER_TX_LABELS[tx.type] || tx.type}
                              {tx.payment_method && ` · ${paymentMethodLabel(tx.payment_method)}`}
                            </span>
                          </div>
                          {tx.note && <div className="text-[11px] text-muted">{tx.note}</div>}
                        </td>
                        <td
                          className={`text-right font-semibold tabular-nums whitespace-nowrap ${
                            tx.type === 'payment' ? 'text-success' : 'text-danger'
                          }`}
                        >
                          {tx.type === 'payment' ? `−${formatTenge(tx.amount)}` : `+${formatTenge(tx.amount)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </TarmaqModal>
    </div>
  );
}
