import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Slider } from '@astryxdesign/core/Slider';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { Factory, Minus, Plus } from 'lucide-react';
import { TarmaqModal } from './ui';

const pad = (n: number) => String(n).padStart(2, '0');
const DAY = 24 * 3600 * 1000;

function toIso(d: Date): ISODateString {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` as ISODateString;
}
function fromIso(v: string): Date {
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y, m - 1, d);
}
const today = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

/** +N месяцев без «перескока»: 31 авг + 6 мес = 28/29 фев, а не 3 марта */
function addMonths(base: Date, months: number): Date {
  const target = new Date(base.getFullYear(), base.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(base.getDate(), lastDay));
  return target;
}
const addDays = (base: Date, days: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY);

const formatRu = (v: ISODateString) => {
  const [y, m, d] = v.split('-');
  return `${d}.${m}.${y}`;
};
const ruDate = (d: Date) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;

const asIso = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? (v as ISODateString) : undefined);

type ShelfUnit = 'd' | 'm';
interface ShelfLife {
  amount: number;
  unit: ShelfUnit;
}

const SHELF_PRESETS: ShelfLife[] = [
  { amount: 7, unit: 'd' },
  { amount: 30, unit: 'd' },
  { amount: 3, unit: 'm' },
  { amount: 6, unit: 'm' },
  { amount: 9, unit: 'm' },
  { amount: 12, unit: 'm' },
  { amount: 18, unit: 'm' },
  { amount: 24, unit: 'm' },
  { amount: 36, unit: 'm' }
];

const shelfLabel = (s: ShelfLife) =>
  s.unit === 'd'
    ? `${s.amount} дн.`
    : s.amount % 12 === 0
    ? `${s.amount / 12} ${s.amount === 12 ? 'год' : s.amount < 60 ? 'года' : 'лет'}`
    : `${s.amount} мес.`;

const applyShelf = (prod: Date, s: ShelfLife) => (s.unit === 'd' ? addDays(prod, s.amount) : addMonths(prod, s.amount));

// Срок годности товара запоминаем: в следующей приёмке он уже выбран, остаётся только дата производства
const SHELF_KEY = 'tarmaq.shelfLife';
function loadShelf(key?: string): ShelfLife | null {
  if (!key) return null;
  try {
    const all = JSON.parse(localStorage.getItem(SHELF_KEY) || '{}') as Record<string, ShelfLife>;
    const s = all[key];
    return s && s.amount > 0 && (s.unit === 'd' || s.unit === 'm') ? s : null;
  } catch {
    return null;
  }
}
function saveShelf(key: string | undefined, s: ShelfLife) {
  if (!key) return;
  try {
    const all = JSON.parse(localStorage.getItem(SHELF_KEY) || '{}') as Record<string, ShelfLife>;
    all[key] = s;
    const keys = Object.keys(all);
    if (keys.length > 2000) delete all[keys[0]];
    localStorage.setItem(SHELF_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

const MAX_BACK = 730; // ползунок: до 2 лет назад; старше — календарём

/**
 * Окно «Срок от даты производства»: на упаковке пишут дату изготовления и «годен N месяцев».
 * Ползунок — примерно выставить дату производства пальцем, календарь и ±1 день — точно.
 */
function ShelfLifeCalculator({
  open,
  productName,
  currentExpiry,
  rememberKey,
  onClose,
  onApply
}: {
  open: boolean;
  productName: string;
  currentExpiry?: ISODateString;
  rememberKey?: string;
  onClose: () => void;
  onApply: (expiry: ISODateString) => void;
}) {
  const [shelf, setShelf] = useState<ShelfLife>({ amount: 12, unit: 'm' });
  const [prod, setProd] = useState<Date>(today);

  // При открытии: срок — запомненный для товара; дата производства — выводим из уже стоящего срока
  useEffect(() => {
    if (!open) return;
    const remembered = loadShelf(rememberKey);
    const s = remembered || { amount: 12, unit: 'm' as ShelfUnit };
    setShelf(s);
    if (currentExpiry && remembered) {
      const exp = fromIso(currentExpiry);
      const back = s.unit === 'd' ? addDays(exp, -s.amount) : addMonths(exp, -s.amount);
      setProd(back > today() ? today() : back);
    } else {
      setProd(today());
    }
  }, [open, rememberKey, currentExpiry]);

  const now = today();
  const daysAgo = Math.max(0, daysBetween(prod, now));
  const expiry = applyShelf(prod, shelf);
  const total = Math.max(1, daysBetween(prod, expiry));
  const left = daysBetween(now, expiry);
  const leftPct = Math.max(0, Math.min(100, Math.round((left / total) * 100)));
  const tone = left < 0 ? 'danger' : leftPct >= 70 ? 'success' : leftPct >= 40 ? 'warning' : 'danger';
  const toneText = { success: 'text-success', warning: 'text-warning', danger: 'text-danger' }[tone];
  const toneBar = { success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger' }[tone];

  const sliderMarks = useMemo(
    () => [
      { value: -730, label: '2 года' },
      { value: -365, label: '1 год' },
      { value: -182, label: 'полгода' },
      { value: 0, label: 'сегодня' }
    ],
    []
  );

  const setShelfAmount = (amount: number) => setShelf((s) => ({ ...s, amount: Math.max(1, Math.min(s.unit === 'd' ? 3650 : 120, amount)) }));

  const apply = () => {
    saveShelf(rememberKey, shelf);
    onApply(toIso(expiry));
    onClose();
  };

  if (!open) return null;
  // В портал: строка приёмки анимируется transform-ом, а fixed-окно внутри неё уехало бы
  return createPortal(
    <TarmaqModal
      open
      title="Срок от даты производства"
      subtitle={productName}
      icon={<Factory className="h-5 w-5" />}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary max-sm:hidden">
            Отмена
          </button>
          <button type="button" onClick={apply} className="t-btn-primary max-sm:flex-1">
            Годен до {ruDate(expiry)}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {/* 1. Дата производства */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-[14px] font-semibold text-ink">Дата производства</div>
            <div className="text-[12px] text-muted">{daysAgo === 0 ? 'сегодня' : `${daysAgo} дн. назад`} · как на упаковке</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setProd((d) => addDays(d, -1))}
              aria-label="На день раньше"
              className="h-10 w-10 shrink-0 rounded-[10px] bg-fill hover:bg-fill-2 flex items-center justify-center cursor-pointer"
            >
              <Minus className="h-4 w-4" />
            </button>
            <div className="min-w-0 flex-1">
              <DateInput
                label="Дата производства"
                isLabelHidden
                size="sm"
                width="100%"
                value={toIso(prod)}
                onChange={(v) => v && setProd(fromIso(v) > now ? now : fromIso(v))}
                presentation="adaptive-bottom-sheet"
                weekStartsOn="mon"
                format={formatRu}
                placeholder="дд.мм.гггг"
              />
            </div>
            <button
              type="button"
              onClick={() => setProd((d) => (addDays(d, 1) > now ? now : addDays(d, 1)))}
              disabled={daysAgo === 0}
              aria-label="На день позже"
              className="h-10 w-10 shrink-0 rounded-[10px] bg-fill hover:bg-fill-2 flex items-center justify-center cursor-pointer disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
          <div className="px-1 pt-1">
            <Slider
              label="Дата производства"
              isLabelHidden
              min={-MAX_BACK}
              max={0}
              step={1}
              value={-Math.min(daysAgo, MAX_BACK)}
              onChange={(v: number) => setProd(addDays(now, v))}
              formatValue={(v) => ruDate(addDays(now, v))}
              marks={sliderMarks}
              width="100%"
            />
          </div>
        </div>

        {/* 2. Срок годности */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
            <div className="text-[14px] font-semibold text-ink whitespace-nowrap">Срок годности</div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShelfAmount(shelf.amount - 1)}
                aria-label="Меньше"
                className="h-10 w-10 shrink-0 rounded-[10px] bg-fill hover:bg-fill-2 flex items-center justify-center cursor-pointer"
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                value={shelf.amount}
                onChange={(e) => setShelfAmount(Number(e.target.value.replace(/\D/g, '')) || 1)}
                inputMode="numeric"
                aria-label="Срок годности, число"
                className="t-input !h-10 w-16 text-center tabular-nums font-semibold"
              />
              <button
                type="button"
                onClick={() => setShelfAmount(shelf.amount + 1)}
                aria-label="Больше"
                className="h-10 w-10 shrink-0 rounded-[10px] bg-fill hover:bg-fill-2 flex items-center justify-center cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>
              <div className="flex rounded-[10px] bg-fill p-0.5 ml-1" role="radiogroup" aria-label="Единица срока">
                {(['d', 'm'] as ShelfUnit[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    role="radio"
                    aria-checked={shelf.unit === u}
                    onClick={() => setShelf((s) => ({ ...s, unit: u }))}
                    className={`h-9 px-2.5 rounded-[8px] text-[13px] font-semibold cursor-pointer ${
                      shelf.unit === u ? 'bg-white text-ink shadow-sm' : 'text-muted'
                    }`}
                  >
                    {u === 'd' ? 'дней' : 'мес.'}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="t-chips">
            {SHELF_PRESETS.map((p) => {
              const on = p.amount === shelf.amount && p.unit === shelf.unit;
              return (
                <button
                  key={`${p.amount}${p.unit}`}
                  type="button"
                  onClick={() => setShelf(p)}
                  aria-pressed={on}
                  className={`t-chip ${on ? 't-chip-active' : ''}`}
                >
                  {shelfLabel(p)}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Итог */}
        <div className="rounded-[14px] bg-fill px-4 py-3 space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[13px] text-muted">Годен до</span>
            <span className="text-[22px] font-bold tabular-nums text-ink">{ruDate(expiry)}</span>
          </div>
          {/* «Батарейка» остатка срока: 20 делений по 5 % */}
          <div className="grid grid-cols-20 gap-0.5" aria-hidden>
            {Array.from({ length: 20 }).map((_, i) => (
              <span key={i} className={`h-2 rounded-[2px] ${i < Math.round(leftPct / 5) ? toneBar : 'bg-white'}`} />
            ))}
          </div>
          <div className={`text-[13px] font-medium ${toneText}`}>
            {left < 0
              ? `Срок истёк ${-left} дн. назад — такой товар принимать нельзя`
              : `Осталось ${left} дн. · ${leftPct}% срока${leftPct < 70 ? ' — меньше 70 %, многие магазины такой не берут' : ''}`}
          </div>
        </div>
      </div>
    </TarmaqModal>,
    document.body
  );
}

/**
 * Срок годности: календарь Astryx вместо системного (на телефоне — шторка снизу), формат дд.мм.гггг.
 * Под полем — «От даты производства»: срок считается от изготовления, а не от дня приёмки.
 */
export function ExpiryInput({
  value,
  label,
  isDisabled = false,
  isRequired = false,
  showPresets = false,
  productName,
  rememberKey,
  onChange
}: {
  value: string;
  label: string;
  isDisabled?: boolean;
  isRequired?: boolean;
  /** Кнопка расчёта крупнее и видна сразу — у товаров, где срок обязателен */
  showPresets?: boolean;
  productName?: string;
  /** Чтобы запомнить срок годности этого товара для следующих приёмок */
  rememberKey?: string;
  onChange: (next: string) => void;
}) {
  // Своё состояние: дата меняется сразу, не дожидаясь ответа сервера (иначе поле на миг «откатывается»)
  const [local, setLocal] = useState<ISODateString | undefined>(asIso(value));
  const [calcOpen, setCalcOpen] = useState(false);
  useEffect(() => {
    setLocal(asIso(value));
  }, [value]);

  const commit = (next: ISODateString | undefined) => {
    setLocal(next);
    onChange(next || '');
  };

  const isPast = Boolean(local) && local! < toIso(new Date());
  const status =
    isRequired && !local
      ? ({ type: 'error', message: 'Укажите срок годности' } as const)
      : isPast
      ? ({ type: 'warning', message: 'Срок уже истёк' } as const)
      : undefined;

  return (
    <>
      <DateInput
        label={label}
        isLabelHidden
        size="sm"
        width="100%"
        value={local}
        onChange={commit}
        presentation="adaptive-bottom-sheet"
        weekStartsOn="mon"
        format={formatRu}
        placeholder="дд.мм.гггг"
        hasClear
        isDisabled={isDisabled}
        status={status}
        statusVariant="tooltip"
      />
      {!isDisabled && (showPresets || !local) && (
        <button
          type="button"
          onClick={() => setCalcOpen(true)}
          className={`mt-1 inline-flex items-center gap-1 rounded-full bg-fill hover:bg-accent-soft hover:text-accent font-semibold text-ink-2 whitespace-nowrap cursor-pointer transition-colors ${
            showPresets ? 'h-8 px-2.5 text-[12px]' : 'h-6 px-2 text-[11px]'
          }`}
          title="Посчитать срок от даты изготовления на упаковке"
        >
          <Factory className="h-3.5 w-3.5" />
          {local ? 'Пересчитать от производства' : 'От даты производства'}
        </button>
      )}
      <ShelfLifeCalculator
        open={calcOpen}
        productName={productName || label.replace(/^Срок годности:\s*/, '')}
        currentExpiry={local}
        rememberKey={rememberKey}
        onClose={() => setCalcOpen(false)}
        onApply={commit}
      />
    </>
  );
}
