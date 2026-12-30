import { useState, type DragEvent, type ReactNode, type Ref } from 'react';
import { Switch } from '@astryxdesign/core/Switch';
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, ChevronDown } from 'lucide-react';
import type { SaveState } from '../hooks/useSavedLayout';

/* Общие части окон «Макет этикетки» и «Вид чека»: строка с переключателем, выравнивание, порядок, миллиметры */

export function LayoutSaveStatus({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  return (
    <span className="mr-auto text-[13px] text-muted empty:hidden" role="status">
      {state === 'saving' ? 'Сохраняем…' : state === 'saved' ? 'Сохранено' : null}
      {state === 'error' && (
        <span className="flex flex-wrap items-center gap-x-2.5">
          <span className="text-danger">Макет не сохранился — проверьте связь с сервером</span>
          <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center px-2 font-semibold text-accent cursor-pointer">
            Повторить
          </button>
        </span>
      )}
    </span>
  );
}

/** Часть этикетки или чека: переключатель «печатать», а по нажатию — её настройки */
export function LayoutRow({
  title,
  hint,
  visible,
  open,
  indent = false,
  dragging = false,
  rowRef,
  onToggle,
  onVisible,
  onDragStart,
  onDrop,
  onDragEnd,
  className = '',
  children
}: {
  title: string;
  hint?: string;
  visible: boolean;
  open: boolean;
  indent?: boolean;
  dragging?: boolean;
  rowRef?: Ref<HTMLDivElement>;
  onToggle: () => void;
  onVisible: (visible: boolean) => void;
  onDragStart: () => void;
  onDrop: () => void;
  onDragEnd: () => void;
  className?: string;
  children?: ReactNode;
}) {
  const name = (
    <span className="min-w-0">
      <span className={`block text-[15px] pointer-coarse:text-[16px] leading-5 ${visible ? 'text-ink' : 'text-muted'}`}>{title}</span>
      {hint && <span className="block text-[13px] leading-[18px] text-muted">{hint}</span>}
    </span>
  );
  return (
    <div
      ref={rowRef}
      // Раскрытую строку не тащим: внутри поля, в них выделяют текст
      draggable={!open}
      onDragStart={onDragStart}
      onDragOver={(ev: DragEvent) => ev.preventDefault()}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={`form-row ${dragging ? 'opacity-50' : ''} ${className}`}
    >
      <div className={`form-row-line ${indent ? '!pl-9' : ''}`}>
        {visible ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="min-w-0 flex-1 self-stretch py-2 flex items-center gap-2 text-left cursor-pointer"
          >
            {name}
            <ChevronDown className={`h-4 w-4 shrink-0 text-faint transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        ) : (
          <span className="min-w-0 flex-1 py-2">{name}</span>
        )}
        <Switch label={`Печатать: ${title}`} isLabelHidden value={visible} onChange={onVisible} />
      </div>
      {open && visible && children}
    </div>
  );
}

/** Ряд кнопок под раскрытой строкой */
export function LayoutTools({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 px-4 pb-3">{children}</div>;
}

/** Настройка внутри раскрытой строки: подпись слева, переключатель или поле справа */
export function LayoutOption({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="form-row-line !pl-8">
      <label htmlFor={htmlFor} className="form-row-label">
        {label}
      </label>
      <div className="form-row-control">{children}</div>
    </div>
  );
}

export function AlignGroup<T extends 'left' | 'center' | 'right'>({ value, onChange }: { value: T; onChange: (v: T) => void }) {
  return (
    <IconGroup<T>
      label="Выравнивание"
      value={value}
      options={[
        { value: 'left' as T, icon: <AlignLeft className="h-4 w-4 shrink-0" />, title: 'Слева', shortLabel: 'Слева' },
        { value: 'center' as T, icon: <AlignCenter className="h-4 w-4 shrink-0" />, title: 'По центру', shortLabel: 'Центр' },
        { value: 'right' as T, icon: <AlignRight className="h-4 w-4 shrink-0" />, title: 'Справа', shortLabel: 'Справа' }
      ]}
      onChange={onChange}
    />
  );
}

export function OrderButtons({ title, index, count, onMove }: { title: string; index: number; count: number; onMove: (to: number) => void }) {
  return (
    <span className="ml-auto flex gap-1.5">
      <ToggleChip active={false} disabled={index === 0} title={`Поднять выше: ${title}`} onClick={() => onMove(index - 1)}>
        <ArrowUp className="h-4 w-4 shrink-0" />
        <span className="text-[12px] font-semibold">Выше</span>
      </ToggleChip>
      <ToggleChip active={false} disabled={index === count - 1} title={`Опустить ниже: ${title}`} onClick={() => onMove(index + 1)}>
        <ArrowDown className="h-4 w-4 shrink-0" />
        <span className="text-[12px] font-semibold">Ниже</span>
      </ToggleChip>
    </span>
  );
}

export function IconGroup<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string;
  value: T;
  options: { value: T; icon: ReactNode; title: string; shortLabel?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex gap-0.5 rounded-[12px] bg-fill-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          aria-label={o.title}
          onClick={() => onChange(o.value)}
          className={`min-h-11 min-w-11 px-2.5 gap-1.5 rounded-[10px] flex items-center justify-center cursor-pointer transition-colors ${
            value === o.value ? 'bg-surface text-ink font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.12)]' : 'text-muted hover:text-ink'
          }`}
        >
          {o.icon}
          <span className="text-[12px] font-medium">{o.shortLabel || o.title}</span>
        </button>
      ))}
    </span>
  );
}

export function ToggleChip({
  active,
  title,
  onClick,
  disabled = false,
  children
}: {
  active: boolean;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`min-h-11 min-w-11 px-3 gap-1.5 rounded-[10px] flex items-center justify-center cursor-pointer transition-colors ${
        active ? 'bg-accent text-white' : 'bg-fill text-ink-2 hover:text-ink disabled:opacity-35'
      }`}
    >
      {children}
    </button>
  );
}

/** Миллиметры: можно стереть и набрать заново, значение применяется по Enter или уходу из поля */
export function MmInput({
  id,
  value,
  min,
  max,
  step = 1,
  onCommit
}: {
  id: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft.replace(',', '.'));
    if (Number.isFinite(n) && draft.trim() !== '') onCommit(Math.max(min, Math.min(max, Math.round(n / step) * step)));
    setDraft(null);
  };
  return (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      value={draft ?? String(value).replace('.', ',')}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(null);
      }}
      className="t-input w-full tabular-nums"
    />
  );
}
