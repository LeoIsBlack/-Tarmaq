import { db } from './db.js';

// Ошибка с HTTP-статусом: её текст показывается пользователю как есть
export class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const cleanStr = (val, fallback = '') => (val === undefined || val === null ? fallback : String(val).trim());

export const nullableStr = (val) => {
  const s = cleanStr(val, '');
  return s.length > 0 ? s : null;
};

export const toNum = (val, fallback = 0) => {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

export const toInt = (val, fallback = 0) => Math.trunc(toNum(val, fallback));

export const round2 = (n) => Math.round(n * 100) / 100;

// Пределы для оптовой базы (те же в client/src/lib/limits.ts)
export const MAX_PRICE = 100_000_000;
export const MAX_LINE_QTY = 99_999;
export const MAX_STOCK = 9_999_999;
export const MAX_PACK = 10_000;
export const MAX_ORDER_TOTAL = 100_000_000;
export const MAX_EXTRA_BARCODES = 20;
export const fmtLimit = (n) => n.toLocaleString('ru-RU');

// Штрихкод: только цифры, 8–14 знаков (EAN-8, UPC-12, EAN-13, ITF-14)
export const barcodeError = (raw, label = 'Штрихкод') => {
  const s = cleanStr(raw, '');
  if (!s) return null;
  return /^\d{8,14}$/.test(s) ? null : `${label}: от 8 до 14 цифр`;
};

// Сканер прислал один код несколько раз подряд — оставляем один
export const normalizeScan = (raw) => {
  const s = cleanStr(raw, '').replace(/\s+/g, '');
  if (/^\d+$/.test(s) && s.length > 14) {
    for (let len = 8; len <= 14; len++) {
      if (s.length % len === 0 && s === s.slice(0, len).repeat(s.length / len)) return s.slice(0, len);
    }
  }
  return s;
};

/** «Масло Шедевр 1 л (Копия)» — так человек отличает варианты с одним штрихкодом */
export const productLabel = (p) => (p.variant ? `${p.name} (${p.variant})` : p.name);

/** Дополнительные штрихкоды всех (или одного) товаров: product_id → [{code, qty}] */
function extrasMap(productId = null) {
  const rows = productId
    ? db.prepare('SELECT product_id, code, qty FROM product_barcodes WHERE product_id = ? ORDER BY id').all(productId)
    : db.prepare('SELECT product_id, code, qty FROM product_barcodes ORDER BY id').all();
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.product_id)) map.set(r.product_id, []);
    map.get(r.product_id).push({ code: r.code, qty: r.qty });
  }
  return map;
}

export function attachExtras(products) {
  const map = extrasMap();
  return products.map((p) => ({ ...p, extra_barcodes: map.get(p.id) || [] }));
}

export function getProduct(id) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!p) return null;
  return { ...p, extra_barcodes: extrasMap(id).get(id) || [] };
}

/** UPC из 12 цифр и он же с нулём впереди — один код: камера и сканер присылают его по-разному */
export const sameCodes = (code) =>
  /^\d{12}$/.test(code) ? [code, `0${code}`] : /^0\d{12}$/.test(code) ? [code, code.slice(1)] : [code];

/**
 * Все товары с этим кодом. Один код может быть у нескольких товаров (оригинал и копия).
 * qty — сколько штук означает один скан (коробка = pack_size).
 */
export function lookupCode(code, excludeProductId = null) {
  if (!code) return [];
  const found = new Map();
  const add = (product, matchType, qty) => {
    if (!product || product.id === excludeProductId || found.has(product.id)) return;
    found.set(product.id, { product, matchType, qty: Math.max(1, qty || 1) });
  };
  for (const c of sameCodes(code)) {
    for (const p of db.prepare('SELECT * FROM products WHERE box_barcode = ?').all(c)) add(p, 'box', p.pack_size);
    for (const p of db.prepare('SELECT * FROM products WHERE barcode = ?').all(c)) add(p, 'unit', 1);
    for (const r of db
      .prepare('SELECT p.*, pb.qty AS pb_qty FROM product_barcodes pb JOIN products p ON p.id = pb.product_id WHERE pb.code = ?')
      .all(c)) {
      const { pb_qty: pbQty, ...p } = r;
      add(p, pbQty > 1 ? 'box' : 'unit', pbQty);
    }
  }
  if (found.size === 0) {
    for (const p of db.prepare('SELECT * FROM products WHERE LOWER(sku) = LOWER(?)').all(code)) add(p, 'unit', 1);
  }
  return [...found.values()];
}

export const codeInUse = (code) => lookupCode(code).length > 0;

/**
 * Проверка всех кодов товара. Внутри одного товара коды не повторяются.
 * Совпадение с другим товаром разрешено только как вариант (оригинал/копия), с подтверждением.
 */
export function checkProductCodes({ barcode, boxBarcode, extras, excludeId, allowShared, variant }) {
  const own = [barcode, boxBarcode, ...extras.map((e) => e.code)].filter(Boolean);
  const err = barcodeError(barcode) || barcodeError(boxBarcode, 'Штрихкод коробки') ||
    extras.map((e) => barcodeError(e.code, 'Доп. штрихкод')).find(Boolean);
  if (err) throw new HttpError(400, 'VALIDATION', err);
  const seen = new Set();
  for (const c of own) {
    if (seen.has(c)) throw new HttpError(400, 'VALIDATION', `Штрихкод ${c} указан у товара дважды`);
    seen.add(c);
  }
  const conflicts = [];
  for (const c of own) {
    for (const m of lookupCode(c, excludeId)) {
      if (m.product.sku && m.product.sku.toLowerCase() === c.toLowerCase() && m.product.barcode !== c) continue;
      conflicts.push({ code: c, product_id: m.product.id, product_name: productLabel(m.product) });
    }
  }
  if (conflicts.length === 0) return;
  if (!allowShared) {
    const first = conflicts[0];
    throw new HttpError(409, 'SHARED_BARCODE', `Штрихкод ${first.code} уже есть у «${first.product_name}»`, { conflicts });
  }
  if (!cleanStr(variant)) {
    throw new HttpError(
      400,
      'VARIANT_REQUIRED',
      'У товаров с одним штрихкодом укажите вариант — например «Оригинал» или «Копия», чтобы продавец их различал'
    );
  }
}

/** Доп. штрихкоды из запроса: [{code, qty}] без пустых, не больше 20 */
export function parseExtras(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((e) => ({ code: normalizeScan(e?.code), qty: Math.max(1, Math.min(MAX_PACK, toInt(e?.qty, 1))) }))
    .filter((e) => e.code)
    .slice(0, MAX_EXTRA_BARCODES);
}

export function saveExtras(productId, extras) {
  db.prepare('DELETE FROM product_barcodes WHERE product_id = ?').run(productId);
  const ins = db.prepare('INSERT OR IGNORE INTO product_barcodes (product_id, code, qty) VALUES (?, ?, ?)');
  for (const e of extras) ins.run(productId, e.code, e.qty);
}

/** Телефон: только цифры, +, пробелы, скобки, дефис; если указан — 10–12 цифр */
export const phoneError = (raw) => {
  const s = cleanStr(raw, '');
  if (!s) return null;
  if (!/^[+\d\s()-]*$/.test(s)) return 'В телефоне могут быть только цифры';
  const digits = s.replace(/\D/g, '').length;
  if (digits < 10 || digits > 12) return 'Телефон: 10–12 цифр, например +7 701 123 45 67';
  return null;
};

/** Артикул по порядку: SKU-0001, SKU-0002… */
export function nextAutoSku() {
  for (let n = db.prepare('SELECT COUNT(*) AS c FROM products').get().c + 1; ; n += 1) {
    const sku = `SKU-${String(n).padStart(4, '0')}`;
    if (!db.prepare('SELECT 1 FROM products WHERE sku = ?').get(sku)) return sku;
  }
}
