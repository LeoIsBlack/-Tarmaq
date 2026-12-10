import { useEffect, useState } from 'react';
import { DateInput } from '@astryxdesign/core/DateInput';
import type { ISODateString } from '@astryxdesign/core/Calendar';

const pad = (n: number) => String(n).padStart(2, '0');

function toIso(d: Date): ISODateString {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` as ISODateString;
}

/** +N месяцев без «перескока»: 31 авг + 6 мес = 28/29 фев, а не 3 марта */
function monthsFromToday(months: number): ISODateString {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(now.getDate(), lastDay));
  return toIso(target);
}

const formatRu = (v: ISODateString) => {
  const [y, m, d] = v.split('-');
  return `${d}.${m}.${y}`;
};

const PRESETS = [
  { label: '+6 мес', months: 6 },
  { label: '+1 год', months: 12 },
  { label: '+2 года', months: 24 }
];

const asIso = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? (v as ISODateString) : undefined);

/**
 * Срок годности: календарь Astryx вместо системного (на телефоне — шторка снизу),
 * формат дд.мм.гггг, неделя с понедельника. Быстрые кнопки «+6 мес / +1 год / +2 года» —
 * только у товаров, где срок обязателен, чтобы не загромождать остальные строки.
 */
export function ExpiryInput({
  value,
  label,
  isDisabled = false,
  isRequired = false,
  showPresets = false,
  onChange
}: {
  value: string;
  label: string;
  isDisabled?: boolean;
  isRequired?: boolean;
  showPresets?: boolean;
  onChange: (next: string) => void;
}) {
  // Своё состояние: дата меняется сразу, не дожидаясь ответа сервера (иначе поле на миг «откатывается»)
  const [local, setLocal] = useState<ISODateString | undefined>(asIso(value));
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
      {showPresets && !local && !isDisabled && (
        <span className="mt-1 flex gap-1">
          {PRESETS.map((p) => (
            <button
              key={p.months}
              type="button"
              onClick={() => commit(monthsFromToday(p.months))}
              className="h-6 px-1.5 rounded-full bg-fill hover:bg-accent-soft hover:text-accent text-[11px] font-semibold text-ink-2 tabular-nums whitespace-nowrap cursor-pointer transition-colors"
            >
              {p.label}
            </button>
          ))}
        </span>
      )}
    </>
  );
}
