import { CreatableSelect } from './CreatableSelect';

/** Варианты одного товара с общим штрихкодом. Продавец при скане выбирает между ними. */
export const VARIANT_OPTIONS = [
  { value: 'Оригинал', hint: 'фирменный товар' },
  { value: 'Копия', hint: 'аналог, реплика' },
  { value: 'Люкс', hint: 'улучшенное исполнение' },
  { value: 'Эконом', hint: 'бюджетное исполнение' }
];

/** Вариант товара — выбор из списка (как категория) или свой вариант */
export function VariantPicker({
  value,
  onChange,
  id
}: {
  value: string;
  onChange: (variant: string) => void;
  id?: string;
}) {
  return (
    <CreatableSelect
      id={id}
      ariaLabel="Вариант товара"
      title="Вариант товара"
      value={value}
      onChange={onChange}
      options={VARIANT_OPTIONS}
      emptyLabel="Без варианта"
      newLabel="+ Свой вариант…"
      placeholder="Например: Китай, Турция"
      maxLength={40}
    />
  );
}
