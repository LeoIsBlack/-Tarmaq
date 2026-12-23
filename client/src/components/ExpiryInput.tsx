import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Slider } from '@astryxdesign/core/Slider';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Minus, Plus } from 'lucide-react';
import { plural } from '../lib/api';
import { FormGroup, Stepper, TarmaqModal } from './ui';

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
const days = (n: number) => `${n.toLocaleString('ru-RU')} ${plural(n, 'день', 'дня', 'дней')}`;
const ruDate = (d: Date) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;

const asIso = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? (v as ISODateString) : undefined);

/**
 * Календарь Astryx запоминает месяц, в котором появился. Дату поменяли не в нём (ползунком, кнопкой ±1 день,
 * расчётом срока) — он открывался бы на старом месяце, и выбранное число ушло бы туда. Поэтому создаём его заново.
 */
function DateField(props: ComponentProps<typeof DateInput>) {
  const known = useRef({ value: props.value, version: 0 });
  if (known.current.value !== props.value) known.current = { value: props.value, version: known.current.version + 1 };
  return (
    <DateInput
      {...props}
      key={known.current.version}
      onChange={(v) => {
        known.current.value = v;
        props.onChange?.(v);
      }}
    />
  );
}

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
      grouped
      title="Срок от даты производства"
      subtitle={productName}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button type="button" onClick={apply} className="t-btn-primary max-sm:flex-1">
            Поставить {ruDate(expiry)}
          </button>
        </>
      }
    >
      <div className="form-stack">
        {/* Ответ сверху и сразу меняется: крутим дату или срок — видим, до какого числа годен */}
        <div className="rounded-[14px] bg-surface px-4 py-4 text-center">
          <div className="text-[13px] text-muted">Годен до</div>
          <div className="text-[34px] font-bold leading-tight tracking-tight tabular-nums text-ink">{ruDate(expiry)}</div>
          {/* «Батарейка» остатка срока: 20 делений по 5 % */}
          <div className="mx-auto mt-2 grid max-w-[260px] grid-cols-20 gap-0.5" aria-hidden>
            {Array.from({ length: 20 }).map((_, i) => (
              <span key={i} className={`h-2 rounded-[2px] ${i < Math.round(leftPct / 5) ? toneBar : 'bg-fill-2'}`} />
            ))}
          </div>
          <div className={`mt-2 text-[14px] font-medium ${toneText}`}>
            {left < 0
              ? `Срок истёк ${days(-left)} назад, такой товар не принимайте`
              : `Осталось ${days(left)}, это ${leftPct}% срока`}
            {left >= 0 && leftPct < 70 && <span className="block font-normal text-muted">Многие магазины берут товар, если осталось от 70%</span>}
          </div>
        </div>

        <FormGroup title="Дата производства" note={daysAgo === 0 ? 'Сегодня. Возьмите дату с упаковки.' : `${days(daysAgo)} назад`}>
          <div className="flex items-center gap-2 px-4 pt-3">
            <button type="button" onClick={() => setProd((d) => addDays(d, -1))} aria-label="На день раньше" className="round-step">
              <Minus className="h-5 w-5" strokeWidth={2.5} />
            </button>
            <div className="min-w-0 flex-1">
              <DateField
                label="Дата производства"
                isLabelHidden
                size="sm"
                width="100%"
                value={toIso(prod)}
                onChange={(v) => v && setProd(fromIso(v) > now ? now : fromIso(v))}
                presentation="adaptive-bottom-sheet"
                weekStartsOn="mon"
                max={toIso(now)}
                format={formatRu}
                placeholder="дд.мм.гггг"
              />
            </div>
            <button
              type="button"
              onClick={() => setProd((d) => (addDays(d, 1) > now ? now : addDays(d, 1)))}
              disabled={daysAgo === 0}
              aria-label="На день позже"
              className="round-step"
            >
              <Plus className="h-5 w-5" strokeWidth={2.5} />
            </button>
          </div>
          <div className="px-8 pb-3 pt-3">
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
              valueDisplay="none"
              width="100%"
            />
          </div>
        </FormGroup>

        <FormGroup title="Годен с этой даты" note={rememberKey ? 'Срок этого товара запомним для следующих приёмок.' : undefined}>
          <div className="t-chips px-4 pb-1 pt-3">
            {SHELF_PRESETS.map((p) => {
              const on = p.amount === shelf.amount && p.unit === shelf.unit;
              return (
                <button key={`${p.amount}${p.unit}`} type="button" onClick={() => setShelf(p)} aria-pressed={on} className={`t-chip ${on ? 't-chip-active' : ''}`}>
                  {shelfLabel(p)}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-2">
            <Stepper value={String(shelf.amount)} onChange={(v) => setShelfAmount(Number(v.replace(/\D/g, '')) || 1)} label="Срок годности" max={shelf.unit === 'd' ? 3650 : 120} />
            <SegmentedControl label="Дни или месяцы" size="sm" value={shelf.unit} onChange={(v) => setShelf((s) => ({ ...s, unit: v as ShelfUnit }))}>
              <SegmentedControlItem value="d" label="дней" />
              <SegmentedControlItem value="m" label="месяцев" />
            </SegmentedControl>
          </div>
        </FormGroup>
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
  caption,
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
  /** Подпись слева от поля. В таблице не нужна: там её заменяет заголовок колонки */
  caption?: string;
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

  const field = (
    <DateField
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
  );

  return (
    <>
      {caption ? (
        <div className="flex items-center gap-3">
          <span aria-hidden className="shrink-0 text-[14px] text-muted">
            {caption}
          </span>
          <div className="min-w-0 flex-1">{field}</div>
        </div>
      ) : (
        field
      )}
      {!isDisabled && (showPresets || !local) && (
        <button
          type="button"
          onClick={() => setCalcOpen(true)}
          className={`mt-1 inline-flex items-center rounded-full bg-accent-soft font-medium text-accent whitespace-nowrap cursor-pointer ${
            showPresets ? 'h-9 px-3 text-[13px]' : 'h-7 px-2.5 text-[12px]'
          }`}
          title="Посчитать срок от даты изготовления на упаковке"
        >
          {local ? 'Посчитать заново' : 'По дате производства'}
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
