import { SectionHero, SectionSummary } from '../components/SectionHero';
import { useEffect, useState } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { List, ListItem } from '@astryxdesign/core/List';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { ChevronRight } from 'lucide-react';
import type { Product, Stocktake } from '../types';
import { Problems, StocktakeCount } from '../components/StocktakeCount';
import { signedTenge, StartSheet } from '../components/StocktakeSheets';
import { InlineListSkeleton } from '../components/StoreSkeleton';
import { EmptyState, useIsPhone } from '../components/ui';
import { plural, whenInline } from '../lib/api';
import { useAccess } from '../lib/auth';
import { useShellPage } from '../lib/back';
import { feedbackError } from '../lib/feedback';
import { scopeName, startStocktake } from '../lib/stocktake';

const num = (n: number) => n.toLocaleString('ru-RU');
const isActive = (s: Stocktake) => s.status === 'open' || s.status === 'review';

/** Ревизия: сверить товар на полках с остатком в программе */
export function StocktakeView({
  stocktakes,
  products,
  onRefresh,
  onRefreshAll,
  onNotify
}: {
  /** null — ещё не загрузились */
  stocktakes: Stocktake[] | null;
  products: Product[];
  /** false — список не пришёл */
  onRefresh: () => Promise<boolean>;
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}) {
  const isPhone = useIsPhone();
  const acc = useAccess();
  const [opened, setOpened] = useState<Pick<Stocktake, 'id' | 'number'> | null>(null);
  const [isStartOpen, setIsStartOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [isFailed, setIsFailed] = useState(false);

  const refresh = () => {
    setIsFailed(false);
    void onRefresh().then((ok) => setIsFailed(!ok));
  };
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useShellPage(opened?.number ?? null, () => {
    setOpened(null);
    refresh();
  }, () => stocktakes ? renderList() : null);

  const open = (s: Pick<Stocktake, 'id' | 'number'>) => {
    setOpened({ id: s.id, number: s.number });
  };
  const start = async (scope: Stocktake['scope'], value: string) => {
    setIsBusy(true);
    try {
      const created = await startStocktake(scope, value);
      setIsStartOpen(false);
      open(created);
    } catch (err) {
      feedbackError();
      onNotify('error', 'Ревизия не началась', err instanceof Error ? err.message : undefined);
    } finally {
      setIsBusy(false);
      // Ревизию мог начать кто-то ещё: показываем её
      refresh();
    }
  };

  const detail = opened && (
    <StocktakeCount id={opened.id} products={products} onRefresh={refresh} onRefreshAll={onRefreshAll} onNotify={onNotify} />
  );
  if (!stocktakes) {
    if (detail) return detail;
    return (
      <section className="t-panel overflow-hidden">
        {isFailed ? (
          <EmptyState
            title="Ревизии не загрузились"
            hint="Нет связи с Tarmaq. Проверьте Wi-Fi"
            actions={
              <button type="button" onClick={refresh} className="t-btn-secondary">
                Повторить
              </button>
            }
          />
        ) : (
          <InlineListSkeleton label="Загружаем ревизии…" />
        )}
      </section>
    );
  }

  const active = stocktakes.find(isActive);
  const inStock = active ? 0 : products.filter(p => p.stock > 0).length;
  const past = stocktakes.filter((s) => !isActive(s));
  const action = active
    ? { label: active.status === 'open' ? 'Продолжить' : acc.canPrice ? 'Сверить и провести' : 'Открыть', onClick: () => open(active) }
    : { label: 'Начать ревизию', onClick: () => setIsStartOpen(true) };
  const button = (className: string) => (
    <button type="button" onClick={action.onClick} className={`t-btn-primary ${className}`}>
      {action.label}
    </button>
  );

  const renderList = () => (
    <VStack className="screen-fill" gap={3}>
      <Problems />
      <SectionSummary>
        <SectionHero
          main={active
            ? { label: 'Учтено', value: active.totals.counted, onClick: action.onClick }
            : { label: 'Каталог', value: products.length }}
          caption={active
            ? `из ${num(active.totals.counted + active.uncounted)}`
            : plural(products.length, 'товар', 'товара', 'товаров')}
          illustration={{ src: '/brand/stocktake.webp', width: 720, height: 480 }}
          metrics={active ? [
            { label: 'Осталось', value: active.uncounted },
            { label: 'Расхождения', value: active.totals.short_count + active.totals.over_count }
          ] : [
            { label: 'В наличии', value: inStock },
            { label: 'Без остатка', value: products.length - inStock }
          ]}
        />
        <section className="t-panel p-4 sm:p-5">
          <VStack gap={4}>
            {active ? (
              <ActiveSummary stocktake={active} />
            ) : (
              <VStack className="max-w-2xl" gap={1}>
                <Text as="h2" className="text-xl font-bold tracking-tight text-ink">
                  Сверьте полки с программой
                </Text>
                <Text className="text-base text-muted">
                  Отсканируйте всё, что стоит на полках. Программа сравнит с остатками и покажет, чего не хватает и что лишнее. Продавать и
                  принимать товар в это время можно.
                </Text>
              </VStack>
            )}
            {!isPhone && <HStack>{button('')}</HStack>}
          </VStack>
        </section>
      </SectionSummary>

      {past.length > 0 && (
        <VStack gap={2}>
          <Text as="h2" className="section-title px-1">
            Прошлые ревизии
          </Text>
          <section className="t-panel overflow-hidden">
            <List hasDividers>
              {past.map((s) => (
                <ListItem
                  key={s.id}
                  onClick={() => open(s)}
                  label={<Text className="text-base font-semibold break-words text-ink">{scopeName(s)}</Text>}
                  description={
                    <Text className="text-sm text-muted tabular-nums">
                      {[s.number, whenInline(s.closed_at), s.closed_by].filter(Boolean).join(', ')}
                    </Text>
                  }
                  endContent={
                    <HStack gap={2} vAlign="center">
                      <PastResult stocktake={s} />
                      <ChevronRight className="h-5 w-5 text-faint" aria-hidden="true" />
                    </HStack>
                  }
                />
              ))}
            </List>
          </section>
        </VStack>
      )}

      {isPhone && <section className="screen-bar">{button('thumb-btn w-full')}</section>}

      <StartSheet
        open={isStartOpen}
        products={products}
        isBusy={isBusy}
        onStart={(scope, value) => void start(scope, value)}
        onClose={() => setIsStartOpen(false)}
      />
    </VStack>
  );
  return detail ?? renderList();
}

function ActiveSummary({ stocktake: s }: { stocktake: Stocktake }) {
  const total = s.totals.counted + s.uncounted;
  const isReview = s.status === 'review';
  const who = isReview
    ? `Посчитали: ${[s.submitted_by, whenInline(s.submitted_at)].filter(Boolean).join(', ')}`
    : `Начали: ${[s.created_by, whenInline(s.created_at)].filter(Boolean).join(', ')}`;
  return (
    <VStack gap={3}>
      <HStack gap={3} vAlign="start">
        <VStack className="min-w-0 flex-1">
          <Text as="h2" className="text-xl font-bold tracking-tight break-words text-ink">
            {scopeName(s)}
          </Text>
          <Text className="text-sm text-muted tabular-nums">{`${s.number}. ${who}`}</Text>
        </VStack>
        <Text className={`t-badge shrink-0 ${isReview ? 'badge-warning' : 'badge-info'}`}>{isReview ? 'Ждёт сверки' : 'Считают'}</Text>
      </HStack>
      <VStack gap={2}>
        <ProgressBar label="Посчитано товаров" isLabelHidden value={s.totals.counted} max={Math.max(1, total)} variant={s.uncounted === 0 ? 'success' : 'accent'} />
        <Text className="text-base text-ink tabular-nums">{`Посчитано ${num(s.totals.counted)} из ${num(total)}`}</Text>
      </VStack>
    </VStack>
  );
}

/** Чем закончилась: сколько не хватило и сколько лишнего */
function PastResult({ stocktake: s }: { stocktake: Stocktake }) {
  const acc = useAccess();
  if (s.status === 'cancelled') return <Text className="t-badge badge-neutral">Отменена</Text>;
  const t = s.totals;
  if (t.short_count + t.over_count === 0) return <Text className="t-badge badge-success">Всё сошлось</Text>;
  const side = (label: string, count: number, sum: number, tone: string) =>
    count > 0 && (
      <Text className={`text-base font-semibold whitespace-nowrap tabular-nums ${tone}`}>
        {acc.seesCosts && sum ? signedTenge(sum) : `${label} ${num(count)}`}
      </Text>
    );
  return (
    <VStack hAlign="end">
      {side('Недостача', t.short_count, -(t.short_sum ?? 0), 'text-danger')}
      {side('Излишек', t.over_count, t.over_sum ?? 0, 'text-warning')}
    </VStack>
  );
}
