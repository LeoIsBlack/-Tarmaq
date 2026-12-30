import { useRef, useState, type KeyboardEventHandler, type RefObject } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { Search, X } from 'lucide-react';
import { searchFeedback } from '../lib/feedback';
import { RollingHintText, useHintStep } from './QuickSearch';

interface SectionSearchProps {
  id?: string;
  label: string;
  placeholder: string;
  hints?: string[];
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
  inputRef?: RefObject<HTMLInputElement | null>;
  active?: boolean;
  className?: string;
  inputClassName?: string;
}

/** У каждого раздела остаются свои обработчики сканера и клавиш. */
export function SectionSearch({
  label, placeholder, hints, value, onChange, onKeyDown, inputRef, id,
  className = 'sm:min-w-52', inputClassName = '', active = true
}: SectionSearchProps) {
  const ownRef = useRef<HTMLInputElement>(null);
  const input = inputRef ?? ownRef;
  const [focused, setFocused] = useState(false);
  const rotate = active && !value && !focused && Boolean(hints?.length);
  const step = useHintStep(rotate);
  const rollingHint = rotate && hints && step !== null ? hints[step % hints.length] : null;

  function clear() {
    onChange('');
    input.current?.focus({ preventScroll: true });
    searchFeedback('clear');
  }

  return (
    <HStack
      vAlign="center"
      className={`group relative min-w-0 flex-1 motion-safe:transition-transform motion-safe:duration-200 motion-safe:focus-within:-translate-y-0.5 ${className}`}
    >
      <Search aria-hidden className="pointer-events-none absolute left-3 z-10 size-4 text-muted group-focus-within:text-accent" />
      <input
        id={id}
        ref={input}
        role="searchbox"
        aria-label={label}
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        value={value}
        placeholder={rollingHint ? '' : placeholder}
        onChange={event => onChange(event.target.value)}
        onPointerDown={() => { if (!focused) searchFeedback('focus'); }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={event => {
          if (event.key === 'Escape' && value) {
            event.preventDefault();
            clear();
            return;
          }
          if (event.key === 'Enter' && value && !onKeyDown) searchFeedback('select');
          onKeyDown?.(event);
        }}
        className={`t-input w-full min-w-0 pl-9! transition-none! ${value ? 'pr-11!' : ''} ${inputClassName}`}
      />
      {rollingHint && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-9 right-3 flex items-center text-base text-faint"
        >
          <RollingHintText text={rollingHint} className="w-full" />
        </span>
      )}
      {value && (
        <button
          type="button"
          aria-label="Очистить поиск"
          className="absolute right-0 flex h-full w-11 cursor-pointer items-center justify-center rounded-xl text-muted hover:text-accent"
          onMouseDown={event => event.preventDefault()}
          onClick={clear}
        >
          <X className="size-5" aria-hidden />
        </button>
      )}
    </HStack>
  );
}
