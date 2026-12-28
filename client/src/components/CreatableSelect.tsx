import { flushSync } from 'react-dom';
import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Select } from './Select';

const NEW_VALUE = '__new__';

/**
 * Выпадающий список в общем стиле приложения (как «Категория» в карточке товара)
 * плюс пункт «+ Новая…», который превращает поле в ввод своего значения.
 */
export function CreatableSelect({
  value,
  options,
  onChange,
  id,
  ariaLabel,
  title,
  emptyLabel,
  newLabel,
  placeholder = 'Название',
  maxLength = 60
}: {
  value: string;
  options: { value: string; label?: string; hint?: string }[];
  onChange: (value: string) => void;
  id?: string;
  ariaLabel: string;
  /** Заголовок шторки на телефоне */
  title?: string;
  /** Пункт для пустого значения, например «Без категории». Не задан — пустого пункта нет */
  emptyLabel?: string;
  newLabel: string;
  placeholder?: string;
  maxLength?: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const known = options.some((o) => o.value === value) || (value === '' && emptyLabel !== undefined);
  const [creating, setCreating] = useState(!known && value !== '');

  if (creating || (!known && value !== '')) {
    return (
      <div className="flex gap-1.5">
        <input
          id={id}
          ref={input}
          value={value}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className="t-input w-full min-w-0"
        />
        <button
          type="button"
          onClick={() => {
            setCreating(false);
            onChange(emptyLabel !== undefined ? '' : options[0]?.value ?? '');
          }}
          aria-label="Выбрать из списка"
          title="Выбрать из списка"
          className="t-btn-secondary !px-2.5 shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <Select
      id={id}
      className="w-full"
      ariaLabel={ariaLabel}
      title={title}
      value={value}
      onChange={(v) => {
        if (v === NEW_VALUE) {
          flushSync(() => {
            setCreating(true);
            onChange('');
          });
          input.current?.focus({ preventScroll: true });
        } else {
          onChange(v);
        }
      }}
      options={[
        ...(emptyLabel !== undefined ? [{ value: '', label: emptyLabel }] : []),
        ...options.map((o) => ({ value: o.value, label: o.label ?? o.value, hint: o.hint })),
        { value: NEW_VALUE, label: newLabel }
      ]}
    />
  );
}
