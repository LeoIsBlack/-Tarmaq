import { Sparkles } from 'lucide-react';
import { UNIT_OPTIONS, type UnitSuggestion } from '../lib/units';
import { CreatableSelect } from './CreatableSelect';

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

/**
 * Единица измерения — выпадающий список в общем стиле (как категория) + «Своя единица…».
 * Подсказка по названию/категории показывается строкой «Похоже, пара?» и ставится в одно касание.
 */
export function UnitPicker({
  value,
  onChange,
  suggestion,
  autoApplied = false,
  id
}: {
  value: string;
  onChange: (unit: string) => void;
  suggestion?: UnitSuggestion | null;
  /** Единицу уже подставили автоматически — показываем, почему */
  autoApplied?: boolean;
  id?: string;
}) {
  const showSuggestion = suggestion && suggestion.unit !== value;

  return (
    <div className="space-y-1.5">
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
      {(value === 'кг' || value === 'л' || value === 'м') && (
        <div className="text-[12px] text-muted">Количество — целым числом: 25 {value}, не 25,5.</div>
      )}
      {autoApplied && suggestion && suggestion.unit === value && (
        <div className="flex items-center gap-1.5 text-[12px] text-accent">
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span>Поставили «{value}»: {suggestion.reason}</span>
        </div>
      )}
      {showSuggestion && (
        <button
          type="button"
          onClick={() => onChange(suggestion.unit)}
          className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-[12px] font-semibold text-accent hover:bg-accent-soft-2 cursor-pointer text-left"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span>
            Похоже, «{suggestion.unit}»? <span className="font-normal">({suggestion.reason})</span>
          </span>
        </button>
      )}
    </div>
  );
}
