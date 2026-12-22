/*
  Штрихкоды: сравнение, проверка и поиск товара по коду.
  Один и тот же товар сканеры присылают по-разному: UPC из 12 цифр и он же с нулём впереди — один код.
*/
import type { Product } from '../types';

/** Все записи одного кода. То же правило на сервере — sameCodes в server/catalog.js */
export function sameCodes(code: string): string[] {
  if (/^\d{12}$/.test(code)) return [code, `0${code}`];
  if (/^0\d{12}$/.test(code)) return [code, code.slice(1)];
  return [code];
}

export const isSameCode = (a: string | null | undefined, b: string | null | undefined): boolean =>
  Boolean(a && b && (a === b || sameCodes(a).includes(b)));

/** Контрольная цифра верна: код дочитан до конца и без ошибок */
export function isValidGtin(code: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return false;
  const d = code.padStart(14, '0');
  let sum = 0;
  for (let i = 0; i < 13; i += 1) sum += Number(d[i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(d[13]);
}

/** Код коробки (ITF-14) того же товара: первая цифра — вид упаковки, дальше — код штуки без контрольной цифры */
export function isBoxCodeOf(boxCode: string, unitCode: string): boolean {
  if (!/^[1-8]\d{13}$/.test(boxCode) || !isValidGtin(boxCode) || !/^\d{12,13}$/.test(unitCode)) return false;
  return boxCode.slice(1, 13) === unitCode.padStart(13, '0').slice(0, 12);
}

/** Какие товары и сколько штук означает этот код: штука, коробка или доп. штрихкод */
export function matchCode(products: Product[], code: string): { product: Product; units: number }[] {
  const codes = sameCodes(code);
  const out: { product: Product; units: number }[] = [];
  for (const p of products) {
    if (p.barcode && codes.includes(p.barcode)) out.push({ product: p, units: 1 });
    else if (p.box_barcode && codes.includes(p.box_barcode)) out.push({ product: p, units: Math.max(1, p.pack_size || 1) });
    else {
      const ex = (p.extra_barcodes || []).find((e) => codes.includes(e.code));
      if (ex) out.push({ product: p, units: Math.max(1, ex.qty || 1) });
    }
  }
  return out;
}

/** «6921168509256» → «6 921168 509256»: группами, как под полосками на упаковке */
export function prettyCode(code: string): string {
  if (/^\d{13}$/.test(code)) return `${code[0]} ${code.slice(1, 7)} ${code.slice(7)}`;
  if (/^\d{8}$/.test(code)) return `${code.slice(0, 4)} ${code.slice(4)}`;
  if (/^\d{12}$/.test(code)) return `${code[0]} ${code.slice(1, 6)} ${code.slice(6, 11)} ${code[11]}`;
  if (/^\d{14}$/.test(code)) return `${code[0]} ${code.slice(1, 3)} ${code.slice(3, 8)} ${code.slice(8, 13)} ${code[13]}`;
  return code;
}
