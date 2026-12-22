/* Карточка товара в виде полей формы: разбор, проверка и сохранение. Общее для нового товара и готовой карточки */
import type { Product } from '../types';
import { ApiError, apiFetch, formatTenge } from './api';
import { MAX_PACK, MAX_PRICE, MAX_STOCK, barcodeError, normalizeBarcode } from './limits';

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

export function draftNumbers(d: ProductCardDraft) {
  return {
    purchase: Math.max(0, Number(d.purchase_price) || 0),
    wholesale: Number(d.wholesale_price) || 0,
    bulk: d.bulk_price.trim() ? Number(d.bulk_price) || 0 : 0,
    pack: Math.max(1, Math.floor(Number(d.pack_size) || 1)),
    stock: Math.floor(Number(d.stock) || 0),
    minStock: Math.max(0, Math.floor(Number(d.min_stock) || 0))
  };
}

/** Что мешает сохранить; field — где исправить */
export function draftProblem(d: ProductCardDraft): { message: string; field: 'name' | 'price' | 'codes' | 'stock' } | null {
  const n = draftNumbers(d);
  if (!d.name.trim()) return { message: 'Введите название товара', field: 'name' };
  if (n.wholesale <= 0) return { message: 'Укажите цену опта', field: 'price' };
  if (n.wholesale > MAX_PRICE || n.bulk > MAX_PRICE || n.purchase > MAX_PRICE) {
    return { message: `Цена не больше ${formatTenge(MAX_PRICE)}`, field: 'price' };
  }
  if (n.bulk > n.wholesale) return { message: 'Крупный опт не может быть дороже опта', field: 'price' };
  if (n.pack > MAX_PACK) return { message: `В коробке не больше ${MAX_PACK.toLocaleString('ru-RU')} шт`, field: 'codes' };
  if (!d.id && (n.stock < 0 || n.stock > MAX_STOCK)) {
    return { message: `Остаток от 0 до ${MAX_STOCK.toLocaleString('ru-RU')}`, field: 'stock' };
  }
  const code = barcodeError(normalizeBarcode(d.barcode)) || barcodeError(normalizeBarcode(d.box_barcode), 'Штрихкод коробки');
  return code ? { message: code, field: 'codes' } : null;
}

/** Сохранить карточку. allowShared — этот же штрихкод уже есть у другого варианта, и человек это подтвердил */
export async function saveProductDraft(d: ProductCardDraft, allowShared: boolean): Promise<Product> {
  const n = draftNumbers(d);
  const payload: Record<string, unknown> = {
    name: d.name.trim(),
    brand: d.brand.trim(),
    variant: d.variant.trim(),
    sku: d.sku.trim(),
    barcode: normalizeBarcode(d.barcode),
    box_barcode: normalizeBarcode(d.box_barcode),
    extra_barcodes: d.extra_barcodes,
    pack_size: n.pack,
    unit: d.unit.trim() || 'шт',
    category: d.category.trim(),
    shelf: d.shelf.trim(),
    purchase_price: n.purchase,
    wholesale_price: n.wholesale,
    bulk_price: n.bulk > 0 ? n.bulk : n.wholesale,
    min_stock: n.minStock,
    track_expiry: d.track_expiry,
    note: d.note.trim(),
    allow_shared_barcode: allowShared
  };
  if (!d.id) payload.stock = Math.max(0, n.stock);
  const { product } = await apiFetch<{ product: Product }>(d.id ? `/api/products/${d.id}` : '/api/products', {
    method: d.id ? 'PUT' : 'POST',
    body: JSON.stringify(payload)
  });
  return product;
}

export const isSharedCodeError = (err: unknown): err is ApiError => err instanceof ApiError && err.code === 'SHARED_BARCODE';

/** «Опт» красивой суммой: от 100 ₸ — до десятков */
export function roundPrice(x: number): number {
  if (!Number.isFinite(x) || x <= 0) return 0;
  return x >= 100 ? Math.round(x / 10) * 10 : Math.round(x);
}
