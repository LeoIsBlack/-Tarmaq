// Разумные пределы для оптовой базы. Те же числа проверяет сервер (server/routes.js).
export const MAX_PRICE = 100_000_000; // цена за штуку, ₸
export const MAX_LINE_QTY = 99_999; // штук в одной строке накладной
export const MAX_STOCK = 9_999_999; // остаток товара
export const MAX_PACK = 10_000; // штук в коробке
export const MAX_ORDER_TOTAL = 100_000_000; // сумма одной накладной, ₸

export const BARCODE_MIN = 8;
export const BARCODE_MAX = 14; // EAN-8, UPC-12, EAN-13, ITF-14

/**
 * Штрихкод из сканера: без пробелов. Если сканер «выстрелил» один код несколько раз подряд
 * (48700200200494870020020049…) — оставляет один.
 */
export function normalizeBarcode(raw: string): string {
  const s = raw.replace(/\s+/g, '');
  if (/^\d+$/.test(s) && s.length > BARCODE_MAX) {
    for (let len = BARCODE_MIN; len <= BARCODE_MAX; len++) {
      if (s.length % len === 0 && s === s.slice(0, len).repeat(s.length / len)) return s.slice(0, len);
    }
  }
  return s;
}

/** Для полей штрихкода при вводе: только цифры (сканер печатает по одной — длину проверяем потом) */
export const cleanBarcodeInput = (raw: string) => raw.replace(/\D/g, '').slice(0, 80);

export function barcodeError(raw: string, label = 'Штрихкод'): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (!/^\d+$/.test(s) || s.length < BARCODE_MIN || s.length > BARCODE_MAX) {
    return `${label}: от ${BARCODE_MIN} до ${BARCODE_MAX} цифр`;
  }
  return null;
}

const PHONE_CHARS = /^[+\d\s()-]*$/;

/** Телефон: только цифры, +, пробелы, скобки и дефис; если указан — 10–12 цифр */
export function phoneError(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (!PHONE_CHARS.test(s)) return 'В телефоне могут быть только цифры';
  const digits = s.replace(/\D/g, '').length;
  if (digits < 10 || digits > 12) return 'Телефон: 10–12 цифр, например +7 701 123 45 67';
  return null;
}

/** Оставляет в поле телефона только допустимые символы */
export const cleanPhoneInput = (raw: string) => raw.replace(/[^+\d\s()-]/g, '').slice(0, 20);
