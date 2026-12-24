import { useEffect, useMemo, useRef, useState, type FocusEvent, type PointerEvent } from 'react';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { haptic } from '../lib/haptics';
import { DonutSparks, type SparkName } from './DonutSparks';
import { prefersReducedMotion } from './ui';

/** Часть кольца. Порядок и цвета постоянные: выключенная часть не перекрашивает остальные */
export interface DonutSlice {
  key: string;
  label: string;
  /** Подпись в списке, если она длиннее, чем помещается в центре кольца */
  rowLabel?: string;
  value: number;
  /** Токен темы --color-data-… */
  color: string;
  /** Цвет светлый: проценты и галочка на нём тёмные */
  light?: boolean;
  /** Что вылетает из части, когда её выбрали */
  spark?: SparkName;
}

// Кольцо в квадрате 200 × 200. До края остаётся место: нажатая часть чуть вырастает
const MID = 100;
const R_OUT = 94;
const R_IN = 54;
const GAP = 1.5;
const CORNER = 3;
const TURN = Math.PI * 2;
/** Уже этого часть не бывает, иначе её не увидеть и не нажать */
const MIN_ANGLE = TURN / 36;
/** С этого угла проценты помещаются на самой части */
const LABEL_ANGLE = TURN / 14;
const ANIMATION_MS = 500;

/** Точка на луче angle (0 — вверх, по часовой стрелке) в r от центра и в side поперёк луча */
function point(angle: number, r: number, side = 0): string {
  const x = MID + r * Math.sin(angle) + side * Math.cos(angle);
  const y = MID - r * Math.cos(angle) + side * Math.sin(angle);
  return `${x.toFixed(2)} ${y.toFixed(2)}`;
}

/** Часть кольца со скруглёнными углами; просвет между соседями одинаковый по всей ширине */
function slicePath(from: number, to: number): string {
  const angle = to - from;
  if (angle >= TURN - 0.0001) {
    const ring = (r: number, sweep: 0 | 1) =>
      `M${point(0, r)}A${r} ${r} 0 0 ${sweep} ${point(Math.PI, r)}A${r} ${r} 0 0 ${sweep} ${point(0, r)}Z`;
    return ring(R_OUT, 1) + ring(R_IN, 0);
  }
  // Остальные почти исчезли: просвет сходится, и кольцо замыкается без рывка
  const closing = Math.min(1, (TURN - angle) / MIN_ANGLE);
  const gap = GAP * closing;
  const s = Math.sin(Math.min(angle / 2, Math.PI / 2));
  if (R_OUT * s <= gap) return '';
  if (R_IN * s <= gap) {
    const edge = Math.sqrt(R_OUT ** 2 - gap ** 2);
    return `M${point((from + to) / 2, gap / s)}L${point(from, edge, gap)}A${R_OUT} ${R_OUT} 0 0 1 ${point(to, edge, -gap)}Z`;
  }
  // Узкой части — меньшее скругление, иначе углы налезут друг на друга
  const rc = Math.min(CORNER * closing, s < 1 ? (R_IN * s - gap) / (1 - s) : CORNER);
  const side = gap + rc;
  const outEdge = Math.sqrt((R_OUT - rc) ** 2 - side ** 2);
  const inEdge = Math.sqrt((R_IN + rc) ** 2 - side ** 2);
  const outTurn = Math.asin(side / (R_OUT - rc));
  const inTurn = Math.asin(side / (R_IN + rc));
  const corner = `A${rc.toFixed(2)} ${rc.toFixed(2)} 0 0 1 `;
  return [
    `M${point(from, inEdge, gap)}L${point(from, outEdge, gap)}`,
    `${corner}${point(from + outTurn, R_OUT)}`,
    `A${R_OUT} ${R_OUT} 0 ${angle - 2 * outTurn > Math.PI ? 1 : 0} 1 ${point(to - outTurn, R_OUT)}`,
    `${corner}${point(to, outEdge, -gap)}L${point(to, inEdge, -gap)}`,
    `${corner}${point(to - inTurn, R_IN)}`,
    `A${R_IN} ${R_IN} 0 ${angle - 2 * inTurn > Math.PI ? 1 : 0} 0 ${point(from + inTurn, R_IN)}`,
    `${corner}${point(from, inEdge, gap)}Z`
  ].join('');
}

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** Углы частей. Крошечную растягиваем до заметной, остальные чуть сжимаются */
function toAngles(values: number[]): number[] {
  const total = sum(values);
  if (!total) return values.map(() => 0);
  const exact = values.map((v) => (v / total) * TURN);
  const tiny = (a: number) => a > 0 && a < MIN_ANGLE;
  const free = TURN - exact.filter(tiny).length * MIN_ANGLE;
  const rest = sum(exact.filter((a) => !tiny(a)));
  return exact.map((a) => (tiny(a) ? MIN_ANGLE : (a / rest) * free));
}

/** Целые проценты, которые в сумме дают ровно 100 */
function toPercents(values: number[]): number[] {
  const total = sum(values);
  if (!total) return values.map(() => 0);
  const exact = values.map((v) => (v / total) * 100);
  const whole = exact.map(Math.floor);
  exact
    .map((e, i) => ({ i, tail: e - whole[i] }))
    .sort((a, b) => b.tail - a.tail)
    .slice(0, 100 - sum(whole))
    .forEach(({ i }) => (whole[i] += 1));
  return whole;
}

const num = (n: number) => n.toLocaleString('ru-RU');

/** Число в центре кольца: чем длиннее, тем мельче */
const bigSize = (text: string) => (text.length <= 4 ? 36 : text.length <= 6 ? 27 : text.length <= 9 ? 20 : 15);

/** Плавный переход к новым долям. В покое — ровно итоговые углы и число */
function useRing(angles: number[], total: number, isIntro: boolean) {
  const [frame, setFrame] = useState(() =>
    isIntro && !prefersReducedMotion() ? { angles: angles.map(() => 0), total } : { angles, total }
  );
  const now = useRef(frame);
  const goal = useRef({ angles, total });
  goal.current = { angles, total };
  const goalKey = `${total}|${angles.map((a) => a.toFixed(4)).join()}`;
  useEffect(() => {
    const from = now.current;
    const to = goal.current;
    const put = (f: typeof frame) => {
      now.current = f;
      setFrame(f);
    };
    if (from.angles.length !== to.angles.length || prefersReducedMotion()) {
      put(to);
      return;
    }
    if (from.total === to.total && from.angles.every((a, i) => a === to.angles[i])) return;
    let raf = 0;
    let start = 0;
    const step = (time: number) => {
      start ||= time;
      const p = Math.min(1, (time - start) / ANIMATION_MS);
      const e = 1 - (1 - p) ** 3;
      put(
        p === 1
          ? to
          : {
              angles: from.angles.map((a, i) => a + (to.angles[i] - a) * e),
              total: Math.round(from.total + (to.total - from.total) * e)
            }
      );
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [goalKey]);
  return frame;
}

/** Какие графики уже показали с раскруткой: второй раз за сеанс кольцо стоит сразу готовым */
const shown = new Set<string>();

/**
 * Круглый график, как в Telegram: общее число в центре, доли на кольце, под ним список с цветными галочками.
 * Нажали строку — часть убралась и доли пересчитались; нажали часть кольца — в центре её число.
 */
export function DonutChart({
  id,
  label,
  slices,
  unit,
  note,
  off,
  onOffChange
}: {
  id: string;
  /** О чём график — для чтения вслух */
  label: string;
  slices: DonutSlice[];
  /** Слово под числом: «заказов» */
  unit: (n: number) => string;
  /** За какое время — под словом */
  note?: string;
  /** Убранные части */
  off: readonly string[];
  onOffChange: (off: string[]) => void;
}) {
  const rows = slices.filter((s) => s.value > 0);
  // Единственная видимая часть сама опустела: показываем всё, а не пустое кольцо
  const isOff = (s: DonutSlice) => off.includes(s.key) && rows.some((r) => !off.includes(r.key));
  const values = slices.map((s) => (isOff(s) ? 0 : s.value));
  const total = sum(values);
  const angles = useMemo(() => toAngles(values), [values.join()]);
  const percents = toPercents(values);
  const percentText = (i: number) => {
    if (percents[i] === 0) return '<1%';
    return percents[i] === 100 && values[i] < total ? '>99%' : `${percents[i]}%`;
  };

  const [isIntro] = useState(() => !shown.has(id));
  useEffect(() => {
    if (total > 0) shown.add(id);
  }, [id, total]);
  const frame = useRing(angles, total, isIntro);

  // Мышь и клавиатура подсвечивают, пока стоят на части; палец — до следующего нажатия
  const [hovered, setHovered] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const ringRef = useRef<SVGSVGElement>(null);
  const byMouse = useRef(false);
  const activeAt = slices.findIndex((s, i) => s.key === (hovered ?? picked) && values[i] > 0);
  const active = slices[activeAt];

  useEffect(() => {
    if (!picked) return;
    const clear = (e: globalThis.PointerEvent) => {
      if (!ringRef.current?.contains(e.target as Node)) setPicked(null);
    };
    document.addEventListener('pointerdown', clear);
    return () => document.removeEventListener('pointerdown', clear);
  }, [picked]);

  const pointAt = (key: string) => ({
    onPointerEnter: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') setHovered(key);
    },
    onPointerLeave: () => setHovered(null)
  });

  const toggle = (s: DonutSlice) => {
    const isLast = !isOff(s) && rows.filter((r) => !isOff(r)).length === 1;
    haptic(isLast ? 'limit' : 'tick');
    if (isLast) return;
    const next = rows.filter((r) => (r.key === s.key ? !isOff(r) : isOff(r))).map((r) => r.key);
    setPicked(null);
    onOffChange(next);
  };

  const big = active ? percentText(activeAt) : num(frame.total);
  const word = active ? active.label : unit(total);
  const small = active ? `${num(active.value)} ${unit(active.value)}` : note;
  const summary = `${label}: ${num(total)} ${unit(total)}. ${slices
    .map((s, i) => (values[i] > 0 ? `${s.rowLabel ?? s.label} ${num(s.value)}, ${percentText(i)}` : ''))
    .filter(Boolean)
    .join('; ')}`;

  let from = 0;
  return (
    <VStack className="@container">
      <VStack hAlign="center" gap={3} className="@sm:flex-row @sm:gap-6">
        <svg ref={ringRef} viewBox="0 0 200 200" role="img" aria-label={summary} className="w-full max-w-52 select-none @sm:w-48">
          {slices.map((s, i) => {
            const start = from;
            const angle = frame.angles[i] ?? 0;
            from += angle;
            const d = slicePath(start, start + angle);
            if (!d) return null;
            const [x, y] = point(start + angle / 2, (R_OUT + R_IN) / 2).split(' ');
            return (
              <g
                key={s.key}
                {...pointAt(s.key)}
                onPointerDown={(e) => {
                  byMouse.current = e.pointerType === 'mouse';
                }}
                onClick={() => {
                  if (byMouse.current) return;
                  haptic('tick');
                  setPicked((k) => (k === s.key ? null : s.key));
                }}
                className={`origin-center cursor-pointer transition-[scale,opacity] duration-200 ease-out ${
                  active ? (active.key === s.key ? 'scale-104' : 'opacity-40') : ''
                }`}
              >
                <path d={d} fill={s.color} />
                {s.spark && active?.key === s.key && (
                  <DonutSparks from={start} to={start + angle} name={s.spark} className={s.light ? 'fill-ink text-ink' : 'fill-white text-white'} />
                )}
                {values[i] > 0 && angle > LABEL_ANGLE * 0.8 && (
                  <text
                    x={x}
                    y={y}
                    dy="0.35em"
                    textAnchor="middle"
                    fontSize="13"
                    opacity={Math.min(1, (angle / LABEL_ANGLE - 0.8) * 5)}
                    className={`pointer-events-none font-semibold ${s.light ? 'fill-ink' : 'fill-white'}`}
                  >
                    {percentText(i)}
                  </text>
                )}
              </g>
            );
          })}
          <g textAnchor="middle" className="pointer-events-none">
            <text x={MID} y={small ? 95 : 103} fontSize={bigSize(big)} className="fill-ink font-bold">
              {big}
            </text>
            <text x={MID} y={small ? 114 : 122} fontSize="13" className="fill-ink">
              {word}
            </text>
            {small && (
              <text x={MID} y="130" fontSize="12" className="fill-muted">
                {small}
              </text>
            )}
          </g>
        </svg>

        <VStack as="ul" aria-label="Что входит в график" className="w-full min-w-0 @sm:flex-1">
          {rows.map((s) => {
            const on = !isOff(s);
            const at = slices.indexOf(s);
            const row = (
              <>
                <CheckDot slice={s} isOn={on} />
                <Text className="min-w-0 truncate text-base text-ink">{s.rowLabel ?? s.label}</Text>
                <Text className="flex-1 text-sm text-muted">{on ? percentText(at) : ''}</Text>
                <Text hasTabularNumbers className={`text-base font-medium ${on ? 'text-ink' : 'text-muted'}`}>
                  {num(s.value)}
                </Text>
              </>
            );
            const rowClass = 'flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1 text-left lg:min-h-9';
            return (
              <li key={s.key}>
                {rows.length === 1 ? (
                  <VStack className={`${rowClass} flex-row`}>{row}</VStack>
                ) : (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    aria-label={`${s.rowLabel ?? s.label}: ${num(s.value)}${on ? `, ${percentText(at)}` : ''}`}
                    onClick={() => toggle(s)}
                    {...pointAt(s.key)}
                    onFocus={(e: FocusEvent<HTMLButtonElement>) => {
                      if (e.currentTarget.matches(':focus-visible')) setHovered(s.key);
                    }}
                    onBlur={() => setHovered(null)}
                    className={`${rowClass} ios-row cursor-pointer hover:bg-row-hover`}
                  >
                    {row}
                  </button>
                )}
              </li>
            );
          })}
        </VStack>
      </VStack>
    </VStack>
  );
}

/** Пока считать нечего: серое кольцо того же размера и одна строка, почему */
export function DonutPlaceholder({ text, isLoading = false }: { text: string; isLoading?: boolean }) {
  return (
    <VStack hAlign="center" gap={3}>
      <svg viewBox="0 0 200 200" aria-hidden="true" className={`w-full max-w-52 ${isLoading ? 'animate-pulse' : ''}`}>
        <circle cx={MID} cy={MID} r={(R_OUT + R_IN) / 2} strokeWidth={R_OUT - R_IN} fill="none" className="stroke-fill" />
      </svg>
      <Text justify="center" className="min-h-11 text-base text-muted">
        {text}
      </Text>
    </VStack>
  );
}

/** Цветная галочка строки: выключили — остаётся только обводка того же цвета */
function CheckDot({ slice, isOn }: { slice: DonutSlice; isOn: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="size-6">
      <circle cx="12" cy="12" r="9.2" fill="none" stroke={slice.color} strokeWidth="1.8" />
      <g className={`origin-center transition-[scale,opacity] duration-200 ease-out ${isOn ? '' : 'scale-50 opacity-0'}`}>
        <circle cx="12" cy="12" r="10" fill={slice.color} />
        <path
          d="M7.6 12.4l3 3 5.8-6.2"
          fill="none"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={slice.light ? 'stroke-ink' : 'stroke-white'}
        />
      </g>
    </svg>
  );
}
