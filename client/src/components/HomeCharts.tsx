import { InlineListSkeleton } from './StoreSkeleton';
import { useMemo, useState, type ReactNode } from 'react';
import { dataVars } from '@astryxdesign/core/theme/dataTokens.stylex';
import { Grid } from '@astryxdesign/core/Grid';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { VStack } from '@astryxdesign/core/VStack';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import type { Order, Product, Role, SectionStart } from '../types';
import { lowStockLimit, plural } from '../lib/api';
import { DonutChart, DonutPlaceholder, type DonutSlice } from './DonutChart';
import { payIconModeOfOrder, type PayIconMode } from './PayIcon';
import { useAccess } from '../lib/auth';
import { LinkRow } from './ui';

type ChartKey = 'pay' | 'orders' | 'stock';

interface Chart {
  key: ChartKey;
  title: string;
  /** О чём график — для чтения вслух */
  label: string;
  slices: DonutSlice[];
  unit: (n: number) => string;
  note?: string;
  /** Что написать вместо графика, когда считать нечего */
  empty: string;
  link: { label: string; value?: string; onClick: () => void };
}

// Выбранный график и убранные части помним, пока программа открыта: вернулись на главную — всё на месте
const memory: { tab?: ChartKey; off: Partial<Record<ChartKey, string[]>> } = { off: {} };

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;
const ordersWord = (n: number) => plural(n, 'заказ', 'заказа', 'заказов');
const goodsWord = (n: number) => plural(n, 'товар', 'товара', 'товаров');

/**
 * Круглые графики главного экрана: чем платят, что с заказами, что с остатками.
 * Сумм здесь нет нарочно: главный экран видят и покупатели у прилавка. Деньги — в «Отчётах».
 */
export function HomeCharts({
  orders,
  ordersReady,
  stock,
  online,
  allowed,
  onOpen
}: {
  orders: Order[];
  /** Заказы уже пришли с сервера: до этого пустой список ничего не значит */
  ordersReady: boolean;
  stock: ReturnType<typeof countStock>;
  online: boolean;
  allowed: Role[];
  onOpen: (role: Role, start?: SectionStart) => void;
}) {
  const owner = useAccess().access === 'owner';
  const isWide = useMediaQuery('(min-width: 1024px)');
  const [tab, setTab] = useState(memory.tab);
  const [off, setOff] = useState(memory.off);

  const counts = useMemo(() => countOrders(orders), [orders]);

  const seesOrders = allowed.includes('office') || allowed.includes('warehouse');
  const charts: Chart[] = [];
  if (allowed.includes('owner')) {
    charts.push({
      key: 'pay',
      title: 'Оплата',
      label: 'Чем платят, за месяц',
      unit: ordersWord,
      note: 'за месяц',
      empty: 'За месяц заказов не было',
      slices: [
        { key: 'kaspi', label: 'Kaspi', value: counts.pay.kaspi, color: dataVars['--color-data-categorical-red'], spark: 'qr' },
        { key: 'card', label: 'Карта', value: counts.pay.card, color: dataVars['--color-data-categorical-blue'], spark: 'card' },
        { key: 'cash', label: 'Наличные', value: counts.pay.cash, color: dataVars['--color-data-categorical-green'], spark: 'cash' },
        { key: 'partial', label: 'Частично', value: counts.pay.partial, color: dataVars['--color-data-categorical-purple'], spark: 'half' },
        { key: 'debt', label: 'В долг', value: counts.pay.debt, color: dataVars['--color-data-categorical-orange'], light: true, spark: 'book' },
        { key: 'later', label: 'Не оплачено', value: counts.pay.later, color: dataVars['--color-data-neutral'], light: true, spark: 'clock' }
      ],
      link: { label: 'Отчёт за месяц', onClick: () => onOpen('owner', { period: 'month' }) }
    });
  }
  if (seesOrders) {
    charts.push({
      key: 'orders',
      title: 'Заказы',
      label: 'Заказы',
      unit: ordersWord,
      empty: 'Заказов пока нет',
      slices: [
        { key: 'new', label: 'Ждут оплаты', value: counts.status.new, color: dataVars['--color-data-categorical-orange'], light: true, spark: 'clock' },
        { key: 'ready', label: 'К выдаче', value: counts.status.ready, color: dataVars['--color-data-categorical-blue'], spark: 'box' },
        { key: 'issued', label: 'Выдано', rowLabel: 'Выдано за месяц', value: counts.status.issued, color: dataVars['--color-data-categorical-teal'], spark: 'check' }
      ],
      link: allowed.includes('office')
        ? { label: 'Все заказы', onClick: () => onOpen('office') }
        : { label: 'Выдача со склада', onClick: () => onOpen('warehouse') }
    });
  }
  if (stock.total > 0) {
    const short = stock.low + stock.none;
    charts.push({
      key: 'stock',
      title: 'Остатки',
      label: 'Остатки на складе',
      unit: goodsWord,
      empty: '',
      slices: [
        { key: 'enough', label: 'В наличии', value: stock.enough, color: dataVars['--color-data-categorical-teal'], spark: 'box' },
        { key: 'low', label: 'Мало', value: stock.low, color: dataVars['--color-data-categorical-orange'], light: true, spark: 'low' },
        { key: 'none', label: 'Нет в наличии', value: stock.none, color: dataVars['--color-data-categorical-red'], spark: 'none' }
      ],
      link: owner
        ? { label: 'Перейти на склад', onClick: () => onOpen('warehouse') }
        : short > 0
          ? { label: 'Мало на складе', value: short.toLocaleString('ru-RU'), onClick: () => onOpen('products', { view: 'low' }) }
          : { label: 'Все товары', onClick: () => onOpen('products') }
    });
  }

  // Совсем новый магазин: ни товаров, ни заказов — показывать пока нечего
  if (charts.length === 0 || (stock.total === 0 && orders.length === 0)) return null;

  const body = (c: Chart, isVisible = true): ReactNode => {
    if (c.key !== 'stock' && !ordersReady) {
      return online ? (
        <InlineListSkeleton label="Загружаем заказы…" />
      ) : (
        <DonutPlaceholder text="Нет связи. График появится, когда она вернётся" />
      );
    }
    if (c.slices.every((s) => s.value === 0)) return <DonutPlaceholder text={c.empty} />;
    return (
      <DonutChart
        id={c.key}
        isVisible={isVisible}
        label={c.label}
        slices={c.slices}
        unit={c.unit}
        note={c.note}
        off={off[c.key] ?? []}
        onOffChange={(keys) => {
          memory.off = { ...memory.off, [c.key]: keys };
          setOff(memory.off);
        }}
      />
    );
  };
  const link = (c: Chart) => <LinkRow label={c.link.label} value={c.link.value} onClick={c.link.onClick} />;

  if (isWide) {
    return (
      <Grid columns={charts.length} gap={4}>
        {charts.map((c) => (
          <section key={c.key} aria-labelledby={`chart-${c.key}`} className="t-panel flex flex-col overflow-hidden">
            <VStack gap={3} className="mx-auto w-full max-w-lg flex-1 px-4 pb-3 pt-5">
              <h2 id={`chart-${c.key}`} className="section-title px-1">
                {c.key === 'pay' ? 'Способы оплаты' : c.key === 'stock' ? 'Остатки на складе' : c.title}
              </h2>
              {body(c)}
            </VStack>
            <VStack className="border-t border-line">{link(c)}</VStack>
          </section>
        ))}
      </Grid>
    );
  }

  const current = charts.find((c) => c.key === tab) ?? charts[0];
  return (
    <section aria-label="Графики" className="t-panel overflow-hidden" data-no-tab-swipe>
      <VStack gap={4} className="mx-auto w-full max-w-lg p-3 sm:p-4">
        {charts.length > 1 ? (
          <SegmentedControl
            label="Какой график показать"
            size="sm"
            layout="fill"
            value={current.key}
            onChange={(v) => {
              memory.tab = v as ChartKey;
              setTab(memory.tab);
            }}
          >
            {charts.map((c) => (
              <SegmentedControlItem key={c.key} value={c.key} label={c.title} />
            ))}
          </SegmentedControl>
        ) : (
          <h2 className="section-title pt-1 text-center font-semibold">{current.title}</h2>
        )}
        {/* Одна ячейка сохраняет высоту самого высокого графика даже в конце прокрутки. */}
        <Grid columns={1}>
          {charts.map((c) => (
            <VStack key={c.key} className={`col-start-1 row-start-1 ${c === current ? '' : 'invisible'}`}>
              {body(c, c === current)}
            </VStack>
          ))}
        </Grid>
      </VStack>
      <VStack className="border-t border-line">{link(current)}</VStack>
    </section>
  );
}

/** Отменённые не считаем нигде — как в отчёте */
function countOrders(orders: Order[]) {
  const since = Date.now() - MONTH_MS;
  const pay: Record<Exclude<PayIconMode, 'transfer'>, number> = { cash: 0, kaspi: 0, card: 0, debt: 0, partial: 0, later: 0 };
  // Кто ждёт — считаем всех, как кружки на значках; выданные — только за месяц
  const status = { new: 0, ready: 0, issued: 0 };
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    if (Date.parse(o.created_at) >= since) {
      const mode = payIconModeOfOrder(o);
      // Переводом заказ в Tarmaq не оплачивают. Если такой придёт извне, он в наличных, как в отчёте, а не пропадает
      pay[mode === 'transfer' ? 'cash' : mode] += 1;
    }
    if (o.status !== 'issued' || Date.parse(o.issued_at || o.created_at) >= since) status[o.status] += 1;
  }
  return { pay, status };
}

/** «Мало» и «Нет в наличии» вместе — те же товары, что в «Мало на складе» */
export function countStock(products: Product[]) {
  const stock = { total: products.length, enough: 0, low: 0, none: 0 };
  for (const p of products) {
    if (p.stock <= 0) stock.none += 1;
    else if (p.stock <= lowStockLimit(p)) stock.low += 1;
    else stock.enough += 1;
  }
  return stock;
}
