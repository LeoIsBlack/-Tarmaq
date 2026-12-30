import { useMemo, useState } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { dataVars } from '@astryxdesign/core/theme/dataTokens.stylex';
import { formatTenge, plural } from '../lib/api';
import type { Order, ReportSummary } from '../types';

const metrics = { revenue: 'Оборот', paid: 'Оплачено', count: 'Накладные' };
type Metric = keyof typeof metrics;
const day = 86_400_000;
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'short', year: 'numeric' });
const dateNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / day;
const invoiceCount = (n: number) => `${n.toLocaleString('ru-RU')} ${plural(n, 'накладная', 'накладные', 'накладных')}`;

interface Range {
  period: string;
  from: string;
  to: string;
  loadedAt: number;
}

// Сервер отбирает последние 7/30 суток, поэтому крайние календарные дни могут быть неполными.
function series(orders: Order[], range: Range) {
  const { period, from, to, loadedAt } = range;
  const sales = orders
    .filter(o => o.status !== 'cancelled')
    .map(order => ({ order, date: new Date(order.created_at) }))
    .filter(({ date }) => Number.isFinite(date.getTime()));
  if (!sales.length) return [];
  let start = period === 'custom' && from ? new Date(from + 'T00:00:00')
    : period === 'week' || period === 'month' ? new Date(loadedAt - (period === 'week' ? 7 : 30) * day)
    : period === 'day' ? new Date(loadedAt) : sales[0].date;
  let end = period === 'custom' && to ? new Date(to + 'T00:00:00') : new Date(loadedAt);
  for (const { date } of sales) {
    if (date < start) start = date;
    if (date > end) end = date;
  }
  const days = dateNumber(end) - dateNumber(start) + 1;
  const month = (d: Date) => d.getFullYear() * 12 + d.getMonth();
  const yearly = month(end) - month(start) >= 36;
  const index = (d: Date) => days === 1 ? d.getHours()
    : days <= 31 ? dateNumber(d) - dateNumber(start)
    : yearly ? d.getFullYear() - start.getFullYear() : month(d) - month(start);
  const label = (i: number) => {
    if (days === 1) return String(i).padStart(2, '0') + ':00';
    if (days <= 31) return shortDate.format(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    if (yearly) return String(start.getFullYear() + i);
    return monthName.format(new Date(start.getFullYear(), start.getMonth() + i, 1)).replace(' г.', '');
  };
  const points = Array.from({ length: days === 1 ? 24 : index(end) + 1 }, (_, i) => ({
    label: label(i), revenue: 0, paid: 0, count: 0
  }));
  for (const { date, order } of sales) {
    const point = points[index(date)];
    point.revenue += order.total_amount;
    point.paid += order.paid_amount;
    point.count++;
  }
  return points;
}

export function SalesTrend({ orders, range }: { orders: Order[]; range: Range }) {
  const points = useMemo(() => series(orders, range), [orders, range]);
  const [metric, setMetric] = useState<Metric>('revenue');
  const [selected, select] = useState<number | null>(null);
  const peak = points.reduce((best, p, i) => p[metric] > points[best][metric] ? i : best, 0);
  const current = points[selected ?? peak];
  const max = points[peak]?.[metric] ?? 0;
  const format = metric === 'count' ? invoiceCount : formatTenge;
  return (
    <VStack as="section" gap={3} padding={4} className="t-panel min-w-0" aria-label="Динамика продаж">
      <h2 className="section-title">Динамика продаж</h2>
      {!current ? (
        <p className="text-sm text-muted">За этот период нет продаж. Выберите другой период или укажите свои даты.</p>
      ) : (
        <>
          <HStack data-no-tab-swipe="" className="max-w-full overflow-x-auto">
            <SegmentedControl label="Показатель на графике" size="sm" value={metric} onChange={v => {
              setMetric(v as Metric);
              select(null);
            }}>
              {Object.entries(metrics).map(([key, label]) => <SegmentedControlItem key={key} value={key} label={label} />)}
            </SegmentedControl>
          </HStack>
          {max === 0 ? <p className="text-sm text-muted">{metric === 'paid' ? 'По этим накладным оплат пока нет.' : 'Оборот за период равен нулю.'}</p> : (
            <>
              <HStack hAlign="between" vAlign="center" gap={2} aria-live="polite" className="flex-wrap">
                <strong className="text-xl tabular-nums text-ink">{format(current[metric])}</strong>
                <small className="text-sm text-muted">{selected === null ? 'Максимум · ' : ''}{current.label}</small>
              </HStack>
              <figure data-no-tab-swipe="" className="min-w-0">
                <HStack className="h-32 touch-pan-y" onPointerMove={e => {
                  if (e.pointerType !== 'mouse' && !e.buttons) return;
                  const box = e.currentTarget.getBoundingClientRect();
                  select(Math.max(0, Math.min(points.length - 1, Math.floor((e.clientX - box.left) / box.width * points.length))));
                }}>
                  {points.map((p, i) => {
                    const height = 100 * p[metric] / max;
                    return (
                      <button key={i} type="button" aria-pressed={current === p}
                        aria-label={`${p.label}, ${metrics[metric]} — ${format(p[metric])}`}
                        onClick={() => select(i)} onFocus={() => select(i)}
                        className="flex h-full min-w-0 flex-1 cursor-pointer justify-center text-hero hover:text-accent aria-pressed:text-accent">
                        <svg aria-hidden="true" className="h-full w-4/5 max-w-10 overflow-visible">
                          <rect width="100%" height="100%" rx="12%" className="fill-fill" />
                          <rect y={`${100 - height}%`} width="100%" height={`${height}%`} rx="12%" fill="currentColor" />
                        </svg>
                      </button>
                    );
                  })}
                </HStack>
                <figcaption className="mt-2 flex justify-between text-xs text-muted">
                  {points.map((p, i) => (i === 0 || i === points.length - 1 || (points.length > 4 && i === Math.floor(points.length / 2))) && <time key={i}>{p.label}</time>)}
                </figcaption>
              </figure>
              <p className="text-sm text-muted">
                {current.count ? `${metric === 'count' ? formatTenge(current.revenue) : invoiceCount(current.count)} · Средний чек ${formatTenge(current.revenue / current.count)}` : 'Нет продаж'}
              </p>
            </>
          )}
        </>
      )}
    </VStack>
  );
}

const methods = [
  ['cash', 'Наличные', dataVars['--color-data-categorical-green']],
  ['kaspi', 'Kaspi', dataVars['--color-data-categorical-red']],
  ['card', 'Карта', dataVars['--color-data-categorical-blue']],
  ['mixed', 'Частичная оплата', dataVars['--color-data-categorical-purple']],
  ['debt', 'В долг', dataVars['--color-data-categorical-orange']],
  ['unpaid', 'Ожидает оплаты', dataVars['--color-data-neutral']]
] as const;

export function PaymentChart({ sum }: { sum: ReportSummary }) {
  const rows = methods.map(([key, label, color]) => ({ label, color, amount: sum.paymentBreakdown[key] })).filter(row => row.amount > 0);
  const total = rows.reduce((n, row) => n + row.amount, 0);
  const percent = (amount: number) => amount.toLocaleString('ru-RU', { style: 'percent', maximumFractionDigits: 1 });
  return (
    <VStack as="section" className="t-panel min-w-0" gap={3} padding={4}>
      <h2 className="section-title">Как платили</h2>
      {!total ? <p className="text-sm text-muted">Нет сумм для распределения по способам оплаты.</p> : (
        <>
          <p className="text-sm text-muted">Оплачено <strong className="text-ink">{percent(sum.totalPaid / total)}</strong> оборота</p>
          <svg className="h-4 w-full rounded-full overflow-hidden" aria-hidden="true">
            {rows.map(({ label, amount, color }, i) => (
              <rect key={label} x={`${100 * rows.slice(0, i).reduce((n, row) => n + row.amount, 0) / total}%`}
                width={`${100 * amount / total}%`} height="100%" fill={color} />
            ))}
          </svg>
          <ul className="divide-y divide-line">
            {rows.map(({ label, color, amount }) => (
              <li key={label} className="flex flex-wrap items-center gap-2 py-2 text-sm tabular-nums">
                <svg aria-hidden="true" className="size-2.5"><circle cx="50%" cy="50%" r="50%" fill={color} /></svg>
                {label}
                <small className="text-xs text-muted">{percent(amount / total)}</small>
                <strong className="ml-auto text-ink">{formatTenge(amount)}</strong>
              </li>
            ))}
          </ul>
          {sum.ordersCount > 0 && (
            <p className="text-sm text-muted">Средний чек за период <strong className="text-ink">{formatTenge(sum.totalRevenue / sum.ordersCount)}</strong></p>
          )}
        </>
      )}
    </VStack>
  );
}
