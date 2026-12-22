import type { Product } from '../types';

/** Название товара из одного справочника */
export interface LookupOption {
  name: string;
  brand: string;
  category: string;
  /** Сколько штук в коробке, если справочник знает; 0 — не знает */
  pack: number;
  /** Адрес картинки через наш сервер */
  image: string;
  /** Чей это справочник: «Каталог товаров РК» */
  source_label: string;
}

/** Ответ /api/barcode-lookup/:code */
export interface BarcodeLookup extends Partial<LookupOption> {
  found: boolean;
  offline?: boolean;
  /** Почему не нашли: внутренний код магазина, код дочитан не до конца, нет интернета, нет в справочниках */
  reason?: 'internal' | 'check' | 'offline' | 'unknown';
  /** receipt — тот же новый товар уже вписан в другую приёмку (source_label — её номер); external — справочники */
  source?: 'receipt' | 'external';
  variant?: string;
  unit?: string;
  shelf?: string;
  pack_size?: number;
  /** Готовое фото строки (/photos/…) — для source=receipt */
  photo?: string;
  /** Как товар назван на упаковке, если не по-русски: 农夫山泉 */
  original?: string;
  /** Справочники называют товар по-разному — пусть выберет человек */
  conflict?: boolean;
  /** Другие названия из справочников */
  options?: LookupOption[];
  /** Кода нет, но по соседним кодам видно, чей это товар и какого рода */
  maker?: { brand: string; type: string; category: string } | null;
}

const UNIT_WORDS = new Set(['л', 'мл', 'г', 'гр', 'кг', 'шт', 'м', 'см', 'мм', 'уп', 'кор', 'l', 'ml', 'g', 'kg', 'x', 'х']);

/** Слова названия без чисел и единиц: «Сок GRACIO, яблоко 1л» → ["сок", "gracio", "яблоко"] */
export function nameWords(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^a-zа-я]+/i)
    .filter((w) => w.length >= 2 && !UNIT_WORDS.has(w));
}

/** Фасовка из названия: «1.5 л», «400 г», «50 пар» → {"1.5л", "400г"} (чтобы 0,5 л и 1 л не считались одним товаром) */
export function nameSizes(s: string): Set<string> {
  const out = new Set<string>();
  const re = /(\d+(?:[.,]\d+)?)\s*(мл|л|кг|гр|г|шт|м|см|мм|пар|%)(?![a-zа-я])/gi;
  for (const m of s.toLowerCase().matchAll(re)) out.add(`${m[1].replace(',', '.')}${m[2] === 'гр' ? 'г' : m[2]}`);
  return out;
}

/** Насколько похожи слова двух названий: 0…1 (Dice по словам) */
export function nameSimilarity(a: string, b: string): number {
  const wa = nameWords(a);
  const wb = nameWords(b);
  if (wa.length === 0 || wb.length === 0) return 0;
  const used = new Set<number>();
  let m = 0;
  for (const x of wa) {
    const j = wb.findIndex((y, i) => !used.has(i) && y === x);
    if (j >= 0) {
      used.add(j);
      m += 1;
    }
  }
  return (2 * m) / (wa.length + wb.length);
}

/**
 * Похожие товары каталога — чтобы не завести дубль.
 * Строго: вкусы и фасовки одной линейки («Сок Gracio Яблоко 1 л» и «… Вишня 1 л», «… 0,5 л» и «… 1 л») — разные товары.
 */
export function findSimilarProducts(name: string, products: Product[], limit = 3): Product[] {
  const q = name.trim();
  if (nameWords(q).length < 2) return [];
  const qSizes = nameSizes(q);
  return products
    .map((p) => {
      const full = [p.name, p.variant].filter(Boolean).join(' ');
      const pSizes = nameSizes(full);
      if (qSizes.size > 0 && pSizes.size > 0 && ![...qSizes].some((x) => pSizes.has(x))) return { p, score: 0 };
      return { p, score: nameSimilarity(q, full) };
    })
    // Строго больше 0,8: недописанное «Сок Gracio» (2 слова из 3) ещё не повод показывать подсказку
    .filter((x) => x.score > 0.8)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.p);
}
