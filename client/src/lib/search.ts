/*
  Поиск по товарам. Человек пишет как удобно: «сок яблоко», «вода 1,5», «йогурт елочка» —
  слова могут стоять в любом порядке, запятая в числах и «ё» значения не имеют.
*/
import type { Product } from '../types';

export function normalizeSearch(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/(\d),(?=\d)/g, '$1.')
    .replace(/\s+/g, ' ')
    .trim();
}

export const searchTokens = (query: string): string[] => normalizeSearch(query).split(' ').filter(Boolean);

// Строка для поиска собирается один раз на товар: список из тысяч позиций ищется без задержки
const hayCache = new WeakMap<Product, string>();
export function productHaystack(p: Product): string {
  let hay = hayCache.get(p);
  if (hay === undefined) {
    hay = normalizeSearch(
      [p.name, p.brand, p.variant, p.sku, p.barcode, p.box_barcode, ...(p.extra_barcodes || []).map((e) => e.code), p.shelf, p.category]
        .filter(Boolean)
        .join(' ')
    );
    hayCache.set(p, hay);
  }
  return hay;
}

/** Телефон ищут как помнят: «707 123», «8707…», «+7 (707)» — сравниваем только цифры */
export function matchesPhone(phone: string, query: string): boolean {
  if (!/^[+\d\s()-]+$/.test(query)) return false;
  const q = query.replace(/\D/g, '');
  if (q.length < 3) return false;
  const digits = phone.replace(/\D/g, '');
  const p = digits.length === 11 && digits[0] === '8' ? `7${digits.slice(1)}` : digits;
  return p.includes(q) || (q[0] === '8' && p.startsWith(`7${q.slice(1)}`));
}

export function matchesProduct(p: Product, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const hay = productHaystack(p);
  return tokens.every((t) => hay.includes(t));
}
