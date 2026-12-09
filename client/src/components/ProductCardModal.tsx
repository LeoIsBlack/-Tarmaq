import { useEffect, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import {
  AlertTriangle,
  Barcode,
  Calendar,
  Camera,
  History,
  Package,
  Plus,
  Trash2,
  TrendingUp,
  X
} from 'lucide-react';
import type { Product, ProductBatch, StockMove } from '../types';
import { ApiError, apiFetch, formatDateTime, formatTenge, markupPercent } from '../lib/api';
import { MAX_PACK, MAX_PRICE, MAX_STOCK, barcodeError, cleanBarcodeInput, normalizeBarcode } from '../lib/limits';
import { TarmaqModal } from './ui';
import { Select } from './Select';
import { ScanButton } from './ScanButton';
import { confirmDialog } from './ConfirmDialog';
import { Banner } from './ui21st/Banner';

type CardTab = 'main' | 'codes' | 'prices' | 'stock' | 'history';

export interface ProductCardDraft {
  id?: number;
  name: string;
  brand: string;
  variant: string;
  sku: string;
  barcode: string;
  box_barcode: string;
  extra_barcodes: { code: string; qty: number }[];
  pack_size: string;
  unit: string;
  category: string;
  shelf: string;
  purchase_price: string;
  wholesale_price: string;
  bulk_price: string;
  stock: string;
  min_stock: string;
  track_expiry: boolean;
  note: string;
  photo: string;
}

export function productToDraft(p: Product): ProductCardDraft {
  return {
    id: p.id,
    name: p.name,
    brand: p.brand || '',
    variant: p.variant || '',
    sku: p.sku || '',
    barcode: p.barcode || '',
    box_barcode: p.box_barcode || '',
    extra_barcodes: Array.isArray(p.extra_barcodes) ? p.extra_barcodes.map((e) => ({ ...e })) : [],
    pack_size: String(p.pack_size || 1),
    unit: p.unit || 'шт',
    category: p.category || '',
    shelf: p.shelf || '',
    purchase_price: p.purchase_price > 0 ? String(p.purchase_price) : '',
    wholesale_price: String(p.wholesale_price),
    bulk_price: p.bulk_price && p.bulk_price !== p.wholesale_price ? String(p.bulk_price) : '',
    stock: String(p.stock),
    min_stock: String(p.min_stock ?? 10),
    track_expiry: Boolean(p.track_expiry),
    note: p.note || '',
    photo: p.photo || ''
  };
}

export function emptyProductDraft(category = ''): ProductCardDraft {
  return {
    name: '',
    brand: '',
    variant: '',
    sku: '',
    barcode: '',
    box_barcode: '',
    extra_barcodes: [],
    pack_size: '1',
    unit: 'шт',
    category,
    shelf: '',
    purchase_price: '',
    wholesale_price: '',
    bulk_price: '',
    stock: '',
    min_stock: '10',
    track_expiry: false,
    note: '',
    photo: ''
  };
}

const NEW_CATEGORY = '__new__';

const MOVE_META: Record<StockMove['type'], { label: string; badge: string }> = {
  receipt: { label: 'Приёмка', badge: 'badge-success' },
  issue: { label: 'Выдача', badge: 'badge-info' },
  adjust: { label: 'Корректировка', badge: 'badge-warning' },
  writeoff: { label: 'Списание', badge: 'badge-danger' },
  initial: { label: 'Нач. остаток', badge: 'badge-neutral' }
};

const ADJUST_REASONS = [
  { value: 'inventory', label: 'Инвентаризация' },
  { value: 'found', label: 'Излишек' },
  { value: 'lost', label: 'Недостача' },
  { value: 'other', label: 'Другое' }
];

const WRITEOFF_REASONS = [
  { value: 'defect', label: 'Брак / повреждение' },
  { value: 'expired', label: 'Просрочка' },
  { value: 'lost', label: 'Недостача / потеря' },
  { value: 'other', label: 'Другое' }
];

const VARIANT_PRESETS = ['Оригинал', 'Копия', 'Люкс', 'Эконом'];

/** Сжать выбранное фото до 800px JPEG Data URL прямо в браузере */
async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 800;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Не удалось обработать фото'));
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.84));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Файл не похож на изображение'));
    };
    img.src = url;
  });
}

function expiryTone(isoDate: string): 'expired' | 'soon' | 'ok' | null {
  if (!isoDate) return null;
  const target = new Date(`${isoDate}T00:00:00`).getTime();
  if (Number.isNaN(target)) return null;
  const days = Math.ceil((target - Date.now()) / 86400000);
  if (days < 0) return 'expired';
  if (days <= 30) return 'soon';
  return 'ok';
}

interface ProductCardModalProps {
  draft: ProductCardDraft | null;
  categoryNames: string[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDelete?: (productId: number) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function ProductCardModal({
  draft: initialDraft,
  categoryNames,
  onClose,
  onSaved,
  onDelete,
  onNotify
}: ProductCardModalProps) {
  const [draft, setDraft] = useState<ProductCardDraft | null>(initialDraft);
  const [tab, setTab] = useState<CardTab>('main');
  const [saving, setSaving] = useState(false);
  const [newCategory, setNewCategory] = useState(false);
  const [pendingPhotoDataUrl, setPendingPhotoDataUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Доп. штрихкод
  const [extraCode, setExtraCode] = useState('');
  const [extraQty, setExtraQty] = useState('1');

  // Двусторонняя наценка %
  const [markupDraft, setMarkupDraft] = useState<string | null>(null);

  // Корректировка / списание остатка (для существующего товара)
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustMode, setAdjustMode] = useState<'set' | 'writeoff'>('set');
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState('inventory');
  const [adjustComment, setAdjustComment] = useState('');
  const [savingAdjust, setSavingAdjust] = useState(false);

  // История и партии
  const [historyLoading, setHistoryLoading] = useState(false);
  const [moves, setMoves] = useState<StockMove[]>([]);
  const [batches, setBatches] = useState<ProductBatch[]>([]);
  const [recentReceipts, setRecentReceipts] = useState<
    { receipt_number: string; supplier_name: string; posted_at: string; cost_price: number; qty: number }[]
  >([]);

  useEffect(() => {
    setDraft(initialDraft);
    setTab('main');
    setNewCategory(false);
    setPendingPhotoDataUrl(null);
    setExtraCode('');
    setExtraQty('1');
    setMarkupDraft(null);
    setAdjustOpen(false);
    setAdjustComment('');
    setMoves([]);
    setBatches([]);
    setRecentReceipts([]);
  }, [initialDraft]);

  const productId = draft?.id;

  const loadHistory = async (id: number) => {
    setHistoryLoading(true);
    try {
      const res = await apiFetch<{
        product: Product;
        moves: StockMove[];
        batches: ProductBatch[];
        receipts: { receipt_number: string; supplier_name: string; posted_at: string; cost_price: number; qty: number }[];
      }>(`/api/products/${id}/history`);
      setMoves(res.moves || []);
      setBatches(res.batches || []);
      setRecentReceipts(res.receipts || []);
      setDraft((d) => (d && d.id === id ? { ...d, stock: String(res.product.stock) } : d));
    } catch {
      /* тихо */
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (productId && (tab === 'history' || tab === 'stock')) {
      loadHistory(productId);
    }
  }, [productId, tab]);

  if (!draft) return null;

  const isEdit = Boolean(draft.id);
  const purchaseNum = Number(draft.purchase_price) || 0;
  const wholesaleNum = Number(draft.wholesale_price) || 0;
  const bulkNum = draft.bulk_price.trim() ? Number(draft.bulk_price) || 0 : 0;
  const packNum = Math.max(1, Math.floor(Number(draft.pack_size) || 1));
  const stockNum = Math.floor(Number(draft.stock) || 0);
  const minStockNum = Math.max(0, Math.floor(Number(draft.min_stock) || 0));

  const computedMarkup = markupPercent(wholesaleNum, purchaseNum);
  const bulkMarkup = markupPercent(bulkNum > 0 ? bulkNum : wholesaleNum, purchaseNum);
  const profitPerUnit = purchaseNum > 0 && wholesaleNum > 0 ? wholesaleNum - purchaseNum : null;

  const setField = (key: keyof ProductCardDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const val = e.target.value;
    setDraft((d) => (d ? { ...d, [key]: val } : d));
    if (key === 'wholesale_price' || key === 'purchase_price') setMarkupDraft(null);
  };

  const handleMarkupChange = (raw: string) => {
    setMarkupDraft(raw);
    const pct = Number(raw);
    if (purchaseNum > 0 && Number.isFinite(pct) && pct >= -99 && pct <= 5000) {
      const nextWholesale = Math.max(1, Math.round(purchaseNum * (1 + pct / 100)));
      setDraft((d) => (d ? { ...d, wholesale_price: String(nextWholesale) } : d));
    }
  };

  const generateBarcode = async () => {
    try {
      const res = await apiFetch<{ barcode: string }>('/api/products/generate-barcode', { method: 'POST' });
      setDraft((d) => (d ? { ...d, barcode: res.barcode } : d));
    } catch (err) {
      onNotify('error', 'Штрихкод не создан', err instanceof Error ? err.message : undefined);
    }
  };

  const addExtraBarcode = (rawCode?: string) => {
    const code = normalizeBarcode((rawCode ?? extraCode).trim());
    if (!code) return;
    const err = barcodeError(code, 'Доп. штрихкод');
    if (err) {
      onNotify('error', err);
      return;
    }
    const qty = Math.max(1, Math.min(MAX_PACK, Math.floor(Number(extraQty) || 1)));
    if (
      code === normalizeBarcode(draft.barcode) ||
      code === normalizeBarcode(draft.box_barcode) ||
      draft.extra_barcodes.some((x) => x.code === code)
    ) {
      onNotify('warning', `Штрихкод ${code} уже есть у этого товара`);
      return;
    }
    setDraft((d) => (d ? { ...d, extra_barcodes: [...d.extra_barcodes, { code, qty }] } : d));
    setExtraCode('');
    setExtraQty('1');
  };

  const removeExtraBarcode = (code: string) => {
    setDraft((d) => (d ? { ...d, extra_barcodes: d.extra_barcodes.filter((x) => x.code !== code) } : d));
  };

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      if (draft.id) {
        setUploadingPhoto(true);
        const res = await apiFetch<{ product: Product }>(`/api/products/${draft.id}/photo`, {
          method: 'POST',
          body: JSON.stringify({ data: dataUrl })
        });
        setDraft((d) => (d ? { ...d, photo: res.product.photo } : d));
        await onSaved();
        onNotify('success', 'Фото обновлено');
      } else {
        setPendingPhotoDataUrl(dataUrl);
      }
    } catch (err) {
      onNotify('error', 'Не удалось загрузить фото', err instanceof Error ? err.message : undefined);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePhotoRemove = async () => {
    if (draft.id && draft.photo) {
      try {
        setUploadingPhoto(true);
        await apiFetch(`/api/products/${draft.id}/photo`, { method: 'DELETE' });
        setDraft((d) => (d ? { ...d, photo: '' } : d));
        await onSaved();
        onNotify('info', 'Фото удалено');
      } catch (err) {
        onNotify('error', 'Не удалось удалить фото', err instanceof Error ? err.message : undefined);
      } finally {
        setUploadingPhoto(false);
      }
    } else {
      setPendingPhotoDataUrl(null);
    }
  };

  const submitSave = async (allowShared = false) => {
    if (!draft.name.trim() || saving) return;
    if (wholesaleNum <= 0) {
      setTab('prices');
      onNotify('error', 'Укажите оптовую цену');
      return;
    }
    const unitCode = normalizeBarcode(draft.barcode);
    const boxCode = normalizeBarcode(draft.box_barcode);
    const problem =
      wholesaleNum > MAX_PRICE || bulkNum > MAX_PRICE || purchaseNum > MAX_PRICE
        ? `Цена не больше ${formatTenge(MAX_PRICE)}`
        : bulkNum > wholesaleNum
        ? 'Крупный опт не может быть дороже опта'
        : packNum > MAX_PACK
        ? `В коробке не больше ${MAX_PACK.toLocaleString('ru-RU')} шт`
        : !isEdit && (stockNum < 0 || stockNum > MAX_STOCK)
        ? `Начальный остаток от 0 до ${MAX_STOCK.toLocaleString('ru-RU')}`
        : barcodeError(unitCode) || barcodeError(boxCode, 'Штрихкод коробки');
    if (problem) {
      onNotify('error', problem);
      return;
    }

    const payload: Record<string, unknown> = {
      name: draft.name.trim(),
      brand: draft.brand.trim(),
      variant: draft.variant.trim(),
      sku: draft.sku.trim(),
      barcode: unitCode,
      box_barcode: boxCode,
      extra_barcodes: draft.extra_barcodes,
      pack_size: packNum,
      unit: draft.unit.trim() || 'шт',
      category: draft.category.trim(),
      shelf: draft.shelf.trim(),
      purchase_price: Math.max(0, purchaseNum),
      wholesale_price: wholesaleNum,
      bulk_price: bulkNum > 0 ? bulkNum : wholesaleNum,
      min_stock: minStockNum,
      track_expiry: draft.track_expiry,
      note: draft.note.trim(),
      allow_shared_barcode: allowShared
    };
    if (!isEdit) {
      payload.stock = Math.max(0, stockNum);
    }

    setSaving(true);
    try {
      let savedProduct: Product;
      if (draft.id) {
        const res = await apiFetch<{ product: Product }>(`/api/products/${draft.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        savedProduct = res.product;
        onNotify('success', 'Карточка сохранена', savedProduct.name);
      } else {
        const res = await apiFetch<{ product: Product }>('/api/products', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        savedProduct = res.product;
        if (pendingPhotoDataUrl) {
          await apiFetch(`/api/products/${savedProduct.id}/photo`, {
            method: 'POST',
            body: JSON.stringify({ data: pendingPhotoDataUrl })
          }).catch(() => undefined);
        }
        onNotify('success', 'Товар добавлен', savedProduct.name);
      }
      await onSaved();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SHARED_BARCODE' && !allowShared) {
        setSaving(false);
        const ok = await confirmDialog({
          title: 'Такой штрихкод уже есть в каталоге',
          message: `${err.message}. Если это другой вариант (например «Оригинал» и «Копия» с одинаковым штрихкодом), подтвердите — при сканировании продавец и кладовщик смогут выбрать нужный.`,
          confirmLabel: 'Да, это другой вариант',
          cancelLabel: 'Изменить код'
        });
        if (ok) {
          if (!draft.variant.trim()) {
            setTab('main');
            onNotify('warning', 'Укажите поле «Вариант»', 'Например «Оригинал» или «Копия», чтобы отличать товары');
            return;
          }
          await submitSave(true);
        }
        return;
      }
      if (err instanceof ApiError && err.code === 'VARIANT_REQUIRED') {
        setTab('main');
      }
      onNotify('error', 'Не сохранилось', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.id || savingAdjust) return;
    const qty = Math.floor(Number(adjustQty));
    if (!Number.isFinite(qty) || qty < 0) {
      onNotify('error', 'Укажите корректное количество');
      return;
    }
    setSavingAdjust(true);
    try {
      const res = await apiFetch<{ product: Product }>(`/api/products/${draft.id}/stock`, {
        method: 'POST',
        body: JSON.stringify({
          mode: adjustMode,
          qty,
          reason: adjustReason,
          comment: adjustComment.trim()
        })
      });
      setDraft((d) => (d ? { ...d, stock: String(res.product.stock) } : d));
      setAdjustOpen(false);
      setAdjustComment('');
      await Promise.all([onSaved(), loadHistory(draft.id)]);
      onNotify(
        'success',
        adjustMode === 'writeoff' ? 'Списание оформлено' : 'Остаток скорректирован',
        `Теперь на складе: ${res.product.stock} ${res.product.unit}`
      );
    } catch (err) {
      onNotify('error', 'Не удалось изменить остаток', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingAdjust(false);
    }
  };

  const photoSrc = pendingPhotoDataUrl || draft.photo;

  return (
    <TarmaqModal
      open={Boolean(draft)}
      onClose={onClose}
      title={isEdit ? draft.name || 'Карточка товара' : 'Новый товар'}
      subtitle={
        isEdit
          ? [draft.sku, draft.variant, draft.shelf ? `полка ${draft.shelf}` : ''].filter(Boolean).join(' · ')
          : 'Заполните основные поля и цены. Начальный остаток попадёт в историю движения.'
      }
      maxWidthClass="max-w-2xl"
      icon={<Package className="h-5 w-5" />}
      footer={
        <>
          {isEdit && onDelete && draft.id && (
            <button
              type="button"
              onClick={() => onDelete(draft.id!)}
              className="t-btn-danger mr-auto"
            >
              Удалить
            </button>
          )}
          <button type="button" onClick={onClose} className="t-btn-secondary">
            {tab === 'history' ? 'Закрыть' : 'Отмена'}
          </button>
          {tab !== 'history' && (
            <button
              type="submit"
              form="product-card-form"
              disabled={saving || !draft.name.trim()}
              className="t-btn-primary"
            >
              {saving ? 'Сохраняем…' : isEdit ? 'Сохранить изменения' : 'Создать товар'}
            </button>
          )}
        </>
      }
    >
      <div className="pb-3 mb-3 border-b border-line">
        <div className="max-w-full overflow-x-auto no-scrollbar">
          <div className="w-max">
            <SegmentedControl
              label="Вкладки карточки товара"
              size="sm"
              value={tab}
              onChange={(v) => setTab(v as CardTab)}
            >
              <SegmentedControlItem value="main" label="Основное" />
              <SegmentedControlItem value="codes" label="Коды и упаковка" />
              <SegmentedControlItem value="prices" label="Цены и наценка" />
              <SegmentedControlItem value="stock" label="Склад" />
              {isEdit && <SegmentedControlItem value="history" label="История и партии" />}
            </SegmentedControl>
          </div>
        </div>
      </div>

      <form
        id="product-card-form"
        onSubmit={(e) => {
          e.preventDefault();
          submitSave(false);
        }}
        className="space-y-4"
      >
          {/* ---------- ОСНОВНОЕ ---------- */}
          {tab === 'main' && (
            <>
              <div className="flex flex-col sm:flex-row gap-4 items-start">
                {/* Фото */}
                <div className="shrink-0 flex sm:flex-col items-center gap-2.5">
                  <div className="relative h-24 w-24 rounded-[14px] border border-line bg-fill overflow-hidden flex items-center justify-center">
                    {photoSrc ? (
                      <img src={photoSrc} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <Package className="h-8 w-8 text-faint" />
                    )}
                    {photoSrc && (
                      <button
                        type="button"
                        onClick={handlePhotoRemove}
                        disabled={uploadingPhoto}
                        aria-label="Удалить фото"
                        className="absolute top-1 right-1 h-6 w-6 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoPick}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingPhoto}
                    onClick={() => photoInputRef.current?.click()}
                    className="t-btn-secondary t-btn-sm"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    {uploadingPhoto ? 'Загрузка…' : photoSrc ? 'Заменить' : 'Фото'}
                  </button>
                </div>

                <div className="flex-1 w-full space-y-3">
                  <div>
                    <label htmlFor="pc-name" className="t-label">
                      Название товара *
                    </label>
                    <input
                      id="pc-name"
                      required
                      autoFocus={!isEdit}
                      value={draft.name}
                      onChange={setField('name')}
                      placeholder="Например: Чай Пиала Gold 250 г"
                      className="t-input w-full"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="pc-brand" className="t-label">
                        Бренд / производитель
                      </label>
                      <input
                        id="pc-brand"
                        value={draft.brand}
                        onChange={setField('brand')}
                        placeholder="RG Brands, Nestle…"
                        className="t-input w-full"
                      />
                    </div>
                    <div>
                      <label htmlFor="pc-variant" className="t-label">
                        Вариант (если код общий)
                      </label>
                      <input
                        id="pc-variant"
                        value={draft.variant}
                        onChange={setField('variant')}
                        placeholder="Оригинал, Копия…"
                        className="t-input w-full"
                      />
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {VARIANT_PRESETS.map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setDraft((d) => (d ? { ...d, variant: d.variant === v ? '' : v } : d))}
                            className={`px-2 py-0.5 rounded-[6px] text-[11px] font-medium cursor-pointer transition-colors ${
                              draft.variant === v
                                ? 'bg-navy text-white'
                                : 'bg-fill text-muted hover:text-ink'
                            }`}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="pc-cat" className="t-label">
                    Категория
                  </label>
                  {newCategory ? (
                    <div className="flex gap-1.5">
                      <input
                        id="pc-cat"
                        autoFocus
                        value={draft.category}
                        onChange={setField('category')}
                        placeholder="Название"
                        className="t-input w-full min-w-0"
                      />
                      {categoryNames.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setNewCategory(false);
                            setDraft((d) => (d ? { ...d, category: '' } : d));
                          }}
                          className="t-btn-secondary !px-2.5 shrink-0"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <Select
                      id="pc-cat"
                      ariaLabel="Категория"
                      value={draft.category}
                      onChange={(v) => {
                        if (v === NEW_CATEGORY) {
                          setNewCategory(true);
                          setDraft((d) => (d ? { ...d, category: '' } : d));
                        } else {
                          setDraft((d) => (d ? { ...d, category: v } : d));
                        }
                      }}
                      options={[
                        { value: '', label: 'Без категории' },
                        ...categoryNames.map((c) => ({ value: c, label: c })),
                        { value: NEW_CATEGORY, label: '+ Новая категория…' }
                      ]}
                    />
                  )}
                </div>

                <div>
                  <label htmlFor="pc-shelf" className="t-label">
                    Полка / ряд
                  </label>
                  <input
                    id="pc-shelf"
                    value={draft.shelf}
                    onChange={setField('shelf')}
                    placeholder="А-01"
                    className="t-input w-full"
                  />
                </div>

                <div>
                  <label htmlFor="pc-unit" className="t-label">
                    Единица
                  </label>
                  <input
                    id="pc-unit"
                    value={draft.unit}
                    onChange={setField('unit')}
                    placeholder="шт, уп, кг"
                    className="t-input w-full"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="pc-note" className="t-label">
                  Примечание
                </label>
                <textarea
                  id="pc-note"
                  rows={2}
                  value={draft.note}
                  onChange={setField('note')}
                  placeholder="Условия хранения, поставщик по умолчанию, особенности товара…"
                  className="t-input w-full !h-auto py-2 leading-snug resize-none"
                />
              </div>

              <div className="rounded-[12px] bg-fill/70 px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[14px] font-medium text-ink">Требовать срок годности при приёмке</div>
                  <div className="text-[12px] text-muted">
                    Офис не сможет провести приход этого товара без даты годности
                  </div>
                </div>
                <Switch
                  size="sm"
                  label="Срок годности"
                  isLabelHidden
                  value={draft.track_expiry}
                  onChange={(checked) => setDraft((d) => (d ? { ...d, track_expiry: checked } : d))}
                />
              </div>
            </>
          )}

          {/* ---------- КОДЫ И УПАКОВКА ---------- */}
          {tab === 'codes' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pc-bc" className="t-label">
                    Штрихкод штуки
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="pc-bc"
                      inputMode="numeric"
                      value={draft.barcode}
                      onChange={(e) => setDraft((d) => (d ? { ...d, barcode: cleanBarcodeInput(e.target.value) } : d))}
                      placeholder="Пусто — создастся EAN-13"
                      className="t-input w-full min-w-0 tabular-nums"
                    />
                    <ScanButton
                      onCode={(code) => setDraft((d) => (d ? { ...d, barcode: normalizeBarcode(code) } : d))}
                      title="Отсканировать штрихкод штуки"
                    />
                    <button
                      type="button"
                      onClick={generateBarcode}
                      className="t-btn-secondary !px-3 shrink-0"
                      title="Сгенерировать казахстанский EAN-13"
                      aria-label="Сгенерировать штрихкод"
                    >
                      <Barcode className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="pc-box-bc" className="t-label">
                    Штрихкод коробки
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="pc-box-bc"
                      inputMode="numeric"
                      value={draft.box_barcode}
                      onChange={(e) =>
                        setDraft((d) => (d ? { ...d, box_barcode: cleanBarcodeInput(e.target.value) } : d))
                      }
                      placeholder="Скан добавит всю коробку"
                      className="t-input w-full min-w-0 tabular-nums"
                    />
                    <ScanButton
                      onCode={(code) => setDraft((d) => (d ? { ...d, box_barcode: normalizeBarcode(code) } : d))}
                      title="Отсканировать штрихкод коробки"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="pc-pack" className="t-label">
                    Штук в коробке / упаковке
                  </label>
                  <input
                    id="pc-pack"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_PACK}
                    value={draft.pack_size}
                    onChange={setField('pack_size')}
                    className="t-input w-full tabular-nums"
                  />
                </div>

                <div>
                  <label htmlFor="pc-sku" className="t-label">
                    Артикул (SKU)
                  </label>
                  <input
                    id="pc-sku"
                    value={draft.sku}
                    onChange={setField('sku')}
                    placeholder="Пусто — создастся SKU-0001"
                    className="t-input w-full"
                  />
                </div>
              </div>

              {/* Дополнительные штрихкоды */}
              <div className="rounded-[12px] border border-line p-3.5 space-y-2.5">
                <div>
                  <div className="text-[14px] font-semibold text-ink">Дополнительные штрихкоды</div>
                  <div className="text-[12px] text-muted">
                    У разных партий, спаек или поставщиков может быть свой код — добавьте их сюда (до 20 шт.)
                  </div>
                </div>

                {draft.extra_barcodes.length > 0 && (
                  <div className="divide-y divide-line border border-line rounded-[10px] overflow-hidden">
                    {draft.extra_barcodes.map((eb) => (
                      <div key={eb.code} className="flex items-center justify-between gap-2 px-3 py-2 bg-white text-[13px]">
                        <span className="font-mono font-medium text-ink tabular-nums">{eb.code}</span>
                        <div className="flex items-center gap-2">
                          <span className="t-badge badge-neutral">×{eb.qty} {draft.unit || 'шт'}</span>
                          <button
                            type="button"
                            onClick={() => removeExtraBarcode(eb.code)}
                            aria-label={`Удалить код ${eb.code}`}
                            className="h-7 w-7 rounded-[8px] text-muted hover:text-danger hover:bg-danger-soft flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    inputMode="numeric"
                    value={extraCode}
                    onChange={(e) => setExtraCode(cleanBarcodeInput(e.target.value))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addExtraBarcode();
                      }
                    }}
                    placeholder="Штрихкод (8–14 цифр)"
                    className="t-input flex-1 min-w-[160px] tabular-nums"
                  />
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] text-muted">×шт:</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={MAX_PACK}
                      value={extraQty}
                      onChange={(e) => setExtraQty(e.target.value)}
                      aria-label="Штук за один скан"
                      className="t-input w-20 text-center tabular-nums"
                    />
                  </div>
                  <ScanButton onCode={(code) => addExtraBarcode(code)} title="Сканировать доп. штрихкод" />
                  <button type="button" onClick={() => addExtraBarcode()} className="t-btn-secondary">
                    <Plus className="h-4 w-4" />
                    Добавить
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ---------- ЦЕНЫ И НАЦЕНКА ---------- */}
          {tab === 'prices' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pc-purchase" className="t-label">
                    Закупочная цена, ₸
                  </label>
                  <input
                    id="pc-purchase"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={MAX_PRICE}
                    value={draft.purchase_price}
                    onChange={setField('purchase_price')}
                    placeholder="Обновляется из приёмки"
                    className="t-input w-full tabular-nums"
                  />
                </div>

                <div>
                  <label htmlFor="pc-markup" className="t-label">
                    Наценка на опт, %
                  </label>
                  <input
                    id="pc-markup"
                    type="number"
                    inputMode="decimal"
                    disabled={purchaseNum <= 0}
                    value={markupDraft !== null ? markupDraft : computedMarkup !== null ? String(computedMarkup) : ''}
                    onChange={(e) => handleMarkupChange(e.target.value)}
                    placeholder={purchaseNum > 0 ? 'Например: 25' : 'Сначала укажите закуп'}
                    className="t-input w-full tabular-nums disabled:opacity-60"
                  />
                </div>

                <div>
                  <label htmlFor="pc-wholesale" className="t-label">
                    Цена опт, ₸ *
                  </label>
                  <input
                    id="pc-wholesale"
                    type="number"
                    inputMode="decimal"
                    min={1}
                    max={MAX_PRICE}
                    required
                    value={draft.wholesale_price}
                    onChange={setField('wholesale_price')}
                    placeholder="0"
                    className="t-input w-full tabular-nums font-semibold"
                  />
                </div>

                <div>
                  <label htmlFor="pc-bulk" className="t-label">
                    Крупный опт, ₸
                  </label>
                  <input
                    id="pc-bulk"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={MAX_PRICE}
                    value={draft.bulk_price}
                    onChange={setField('bulk_price')}
                    placeholder={wholesaleNum > 0 ? `Как опт (${wholesaleNum})` : 'Необязательно'}
                    className="t-input w-full tabular-nums"
                  />
                </div>
              </div>

              {/* Сводка экономики товара */}
              <div className="rounded-[12px] bg-fill/75 p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
                <div>
                  <div className="text-muted text-[12px]">Прибыль с 1 {draft.unit || 'шт'}</div>
                  <div
                    className={`font-bold tabular-nums mt-0.5 ${
                      profitPerUnit === null
                        ? 'text-muted'
                        : profitPerUnit > 0
                        ? 'text-success'
                        : 'text-danger'
                    }`}
                  >
                    {profitPerUnit !== null ? formatTenge(profitPerUnit) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-muted text-[12px]">Наценка опт</div>
                  <div className="font-bold tabular-nums mt-0.5 text-ink">
                    {computedMarkup !== null ? `${computedMarkup > 0 ? '+' : ''}${computedMarkup}%` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-muted text-[12px]">Наценка кр. опт</div>
                  <div className="font-bold tabular-nums mt-0.5 text-ink">
                    {bulkMarkup !== null ? `${bulkMarkup > 0 ? '+' : ''}${bulkMarkup}%` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-muted text-[12px]">Коробка (×{packNum})</div>
                  <div className="font-bold tabular-nums mt-0.5 text-ink">
                    {wholesaleNum > 0 ? formatTenge(wholesaleNum * packNum) : '—'}
                  </div>
                </div>
              </div>

              {purchaseNum > 0 && wholesaleNum > 0 && wholesaleNum < purchaseNum && (
                <Banner variant="danger" size="sm" icon={<AlertTriangle className="h-4 w-4 text-danger" />}>
                  Цена опта ({formatTenge(wholesaleNum)}) ниже закупочной ({formatTenge(purchaseNum)}) — продажа в убыток!
                </Banner>
              )}
            </>
          )}

          {/* ---------- СКЛАД ---------- */}
          {tab === 'stock' && (
            <>
              {isEdit ? (
                <>
                  <div className="rounded-[14px] border border-line bg-white p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[12px] text-muted">Текущий остаток на складе</div>
                      <div className="text-[28px] font-bold tabular-nums leading-tight mt-0.5">
                        {stockNum.toLocaleString('ru-RU')}{' '}
                        <span className="text-[16px] font-medium text-muted">{draft.unit || 'шт'}</span>
                      </div>
                      <div className="text-[12px] text-muted mt-1 tabular-nums">
                        {packNum > 1 && `${Math.floor(Math.max(0, stockNum) / packNum)} кор. · `}
                        По опту: {formatTenge(Math.max(0, stockNum) * wholesaleNum)}
                        {purchaseNum > 0 && ` · По закупу: ${formatTenge(Math.max(0, stockNum) * purchaseNum)}`}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustMode('set');
                          setAdjustReason('inventory');
                          setAdjustQty(String(Math.max(0, stockNum)));
                          setAdjustOpen(true);
                        }}
                        className="t-btn-secondary"
                      >
                        Инвентаризация
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustMode('writeoff');
                          setAdjustReason('defect');
                          setAdjustQty('1');
                          setAdjustOpen(true);
                        }}
                        className="t-btn-danger"
                      >
                        Списание
                      </button>
                    </div>
                  </div>

                  {adjustOpen && (
                    <div className="rounded-[14px] border border-accent/30 bg-accent-soft/35 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="text-[14px] font-semibold text-ink">
                          {adjustMode === 'writeoff' ? 'Списание со склада' : 'Корректировка остатка (инвентаризация)'}
                        </div>
                        <button
                          type="button"
                          onClick={() => setAdjustOpen(false)}
                          className="text-[13px] text-muted hover:text-ink cursor-pointer"
                        >
                          Отмена
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="t-label">
                            {adjustMode === 'writeoff' ? `Сколько списать (${draft.unit || 'шт'})` : `Фактический остаток (${draft.unit || 'шт'})`}
                          </label>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={adjustMode === 'writeoff' ? 1 : 0}
                            max={MAX_STOCK}
                            value={adjustQty}
                            onChange={(e) => setAdjustQty(e.target.value)}
                            className="t-input w-full !bg-white tabular-nums font-semibold"
                          />
                        </div>
                        <div>
                          <label className="t-label">Причина</label>
                          <Select
                            ariaLabel="Причина изменения остатка"
                            value={adjustReason}
                            onChange={setAdjustReason}
                            options={adjustMode === 'writeoff' ? WRITEOFF_REASONS : ADJUST_REASONS}
                          />
                        </div>
                      </div>
                      <div>
                        <label className="t-label">Комментарий (необязательно)</label>
                        <input
                          value={adjustComment}
                          onChange={(e) => setAdjustComment(e.target.value)}
                          placeholder="Например: пересчёт стеллажа Б-02 или порвана коробка"
                          className="t-input w-full !bg-white"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={savingAdjust}
                          onClick={handleAdjustStock}
                          className={adjustMode === 'writeoff' ? 't-btn-danger' : 't-btn-primary'}
                        >
                          {savingAdjust ? 'Записываем…' : adjustMode === 'writeoff' ? 'Списать' : 'Применить остаток'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="text-[12px] text-muted">
                    Остаток напрямую в карточке не редактируется: приход оформляется через «Приёмку», а расхождения — кнопками выше с записью в историю.
                  </div>
                </>
              ) : (
                <div>
                  <label htmlFor="pc-init-stock" className="t-label">
                    Начальный остаток ({draft.unit || 'шт'})
                  </label>
                  <input
                    id="pc-init-stock"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_STOCK}
                    value={draft.stock}
                    onChange={setField('stock')}
                    placeholder="0 — потом оприходуете через «Приёмку»"
                    className="t-input w-full tabular-nums"
                  />
                  <div className="text-[12px] text-muted mt-1">
                    Если указать число сейчас, оно запишется в историю как «Начальный остаток».
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="pc-min-stock" className="t-label">
                  Минимальный остаток (порог «Заканчивается»)
                </label>
                <input
                  id="pc-min-stock"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={MAX_STOCK}
                  value={draft.min_stock}
                  onChange={setField('min_stock')}
                  placeholder="10"
                  className="t-input w-40 tabular-nums"
                />
              </div>
            </>
          )}

          {/* ---------- ИСТОРИЯ И ПАРТИИ ---------- */}
          {tab === 'history' && isEdit && (
            <div className="space-y-4">
              {historyLoading ? (
                <div className="py-10 text-center text-[14px] text-muted">Загружаем историю…</div>
              ) : (
                <>
                  {batches.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[13px] font-semibold text-ink flex items-center gap-1.5">
                        <Calendar className="h-4 w-4 text-accent" />
                        Партии и сроки годности ({batches.length})
                      </div>
                      <div className="rounded-[12px] border border-line overflow-hidden">
                        <table className="t-table">
                          <thead>
                            <tr>
                              <th className="text-left">Срок годности</th>
                              <th className="text-left">Партия / приёмка</th>
                              <th className="text-right">Кол-во</th>
                              <th className="text-right">Закуп</th>
                            </tr>
                          </thead>
                          <tbody>
                            {batches.map((b) => {
                              const tone = expiryTone(b.expiry_date);
                              return (
                                <tr key={b.id}>
                                  <td className="tabular-nums">
                                    {b.expiry_date ? (
                                      <span
                                        className={`t-badge ${
                                          tone === 'expired'
                                            ? 'badge-danger'
                                            : tone === 'soon'
                                            ? 'badge-warning'
                                            : 'badge-success'
                                        }`}
                                      >
                                        {b.expiry_date}
                                      </span>
                                    ) : (
                                      <span className="text-muted">—</span>
                                    )}
                                  </td>
                                  <td className="text-[13px]">
                                    {b.batch && <span className="font-medium text-ink mr-1.5">{b.batch}</span>}
                                    <span className="text-muted">{b.receipt_number}</span>
                                  </td>
                                  <td className="text-right tabular-nums font-medium">{b.qty}</td>
                                  <td className="text-right tabular-nums text-muted">
                                    {b.cost_price > 0 ? formatTenge(b.cost_price) : '—'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {recentReceipts.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[13px] font-semibold text-ink flex items-center gap-1.5">
                        <TrendingUp className="h-4 w-4 text-success" />
                        Последние приходы (закупочная цена)
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {recentReceipts.map((r, i) => (
                          <div
                            key={`${r.receipt_number}-${i}`}
                            className="rounded-[10px] border border-line bg-sidebar px-3 py-1.5 text-[12px] tabular-nums"
                          >
                            <span className="font-semibold text-ink">{r.receipt_number}</span>
                            {r.supplier_name && <span className="text-muted"> · {r.supplier_name}</span>}
                            <div className="text-muted">
                              +{r.qty} {draft.unit || 'шт'} по{' '}
                              <span className="font-semibold text-ink">{formatTenge(r.cost_price)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="text-[13px] font-semibold text-ink flex items-center gap-1.5">
                      <History className="h-4 w-4 text-muted" />
                      Движение по складу ({moves.length})
                    </div>
                    {moves.length === 0 ? (
                      <div className="rounded-[12px] bg-fill/70 py-8 text-center text-[13px] text-muted">
                        Движений по этому товару ещё нет
                      </div>
                    ) : (
                      <div className="rounded-[12px] border border-line overflow-hidden max-h-[280px] overflow-y-auto">
                        <table className="t-table">
                          <thead>
                            <tr>
                              <th className="text-left">Дата</th>
                              <th className="text-left">Операция</th>
                              <th className="text-right">Изм.</th>
                              <th className="text-right">Остаток</th>
                            </tr>
                          </thead>
                          <tbody>
                            {moves.map((m) => {
                              const meta = MOVE_META[m.type] || { label: m.type, badge: 'badge-neutral' };
                              return (
                                <tr key={m.id}>
                                  <td className="text-[12px] text-muted tabular-nums whitespace-nowrap">
                                    {formatDateTime(m.created_at)}
                                  </td>
                                  <td>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className={`t-badge ${meta.badge}`}>{meta.label}</span>
                                      {m.ref_number && (
                                        <span className="text-[12px] font-semibold tabular-nums text-ink">
                                          {m.ref_number}
                                        </span>
                                      )}
                                    </div>
                                    {(m.note || m.user_name) && (
                                      <div className="text-[11px] text-muted truncate max-w-[240px]">
                                        {[m.note, m.user_name].filter(Boolean).join(' · ')}
                                      </div>
                                    )}
                                  </td>
                                  <td
                                    className={`text-right font-bold tabular-nums whitespace-nowrap ${
                                      m.qty > 0 ? 'text-success' : 'text-danger'
                                    }`}
                                  >
                                    {m.qty > 0 ? `+${m.qty}` : m.qty}
                                  </td>
                                  <td className="text-right tabular-nums text-ink whitespace-nowrap">
                                    {m.stock_after}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
      </form>
    </TarmaqModal>
  );
}
