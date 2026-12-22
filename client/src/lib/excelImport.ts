/*
  Таблица товаров из 1С, МойСклад, UMAG или своя: где шапка, что в каких колонках, какие в ней коды.
  Разбор отдельно от окна: его можно проверить без браузера.
*/
import { isValidGtin } from './codes';

/** Что загружаем: всё или только остатки / только цены у товаров, которые уже есть */
export type ImportMode = 'full' | 'stock' | 'prices';

export type ImportField =
  | 'barcode'
  | 'name'
  | 'wholesale_price'
  | 'purchase_price'
  | 'bulk_price'
  | 'stock'
  | 'shelf'
  | 'sku'
  | 'category'
  | 'brand'
  | 'variant'
  | 'pack_size'
  | 'box_barcode'
  | 'unit'
  | 'min_stock';

export type ImportMapping = Partial<Record<ImportField, string>>;

interface FieldSpec {
  key: ImportField;
  label: string;
  aliases: string[];
  modes: ImportMode[];
}

const ALL: ImportMode[] = ['full', 'stock', 'prices'];

export const IMPORT_FIELDS: FieldSpec[] = [
  {
    key: 'barcode',
    label: 'Штрихкод',
    aliases: ['штрихкод', 'штрих-код', 'штрих код', 'шк', 'код ean', 'ean13', 'ean', 'barcode'],
    modes: ALL
  },
  {
    key: 'name',
    label: 'Название',
    aliases: ['наименование', 'название', 'номенклатура', 'товар', 'имя', 'name', 'title', 'product', 'позиция'],
    modes: ALL
  },
  {
    key: 'wholesale_price',
    label: 'Цена опт',
    aliases: ['опт', 'цена опт', 'оптовая цена', 'цена продажи', 'цена', 'розничная цена', 'wholesale_price', 'price'],
    modes: ['full', 'prices']
  },
  {
    key: 'purchase_price',
    label: 'Закуп',
    aliases: ['закуп', 'закупочная', 'закупочная цена', 'себестоимость', 'цена закупа', 'приходная цена', 'purchase_price', 'cost'],
    modes: ['full', 'prices']
  },
  {
    key: 'bulk_price',
    label: 'Крупный опт',
    aliases: ['крупный опт', 'кр. опт', 'цена крупный опт', 'спеццена', 'дилерская цена', 'bulk_price'],
    modes: ['full', 'prices']
  },
  {
    key: 'stock',
    label: 'Остаток',
    aliases: ['факт', 'фактический остаток', 'остаток', 'количество', 'доступно', 'кол-во', 'на складе', 'stock', 'qty'],
    modes: ['full', 'stock']
  },
  {
    key: 'shelf',
    label: 'Полка',
    aliases: ['полка', 'ячейка', 'стеллаж', 'место хранения', 'ряд', 'адрес хранения', 'shelf', 'location'],
    modes: ['full', 'stock']
  },
  {
    key: 'sku',
    label: 'Артикул или код',
    aliases: ['артикул', 'код', 'код товара', 'внешний код', 'sku', 'vendor code', 'article'],
    modes: ALL
  },
  {
    key: 'category',
    label: 'Категория',
    aliases: ['категория', 'группа', 'группа товаров', 'раздел', 'вид номенклатуры', 'category', 'group'],
    modes: ['full']
  },
  {
    key: 'brand',
    label: 'Бренд',
    aliases: ['бренд', 'производитель', 'торговая марка', 'марка', 'brand'],
    modes: ['full']
  },
  {
    key: 'variant',
    label: 'Вариант',
    aliases: ['вариант', 'модификация', 'характеристика', 'исполнение', 'variant'],
    modes: ['full']
  },
  {
    key: 'pack_size',
    label: 'Штук в коробке',
    aliases: ['в коробке', 'в упаковке', 'упаковка', 'кратность', 'фасовка', 'коэффициент', 'pack_size', 'pack'],
    modes: ['full']
  },
  {
    key: 'box_barcode',
    label: 'Штрихкод коробки',
    aliases: ['штрихкод коробки', 'шк коробки', 'штрихкод упаковки', 'itf14', 'box_barcode'],
    modes: ['full']
  },
  {
    key: 'unit',
    label: 'Единица',
    aliases: ['ед', 'ед.', 'ед. изм.', 'единица', 'единица измерения', 'unit'],
    modes: ['full']
  },
  {
    key: 'min_stock',
    label: 'Минимальный остаток',
    aliases: ['мин. остаток', 'минимальный остаток', 'минимум', 'неснижаемый остаток', 'min_stock'],
    modes: ['full']
  }
];

export interface SheetTable {
  headers: string[];
  rows: Record<string, unknown>[];
  /** Шапки в файле нет: колонки названы по номерам */
  headless: boolean;
}

const text = (v: unknown) => String(v ?? '').trim();
const isBlank = (v: unknown) => text(v) === '';

/** Excel превратил код в «4,87E+12»: последние цифры потеряны, такой код уже не восстановить */
export const isBrokenCode = (v: unknown) => /^\d([.,]\d+)?E\+?\d+$/i.test(text(v));

/**
 * Штрихкод из ячейки. Числом код теряет нули впереди, а 1С кладёт в одну ячейку несколько кодов —
 * берём первый настоящий.
 */
export function codeFromCell(v: unknown): string {
  const raw = text(v);
  if (!raw || isBrokenCode(raw)) return '';
  if (isValidGtin(raw)) return raw;
  const solid = raw.replace(/\s/g, '');
  if (isValidGtin(solid)) return solid;
  const part = raw.split(/[^\d]+/).find((p) => isValidGtin(p));
  if (part) return part;
  if (typeof v === 'number') {
    const size = { 7: 8, 10: 12, 11: 12 }[raw.length];
    const padded = size ? raw.padStart(size, '0') : '';
    if (isValidGtin(padded)) return padded;
  }
  return solid;
}

export function numberFromCell(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const s = String(v)
    .replace(/[\s\u00A0]/g, '')
    .replace(',', '.')
    .replace(/[^\d.-]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Лист → шапка и строки. Сверху в выгрузках часто 3–10 строк отчёта, а в своей таблице шапки может не быть */
export function readTable(aoa: unknown[][]): SheetTable {
  const aliases = [...new Set(IMPORT_FIELDS.flatMap((f) => f.aliases))];
  let headRow = -1;
  let best = 0;
  for (let r = 0; r < Math.min(15, aoa.length); r += 1) {
    const cells = (aoa[r] || []).map((c) => text(c).toLowerCase()).filter(Boolean);
    // В строке настоящий штрихкод — это уже товар, а не шапка
    if (cells.some((c) => c.length >= 12 && isValidGtin(c))) continue;
    let score = 0;
    for (const c of cells) {
      if (aliases.includes(c)) score += 3;
      else if (c.length <= 60 && aliases.some((a) => a.length >= 4 && c.includes(a))) score += 1;
    }
    if (score > best) {
      best = score;
      headRow = r;
    }
  }

  const width = Math.max(0, ...aoa.slice(0, 200).map((r) => (r || []).length));
  const seen = new Map<string, number>();
  const headers = Array.from({ length: width }, (_, i) => {
    const h = headRow >= 0 ? text(aoa[headRow]?.[i]) || `Колонка ${i + 1}` : `Колонка ${i + 1}`;
    const n = (seen.get(h) || 0) + 1;
    seen.set(h, n);
    return n > 1 ? `${h} (${n})` : h;
  });

  const rows: Record<string, unknown>[] = [];
  for (let r = headRow + 1; r < aoa.length; r += 1) {
    const line = aoa[r] || [];
    if (line.every(isBlank)) continue;
    rows.push(Object.fromEntries(headers.map((h, i) => [h, line[i] ?? ''])));
  }
  return { headers, rows, headless: headRow < 0 };
}

/** Какая колонка что значит: по названию в шапке, а если шапка не помогла — по самим значениям */
export function mapColumns({ headers, rows, headless }: SheetTable): ImportMapping {
  const mapping: ImportMapping = {};
  const isUsed = (h: string) => Object.values(mapping).includes(h);

  // Слово из шапки целиком
  for (const f of IMPORT_FIELDS) {
    const exact = headers.find((h) => !isUsed(h) && f.aliases.includes(h.toLowerCase()));
    if (exact) mapping[f.key] = exact;
  }
  // Часть заголовка: чем длиннее совпало, тем вернее («Цена крупный опт» — не просто «цена»)
  const byPart = (fields: FieldSpec[]) => {
    const pairs = fields
      .flatMap((f) =>
        headers.map((header) => {
          const low = header.toLowerCase();
          const hit = f.aliases.filter((a) => a.length >= 4 && low.includes(a)).map((a) => a.length);
          return { key: f.key, header, size: Math.max(0, ...hit) };
        })
      )
      .filter((x) => x.size > 0)
      .sort((x, y) => y.size - x.size);
    for (const x of pairs) if (!mapping[x.key] && !isUsed(x.header)) mapping[x.key] = x.header;
  };

  const sample = rows.slice(0, 200);
  const share = (h: string, ok: (v: unknown) => boolean) => {
    const filled = sample.map((r) => r[h]).filter((v) => !isBlank(v));
    return filled.length === 0 ? 0 : filled.filter(ok).length / filled.length;
  };
  const bestOf = (list: string[], score: (h: string) => number, min: number) =>
    list
      .map((h) => ({ h, n: score(h) }))
      .filter((x) => x.n >= min)
      .sort((x, y) => y.n - x.n)[0]?.h;

  byPart(IMPORT_FIELDS.filter((f) => f.key === 'barcode' || f.key === 'box_barcode'));
  if (!mapping.barcode) {
    // Штрихкоды часто стоят под словом «Код»: смотрим на сами цифры
    const codes = bestOf(
      headers.filter((h) => h !== mapping.box_barcode),
      (h) => share(h, (v) => isValidGtin(codeFromCell(v))),
      0.5
    );
    if (codes) {
      for (const f of IMPORT_FIELDS) if (mapping[f.key] === codes) delete mapping[f.key];
      mapping.barcode = codes;
    }
  }
  byPart(IMPORT_FIELDS);
  if (!mapping.name && headless) {
    mapping.name = bestOf(
      headers.filter((h) => !isUsed(h)),
      (h) => share(h, (v) => /[a-zа-яёәғқңөұүһі]{3}/i.test(text(v)) && text(v).length > 6),
      0.6
    );
  }
  return mapping;
}

export interface ImportRow {
  name: string;
  sku: string;
  barcode: string;
  box_barcode: string;
  pack_size: number | null;
  unit: string;
  category: string;
  brand: string;
  variant: string;
  shelf: string;
  purchase_price: number | null;
  wholesale_price: number | null;
  bulk_price: number | null;
  min_stock: number | null;
  stock: number | null;
}

/** Строки файла → товары. Пустая ячейка значит «не менять» */
export function readRows(rows: Record<string, unknown>[], mapping: ImportMapping, mode: ImportMode): ImportRow[] {
  const cell = (r: Record<string, unknown>, key: ImportField) => {
    const spec = IMPORT_FIELDS.find((f) => f.key === key);
    const header = mapping[key];
    return header && spec?.modes.includes(mode) ? r[header] : undefined;
  };
  return rows
    .map((r) => ({
      name: text(cell(r, 'name')).replace(/\s+/g, ' '),
      sku: text(cell(r, 'sku')),
      barcode: codeFromCell(cell(r, 'barcode')),
      box_barcode: codeFromCell(cell(r, 'box_barcode')),
      pack_size: numberFromCell(cell(r, 'pack_size')),
      unit: text(cell(r, 'unit')),
      category: text(cell(r, 'category')),
      brand: text(cell(r, 'brand')),
      variant: text(cell(r, 'variant')),
      shelf: text(cell(r, 'shelf')),
      purchase_price: numberFromCell(cell(r, 'purchase_price')),
      wholesale_price: numberFromCell(cell(r, 'wholesale_price')),
      bulk_price: numberFromCell(cell(r, 'bulk_price')),
      min_stock: numberFromCell(cell(r, 'min_stock')),
      stock: numberFromCell(cell(r, 'stock'))
    }))
    .filter((r) => (r.name || r.sku || r.barcode) && !/^итого(?![а-яё])/i.test(r.name));
}
