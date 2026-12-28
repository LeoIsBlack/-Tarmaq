import { useEffect, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { Role } from '../types';

/**
 * Выбранный раздел: залитый силуэт в едином размере 24×24 только через currentColor и прозрачные
 * прорези (fillRule="evenodd"), без жёстко зашитого тёмного фона — поэтому значок одинаково чисто
 * смотрится и на светлой подложке нижнего меню, и во время живого свайпа, и в боковой панели ПК.
 */
const FILLED: Record<Role, ReactNode> = {
  chats: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2.5c-5.52 0-9.5 3.68-9.5 8.4 0 2.45 1.12 4.58 3 6.08L4.2 21.3a.7.7 0 0 0 .93.86l4.45-1.78c.78.15 1.59.22 2.42.22 5.52 0 9.5-3.68 9.5-8.4S17.52 2.5 12 2.5Zm-4.2 6.6a.9.9 0 0 0 0 1.8h8.4a.9.9 0 1 0 0-1.8H7.8Zm0 3.6a.9.9 0 0 0 0 1.8h5.4a.9.9 0 1 0 0-1.8H7.8Z"
    />
  ),
  home: (
    <path
      d="M10.52 2.94a2.3 2.3 0 0 1 2.96 0l6.7 5.65A2.3 2.3 0 0 1 21 10.35V19.2a2.3 2.3 0 0 1-2.3 2.3h-4.1v-5.7a1.8 1.8 0 0 0-1.8-1.8h-1.6a1.8 1.8 0 0 0-1.8 1.8v5.7H5.3A2.3 2.3 0 0 1 3 19.2v-8.85a2.3 2.3 0 0 1 .82-1.76l6.7-5.65Z"
    />
  ),
  invoice: (
    <>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M6.2 2h7.6v4.6a2.2 2.2 0 0 0 2.2 2.2H20v11a2.2 2.2 0 0 1-2.2 2.2H6.2A2.2 2.2 0 0 1 4 19.8V4.2A2.2 2.2 0 0 1 6.2 2Zm4.9 9.3a.9.9 0 0 1 1.8 0v2.1H15a.9.9 0 1 1 0 1.8h-2.1v2.1a.9.9 0 1 1-1.8 0v-2.1H9a.9.9 0 1 1 0-1.8h2.1v-2.1Z"
      />
      <path d="M15.4 2.2 19.8 6.6H16a.6.6 0 0 1-.6-.6V2.2Z" className="mv-pop" />
    </>
  ),
  products: (
    <>
      <path d="M12 2.2 20.4 6.9 12 11.6 3.6 6.9 12 2.2Z" className="mv-lift" />
      <path d="M2.8 8.3 11.2 13v8.8L4.1 17.8A2.2 2.2 0 0 1 2.8 15.9V8.3Z" />
      <path d="M21.2 8.3v7.6a2.2 2.2 0 0 1-1.3 1.9L12.8 21.8V13l8.4-4.7Z" />
    </>
  ),
  office: (
    <>
      <rect x="8.5" y="1.8" width="7" height="3.4" rx="1.5" className="mv-pop" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M6.4 4h1.1v.6a2.5 2.5 0 0 0 2.5 2.5h4a2.5 2.5 0 0 0 2.5-2.5V4h1.1A2.4 2.4 0 0 1 20 6.4v13.2a2.4 2.4 0 0 1-2.4 2.4H6.4A2.4 2.4 0 0 1 4 19.6V6.4A2.4 2.4 0 0 1 6.4 4Zm1.8 6.8a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm3.1.1a.9.9 0 0 0 0 1.8h4.8a.9.9 0 0 0 0-1.8h-4.8Zm-3.1 4.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm3.1.1a.9.9 0 0 0 0 1.8h4.8a.9.9 0 0 0 0-1.8h-4.8Z"
      />
    </>
  ),
  warehouse: (
    <>
      <path d="M12 2.2 20.4 6.9 12 11.6 3.6 6.9 12 2.2Z" />
      <path d="M2.8 8.3 11.2 13v8.8L4.1 17.8A2.2 2.2 0 0 1 2.8 15.9V8.3Z" />
      <path d="M21.2 8.3v3.8l-8.4 4.7V13l8.4-4.7Z" />
      <path
        d="M14.2 17.8l2.5 2.5 4.8-5.1"
        pathLength={1}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="mv-draw"
      />
    </>
  ),
  receiving: (
    <g className="mv-drive">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M3.2 5h10.6A2.2 2.2 0 0 1 16 7.2V8h2.1a2.2 2.2 0 0 1 1.76.88l2.2 2.93a2.2 2.2 0 0 1 .44 1.32v3.37a1.5 1.5 0 0 1-1.5 1.5h-.65a3.7 3.7 0 0 0-7.1 0H10.4a3.7 3.7 0 0 0-7.1 0H3a1.5 1.5 0 0 1-1.5-1.5V7.2A2.2 2.2 0 0 1 3.2 5Zm13.3 4.8v2.7h3.7l-1.6-2.15a.8.8 0 0 0-.64-.32H16.5Z"
      />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M6.85 15.2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm0 1.5a1 1 0 1 1 0 2 1 1 0 0 1 0-2ZM16.8 15.2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm0 1.5a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z"
      />
    </g>
  ),
  labels: (
    <g className="mv-swing mv-at-hole">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M4.5 2.5h6.6a2.5 2.5 0 0 1 1.77.73l8.15 8.15a2.6 2.6 0 0 1 0 3.68l-5.96 5.96a2.6 2.6 0 0 1-3.68 0l-8.15-8.15A2.5 2.5 0 0 1 2.5 11.1V4.5a2 2 0 0 1 2-2Zm3 3.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z"
      />
    </g>
  ),
  stocktake: (
    <>
      <rect x="8.5" y="1.8" width="7" height="3.4" rx="1.5" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M6.4 4h1.1v.6a2.5 2.5 0 0 0 2.5 2.5h4a2.5 2.5 0 0 0 2.5-2.5V4h1.1A2.4 2.4 0 0 1 20 6.4v13.2a2.4 2.4 0 0 1-2.4 2.4H6.4A2.4 2.4 0 0 1 4 19.6V6.4A2.4 2.4 0 0 1 6.4 4Zm.4 5.2a1.2 1.2 0 0 0-1.2 1.2v8a1.2 1.2 0 0 0 1.2 1.2h10.4a1.2 1.2 0 0 0 1.2-1.2v-8a1.2 1.2 0 0 0-1.2-1.2H6.8Z"
      />
      <path
        d="M8.8 14.5l2.3 2.3 4.3-4.6"
        pathLength={1}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="mv-draw"
      />
    </>
  ),
  owner: (
    <>
      <rect x="3" y="12.5" width="4.8" height="8.5" rx="1.6" className="mv-grow" />
      <rect x="9.6" y="3" width="4.8" height="18" rx="1.6" className="mv-grow mv-2" />
      <rect x="16.2" y="8" width="4.8" height="13" rx="1.6" className="mv-grow mv-3" />
    </>
  ),
  cabinet: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      className="mv-turn"
      d="M10.32 2.4a1.75 1.75 0 0 1 3.36 0l.4 1.38a7.4 7.4 0 0 1 1.75.73l1.25-.7a1.75 1.75 0 0 1 2.38 2.38l-.7 1.25c.31.55.56 1.14.73 1.75l1.38.4a1.75 1.75 0 0 1 0 3.36l-1.38.4a7.4 7.4 0 0 1-.73 1.75l.7 1.25a1.75 1.75 0 0 1-2.38 2.38l-1.25-.7a7.4 7.4 0 0 1-1.75.73l-.4 1.38a1.75 1.75 0 0 1-3.36 0l-.4-1.38a7.4 7.4 0 0 1-1.75-.73l-1.25.7a1.75 1.75 0 0 1-2.38-2.38l.7-1.25a7.4 7.4 0 0 1-.73-1.75l-1.38-.4a1.75 1.75 0 0 1 0-3.36l1.38-.4c.17-.61.42-1.2.73-1.75l-.7-1.25a1.75 1.75 0 0 1 2.38-2.38l1.25.7c.55-.31 1.14-.56 1.75-.73l.4-1.38ZM12 8.75a3.25 3.25 0 1 0 0 6.5 3.25 3.25 0 0 0 0-6.5Z"
    />
  )
};

/**
 * Значок раздела в меню, как в Telegram: пока раздел закрыт — чистый контур, выбрали — предмет
 * заливается, пружинит (tab-icon-pop) и один раз проигрывает деталь.
 */
export function NavIcon({
  section,
  outline: Outline,
  isActive,
  className
}: {
  section: Role;
  outline: LucideIcon;
  isActive: boolean;
  className: string;
}) {
  const [wasActive, setWasActive] = useState(isActive);
  const [isLive, setIsLive] = useState(false);
  if (wasActive !== isActive) {
    setWasActive(isActive);
    setIsLive(isActive);
  }
  useEffect(() => {
    if (!isLive) return;
    const t = window.setTimeout(() => setIsLive(false), 750);
    return () => window.clearTimeout(t);
  }, [isLive]);

  if (!isActive) return <Outline className={className} strokeWidth={1.85} />;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={`nav-icon-svg overflow-visible ${isLive ? 'is-live' : ''} ${className}`}
    >
      {FILLED[section]}
    </svg>
  );
}
