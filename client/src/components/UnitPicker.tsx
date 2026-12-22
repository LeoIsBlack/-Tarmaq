import type { ReactNode } from 'react';
import { UNIT_OPTIONS, type UnitSuggestion } from '../lib/units';
import { CreatableSelect } from './CreatableSelect';
import { FormRow } from './ui';

const UNIT_HINTS: Record<string, string> = {
  шт: 'штуки',
  кг: 'килограммы',
  л: 'литры',
  м: 'метры',
  уп: 'упаковки',
  кор: 'коробки',
  пара: 'пары',
  рулон: 'рулоны'
};

/** Строка формы «Единица»: список + «Своя единица…». Подсказка по названию товара ставится в одно нажатие */
export function UnitRow({
  id,
  value,
  onChange,
  suggestion,
  autoApplied = false
}: {
  id: string;
  value: string;
  onChange: (unit: string) => void;
  suggestion?: UnitSuggestion | null;
  /** Единицу уже подставили сами — показываем, почему */
  autoApplied?: boolean;
}) {
  let note: ReactNode;
  if (suggestion && suggestion.unit !== value) {
    note = (
      <>
        Похоже, «{suggestion.unit}»: {suggestion.reason}.{' '}
        <button type="button" onClick={() => onChange(suggestion.unit)} className="font-semibold text-accent cursor-pointer">
          Поставить
        </button>
      </>
    );
  } else if (autoApplied && suggestion) {
    note = `Поставили «${value}»: ${suggestion.reason}.`;
  } else if (value === 'кг' || value === 'л' || value === 'м') {
    note = `Количество пишется целым числом: 25 ${value}, не 25,5.`;
  }
  return (
    <FormRow label="Единица" htmlFor={id} note={note}>
      <CreatableSelect
        id={id}
        ariaLabel="Единица измерения"
        title="Единица измерения"
        value={value}
        onChange={onChange}
        options={UNIT_OPTIONS.map((u) => ({ value: u, hint: UNIT_HINTS[u] }))}
        newLabel="+ Своя единица…"
        placeholder="Например: мешок, банка, т"
        maxLength={12}
      />
    </FormRow>
  );
}
