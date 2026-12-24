import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ToastMessage } from '../types';
import { prefersReducedMotion } from './ui';

const ART: Record<ToastMessage['type'], ReactNode> = {
  success: (
    <>
      <circle cx="12" cy="12" r="10" className="mv-pop fill-success" />
      <path
        d="M7.5 12.4l3.1 3.1 6-6.6"
        pathLength={1}
        fill="none"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="mv-draw mv-3 stroke-white"
      />
    </>
  ),
  error: (
    <g className="mv-swing">
      <circle cx="12" cy="12" r="10" className="fill-danger" />
      <path d="M12 6.8v6" strokeWidth="2.4" strokeLinecap="round" className="stroke-white" />
      <circle cx="12" cy="16.7" r="1.4" className="fill-white" />
    </g>
  ),
  warning: (
    <g className="mv-swing">
      <path d="M9.6 3.4a2.8 2.8 0 0 1 4.8 0l7.4 12.8a2.8 2.8 0 0 1-2.4 4.2H4.6a2.8 2.8 0 0 1-2.4-4.2z" className="fill-warning" />
      <path d="M12 8v5.2" strokeWidth="2.3" strokeLinecap="round" className="stroke-white" />
      <circle cx="12" cy="16.8" r="1.35" className="fill-white" />
    </g>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="10" className="mv-pop fill-accent" />
      <path d="M12 11.2v5.6" strokeWidth="2.4" strokeLinecap="round" className="mv-grow mv-2 stroke-white" />
      <circle cx="12" cy="7.3" r="1.45" className="mv-drop mv-3 fill-white" />
    </>
  )
};

/**
 * Значок уведомления рисуется на глазах, как в Telegram: галочка ставится, ошибка качается.
 * Если действие можно отменить, вместо значка идёт обратный отсчёт: видно, сколько осталось до исчезновения.
 */
export function ToastIcon({ type, undoMs }: { type: ToastMessage['type']; undoMs?: number }) {
  if (undoMs) return <Countdown ms={undoMs} />;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="is-live size-6 shrink-0 overflow-visible">
      {ART[type]}
    </svg>
  );
}

const RING = 10.4;
const RING_LENGTH = 2 * Math.PI * RING;

function Countdown({ ms }: { ms: number }) {
  const ring = useRef<SVGCircleElement>(null);
  const [left, setLeft] = useState(Math.round(ms / 1000));
  useEffect(() => {
    const t = window.setInterval(() => setLeft((n) => Math.max(1, n - 1)), 1000);
    if (!prefersReducedMotion()) ring.current?.animate({ strokeDashoffset: [0, -RING_LENGTH] }, { duration: ms, fill: 'forwards' });
    return () => window.clearInterval(t);
  }, [ms]);
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="is-live size-6 shrink-0 overflow-visible">
      <g fill="none" strokeWidth="2.2">
        <circle cx="12" cy="12" r={RING} className="stroke-accent-soft-2" />
        <circle ref={ring} cx="12" cy="12" r={RING} strokeDasharray={RING_LENGTH} transform="rotate(-90 12 12)" className="stroke-accent" />
      </g>
      <text key={left} x="12" y="16.3" textAnchor="middle" fontSize="12.5" className="mv-drop fill-ink font-bold">
        {left}
      </text>
    </svg>
  );
}
