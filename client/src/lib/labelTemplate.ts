export type LabelElementId = 'logo' | 'name' | 'details' | 'box' | 'barcode' | 'price' | 'sku' | 'shelf';
export type LabelAlign = 'left' | 'center' | 'right';
export type LabelSizeLevel = 's' | 'm' | 'l';
export type LabelSizePreset = '58x40' | '40x30' | '30x20' | 'custom';
export type LabelCodeType = 'unit' | 'box';

export interface LabelElement {
  id: LabelElementId;
  visible: boolean;
  align: LabelAlign;
  size: LabelSizeLevel;
  bold: boolean;
  /** Ставится в одну строку с предыдущим видимым элементом (например, артикул слева, цена справа) */
  inline: boolean;
}

export interface LabelTemplate {
  sizePreset: LabelSizePreset;
  widthMm: number;
  heightMm: number;
  paddingMm: number;
  /** Рамка по краю — для этикеток, которые режут ножницами с листа */
  showBorder: boolean;
  codeType: LabelCodeType;
  priceKind: 'wholesale' | 'bulk';
  nameLines: 1 | 2 | 3;
  barcodeDigits: boolean;
  elements: LabelElement[];
}

export const LABEL_ELEMENTS: Record<LabelElementId, { title: string; hint: string }> = {
  logo: { title: 'Лого магазина', hint: 'Ваш логотип или название магазина' },
  name: { title: 'Название товара', hint: 'Переносится на 1–3 строки' },
  details: { title: 'Бренд и вариант', hint: 'Например: Nestle · Оригинал' },
  box: { title: 'Коробка', hint: 'Сколько штук в коробке — для штрихкода коробки' },
  barcode: { title: 'Штрихкод', hint: 'Сканер читает его на кассе и складе' },
  price: { title: 'Цена', hint: 'Опт или крупный опт, за штуку или коробку' },
  sku: { title: 'Артикул', hint: 'Код товара из каталога' },
  shelf: { title: 'Полка', hint: 'Где лежит на складе — тёмная плашка' }
};

export const LABEL_SIZE_PRESETS: { id: LabelSizePreset; label: string; w: number; h: number }[] = [
  { id: '58x40', label: '58×40', w: 58, h: 40 },
  { id: '40x30', label: '40×30', w: 40, h: 30 },
  { id: '30x20', label: '30×20', w: 30, h: 20 }
];

const el = (
  id: LabelElementId,
  visible: boolean,
  align: LabelAlign = 'left',
  size: LabelSizeLevel = 'm',
  extra: Partial<LabelElement> = {}
): LabelElement => ({ id, visible, align, size, bold: id === 'name' || id === 'price', inline: false, ...extra });

const BASE: Omit<LabelTemplate, 'elements'> = {
  sizePreset: '58x40',
  widthMm: 58,
  heightMm: 40,
  paddingMm: 1.5,
  showBorder: false,
  codeType: 'unit',
  priceKind: 'wholesale',
  nameLines: 2,
  barcodeDigits: true
};

/** Готовые макеты: человек начинает с похожего и правит, а не собирает с нуля */
export const LABEL_PRESETS: { id: string; title: string; hint: string; make: () => LabelTemplate }[] = [
  {
    id: 'standard',
    title: 'Стандарт',
    hint: 'Название, штрихкод, артикул и цена',
    make: () => ({
      ...BASE,
      elements: [
        el('logo', false),
        el('name', true),
        el('details', false),
        el('box', true),
        el('barcode', true, 'center'),
        el('sku', true),
        el('price', true, 'right', 'm', { inline: true }),
        el('shelf', false)
      ]
    })
  },
  {
    id: 'price-tag',
    title: 'Ценник',
    hint: 'Крупная цена — для зала образцов',
    make: () => ({
      ...BASE,
      elements: [
        el('logo', true, 'center', 's'),
        el('name', true, 'center'),
        el('details', true, 'center', 's'),
        el('price', true, 'center', 'l'),
        el('box', false),
        el('barcode', true, 'center', 's'),
        el('sku', false),
        el('shelf', false)
      ]
    })
  },
  {
    id: 'warehouse',
    title: 'Склад',
    hint: 'Полка крупно, без цены — для коробок',
    make: () => ({
      ...BASE,
      codeType: 'box',
      elements: [
        el('shelf', true, 'left', 'l'),
        el('box', true, 'right', 'm', { inline: true }),
        el('name', true),
        el('barcode', true, 'center', 'l'),
        el('sku', true, 'left', 's'),
        el('price', false),
        el('logo', false),
        el('details', false)
      ]
    })
  },
  {
    id: 'barcode-only',
    title: 'Только штрихкод',
    hint: 'Маленькие этикетки 30×20',
    make: () => ({
      ...BASE,
      sizePreset: '30x20',
      widthMm: 30,
      heightMm: 20,
      paddingMm: 1,
      nameLines: 1,
      elements: [
        el('name', true, 'center', 's'),
        el('barcode', true, 'center', 'l'),
        el('logo', false),
        el('details', false),
        el('box', false),
        el('price', false),
        el('sku', false),
        el('shelf', false)
      ]
    })
  }
];

export const defaultLabelTemplate = (): LabelTemplate => LABEL_PRESETS[0].make();

const clamp = (n: unknown, min: number, max: number, fallback: number) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
};

export function parseLabelTemplate(raw?: string | null): LabelTemplate {
  const def = defaultLabelTemplate();
  if (!raw) return def;
  try {
    const p = JSON.parse(raw) as Partial<LabelTemplate>;
    const seen = new Set<LabelElementId>();
    const elements: LabelElement[] = [];
    for (const e of Array.isArray(p.elements) ? p.elements : []) {
      if (!e || !(e.id in LABEL_ELEMENTS) || seen.has(e.id)) continue;
      seen.add(e.id);
      elements.push({
        id: e.id,
        visible: Boolean(e.visible),
        align: e.align === 'center' || e.align === 'right' ? e.align : 'left',
        size: e.size === 's' || e.size === 'l' ? e.size : 'm',
        bold: Boolean(e.bold),
        inline: Boolean(e.inline)
      });
    }
    // Новые элементы из будущих версий — в конец, выключенными
    for (const d of def.elements) if (!seen.has(d.id)) elements.push({ ...d, visible: false });
    const sizePreset: LabelSizePreset =
      p.sizePreset === '40x30' || p.sizePreset === '30x20' || p.sizePreset === 'custom' ? p.sizePreset : '58x40';
    return {
      sizePreset,
      widthMm: clamp(p.widthMm, 20, 150, def.widthMm),
      heightMm: clamp(p.heightMm, 15, 150, def.heightMm),
      paddingMm: clamp(p.paddingMm, 0, 6, def.paddingMm),
      showBorder: Boolean(p.showBorder),
      codeType: p.codeType === 'box' ? 'box' : 'unit',
      priceKind: p.priceKind === 'bulk' ? 'bulk' : 'wholesale',
      nameLines: p.nameLines === 1 || p.nameLines === 3 ? p.nameLines : 2,
      barcodeDigits: p.barcodeDigits !== false,
      elements
    };
  } catch {
    return def;
  }
}

/** Видимые элементы, сгруппированные в строки этикетки (элемент «в строку» встаёт к предыдущему) */
export function labelRows(tpl: LabelTemplate, isVisible: (e: LabelElement) => boolean): LabelElement[][] {
  const rows: LabelElement[][] = [];
  for (const e of tpl.elements) {
    if (!e.visible || !isVisible(e)) continue;
    if (e.inline && rows.length > 0 && !rows[rows.length - 1].some((x) => x.id === 'barcode') && e.id !== 'barcode') {
      rows[rows.length - 1].push(e);
    } else {
      rows.push([e]);
    }
  }
  return rows;
}
