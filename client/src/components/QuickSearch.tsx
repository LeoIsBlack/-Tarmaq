import { useEffect, useState } from 'react';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { Text } from '@astryxdesign/core/Text';
import { Search } from 'lucide-react';
import { hasPhysicalKeyboard } from '../lib/api';

const examples = ['Сок яблочный', 'Накладная 125', 'Вода 1,5 л', 'Клиент Алия'];
const hintDuration = 3500;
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

export function useSearchHint(showClients: boolean, enabled: boolean) {
  const index = useHintStep(enabled);
  const count = showClients ? examples.length : examples.length - 1;
  if (index === null) return showClients ? 'Товар, накладная, клиент' : 'Товар или накладная';
  return `Найти «${examples[index % count]}»`;
}

export function QuickSearch({ showClients, onSearch, desktop = false, active = true }: {
  showClients: boolean;
  onSearch: () => void;
  desktop?: boolean;
  active?: boolean;
}) {
  const wide = useMediaQuery('(min-width: 64rem)');
  const hint = useSearchHint(showClients, active && wide === desktop);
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
      <Text key={hint} color="inherit" className="min-w-0 flex-1 truncate transition duration-200 motion-safe:starting:translate-y-1 motion-safe:starting:opacity-0">{hint}</Text>
      {hasPhysicalKeyboard() && <kbd className="kbd-chip-light desktop-hotkey shrink-0">Ctrl+K</kbd>}
    </button>
  );
}
