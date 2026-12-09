import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  History,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  ScanLine,
  Search,
  Send,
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

interface ReceivingViewProps {
  receipts: Receipt[];
  suppliers: Supplier[];
  products: Product[];
  onRefreshAll: () => Promise<void>;
  onPrintLabels: (items: { productId: number; qty: number }[]) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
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
  const [lastScanId, setLastScanId] = useState<number | null>(null);
  const [staffName, setStaffName] = useState(loadStaff);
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
  const [niCategory, setNiCategory] = useState('');
  const [niShelf, setNiShelf] = useState('');
  const [niQty, setNiQty] = useState('1');
  const [niCost, setNiCost] = useState('');
  const [savingNewItem, setSavingNewItem] = useState(false);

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

  const quickCatalogHits = useMemo(() => {
    const q = scanInput.trim().toLowerCase();
    if (!q || /^\d{8,}$/.test(q)) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.brand && p.brand.toLowerCase().includes(q)) ||
          (p.variant && p.variant.toLowerCase().includes(q)) ||
          (p.sku && p.sku.toLowerCase().includes(q)) ||
          (p.barcode && p.barcode.includes(q))
      )
      .slice(0, 6);
  }, [products, scanInput]);

  // ---------- Работа со строками приёмки ----------
  const openNewProductModal = (prefillCode = '') => {
    setNiName('');
    setNiVariant('');
    setNiBrand('');
    setNiBarcode(prefillCode);
    setNiBoxBarcode('');
    setNiPack('1');
    setNiUnit('шт');
    setNiCategory('');
    setNiShelf('');
    setNiQty('1');
    setNiCost('');
    setNewItemOpen(true);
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
      try {
        const res = await apiFetch<ReceiptDetails & { scanned_item_id: number; scanned_units: number }>(
          `/api/receipts/${active.receipt.id}/scan`,
          {
            method: 'POST',
            body: JSON.stringify({ code, times, ...(productId ? { product_id: productId } : {}) })
          }
        );
        setActive(res);
        setLastScanId(res.scanned_item_id);
        setScanInput('');
        const item = res.items.find((x) => x.id === res.scanned_item_id);
        if (item) {
          onNotify('success', `+${res.scanned_units} ${item.unit}`, `${item.product_name} (всего ${item.qty})`);
        }
      } catch (err) {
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
    [active, onNotify]
  );

  const isEditable = active && (active.receipt.status === 'open' || active.receipt.status === 'review');
  useBarcodeWedge(
    (code) => void scanToReceipt(code),
    Boolean(isEditable && !newItemOpen && !receiptFormOpen && !postOpen && !ambiguous)
  );

  const addExistingProduct = async (p: Product, qty = 1) => {
    if (!active) return;
    try {
      const res = await apiFetch<ReceiptDetails & { scanned_item_id: number }>(
        `/api/receipts/${active.receipt.id}/items`,
        {
          method: 'POST',
          body: JSON.stringify({ product_id: p.id, qty })
        }
      );
      setActive(res);
      setLastScanId(res.scanned_item_id);
      setScanInput('');
      if (hasPhysicalKeyboard()) scanRef.current?.focus();
    } catch (err) {
      onNotify('error', 'Не удалось добавить товар', err instanceof Error ? err.message : undefined);
    }
  };

  const addNewProductItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || !niName.trim() || savingNewItem) return;
    setSavingNewItem(true);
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
      setActive(res);
      setLastScanId(res.scanned_item_id);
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

  const deleteItem = async (item: ReceiptItem) => {
    if (!active) return;
    try {
      const res = await apiFetch<ReceiptDetails>(`/api/receipts/${active.receipt.id}/items/${item.id}`, {
        method: 'DELETE'
      });
      setActive(res);
    } catch (err) {
      onNotify('error', 'Не удалось удалить строку', err instanceof Error ? err.message : undefined);
    }
  };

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
    const totalUnits = items.reduce((s, it) => s + it.qty, 0);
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
              {receipt.supplier_name || 'Без поставщика (ввод остатков)'} · {items.length} поз. · {totalUnits} шт ·{' '}
              <span className="font-semibold text-ink tabular-nums">{formatTenge(receipt.total_cost)}</span>
            </div>
          </div>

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

          {isPosted && (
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
        {receipt.status === 'review' && (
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
            <div className="text-[13px] text-muted mt-0.5 tabular-nums">
              Итого: {formatTenge(receipt.total_cost)} · Оплачено: {formatTenge(receipt.paid_amount)}
              {receipt.total_cost - receipt.paid_amount > 0 && (
                <span className="text-danger font-medium">
                  {' '}
                  · В долг поставщику: {formatTenge(receipt.total_cost - receipt.paid_amount)}
                </span>
              )}
            </div>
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
            <div className="relative flex-1 min-w-[240px]">
              <ScanLine className="h-4 w-4 text-accent absolute left-3 top-3 pointer-events-none" />
              <input
                ref={scanRef}
                type="search"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && scanInput.trim()) {
                    e.preventDefault();
                    if (/^\d{8,}$/.test(normalizeBarcode(scanInput.trim())) || /^\d+\s*[*×]\s*\d{8,}$/.test(scanInput.trim())) {
                      void scanToReceipt(scanInput);
                    } else if (quickCatalogHits.length > 0) {
                      void addExistingProduct(quickCatalogHits[0], 1);
                    } else {
                      void scanToReceipt(scanInput);
                    }
                  }
                }}
                placeholder="Скан штрихкода (или 5*код), либо поиск по названию…"
                className="t-input w-full !pl-9"
              />
              {quickCatalogHits.length > 0 && (
                <div className="absolute left-0 right-0 top-[44px] z-30 rounded-[12px] border border-line bg-white shadow-[0_12px_32px_rgba(0,0,0,0.12)] divide-y divide-line overflow-hidden">
                  {quickCatalogHits.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void addExistingProduct(p, 1)}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-accent-soft/60 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-ink truncate">{productLabel(p)}</div>
                        <div className="text-[12px] text-muted truncate tabular-nums">
                          {[p.barcode, p.shelf ? `полка ${p.shelf}` : '', `остаток ${p.stock} ${p.unit}`]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      <span className="t-btn-secondary t-btn-sm shrink-0">+ Добавить</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <ScanButton onCode={(code) => void scanToReceipt(code)} title="Сканировать камерой" />

            <button type="button" onClick={() => openNewProductModal('')} className="t-btn-secondary">
              <PackagePlus className="h-4 w-4" />
              Новый товар
            </button>

            <input
              value={staffName}
              onChange={(e) => {
                setStaffName(e.target.value);
                saveStaff(e.target.value);
              }}
              placeholder="Кто принимает"
              aria-label="Кто принимает"
              className="t-input w-40 hidden xl:block"
            />
          </div>
        )}

        {/* Таблица позиций приёмки */}
        <div className="t-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="t-table">
              <thead>
                <tr>
                  <th className="text-left min-w-[200px]">Товар</th>
                  <th className="text-right w-[135px]">Кол-во</th>
                  <th className="text-right w-[125px]">Закуп, ₸</th>
                  <th className="text-right w-[140px]">Новый опт, ₸</th>
                  <th className="text-left w-[155px]">Срок / партия</th>
                  <th className="text-right w-[110px]">Сумма</th>
                  {editable && <th className="w-px" />}
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={editable ? 7 : 6} className="text-center !py-12 text-[14px] text-muted">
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

                    return (
                      <tr key={it.id} className={lastScanId === it.id ? 'bg-accent-soft/45' : ''}>
                        <td>
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className="h-9 w-9 rounded-[8px] bg-fill border border-line/60 overflow-hidden shrink-0 hidden sm:flex items-center justify-center mt-0.5">
                              {it.photo ? (
                                <img src={it.photo} alt="" className="h-full w-full object-cover" />
                              ) : (
                                <Package className="h-4 w-4 text-faint" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-ink leading-snug">{it.product_name}</span>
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
                            <InlineNumInput
                              value={it.qty}
                              disabled={!editable}
                              ariaLabel={`Количество: ${it.product_name}`}
                              className="w-20 font-semibold"
                              onCommit={(n) => void patchItem(it.id, { qty: Math.max(0, Math.floor(n || 0)) })}
                            />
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
                              <span className={mk < 0 ? 'text-danger font-semibold' : 'text-success font-medium'}>
                                наценка {mk > 0 ? `+${mk}%` : `${mk}%`}
                              </span>
                            ) : it.current_wholesale ? (
                              <span className="text-muted">опт {formatTenge(it.current_wholesale)}</span>
                            ) : (
                              <span className="text-danger">укажите опт</span>
                            )}
                          </div>
                        </td>

                        <td className="align-top">
                          <input
                            type="date"
                            disabled={!editable}
                            defaultValue={it.expiry_date || ''}
                            onBlur={(e) => {
                              if (e.target.value !== (it.expiry_date || '')) {
                                void patchItem(it.id, { expiry_date: e.target.value });
                              }
                            }}
                            aria-label={`Срок годности: ${it.product_name}`}
                            className={`t-input !h-9 !px-2 w-full text-[12px] tabular-nums ${
                              needsExpiry && editable ? '!bg-danger-soft/70 ring-1 ring-danger/40' : ''
                            }`}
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

                        <td className="text-right font-semibold tabular-nums whitespace-nowrap align-top pt-3">
                          {formatTenge(it.qty * it.cost_price)}
                        </td>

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
                Позиций: <span className="font-semibold text-ink tabular-nums">{items.length}</span> · Штук:{' '}
                <span className="font-semibold text-ink tabular-nums">{totalUnits}</span>
              </div>
              <div className="text-[22px] font-bold tracking-tight tabular-nums">
                Итого: {formatTenge(receipt.total_cost)}
              </div>
              {(missingPricesCount > 0 || missingExpiryCount > 0) && (
                <div className="text-[12px] text-danger font-medium">
                  {missingPricesCount > 0 && `Укажите цену опта для ${missingPricesCount} нов. поз. `}
                  {missingExpiryCount > 0 && `Укажите срок годности для ${missingExpiryCount} поз.`}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={handleCancelReceipt} className="t-btn-danger">
                Отменить
              </button>
              {receipt.status === 'open' ? (
                <>
                  <button
                    type="button"
                    disabled={items.length === 0}
                    onClick={openPostModal}
                    className="t-btn-secondary"
                  >
                    Провести сразу
                  </button>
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
                  <button
                    type="button"
                    disabled={items.length === 0 || missingPricesCount > 0 || missingExpiryCount > 0}
                    onClick={openPostModal}
                    className="t-btn-success"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Провести приёмку
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Модалка: Новый товар в приёмку */}
        <TarmaqModal
          open={newItemOpen}
          onClose={() => setNewItemOpen(false)}
          title="Новый товар в приёмку"
          subtitle="Появится в каталоге при проведении документа"
          icon={<PackagePlus className="h-5 w-5" />}
          maxWidthClass="max-w-lg"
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
                {savingNewItem ? 'Добавляем…' : 'Добавить в приёмку'}
              </button>
            </>
          }
        >
          <form id="new-receipt-item-form" onSubmit={addNewProductItem} className="space-y-3">
            <div>
              <label className="t-label">Название товара *</label>
              <input
                required
                autoFocus
                value={niName}
                onChange={(e) => setNiName(e.target.value)}
                placeholder="Например: Сок Gracio Яблоко 1 л"
                className="t-input w-full"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="t-label">Бренд</label>
                <input value={niBrand} onChange={(e) => setNiBrand(e.target.value)} className="t-input w-full" />
              </div>
              <div>
                <label className="t-label">Вариант (Оригинал / Копия)</label>
                <input value={niVariant} onChange={(e) => setNiVariant(e.target.value)} className="t-input w-full" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="t-label">Штрихкод штуки</label>
                <input
                  inputMode="numeric"
                  value={niBarcode}
                  onChange={(e) => setNiBarcode(cleanBarcodeInput(e.target.value))}
                  className="t-input w-full tabular-nums"
                />
              </div>
              <div>
                <label className="t-label">Штрихкод коробки</label>
                <input
                  inputMode="numeric"
                  value={niBoxBarcode}
                  onChange={(e) => setNiBoxBarcode(cleanBarcodeInput(e.target.value))}
                  className="t-input w-full tabular-nums"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="t-label">Количество *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={niQty}
                  onChange={(e) => setNiQty(e.target.value)}
                  className="t-input w-full tabular-nums font-semibold"
                />
              </div>
              <div>
                <label className="t-label">В коробке</label>
                <input
                  type="number"
                  min={1}
                  max={MAX_PACK}
                  value={niPack}
                  onChange={(e) => setNiPack(e.target.value)}
                  className="t-input w-full tabular-nums"
                />
              </div>
              <div>
                <label className="t-label">Ед.</label>
                <input value={niUnit} onChange={(e) => setNiUnit(e.target.value)} className="t-input w-full" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="t-label">Закуп, ₸</label>
                <input
                  type="number"
                  min={0}
                  value={niCost}
                  onChange={(e) => setNiCost(e.target.value)}
                  placeholder="Офис заполнит"
                  className="t-input w-full tabular-nums"
                />
              </div>
              <div>
                <label className="t-label">Категория</label>
                <input value={niCategory} onChange={(e) => setNiCategory(e.target.value)} className="t-input w-full" />
              </div>
              <div>
                <label className="t-label">Полка</label>
                <input value={niShelf} onChange={(e) => setNiShelf(e.target.value)} placeholder="А-01" className="t-input w-full" />
              </div>
            </div>
          </form>
        </TarmaqModal>

        {/* Модалка проведения и оплаты поставщику */}
        <TarmaqModal
          open={postOpen}
          onClose={() => setPostOpen(false)}
          title={`Провести ${receipt.receipt_number}`}
          subtitle={`${receipt.supplier_name || 'Без поставщика'} · ${items.length} поз. · ${totalUnits} шт`}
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
      <div className="kpi-strip grid-cols-2 lg:grid-cols-4">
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
          hint={kpis.postedSum > 0 ? `На ${formatTenge(kpis.postedSum)}` : 'Ещё нет приходов'}
          tone="success"
        />
        <KpiCard
          label="Долг поставщикам"
          value={formatTenge(kpis.supplierDebt)}
          hint={kpis.debtors > 0 ? `Поставщиков с долгом: ${kpis.debtors}` : 'Всё оплачено'}
          tone={kpis.supplierDebt > 0 ? 'danger' : 'default'}
        />
      </div>

      <div className="t-toolbar">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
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
          <div className="flex flex-wrap items-center gap-2">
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
                  <th className="text-right">Сумма</th>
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
                        <td className="text-right font-semibold tabular-nums whitespace-nowrap">
                          {formatTenge(r.total_cost)}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={loadingActive}
                            onClick={(e) => {
                              e.stopPropagation();
                              void openReceipt(r.id);
                            }}
                            className={r.status === 'review' ? 't-btn-primary t-btn-sm' : 't-btn-secondary t-btn-sm'}
                          >
                            {r.status === 'review' ? 'Проверить' : r.status === 'open' ? 'Принимать' : 'Открыть'}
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
