import { useEffect, useId, useMemo, useRef, useState, type FocusEvent, type PointerEvent } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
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
  /** Цвет светлый: текст и галочка на нём тёмные */
  light?: boolean;
  /** Что плавает внутри сектора, как иконки в «Использовании памяти» Telegram */
  spark?: SparkName;
}

// Кольцо в квадрате 200 × 200, как в Telegram: широкая сочная лента (48 → 94) и чёткие разделители
const MID = 100;
const R_OUT = 94;
const R_IN = 48;
const GAP = 1.4;
const CORNER = 1.6;
const TURN = Math.PI * 2;
/** Уже этого часть не бывает, иначе её не увидеть и не нажать */
const MIN_ANGLE = TURN / 32;
const ANIMATION_MS = 480;

/** Точка на луче angle (0 — вверх, по часовой стрелке) в r от центра и в side поперёк луча */
function point(angle: number, r: number, side = 0): string {
  const x = MID + r * Math.sin(angle) + side * Math.cos(angle);
  const y = MID - r * Math.cos(angle) + side * Math.sin(angle);
  return `${x.toFixed(2)} ${y.toFixed(2)}`;
}

/** Координаты центра подписи внутри сектора */
function labelCoords(from: number, to: number): { x: number; y: number; size: number } | null {
  const angle = to - from;
  if (angle < 0.16) return null;
  const mid = from + angle / 2;
  const r = angle >= 0.55 ? (R_OUT + R_IN) / 2 : angle >= 0.3 ? 73 : 76.5;
  const size = angle >= 0.55 ? 13 : angle >= 0.3 ? 11 : 9.2;
  return {
    x: Number((MID + r * Math.sin(mid)).toFixed(2)),
    y: Number((MID - r * Math.cos(mid)).toFixed(2)),
    size
  };
}

/** Сектор кольца в стиле Telegram: чёткие лучи-разделители и минимальное скругление углов */
function slicePath(from: number, to: number): string {
  const angle = to - from;
  if (angle >= TURN - 0.0001) {
    const ring = (r: number, sweep: 0 | 1) =>
      `M${point(0, r)}A${r} ${r} 0 0 ${sweep} ${point(Math.PI, r)}A${r} ${r} 0 0 ${sweep} ${point(0, r)}Z`;
    return ring(R_OUT, 1) + ring(R_IN, 0);
  }
  const closing = Math.min(1, (TURN - angle) / MIN_ANGLE);
  const gap = GAP * closing;
  const s = Math.sin(Math.min(angle / 2, Math.PI / 2));
  if (R_OUT * s <= gap) return '';
  if (R_IN * s <= gap) {
    const edge = Math.sqrt(R_OUT ** 2 - gap ** 2);
    return `M${point((from + to) / 2, gap / s)}L${point(from, edge, gap)}A${R_OUT} ${R_OUT} 0 0 1 ${point(to, edge, -gap)}Z`;
  }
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

/** Точные проценты в формате Telegram (62.4%, 21.7%, 8.2% или целое 100%) */
function formatPercent(value: number, total: number): string {
  if (value <= 0 || total <= 0) return '';
  const raw = (value / total) * 100;
  if (raw < 0.1) return '<0.1%';
  if (raw >= 99.95 && value < total) return '>99.9%';
  if (Math.abs(raw - Math.round(raw)) < 0.05) return `${Math.round(raw)}%`;
  return `${raw.toFixed(1)}%`;
}

const num = (n: number) => n.toLocaleString('ru-RU');

/** Число в центре кольца (внутренний диаметр 96 px): подстраиваем кегль под длину */
const bigSize = (text: string) => (text.length <= 3 ? 27 : text.length <= 5 ? 22 : text.length <= 7 ? 17 : 13.5);

/** Плавный переход к новым долям. Пока график скрыт или ушёл за экран — ждёт на нуле, чтобы при показе плавно раскрутиться */
function useRing(angles: number[], total: number, active: boolean) {
  const [frame, setFrame] = useState(() =>
    !prefersReducedMotion() ? { angles: angles.map(() => 0), total } : { angles, total }
  );
  const now = useRef(frame);
  const goal = useRef({ angles, total });
  goal.current = { angles, total };
  const goalKey = `${total}|${angles.map((a) => a.toFixed(4)).join()}`;
  useEffect(() => {
    const to = goal.current;
    const put = (f: typeof frame) => {
      now.current = f;
      setFrame(f);
    };
    if (!active) {
      if (!prefersReducedMotion()) {
        put({ angles: to.angles.map(() => 0), total: to.total });
      }
      return;
    }
    const from = now.current;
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
  }, [goalKey, active]);
  return frame;
}

/**
 * Круглый график в стиле Telegram («Использование памяти»):
 *  • широкое многоцветное кольцо с процентами прямо внутри каждого сектора;
 *  • плавающие мини-иконки внутри главного или выбранного сектора (строго по его контуру);
 *  • итоговое число по центру и список с цветными галочками и процентами под графиком.
 */
export function DonutChart({
  id: _id,
  isVisible = true,
  label,
  slices,
  unit,
  note,
  off,
  onOffChange
}: {
  id: string;
  isVisible?: boolean;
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
  const uid = useId();
  const rows = slices.filter((s) => s.value > 0);
  // Единственная видимая часть сама опустела: показываем всё, а не пустое кольцо
  const isOff = (s: DonutSlice) => off.includes(s.key) && rows.some((r) => !off.includes(r.key));
  const values = slices.map((s) => (isOff(s) ? 0 : s.value));
  const total = sum(values);
  const angles = useMemo(() => toAngles(values), [values.join()]);
  const percentText = (i: number) => formatPercent(values[i], total);

  // Отслеживаем видимость в области прокрутки: когда кольцо полностью ушло за экран, сбрасываем в ноль,
  // чтобы при повторной прокрутке или переключении вкладки проигралась точно та же плавная раскрутка
  const ringRef = useRef<SVGSVGElement>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ringRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (!entry.isIntersecting) {
          setInView(false);
        } else if (entry.intersectionRatio >= 0.25) {
          setInView(true);
        }
      },
      { threshold: [0, 0.25] }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const frame = useRing(angles, total, isVisible && inView);

  // Мышь и клавиатура подсвечивают, пока стоят на части; палец — до следующего нажатия
  const [hovered, setHovered] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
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

  const big = active ? num(active.value) : num(frame.total);
  const word = active ? active.label : unit(total);
  const small = active ? percentText(activeAt) : note;
  const summary = `${label}: ${num(total)} ${unit(total)}. ${slices
    .map((s, i) => (values[i] > 0 ? `${s.rowLabel ?? s.label} ${num(s.value)}, ${percentText(i)}` : ''))
    .filter(Boolean)
    .join('; ')}`;

  // Собираем геометрию секторов заранее для клипов и подписей
  let cursor = 0;
  const geom = slices.map((s, i) => {
    const start = cursor;
    const angle = frame.angles[i] ?? 0;
    cursor += angle;
    const d = slicePath(start, start + angle);
    return { s, i, start, end: start + angle, angle, d, clipId: `${uid}-s-${i}` };
  });

  return (
    <VStack className="@container">
      <VStack hAlign="center" gap={4} className="@sm:flex-row @sm:gap-6">
        <svg
          ref={ringRef}
          viewBox="0 0 200 200"
          role="img"
          aria-label={summary}
          onClick={() => {
            if (picked) {
              haptic('tick');
              setPicked(null);
            }
          }}
          className={`home-ring w-full max-w-[220px] select-none @sm:w-48 ${picked ? 'cursor-pointer' : ''}`}
        >
          <defs>
            {geom.map((g) =>
              g.d ? (
                <clipPath key={g.clipId} id={g.clipId}>
                  <path d={g.d} />
                </clipPath>
              ) : null
            )}
          </defs>
          {geom.map(({ s, i, start, end, angle, d, clipId }) => {
            if (!d) return null;
            const pct = percentText(i);
            const pos = pct ? labelCoords(start, end) : null;
            const isSelected = active?.key === s.key;
            const isAmbient = !active && angle > 0.08;
            const showSparks = Boolean(s.spark && isVisible && (isSelected || isAmbient));
            return (
              <g
                key={s.key}
                {...pointAt(s.key)}
                onPointerDown={(e) => {
                  byMouse.current = e.pointerType === 'mouse';
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (byMouse.current) return;
                  haptic('tick');
                  setPicked((k) => (k === s.key ? null : s.key));
                }}
                className={`origin-center cursor-pointer transition-[scale,opacity] duration-200 ease-out ${
                  active ? (isSelected ? 'scale-104' : 'opacity-40') : ''
                }`}
              >
                <path d={d} fill={s.color} />
                {showSparks && s.spark && (
                  <g clipPath={`url(#${clipId})`}>
                    <DonutSparks
                      from={start}
                      to={end}
                      name={s.spark}
                      mode={isSelected ? 'active' : 'ambient'}
                      phase={i}
                      className={s.light ? 'fill-ink text-ink' : 'fill-white text-white'}
                    />
                  </g>
                )}
                {pos && (
                  <text
                    x={pos.x}
                    y={pos.y}
                    fontSize={pos.size}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className={`pointer-events-none font-bold tabular-nums ${s.light ? 'fill-ink' : 'fill-white'}`}
                  >
                    {pct}
                  </text>
                )}
              </g>
            );
          })}
          <g textAnchor="middle" className="pointer-events-none">
            <text x={MID} y={small ? 94 : 100} fontSize={bigSize(big)} className="fill-ink font-bold tabular-nums">
              {big}
            </text>
            <text x={MID} y={small ? 111 : 117} fontSize="11.5" className="fill-ink font-medium">
              {word}
            </text>
            {small && (
              <text x={MID} y="125" fontSize="10.5" className="fill-muted tabular-nums">
                {small}
              </text>
            )}
          </g>
        </svg>

        <VStack as="ul" aria-label="Что входит в график" className="w-full min-w-0 divide-y divide-line @sm:flex-1">
          {rows.map((s) => {
            const on = !isOff(s);
            const at = slices.indexOf(s);
            const pct = on ? percentText(at) : '';
            const row = (
              <>
                <CheckDot slice={s} isOn={on} />
                <HStack gap={1.5} vAlign="center" className="min-w-0 flex-1">
                  <Text className="truncate text-[15px] font-medium text-ink">{s.rowLabel ?? s.label}</Text>
                  {pct && (
                    <Text hasTabularNumbers className="shrink-0 text-[14px] text-muted">
                      {pct}
                    </Text>
                  )}
                </HStack>
                <Text hasTabularNumbers className={`shrink-0 text-right text-[15px] font-semibold ${on ? 'text-ink' : 'text-muted'}`}>
                  {num(s.value)}
                </Text>
              </>
            );
            const rowClass = 'flex min-h-11 w-full items-center gap-3 px-1.5 text-left lg:min-h-10';
            return (
              <li key={s.key}>
                {rows.length === 1 ? (
                  <VStack className={`${rowClass} flex-row`}>{row}</VStack>
                ) : (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    aria-label={`${s.rowLabel ?? s.label}: ${num(s.value)}${pct ? `, ${pct}` : ''}`}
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
      <svg viewBox="0 0 200 200" aria-hidden="true" className={`home-ring w-full max-w-[220px] ${isLoading ? 'motion-safe:animate-pulse' : ''}`}>
        <circle cx={MID} cy={MID} r={(R_OUT + R_IN) / 2} strokeWidth={R_OUT - R_IN} fill="none" className="stroke-fill" />
      </svg>
      <Text justify="center" className="min-h-11 text-base text-muted">
        {text}
      </Text>
    </VStack>
  );
}

/** Цветная круглая галочка в стиле Telegram: выключили — остаётся только обводка того же цвета */
function CheckDot({ slice, isOn }: { slice: DonutSlice; isOn: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="size-[22px] shrink-0">
      <circle cx="12" cy="12" r="9.4" fill="none" stroke={slice.color} strokeWidth="1.9" />
      <g className={`origin-center transition-[scale,opacity] duration-200 ease-out ${isOn ? '' : 'scale-50 opacity-0'}`}>
        <circle cx="12" cy="12" r="10.2" fill={slice.color} />
        <path
          d="M7.5 12.3l3 3 6-6.3"
          fill="none"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={slice.light ? 'stroke-ink' : 'stroke-white'}
        />
      </g>
    </svg>
  );
}
