export type PaperPreset = '58mm' | '80mm' | 'a5' | 'a4' | 'custom';
export type BlockAlign = 'left' | 'center' | 'right';
export type ReceiptBlockId =
  | 'logo'
  | 'company'
  | 'title'
  | 'buyer'
  | 'pay'
  | 'items'
  | 'totals'
  | 'qr'
  | 'signatures'
  | 'note';

export interface ReceiptBlockConfig {
  id: ReceiptBlockId;
  visible: boolean;
  align: BlockAlign;
}

export interface ReceiptTemplate {
  paper: PaperPreset;
  widthMm: number;
  marginMm: number;
  fontSizePx: number;
  logoMode: 'custom' | 'tarmaq';
  logoHeightPx: number;
  /** На широком листе (A4/A5) объединить логотип, реквизиты и QR в компактную шапку; если выкл — каждый блок стоит строго на своём месте в списке */
  compactHeaderRow: boolean;
  docTitle: string;
  qrSizePx: number;
  qrCaption: string;
  showContactIcons: boolean;
  showPayIcon: boolean;
  showIndexCol: boolean;
  showSkuCol: boolean;
  showShelfBadge: boolean;
  showUnitCol: boolean;
  showBoxesHint: boolean;
  showClientTotalDebt: boolean;
  blocks: ReceiptBlockConfig[];
}

export const BLOCK_LABELS: Record<ReceiptBlockId, string> = {
  logo: 'Логотип',
  company: 'Название и реквизиты',
  title: 'Заголовок и номер',
  buyer: 'Покупатель и продавец',
  pay: 'Оплата',
  items: 'Товары',
  totals: 'Итог и долг',
  qr: 'QR-код для склада',
  signatures: 'Строки для подписей',
  note: 'Текст внизу чека'
};

export const PAPER_PRESETS: { id: PaperPreset; label: string; widthMm: number; marginMm: number; fontPx: number }[] = [
  { id: '58mm', label: 'Чек 58 мм', widthMm: 58, marginMm: 2, fontPx: 11 },
  { id: '80mm', label: 'Чек 80 мм', widthMm: 80, marginMm: 3, fontPx: 12 },
  { id: 'a5', label: 'A5', widthMm: 148, marginMm: 8, fontPx: 12 },
  { id: 'a4', label: 'A4', widthMm: 210, marginMm: 12, fontPx: 12 },
  { id: 'custom', label: 'Свой размер', widthMm: 80, marginMm: 4, fontPx: 12 }
];

export const DEFAULT_BLOCKS: ReceiptBlockConfig[] = [
  { id: 'logo', visible: true, align: 'left' },
  { id: 'company', visible: true, align: 'left' },
  { id: 'title', visible: true, align: 'left' },
  { id: 'buyer', visible: true, align: 'left' },
  { id: 'pay', visible: true, align: 'left' },
  { id: 'items', visible: true, align: 'left' },
  { id: 'totals', visible: true, align: 'right' },
  { id: 'qr', visible: true, align: 'center' },
  { id: 'signatures', visible: true, align: 'left' },
  { id: 'note', visible: true, align: 'left' }
];

export const DEFAULT_RECEIPT_TEMPLATE: ReceiptTemplate = {
  paper: 'a4',
  widthMm: 210,
  marginMm: 12,
  fontSizePx: 12,
  logoMode: 'tarmaq',
  logoHeightPx: 36,
  compactHeaderRow: true,
  docTitle: '',
  qrSizePx: 104,
  qrCaption: 'Предъявить на складе',
  showContactIcons: true,
  showPayIcon: true,
  showIndexCol: true,
  showSkuCol: true,
  showShelfBadge: false,
  showUnitCol: true,
  showBoxesHint: true,
  showClientTotalDebt: true,
  blocks: DEFAULT_BLOCKS
};

export function parseReceiptTemplate(raw?: string | null, hasStoreLogo = false): ReceiptTemplate {
  if (!raw) {
    return {
      ...DEFAULT_RECEIPT_TEMPLATE,
      logoMode: hasStoreLogo ? 'custom' : 'tarmaq',
      blocks: DEFAULT_BLOCKS.map((b) => ({ ...b }))
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ReceiptTemplate>;
    const map = new Map<ReceiptBlockId, ReceiptBlockConfig>();
    for (const b of Array.isArray(parsed.blocks) ? parsed.blocks : []) {
      if (!b) continue;
      // Старый блок «meta» (покупатель + оплата со значком) теперь два отдельных блока на его месте
      const ids: string[] = b.id === ('meta' as string) ? ['buyer', 'pay'] : [b.id];
      for (const id of ids) {
        if (!(id in BLOCK_LABELS)) continue;
        map.set(id as ReceiptBlockId, {
          id: id as ReceiptBlockId,
          visible: Boolean(b.visible),
          align: b.align === 'center' || b.align === 'right' ? b.align : 'left'
        });
      }
    }
    for (const def of DEFAULT_BLOCKS) {
      if (!map.has(def.id)) map.set(def.id, { ...def });
    }
    // Раньше «без логотипа» было отдельным режимом, теперь это выключенная строка «Логотип»
    const noLogo = parsed.logoMode === ('none' as string);
    if (noLogo) map.get('logo')!.visible = false;
    return {
      ...DEFAULT_RECEIPT_TEMPLATE,
      ...parsed,
      logoMode: noLogo ? (hasStoreLogo ? 'custom' : 'tarmaq') : parsed.logoMode === 'custom' ? 'custom' : 'tarmaq',
      widthMm: Math.max(42, Math.min(297, Number(parsed.widthMm) || 210)),
      marginMm: Number.isFinite(Number(parsed.marginMm)) && parsed.marginMm !== null && parsed.marginMm !== undefined
        ? Math.max(0, Math.min(25, Number(parsed.marginMm)))
        : 12,
      fontSizePx: Math.max(9, Math.min(18, Number(parsed.fontSizePx) || 12)),
      logoHeightPx: Math.max(18, Math.min(120, Number(parsed.logoHeightPx) || 36)),
      qrSizePx: Math.max(56, Math.min(180, Number(parsed.qrSizePx) || 104)),
      blocks: Array.from(map.values())
    };
  } catch {
    return {
      ...DEFAULT_RECEIPT_TEMPLATE,
      logoMode: hasStoreLogo ? 'custom' : 'tarmaq',
      blocks: DEFAULT_BLOCKS.map((b) => ({ ...b }))
    };
  }
}

/** Обычный вид на той же бумаге: порядок, размеры и переключатели — как в начале */
export function defaultReceiptTemplate(current: ReceiptTemplate, hasStoreLogo: boolean): ReceiptTemplate {
  const base: ReceiptTemplate = {
    ...DEFAULT_RECEIPT_TEMPLATE,
    logoMode: hasStoreLogo ? 'custom' : 'tarmaq',
    blocks: DEFAULT_BLOCKS.map((b) => ({ ...b }))
  };
  if (current.paper !== 'custom') return applyPaperPreset(base, current.paper);
  const tape = current.widthMm <= 95;
  return { ...applyPaperPreset(base, tape ? '80mm' : 'a4'), paper: 'custom', widthMm: current.widthMm };
}

/* ───── Бумага этого устройства ───── */

const PAPER_KEY = 'tarmaq.paper';

/** У кассы лента 80 мм, у офиса A4: выбранное в окне печати помнит само устройство. null — как в общем виде чека */
export function devicePaper(): PaperPreset | null {
  try {
    const saved = localStorage.getItem(PAPER_KEY);
    return PAPER_PRESETS.some((p) => p.id === saved && p.id !== 'custom') ? (saved as PaperPreset) : null;
  } catch {
    return null;
  }
}

export function setDevicePaper(paper: PaperPreset | null): void {
  try {
    if (paper) localStorage.setItem(PAPER_KEY, paper);
    else localStorage.removeItem(PAPER_KEY);
  } catch {
    /* хранилище недоступно */
  }
}

export function applyPaperPreset(tpl: ReceiptTemplate, presetId: PaperPreset): ReceiptTemplate {
  const preset = PAPER_PRESETS.find((p) => p.id === presetId);
  if (!preset) return tpl;
  const isThermal = presetId === '58mm' || presetId === '80mm';
  return {
    ...tpl,
    paper: presetId,
    widthMm: presetId === 'custom' ? tpl.widthMm : preset.widthMm,
    marginMm: presetId === 'custom' ? tpl.marginMm : preset.marginMm,
    fontSizePx: presetId === 'custom' ? tpl.fontSizePx : preset.fontPx,
    compactHeaderRow: !isThermal,
    qrSizePx: isThermal ? 96 : 104,
    blocks: tpl.blocks.map((b) => {
      if (b.id === 'logo' || b.id === 'company' || b.id === 'title' || b.id === 'qr' || b.id === 'note') {
        return { ...b, align: isThermal ? 'center' : b.id === 'qr' ? 'center' : 'left' };
      }
      if (b.id === 'signatures') {
        return { ...b, visible: !isThermal };
      }
      return b;
    })
  };
}

