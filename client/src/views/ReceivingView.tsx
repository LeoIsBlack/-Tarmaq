import { useDetailLoader } from '../hooks/useDetailLoader';
import { ScreenSkeleton } from '../components/StoreSkeleton';
import { SectionSearch } from '../components/SectionSearch';
import { VStack } from '@astryxdesign/core/VStack';
import { SectionEmptyArt, SectionHero, SectionSummary } from '../components/SectionHero';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import {
  BookOpen,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Minus,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  ScanLine,
  Send,
  Tag,
  Trash2
} from 'lucide-react';
import type { Product, Receipt, ReceiptDetails, ReceiptItem, SectionStart, Supplier } from '../types';
import {
  ApiError,
  apiFetch,
  formatDateTime,
  formatTenge,
  formatWhen,
  goodsCount, plural,
  hasPhysicalKeyboard,
  formatMarkup,
  markupPercent,
  productLabel,
  stockHint,
  showName
} from '../lib/api';
import { useShellPage } from '../lib/back';
import { feedbackError } from '../lib/feedback';
import { MAX_PRICE, normalizeBarcode } from '../lib/limits';
import { matchesPhone } from '../lib/search';
import { KpiCard, MoreRow, useIsPhone, useListPart } from '../components/ui';
import { Select } from '../components/Select';
import { ScanButton } from '../components/ScanButton';
import { chooseDialog, confirmDialog } from '../components/ConfirmDialog';
import { MenuButton } from '../components/Menu';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { Banner } from '../components/ui21st/Banner';
import { HoldButton, stepTo, useNumberPop } from '../components/HoldButton';
import { haptic } from '../lib/haptics';
import { ExpiryInput } from '../components/ExpiryInput';
import { ReceiptItemSheet } from '../components/ReceiptItemSheet';
import { ReceiptFormSheet, ReceiptPostSheet } from '../components/ReceiptSheets';
import { SupplierCard, SupplierFormSheet, SupplierPaySheet } from '../components/SupplierSheets';
import { ProductCardModal } from '../components/ProductCardModal';
import { productToDraft, type ProductCardDraft } from '../lib/productDraft';
import { compressImageFile } from '../lib/photo';
import { unitsSummary } from '../lib/units';
import { CatalogPickerModal } from '../components/CatalogPickerModal';
import { formatPhone, useAccess } from '../lib/auth';

interface ReceivingViewProps {
  isActive?: boolean;
  start?: SectionStart | null;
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
type ReceiptFilter = 'all' | 'open' | 'review' | 'posted' | 'cancelled';

const STATUS_META: Record<Receipt['status'], { label: string; badge: string }> = {
  open: { label: 'Идёт приёмка', badge: 'badge-info' },
  review: { label: 'Ждёт офис', badge: 'badge-warning' },
  posted: { label: 'Проведена', badge: 'badge-success' },
  cancelled: { label: 'Отменена', badge: 'badge-neutral' }
};

const RECEIPT_FILTERS: { value: ReceiptFilter; label: string }[] = [
  { value: 'all', label: 'Все приёмки' },
  { value: 'open', label: 'Идёт приёмка' },
  { value: 'review', label: 'Ждут офис' },
  { value: 'posted', label: 'Проведённые' },
  { value: 'cancelled', label: 'Отменённые' }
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
  const ref = useRef<HTMLInputElement>(null);
  useNumberPop(ref, value ?? 0);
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
      ref={ref}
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
  isActive = true,
  start,
  receipts,
  suppliers,
  products,
  onRefreshAll,
  onPrintLabels,
  onNotify
}: ReceivingViewProps) {
  const isPhone = useIsPhone();
  const [topTab, setTopTab] = useState<TopTab>(start?.view === 'suppliers' ? 'suppliers' : 'receipts');
  const [receiptFilter, setReceiptFilter] = useState<ReceiptFilter>('all');
  const [search, setSearch] = useState('');
  const [onlyDebtSuppliers, setOnlyDebtSuppliers] = useState(false);

  // Открытая приёмка
  const [active, setActive] = useState<ReceiptDetails | null>(null);
  const { opening, load, cancel } = useDetailLoader<ReceiptDetails>(isActive);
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

  // Окно «Поставщик и накладная»: новая приёмка или правка открытой
  const [receiptForm, setReceiptForm] = useState<'new' | 'edit' | null>(start?.view === 'new-receipt' ? 'new' : null);

  // Лист «Новый товар»: каждое открытие — с чистого листа (key)
  const [itemSheet, setItemSheet] = useState<{ key: number; item: ReceiptItem | null; prefill: { code?: string; name?: string } }>({
    key: 0,
    item: null,
    prefill: {}
  });
  const [itemSheetOpen, setItemSheetOpen] = useState(false);
  // Карточка товара из каталога, открытая прямо из приёмки
  const [catalogDraft, setCatalogDraft] = useState<ProductCardDraft | null>(null);
  // Окно «Из каталога»
  const [pickerOpen, setPickerOpen] = useState(false);

  const categoryOptions = useMemo(
    () =>
      Array.from(new Set(products.map((p) => (p.category || '').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'ru')
      ),
    [products]
  );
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
  const flashRow = useCallback((id: number, delta: number, quiet = false) => {
    setLastScanId(id);
    setScanFlash((prev) => ({ id, n: (prev?.n || 0) + 1, delta }));
    if (!quiet) haptic('tap');
  }, []);

  // Модалка выбора при совпадении штрихкода (оригинал / копия)

  const [postOpen, setPostOpen] = useState(false);

  // Поставщики: карточка, правка и оплата долга
  const [supplierCardId, setSupplierCardId] = useState<number | null>(null);
  const [supplierForm, setSupplierForm] = useState<{ open: boolean; supplier: Supplier | null }>({ open: false, supplier: null });
  const [paySupplier, setPaySupplier] = useState<Supplier | null>(null);
  const cardSupplier = suppliers.find((s) => s.id === supplierCardId) ?? null;

  const openReceipt = useCallback(
    async (id: number) => {
      try {
        const data = await load(`/api/receipts/${id}`);
        if (!data) return;
        setActive(data);
        setLastScanId(null);
      } catch (err) {
        onNotify('error', 'Не удалось открыть приёмку', err instanceof Error ? err.message : undefined);
      }
    },
    [onNotify, load]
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

  const receiptPage = useListPart(filteredReceipts, `${receiptFilter}|${search}`);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (onlyDebtSuppliers && (s.debt || 0) <= 0) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.city.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        matchesPhone(s.phone, q) ||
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
  const openNewProductModal = (code = '', name = '') => {
    setItemSheet((s) => ({ key: s.key + 1, item: null, prefill: { code, name } }));
    setItemSheetOpen(true);
  };

  // Новый товар уже в приёмке: тот же лист, но с его данными — можно поправить до проведения
  const openEditNewItem = (it: ReceiptItem) => {
    setItemSheet((s) => ({ key: s.key + 1, item: it, prefill: {} }));
    setItemSheetOpen(true);
  };

  /** Такой товар уже есть в каталоге: добавляем его, а новый штрихкод запоминаем за ним */
  const addAsExisting = async (p: Product, qty: number, bindCode: string) => {
    if (bindCode) {
      try {
        await apiFetch(`/api/products/${p.id}/barcodes`, { method: 'POST', body: JSON.stringify({ code: bindCode, qty: 1 }) });
        onNotify('info', `Штрихкод ${bindCode} запомнили`, `Теперь скан сразу добавит «${productLabel(p)}»`);
        void onRefreshAll();
      } catch (err) {
        onNotify('warning', 'Штрихкод не привязался', err instanceof Error ? err.message : undefined);
      }
    }
    await addExistingProduct(p, qty);
    setItemSheetOpen(false);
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
      } catch (err) {
        feedbackError();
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
          const list = payload?.candidates || [];
          // Один штрихкод у оригинала и копии: кто принимает, тот и видит, что привезли
          const id = await chooseDialog<number>({
            title: 'Какой товар привезли?',
            message: `Штрихкод ${code} у ${goodsCount(list.length, 'gen')}`,
            options: list.map((c) => ({
              value: c.product_id,
              label: productLabel(c),
              hint: stockHint({ brand: c.brand, stock: c.stock ?? 0, unit: c.unit || 'шт' }),
              side: (c.qty || 1) > 1 ? `+${c.qty} ${c.unit || 'шт'}` : undefined,
              image: c.photo || ''
            }))
          });
          if (id) await scanToReceipt(code, id, times);
          return;
        }
        if (err instanceof ApiError && err.code === 'UNKNOWN_CODE') {
          setScanInput('');
          openNewProductModal(code);
          return;
        }
        onNotify('error', 'Товар не добавлен', err instanceof Error ? err.message : undefined);
      }
    },
    [active, onNotify, flashRow]
  );

  const isEditable = active && (active.receipt.status === 'open' || active.receipt.status === 'review');
  useBarcodeWedge(
    (code) => void scanToReceipt(code),
    // Пока открыто любое окно поверх приёмки, скан не должен молча добавлять строки под ним
    Boolean(isActive && isEditable && !itemSheetOpen && !receiptForm && !postOpen && !catalogDraft && !pickerOpen)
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
        lines.length === 1 ? `+${lines[0].qty} ${lines[0].product.unit}` : `Добавлено: ${goodsCount(lines.length)}`,
        lines.length === 1 ? productLabel(lines[0].product) : `Всего ${units.toLocaleString('ru-RU')} ед.`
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
      if (hasPhysicalKeyboard()) scanRef.current?.focus({ preventScroll: true });
    } catch (err) {
      onNotify('error', 'Не удалось добавить товар', err instanceof Error ? err.message : undefined);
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
    // Отклик уже дала сама кнопка
    if (delta > 0) flashRow(it.id, delta, true);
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

  /** «+» и «−» с удержанием: счёт бежит всё более крупным шагом */
  const holdQty = (it: ReceiptItem, dir: 1 | -1, size: number): boolean => {
    const have = pendingQtyRef.current[it.id] ?? it.qty;
    const next = Math.max(0, stepTo(have, dir, size));
    if (next === have) return false;
    stepQty(it, next - have);
    return true;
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

  /** Нажали на показатель: приёмки этого вида; ещё раз — снова все */
  const toggleReceipts = (filter: ReceiptFilter) => {
    setSearch('');
    setReceiptFilter(!search && topTab === 'receipts' && receiptFilter === filter ? 'all' : filter);
    setTopTab('receipts');
  };
  const changeStaffName = (name: string) => {
    setStaffName(name);
    saveStaff(name);
  };

  // ---------- Действия с приёмкой ----------
  // Новую приёмку открыли и ушли, ничего не приняв и не вписав, — пустую в журнале не оставляем
  const createdHere = useRef<number | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const dropIfEmpty = () => {
    const a = activeRef.current;
    if (!a || createdHere.current !== a.receipt.id) return;
    const r = a.receipt;
    if (r.status !== 'open' || a.items.length > 0 || r.supplier_id || r.supplier_doc || r.comment) return;
    createdHere.current = null;
    void apiFetch(`/api/receipts/${r.id}`, { method: 'DELETE' })
      .then(onRefreshAll)
      .catch(() => undefined);
  };
  const dropRef = useRef(dropIfEmpty);
  dropRef.current = dropIfEmpty;
  useEffect(() => () => dropRef.current(), []);
  const leaveReceipt = () => {
    cancel();
    dropIfEmpty();
    setActive(null);
  };
  const receiptTitle = active?.receipt.receipt_number ?? (opening ? 'Приёмка' : null);
  useShellPage(isActive ? receiptTitle : null, leaveReceipt, () => renderList());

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
          confirmLabel: 'Отменить со списанием',
          danger: true
        });
        if (ok2) await handleUnpostReceipt(true);
        return;
      }
      onNotify('error', 'Не удалось отменить проведение', err instanceof Error ? err.message : undefined);
    }
  };

  // ==================== ОТКРЫТАЯ ПРИЁМКА ====================
  let detail;
  if (active) {
    const { receipt, items } = active;
    const statusMeta = STATUS_META[receipt.status];
    const editable = receipt.status === 'open' || receipt.status === 'review';
    const isPosted = receipt.status === 'posted';
    const lastScannedItem = lastScanId !== null ? items.find((it) => it.id === lastScanId) ?? null : null;
    // Штуки с килограммами не складываем: «120 шт, 15 кг»
    const totalUnits = unitsSummary(items);
    const missingPrice = acc.canPrice ? items.filter((it) => !it.product_id && !(it.new_wholesale_price && it.new_wholesale_price > 0)) : [];
    const missingExpiry = items.filter((it) => Boolean(it.track_expiry) && !it.expiry_date);

    /** Показать строку, в которой чего-то не хватает: подкрутить к ней и раскрыть */
    const showItem = (it: ReceiptItem) => {
      flashRow(it.id, 0);
      setExpandedItemId(it.id);
    };
    const startPost = () => {
      if (missingPrice.length > 0) {
        showItem(missingPrice[0]);
        onNotify('warning', `Укажите цену опт: ${goodsCount(missingPrice.length)}`, missingPrice[0].product_name);
      } else if (missingExpiry.length > 0) {
        showItem(missingExpiry[0]);
        onNotify('warning', `Укажите срок годности: ${goodsCount(missingExpiry.length)}`, missingExpiry[0].product_name);
      } else {
        setPostOpen(true);
      }
    };

    detail = (
      <div className="screen-fill flex flex-col gap-3 lg:pb-6">
        {/* Шапка приёмки */}
        <div className="flex items-start gap-2 pl-1">
          <div className="min-w-0 flex-1">
            {editable ? (
              // Поставщика указывают и меняют прямо здесь: нажали на имя
              <button
                type="button"
                onClick={() => setReceiptForm('edit')}
                className={`relative flex max-w-full items-center gap-2 text-left text-[20px] font-bold leading-6 tracking-tight cursor-pointer after:absolute after:-inset-2 ${
                  receipt.supplier_name ? 'text-ink' : 'text-accent'
                }`}
              >
                <span className="truncate">{receipt.supplier_name || 'Указать поставщика'}</span>
                {receipt.supplier_name && <Pencil className="h-4 w-4 shrink-0 text-faint" />}
              </button>
            ) : (
              <div className="truncate text-[20px] font-bold leading-6 tracking-tight">{receipt.supplier_name || 'Без поставщика'}</div>
            )}
            <div className="mt-1.5 flex items-center gap-2.5 text-[14px] text-muted">
              <span className={`t-badge ${statusMeta.badge}`}>{statusMeta.label}</span>
              {receipt.supplier_doc && <span className="min-w-0 truncate">Накладная {receipt.supplier_doc}</span>}
            </div>
          </div>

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
              aria-label="Напечатать этикетки на приход"
              className="t-btn-primary shrink-0"
            >
              <Tag className="h-4 w-4" />
              <span className="max-sm:hidden">Напечатать этикетки</span>
            </button>
          )}
          {(editable || (isPosted && acc.canPrice)) && (
            <MenuButton
              compact
              label="Ещё действия"
              items={
                isPosted
                  ? [
                      {
                        label: 'Отменить проведение',
                        icon: <RotateCcw className="h-5 w-5" />,
                        onSelect: () => void handleUnpostReceipt(false),
                        danger: true
                      }
                    ]
                  : [
                      { label: 'Поставщик и накладная', icon: <Pencil className="h-5 w-5" />, onSelect: () => setReceiptForm('edit') },
                      ...(acc.canPrice && receipt.status === 'open' && items.length > 0
                        ? [{ label: 'Передать в офис', icon: <Send className="h-5 w-5" />, onSelect: () => void handleSubmitToOffice() }]
                        : []),
                      ...(acc.canPrice && receipt.status === 'review'
                        ? [{ label: 'Вернуть на склад', icon: <RotateCcw className="h-5 w-5" />, onSelect: () => void handleReopenToWarehouse() }]
                        : []),
                      {
                        label: 'Отменить приёмку',
                        icon: <Trash2 className="h-5 w-5" />,
                        onSelect: () => void handleCancelReceipt(),
                        danger: true
                      }
                    ]
              }
            />
          )}
        </div>

        {receipt.comment && (
          <div className="px-1 text-[14px] text-muted break-words">Комментарий: {receipt.comment}</div>
        )}

        {/* Статус-баннеры */}
        {receipt.status === 'review' && !acc.canPrice && (
          <Banner variant="info" size="default" icon={<ClipboardCheck className="h-5 w-5 text-accent" />}>
            <div className="font-semibold text-ink">Отправлено в офис</div>
            <div className="text-[13px] text-muted mt-0.5">
              Офис проверит цены и проведёт приёмку. Забыли товар? Отсканируйте его, он добавится.
            </div>
          </Banner>
        )}
        {receipt.status === 'review' && acc.canPrice && (
          <Banner variant="warning" size="default" icon={<ClipboardCheck className="h-5 w-5 text-warning" />}>
            <div className="font-semibold text-ink">Склад закончил. Проверьте закуп и опт</div>
            <div className="text-[13px] text-muted mt-0.5">
              {[receipt.submitted_by, formatDateTime(receipt.submitted_at)].filter(Boolean).join(', ')}. После проведения остатки
              вырастут, а долг запишется поставщику.
            </div>
          </Banner>
        )}

        {isPosted && (
          <Banner variant="success" size="default" icon={<CheckCircle2 className="h-5 w-5 text-success" />}>
            <div className="font-semibold text-ink">
              Проведена {[formatDateTime(receipt.posted_at), receipt.posted_by].filter(Boolean).join(', ')}
            </div>
            {costs && (
              <div className="text-[13px] text-muted mt-0.5 tabular-nums">
                Сумма {formatTenge(receipt.total_cost)}, оплачено {formatTenge(receipt.paid_amount)}
                {receipt.total_cost - receipt.paid_amount > 0 && (
                  <span className="text-danger font-medium">, в долг {formatTenge(receipt.total_cost - receipt.paid_amount)}</span>
                )}
              </div>
            )}
          </Banner>
        )}

        {receipt.status === 'cancelled' && (
          <Banner variant="danger" size="default">
            <div className="font-semibold text-danger">Приёмка отменена. Остатки не изменились</div>
          </Banner>
        )}

        {/* Панель сканирования и добавления товара */}
        {editable && (
          <div className="t-toolbar !items-start !justify-start">
            <div className="relative flex-1 xl:flex-none xl:w-[300px] 2xl:w-[360px] min-w-[220px]">
              <ScanLine className="h-4 w-4 text-accent absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                placeholder="Название или код"
                aria-label="Скан штрихкода или поиск товара по названию"
                aria-expanded={hitsOpen && scanInput.trim() !== '' && !isCodeQuery}
                className="t-input w-full !pl-9"
              />
              {hitsOpen && scanInput.trim() !== '' && !isCodeQuery && (
                <div
                  // Клик по подсказке не должен сначала закрыть список через blur поля
                  onMouseDown={(e) => e.preventDefault()}
                  className="absolute left-0 right-0 top-[44px] z-30 rounded-[12px] border border-line bg-surface shadow-[0_12px_32px_rgba(0,0,0,0.12)] divide-y divide-line overflow-hidden"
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
                          {[p.barcode, p.shelf ? `полка ${p.shelf}` : '', `остаток ${p.stock} ${p.unit}`].filter(Boolean).join(', ')}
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
                      className="h-8 px-2.5 rounded-[8px] text-[13px] font-semibold text-accent hover:bg-surface inline-flex items-center gap-1.5 cursor-pointer"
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
                      className="ml-auto h-8 px-2.5 rounded-[8px] text-[13px] font-semibold text-ink hover:bg-surface inline-flex items-center gap-1.5 cursor-pointer min-w-0"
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
                className="cart-item-enter hidden min-[1440px]:flex flex-1 min-w-[180px] items-center gap-2.5 rounded-[12px] bg-fill/70 px-3 h-11"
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
                      <span className="text-accent font-semibold">
                        {' '}
                        +{scanFlash.delta} {lastScannedItem.unit}
                      </span>
                    )}
                    , всего {lastScannedItem.qty.toLocaleString('ru-RU')} {lastScannedItem.unit}
                  </span>
                </span>
              </div>
            ) : (
              <div className="hidden min-[1440px]:flex flex-1 min-w-[180px] items-center h-11 px-1 text-[13px] text-muted leading-snug">
                Каждый скан добавляет 1 шт. Сразу пять: наберите 5*штрихкод.
              </div>
            )}

          </div>
        )}

        {/* Телефон и ТСД: карточки вместо широкой таблицы — крупное количество, цены по нажатию */}
        <ul className="min-[1440px]:hidden grid gap-2 md:grid-cols-2 items-start">
          {items.length === 0 ? (
            <li className="md:col-span-2 t-panel px-4 py-10 text-center text-[14px] text-muted">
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
                    'receipt-card t-panel p-3 scroll-mt-24 scroll-mb-52',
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
                        {showName(it.product_name)}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted tabular-nums">
                        {isNew && <span className="t-badge badge-info">Новый</span>}
                        {it.shelf && <span className="t-shelf !h-[18px] !text-[11px]">{it.shelf}</span>}
                        {it.variant && !it.product_name.includes(it.variant) && <span>{it.variant}</span>}
                        {it.current_stock !== null && <span>на складе {it.current_stock} {it.unit}</span>}
                      </span>
                    </button>
                    {editable && (
                      <button
                        type="button"
                        onClick={() => void deleteItem(it)}
                        aria-label={`Удалить строку ${it.product_name}`}
                        className="h-11 w-11 -mr-1.5 shrink-0 rounded-full inline-flex items-center justify-center text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    {editable ? (
                      <span className="relative inline-flex items-center gap-1">
                        <HoldButton
                          onStep={(size) => holdQty(it, -1, size)}
                          disabled={qty <= 0}
                          aria-label="Меньше на 1"
                          className="h-11 w-11 rounded-full bg-accent-soft text-accent flex items-center justify-center active:bg-accent-soft-2 disabled:bg-fill disabled:text-faint cursor-pointer"
                        >
                          <Minus className="h-5 w-5" />
                        </HoldButton>
                        <InlineNumInput
                          value={qty}
                          ariaLabel={`Количество: ${it.product_name}`}
                          className="!h-11 w-[72px] !text-center !text-[17px] font-bold"
                          onCommit={(n) => void patchItem(it.id, { qty: Math.max(0, Math.floor(n || 0)) })}
                        />
                        <HoldButton
                          onStep={(size) => holdQty(it, 1, size)}
                          aria-label="Больше на 1"
                          className="h-11 w-11 rounded-full bg-accent-soft text-accent flex items-center justify-center active:bg-accent-soft-2 cursor-pointer"
                        >
                          <Plus className="h-5 w-5" />
                        </HoldButton>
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
                    </span>
                    {editable && it.pack_size > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          haptic('tap');
                          stepQty(it, it.pack_size);
                        }}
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
                    {boxes > 0 && (
                      <span className="basis-full text-[12px] text-muted tabular-nums">
                        Это {boxes} кор.{rem > 0 ? ` и ${rem} ${it.unit}` : ''}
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
                        caption="Годен до"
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
                    className="mt-1 -mb-1 flex w-full min-h-10 items-center gap-2 rounded-[8px] text-left text-[12px] text-muted tabular-nums cursor-pointer"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {acc.canPrice ? (
                        <>
                          Закуп {it.cost_price > 0 ? formatTenge(it.cost_price) : 'не указан'}
                          {needsPrice ? (
                            <span className="text-danger font-semibold">, нужен опт</span>
                          ) : (
                            `, опт ${wholesale > 0 ? formatTenge(wholesale) : 'не указан'}`
                          )}
                        </>
                      ) : it.track_expiry ? (
                        'Партия'
                      ) : (
                        'Срок годности и партия'
                      )}
                      {it.batch ? `, партия ${it.batch}` : ''}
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
                          className="col-span-2 inline-flex min-h-10 items-center justify-center rounded-[10px] bg-accent-soft px-3 text-[13px] font-semibold text-accent tabular-nums cursor-pointer"
                        >
                          Поставить опт {formatTenge(starterPrice)}: закуп + 25%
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
                            caption="Годен до"
                            onChange={(next) => {
                              if (next !== (it.expiry_date || '')) void patchItem(it.id, { expiry_date: next });
                            }}
                          />
                        </div>
                      )}
                      <label className="col-span-2 block">
                        <span className="t-label !mb-1 !text-[12px]">
                          Номер партии <span className="font-normal text-faint">(необязательно)</span>
                        </span>
                        <input
                          disabled={!editable}
                          defaultValue={it.batch || ''}
                          placeholder="Например: П-12"
                          maxLength={40}
                          onBlur={(e) => {
                            if (e.target.value.trim() !== (it.batch || '')) void patchItem(it.id, { batch: e.target.value.trim() });
                          }}
                          className="t-input w-full !h-10 text-[13px]"
                        />
                      </label>
                    </div>
                  )}
                </li>
              );
            })
          )}
        </ul>

        {/* Таблица позиций приёмки (планшет и компьютер) */}
        <div className="t-panel overflow-hidden hidden min-[1440px]:block">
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
                                className={`group h-11 w-11 rounded-[8px] overflow-hidden shrink-0 hidden sm:flex flex-col items-center justify-center mt-0.5 cursor-pointer transition-colors ${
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
                                      {showName(it.product_name)}
                                      <Pencil className="h-3.5 w-3.5 text-faint group-hover:text-accent shrink-0" />
                                    </button>
                                  ) : (
                                    <span className="font-semibold text-ink leading-snug">{showName(it.product_name)}</span>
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
                                    {showName(it.product_name)}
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
                                {it.current_stock !== null && <span>на складе {it.current_stock} {it.unit}</span>}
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
                                title={mk > 300 ? 'Очень большая наценка. Проверьте, нет ли ошибки в цене' : undefined}
                              >
                                наценка {formatMarkup(mk)}
                                {mk > 300 && ', проверьте'}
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
                                  ? 'Закуп изменился. Пересчитать опт с прежней наценкой'
                                  : 'Поставить опт с наценкой 25 %'
                              }
                              className="mt-1 inline-flex items-center rounded-full bg-accent-soft px-2.5 py-1 text-[12px] font-semibold text-accent hover:bg-accent-soft-2 tabular-nums whitespace-nowrap cursor-pointer"
                            >
                              Поставить {formatTenge(keepMarkupPrice || starterPrice!)}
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
                          <label className="mt-1 flex items-center gap-1.5 text-[12px] text-muted">
                            <span className="shrink-0">Партия:</span>
                            <input
                              disabled={!editable}
                              defaultValue={it.batch || ''}
                              placeholder="не указана"
                              onBlur={(e) => {
                                if (e.target.value.trim() !== (it.batch || '')) {
                                  void patchItem(it.id, { batch: e.target.value.trim() });
                                }
                              }}
                              aria-label={`Партия: ${it.product_name}`}
                              className="min-w-0 flex-1 bg-transparent text-[12px] text-ink placeholder:text-faint focus:outline-none"
                            />
                          </label>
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
                          <td className="text-right align-top pt-1.5">
                            <button
                              type="button"
                              onClick={() => void deleteItem(it)}
                              aria-label={`Удалить строку ${it.product_name}`}
                              className="inline-flex min-h-11 items-center gap-1 rounded-[10px] px-2.5 text-[13px] font-medium text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4 shrink-0" />
                              <span>Убрать</span>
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

        {/* Итог и главное действие всегда под рукой: листать до конца списка не нужно */}
        {editable && items.length > 0 && (
          <div className="screen-bar lg:sticky lg:bottom-3 lg:z-20">
            <div className="t-panel sticky-bar px-4 py-3 sm:px-5">
              {(missingPrice.length > 0 || missingExpiry.length > 0) && (
                <div className="mb-2 flex flex-wrap gap-x-4 gap-y-2 text-[13px] font-medium leading-5 text-danger">
                  {missingPrice.length > 0 && (
                    <button
                      type="button"
                      onClick={() => showItem(missingPrice[0])}
                      className="relative cursor-pointer text-left after:absolute after:-inset-2"
                    >
                      Нет цены опт: {goodsCount(missingPrice.length)}
                    </button>
                  )}
                  {missingExpiry.length > 0 && (
                    <button
                      type="button"
                      onClick={() => showItem(missingExpiry[0])}
                      className="relative cursor-pointer text-left after:absolute after:-inset-2"
                    >
                      Нет срока годности: {goodsCount(missingExpiry.length)}
                    </button>
                  )}
                </div>
              )}
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  {costs && (
                    <div key={receipt.total_cost} className="receipt-total-tick truncate text-[20px] font-bold leading-6 tracking-tight tabular-nums">
                      {formatTenge(receipt.total_cost)}
                    </div>
                  )}
                  <div className={`truncate tabular-nums ${costs ? 'text-[13px] text-muted' : 'text-[16px] font-semibold text-ink'}`}>
                    {goodsCount(items.length)}, {totalUnits}
                  </div>
                </div>
                {acc.canPrice ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void (receipt.status === 'open' ? handleSubmitToOffice() : handleReopenToWarehouse())}
                      className="t-btn-secondary max-md:!hidden"
                    >
                      {receipt.status === 'open' ? 'Передать в офис' : 'Вернуть на склад'}
                    </button>
                    <button type="button" onClick={startPost} className="t-btn-primary max-sm:!px-6">
                      Провести
                    </button>
                  </>
                ) : receipt.status === 'open' ? (
                  <button type="button" onClick={() => void handleSubmitToOffice()} className="t-btn-primary">
                    Передать в офис
                  </button>
                ) : (
                  <button type="button" onClick={() => void handleReopenToWarehouse()} className="t-btn-secondary">
                    Вернуть на склад
                  </button>
                )}
              </div>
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

        <ReceiptItemSheet
          key={itemSheet.key}
          open={itemSheetOpen}
          receiptId={receipt.id}
          item={itemSheet.item}
          prefill={itemSheet.prefill}
          products={products}
          seesCosts={costs}
          onClose={() => setItemSheetOpen(false)}
          onSaved={(details, itemId, delta) => {
            setActive(details);
            flashRow(itemId, delta);
          }}
          onAddExisting={addAsExisting}
          onNextScan={(code) => {
            setItemSheetOpen(false);
            void scanToReceipt(code);
          }}
          onNotify={onNotify}
        />

        <ReceiptPostSheet
          open={postOpen}
          receipt={receipt}
          summary={`${goodsCount(items.length)}, ${totalUnits}`}
          staffName={staffName}
          onClose={() => setPostOpen(false)}
          onPosted={async (res) => {
            setActive(res);
            await onRefreshAll();
            onNotify('success', `Приёмка ${res.receipt.receipt_number} проведена`, 'Остатки на складе обновлены');
          }}
          onSetSupplier={() => {
            setPostOpen(false);
            setReceiptForm('edit');
          }}
          onNotify={onNotify}
        />

        <ReceiptFormSheet
          open={receiptForm === 'edit'}
          receipt={receipt}
          suppliers={suppliers}
          staffName={staffName}
          onStaffName={changeStaffName}
          onClose={() => setReceiptForm(null)}
          onSaved={async (res) => {
            setActive(res);
            await onRefreshAll();
          }}
          onRefresh={onRefreshAll}
          onNotify={onNotify}
        />
      </div>
    );
  }

  const debtSelected = !search && topTab === 'suppliers' && onlyDebtSuppliers;
  // ==================== СПИСОК ПРИЁМОК И ПОСТАВЩИКОВ ====================
  const renderList = () => (
    <div className="space-y-3">
      {/* Число и есть фильтр: нажали — в списке ровно эти приёмки или поставщики с долгом */}
      <SectionSummary>
        <SectionHero
          main={{
            label: 'В работе',
            value: kpis.openCnt,
            hint: 'Сканируют на складе',
            selected: !search && topTab === 'receipts' && receiptFilter === 'open',
            onClick: () => toggleReceipts('open')
          }}
          caption={plural(kpis.openCnt, 'приёмка', 'приёмки', 'приёмок')}
          illustration={{ src: '/brand/receiving.webp', width: 720, height: 480 }}
          metrics={[
            {
              label: 'Ждут офис',
              value: kpis.reviewCnt,
              hint: 'Проверить цены и провести',
              selected: !search && topTab === 'receipts' && receiptFilter === 'review',
              onClick: () => toggleReceipts('review')
            },
            {
              label: 'Проведено',
              value: kpis.postedCnt,
              hint: costs && kpis.postedSum > 0 ? `На ${formatTenge(kpis.postedSum)}` : 'Товар уже в остатках',
              selected: !search && topTab === 'receipts' && receiptFilter === 'posted',
              onClick: () => toggleReceipts('posted')
            }
          ]}
        />
        <VStack gap={3} vAlign="center">
          {costs && (
            <KpiCard
              label="Долг поставщикам"
              value={formatTenge(kpis.supplierDebt)}
              hint={kpis.debtors > 0 ? `Поставщиков: ${kpis.debtors}` : 'Всё оплачено'}
              selected={debtSelected}
              onClick={() => {
                setSearch('');
                setOnlyDebtSuppliers(!debtSelected);
                setTopTab('suppliers');
              }}
            />
          )}
          <section className="t-toolbar">
            {costs && (
              <div className="w-full">
                <SegmentedControl
                  label="Приёмки или поставщики"
                  size="md"
                  layout="fill"
                  value={topTab}
                  onChange={(v) => {
                    setTopTab(v as TopTab);
                    setSearch('');
                  }}
                >
                  <SegmentedControlItem value="receipts" label="Приёмки" />
                  <SegmentedControlItem value="suppliers" label="Поставщики" />
                </SegmentedControl>
              </div>
            )}

            <SectionSearch
              active={isActive && !active}
              label={topTab === 'receipts' ? 'Поиск приёмки' : 'Поиск поставщика'}
              placeholder={isPhone ? 'Поиск' : topTab === 'receipts' ? 'Номер, поставщик' : 'Название или БИН'}
              hints={topTab === 'receipts' ? ['Номер', 'Поставщик'] : ['Название', 'БИН']}
              value={search}
              onChange={setSearch}
            />

            {!isPhone &&
              (topTab === 'receipts' ? (
                <Select<ReceiptFilter>
                  ariaLabel="Какие приёмки показать"
                  value={receiptFilter}
                  onChange={setReceiptFilter}
                  className="w-[170px]"
                  options={RECEIPT_FILTERS}
                />
              ) : (
                <Select<'all' | 'debt'>
                  ariaLabel="Каких поставщиков показать"
                  value={onlyDebtSuppliers ? 'debt' : 'all'}
                  onChange={(v) => setOnlyDebtSuppliers(v === 'debt')}
                  className="w-[190px]"
                  options={[
                    { value: 'all', label: 'Все поставщики' },
                    { value: 'debt', label: 'Кому мы должны' }
                  ]}
                />
              ))}

            <button
              type="button"
              onClick={() => (topTab === 'receipts' ? setReceiptForm('new') : setSupplierForm({ open: true, supplier: null }))}
              className="t-btn-primary"
            >
              <Plus className="h-5 w-5 lg:h-4 lg:w-4" />
              <span className="lg:hidden">{topTab === 'receipts' ? 'Приёмка' : 'Добавить'}</span>
              <span className="max-lg:hidden">{topTab === 'receipts' ? 'Новая приёмка' : 'Новый поставщик'}</span>
            </button>
          </section>
        </VStack>
      </SectionSummary>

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
                  <th className="text-right max-lg:hidden">Принято</th>
                  {costs && <th className="text-right">Сумма</th>}
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {filteredReceipts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center !py-10 px-4 text-[14px] text-muted">
                      {receipts.length === 0 ? (
                        <div className="mx-auto max-w-md space-y-2">
                          <SectionEmptyArt />
                          <div className="text-[16px] font-semibold text-ink">Приёмок пока нет</div>
                          <div>Откройте новую приёмку, когда приедет машина от поставщика, и сканируйте коробки или штуки.</div>
                          <button type="button" onClick={() => setReceiptForm('new')} className="t-btn-primary mt-1">
                            <Plus className="h-4 w-4" />
                            Начать новую приёмку
                          </button>
                        </div>
                      ) : (
                        <div className="mx-auto max-w-md space-y-2">
                          <div className="text-[16px] font-semibold text-ink">
                            {search.trim() ? 'Приёмки по запросу не найдены' : 'В этом фильтре приёмок нет'}
                          </div>
                          <div>Проверьте номер документа, имя поставщика или покажите все статусы приёмок.</div>
                          <button
                            type="button"
                            onClick={() => {
                              setSearch('');
                              setReceiptFilter('all');
                            }}
                            className="t-btn-secondary mt-1"
                          >
                            Показать все приёмки
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  receiptPage.shown.map((r) => {
                    const meta = STATUS_META[r.status];
                    const goods = r.items_count ? goodsCount(r.items_count) : 'пусто';
                    return (
                      <tr key={r.id} onClick={() => void openReceipt(r.id)} className="cursor-pointer">
                        <td className="font-semibold tabular-nums whitespace-nowrap max-sm:hidden">
                          <div>{r.receipt_number}</div>
                          <div className="text-[12px] font-normal text-muted lg:hidden">{formatWhen(r.created_at)}</div>
                          {r.supplier_doc && <div className="text-[12px] font-normal text-muted">{r.supplier_doc}</div>}
                        </td>
                        <td>
                          <div className="sm:hidden flex gap-x-2 text-[12px] text-muted tabular-nums">
                            <span>{r.receipt_number}</span>
                            <span>{formatWhen(r.created_at)}</span>
                          </div>
                          <div className={`font-medium max-sm:font-semibold ${r.supplier_name ? 'text-ink' : 'text-muted'}`}>
                            {r.supplier_name || 'Без поставщика'}
                          </div>
                          <div className="max-sm:hidden lg:hidden text-[12px] text-muted">{goods}</div>
                          <div className="sm:hidden text-[12px] text-muted mt-1 flex items-center gap-1.5 flex-wrap">
                            <span className={`t-badge ${meta.badge}`}>{meta.label}</span>
                            <span>{goods}</span>
                          </div>
                        </td>
                        <td className="text-[13px] text-muted whitespace-nowrap tabular-nums max-lg:hidden">{formatWhen(r.created_at)}</td>
                        <td className="max-sm:hidden">
                          <span className={`t-badge ${meta.badge}`}>{meta.label}</span>
                        </td>
                        <td className="text-right tabular-nums text-[13px] text-muted whitespace-nowrap max-lg:hidden">
                          {r.items_count ? `${goods}, ${(r.total_qty || 0).toLocaleString('ru-RU')} шт` : 'пусто'}
                          {(r.new_count || 0) > 0 && r.status !== 'posted' && r.status !== 'cancelled' && (
                            <div className="text-[12px] text-accent">
                              {r.new_count} {plural(r.new_count || 0, 'новый', 'новых', 'новых')}
                            </div>
                          )}
                        </td>
                        {costs && (
                          <td className="text-right font-semibold tabular-nums whitespace-nowrap">
                            {r.total_cost > 0 ? formatTenge(r.total_cost) : ''}
                          </td>
                        )}
                        <td className="text-right whitespace-nowrap">
                          {/* Телефон и планшет: строка открывается касанием, кнопка не нужна — только стрелка, как в списках iOS */}
                          <ChevronRight className="lg:hidden h-5 w-5 text-faint inline-block" aria-hidden="true" />
                          <button
                            type="button"
                            disabled={opening}
                            onClick={(e) => {
                              e.stopPropagation();
                              void openReceipt(r.id);
                            }}
                            className={`max-lg:!hidden t-btn-secondary t-btn-sm ${r.status === 'review' && acc.canPrice ? 'is-tint' : ''}`}
                          >
                            {r.status === 'review' && acc.canPrice ? 'Проверить' : r.status === 'open' ? 'Продолжить' : 'Открыть'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
                <MoreRow rest={receiptPage.rest} onMore={receiptPage.more} colSpan={7} />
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
                  <th className="text-left max-lg:hidden">Город</th>
                  <th className="text-left max-md:hidden">Телефон</th>
                  <th className="text-right max-lg:hidden">Приёмок</th>
                  <th className="text-right">Мы должны</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {filteredSuppliers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center !py-10 px-4 text-[14px] text-muted">
                      {suppliers.length === 0 ? (
                        <div className="mx-auto max-w-md space-y-2">
                          <div className="text-[16px] font-semibold text-ink">Список поставщиков пока пуст</div>
                          <div>Добавьте первого поставщика, чтобы вести закупки и оплаты по поставкам.</div>
                          <button
                            type="button"
                            onClick={() => setSupplierForm({ open: true, supplier: null })}
                            className="t-btn-primary mt-1"
                          >
                            <Plus className="h-4 w-4" />
                            Добавить поставщика
                          </button>
                        </div>
                      ) : onlyDebtSuppliers && !search.trim() ? (
                        <div className="mx-auto max-w-md space-y-2">
                          <div className="text-[16px] font-semibold text-ink">Долгов перед поставщиками нет</div>
                          <div>По всем проведённым приёмкам расчёты закрыты.</div>
                          <button type="button" onClick={() => setOnlyDebtSuppliers(false)} className="t-btn-secondary mt-1">
                            Показать всех поставщиков
                          </button>
                        </div>
                      ) : (
                        <div className="mx-auto max-w-md space-y-2">
                          <div className="text-[16px] font-semibold text-ink">Поставщик не найден</div>
                          <div>Проверьте название или БИН либо создайте карточку нового поставщика.</div>
                          <div className="flex flex-wrap justify-center gap-2 pt-1">
                            <button type="button" onClick={() => setSearch('')} className="t-btn-secondary">
                              Сбросить поиск
                            </button>
                            <button
                              type="button"
                              onClick={() => setSupplierForm({ open: true, supplier: null })}
                              className="t-btn-primary"
                            >
                              <Plus className="h-4 w-4" />
                              Добавить поставщика
                            </button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredSuppliers.map((s) => (
                    <tr key={s.id} onClick={() => setSupplierCardId(s.id)} className="cursor-pointer">
                      <td>
                        <div className="font-semibold text-ink">{s.name}</div>
                        <div className="text-[13px] text-muted sm:hidden">{[s.city, formatPhone(s.phone)].filter(Boolean).join(', ')}</div>
                        {s.notes && <div className="text-[12px] text-muted truncate max-w-xs max-sm:hidden">{s.notes}</div>}
                      </td>
                      <td className="text-[13px] text-muted max-lg:hidden">{s.city}</td>
                      <td className="text-[13px] text-ink max-md:hidden tabular-nums whitespace-nowrap">{formatPhone(s.phone)}</td>
                      <td className="text-right tabular-nums text-[13px] text-muted max-lg:hidden">{s.receipts_count || 0}</td>
                      <td
                        className={`text-right tabular-nums whitespace-nowrap ${s.debt > 0 ? 'font-semibold text-danger' : 'text-muted'}`}
                      >
                        {s.debt > 0 ? formatTenge(s.debt) : 'Не должны'}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {s.debt > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPaySupplier(s);
                              }}
                              className="t-btn-primary t-btn-sm max-sm:!hidden"
                            >
                              Оплатить
                            </button>
                          )}
                          <ChevronRight className="h-5 w-5 sm:h-4 sm:w-4 text-faint" aria-hidden="true" />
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

      {!active && (
        <>
          <ReceiptFormSheet
            open={receiptForm === 'new'}
            receipt={null}
            suppliers={suppliers}
            staffName={staffName}
            onStaffName={changeStaffName}
            onClose={() => setReceiptForm(null)}
            onSaved={async (res) => {
              createdHere.current = res.receipt.id;
              setActive(res);
              await onRefreshAll();
            }}
            onRefresh={onRefreshAll}
            onNotify={onNotify}
          />

          <SupplierCard
            supplier={cardSupplier}
            canEdit={acc.canPrice}
            hidden={supplierForm.open || Boolean(paySupplier)}
            onClose={() => setSupplierCardId(null)}
            onEdit={(supplier) => setSupplierForm({ open: true, supplier })}
            onPay={setPaySupplier}
            onOpenReceipt={(id) => {
              setSupplierCardId(null);
              void openReceipt(id);
            }}
            onNotify={onNotify}
          />
          <SupplierPaySheet supplier={paySupplier} onClose={() => setPaySupplier(null)} onPaid={onRefreshAll} onNotify={onNotify} />
          <SupplierFormSheet
            open={supplierForm.open}
            supplier={supplierForm.supplier}
            onClose={() => setSupplierForm((f) => ({ ...f, open: false }))}
            onSaved={() => onRefreshAll()}
            onNotify={onNotify}
          />
        </>
      )}
    </div>
  );
  if (opening && !active) return <ScreenSkeleton immediate label="Открываем приёмку…" />;
  return detail ?? renderList();
}
