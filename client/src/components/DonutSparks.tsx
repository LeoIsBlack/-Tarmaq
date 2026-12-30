import type { ReactNode } from 'react';

export type SparkName = 'qr' | 'card' | 'cash' | 'half' | 'book' | 'clock' | 'box' | 'check' | 'low' | 'none';

/** Мелкие силуэты 16 × 16: то же, о чём говорит часть графика */
const ART: Record<SparkName, ReactNode> = {
  qr: <path fillRule="evenodd" d="M1 1h6v6H1zm1.8 1.8v2.4h2.4V2.8zM9 1h6v6H9zm1.8 1.8v2.4h2.4V2.8zM1 9h6v6H1zm1.8 1.8v2.4h2.4v-2.4zM9 9h2.6v2.6H9zM12.4 12.4H15V15h-2.6z" />,
  card: <path fillRule="evenodd" d="M2.6 3h10.8A1.6 1.6 0 0 1 15 4.6v6.8a1.6 1.6 0 0 1-1.6 1.6H2.6A1.6 1.6 0 0 1 1 11.4V4.6A1.6 1.6 0 0 1 2.6 3zM1 5.8v2h14v-2z" />,
  cash: <path fillRule="evenodd" d="M1 4h14v8H1zm7 1.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z" />,
  half: <path fillRule="evenodd" d="M8 1a7 7 0 1 1 0 14A7 7 0 0 1 8 1zm0 1.8a5.2 5.2 0 0 0 0 10.4z" />,
  book: <path fillRule="evenodd" d="M3 1h9.4A1.6 1.6 0 0 1 14 2.6v10.8a1.6 1.6 0 0 1-1.6 1.6H3zm2 0v14h1.3V1z" />,
  clock: <path fillRule="evenodd" d="M8 1a7 7 0 1 1 0 14A7 7 0 0 1 8 1zm-.9 2.8v4.7l3.3 2 .9-1.5-2.4-1.4V3.8z" />,
  box: <path fillRule="evenodd" d="M8 1l6.6 3.4L8 7.8 1.4 4.4zM1 5.8l6.3 3.3V15L1 11.6zm14 0v5.8L8.7 15V9.1z" />,
  check: <path d="M2 8.8l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />,
  low: <path d="M6.6 1.5h2.8l-.5 8.4H7.1zM8 11.6a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4z" />,
  none: <path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
};

const DEG = 180 / Math.PI;
/** Ближе к краю части значок не ставим */
const EDGE = 0.09;
/** Значки распределены по сектору по бокам от подписи процента, а в узком секторе — по центру луча */
const LABEL = 0.24;
const STEP = 0.28;

/**
 * Мини-иконки внутри каждого сектора графика:
 *  • в режиме `ambient` — полупрозрачные значки плавно дрейфуют во всех видимых секторах;
 *  • в режиме `active` — ярче оживают при выборе или наведении на сектор.
 */
export function DonutSparks({
  from,
  to,
  name,
  mode = 'active',
  phase = 0,
  className
}: {
  from: number;
  to: number;
  name: SparkName;
  mode?: 'ambient' | 'active';
  /** Сдвиг очереди по секторам, чтобы значки в соседних долях плыли вразнобой */
  phase?: number;
  className: string;
}) {
  const mid = (from + to) / 2;
  const half = (to - from) / 2;
  const lanes: number[] = [];
  for (let a = LABEL; a <= half - EDGE; a += STEP) lanes.push(mid - a, mid + a);
  if (lanes.length === 0 && half > 0.04) lanes.push(mid);
  const scale = half < 0.14 ? 0.56 : 0.7;
  const shift = ((94.4 - 100) * (scale / 0.7) + 100).toFixed(1);
  return (
    <g aria-hidden="true" className={`donut-sparks pointer-events-none ${className}`}>
      {Array.from({ length: phase % 3 }, (_, k) => (
        <g key={`pad-${k}`} />
      ))}
      {lanes.map((a, i) => (
        <g key={i} transform={`rotate(${(a * DEG).toFixed(1)} 100 100)`}>
          <g className={mode === 'ambient' ? 'donut-spark-ambient' : 'donut-spark'}>
            {/* Луч повёрнут, а сам значок стоит прямо */}
            <g transform={`rotate(${(-a * DEG).toFixed(1)} 100 100) translate(${shift} ${shift}) scale(${scale})`}>{ART[name]}</g>
          </g>
        </g>
      ))}
    </g>
  );
}
