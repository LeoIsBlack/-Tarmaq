import { useEffect, useState } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { Text } from '@astryxdesign/core/Text';
import { Search } from 'lucide-react';
import { hasPhysicalKeyboard } from '../lib/api';

const examples = ['Сок яблочный', 'Накладная 125', 'Вода 1,5 л', 'Клиент Алия'];
const hintDuration = 3500;
const rollDuration = 460;
const startedAt = Date.now();

// Поле в окне поиска продолжает тот же цикл, что и подсказка в шапке.
const hintStep = () => Math.floor((Date.now() - startedAt) / hintDuration);

export function useHintStep(enabled: boolean) {
  const [index, setIndex] = useState(hintStep);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  useEffect(() => {
    if (!enabled || reduced) return;
    let timer: number;
    const update = () => {
      const step = hintStep();
      setIndex(step);
      timer = window.setTimeout(update, startedAt + (step + 1) * hintDuration - Date.now());
    };
    update();
    return () => window.clearTimeout(timer);
  }, [enabled, reduced]);
  return reduced ? null : index;
}

export function useSearchHintParts(showClients: boolean, enabled: boolean): { prefix: string | null; text: string } {
  const index = useHintStep(enabled);
  const count = showClients ? examples.length : examples.length - 1;
  if (index === null) {
    return { prefix: null, text: showClients ? 'Товар, накладная, клиент' : 'Товар или накладная' };
  }
  return { prefix: 'Найти', text: `«${examples[index % count]}»` };
}

export function useSearchHint(showClients: boolean, enabled: boolean) {
  const { prefix, text } = useSearchHintParts(showClients, enabled);
  return prefix ? `${prefix} ${text}` : text;
}

/**
 * Плавная вертикальная прокрутка текста (Text Roll Animation):
 * старое слово уходит вверх с затуханием, новое одновременно выезжает снизу.
 */
export function RollingHintText({ text, className = '' }: { text: string; className?: string }) {
  const [state, setState] = useState<{ current: string; prev: string | null; turn: number }>({
    current: text,
    prev: null,
    turn: 0
  });

  useEffect(() => {
    setState((s) => {
      if (s.current === text) return s;
      return { current: text, prev: s.current, turn: s.turn + 1 };
    });
  }, [text]);

  useEffect(() => {
    if (state.prev === null) return;
    const timer = window.setTimeout(() => {
      setState((s) => (s.prev === null ? s : { ...s, prev: null }));
    }, rollDuration);
    return () => window.clearTimeout(timer);
  }, [state.turn, state.prev]);

  return (
    <span className={`text-roll-slot ${className}`}>
      {state.prev !== null && (
        <span key={`out-${state.turn}`} aria-hidden className="text-roll-item text-roll-out">
          {state.prev}
        </span>
      )}
      <span
        key={`in-${state.turn}`}
        className={`text-roll-item ${state.turn > 0 ? 'text-roll-in' : ''}`}
      >
        {state.current}
      </span>
    </span>
  );
}

export function QuickSearch({ showClients, onSearch, desktop = false, active = true }: {
  showClients: boolean;
  onSearch: () => void;
  desktop?: boolean;
  active?: boolean;
}) {
  const wide = useMediaQuery('(min-width: 64rem)');
  const { prefix, text } = useSearchHintParts(showClients, active && wide === desktop);
  return (
    <button
      type="button"
      aria-label="Быстрый поиск"
      aria-haspopup="dialog"
      onClick={onSearch}
      className={`group cursor-text items-center gap-2 rounded-xl bg-surface text-left text-muted ring-1 ring-line transition duration-200 hover:ring-accent focus-visible:ring-2 focus-visible:ring-accent active:opacity-80 ${
        desktop ? 'hidden h-11 w-72 px-3 text-sm lg:flex xl:w-80' : 'flex h-12 w-full px-4 text-base lg:hidden'
      }`}
    >
      <Search aria-hidden className={`shrink-0 transition-colors group-hover:text-accent group-focus-visible:text-accent ${desktop ? 'size-4' : 'size-5'}`} />
      <HStack as="span" vAlign="center" gap={1} className="min-w-0 flex-1">
        {prefix && (
          <Text as="span" color="inherit" className="shrink-0">
            {prefix}
          </Text>
        )}
        <RollingHintText text={text} className="flex-1" />
      </HStack>
      {hasPhysicalKeyboard() && <kbd className="kbd-chip-light desktop-hotkey shrink-0">Ctrl+K</kbd>}
    </button>
  );
}
