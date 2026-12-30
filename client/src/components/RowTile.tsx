import type { ReactNode } from 'react';
import { dataVars } from '@astryxdesign/core/theme/dataTokens.stylex';
import { colorVars } from '@astryxdesign/core/theme/tokens.stylex';

export type RowTileName =
  | 'profile'
  | 'company'
  | 'staff'
  | 'devices'
  | 'receipt'
  | 'names'
  | 'chat'
  | 'password'
  | 'app'
  | 'help'
  | 'features'
  | 'beta';

// Цвета плиток в стиле настроек Telegram — строго через токены темы
const RED = dataVars['--color-data-categorical-red'];
const BLUE = colorVars['--color-icon-blue'];
const GREEN = dataVars['--color-data-categorical-green'];
const ORANGE = dataVars['--color-data-categorical-orange'];
const PURPLE = colorVars['--color-icon-purple'];
const CYAN = colorVars['--color-icon-cyan'];
const GRAY = colorVars['--color-icon-gray'];
const TEAL = dataVars['--color-data-categorical-teal'];

/** Белое — сам предмет, прорези в нём — цвета плитки */
const ART: Record<RowTileName, { color: string; art: ReactNode }> = {
  // силуэт профиля
  profile: {
    color: RED,
    art: (
      <>
        <circle cx="15" cy="11.2" r="3.8" />
        <path d="M8.4 22.6a6.6 6.6 0 0 1 13.2 0v.9H8.4z" />
      </>
    )
  },
  // здание фирмы
  company: {
    color: BLUE,
    art: (
      <>
        <path d="M8 23.5V8.6A2.1 2.1 0 0 1 10.1 6.5h5.8A2.1 2.1 0 0 1 18 8.6v14.9z" />
        <path d="M19.4 12.6h1.5a2.1 2.1 0 0 1 2.1 2.1v8.8h-3.6z" />
        <path d="M11 10.6h4M11 14.2h4M11 17.8h4" stroke={BLUE} strokeWidth="1.7" strokeLinecap="round" />
      </>
    )
  },
  // команда / сотрудники
  staff: {
    color: GREEN,
    art: (
      <>
        <circle cx="12.2" cy="11.3" r="3.1" />
        <path d="M6.8 21.8a5.4 5.4 0 0 1 10.8 0v.7H6.8z" />
        <circle cx="19.6" cy="12.4" r="2.3" />
        <path d="M18.6 17.1a4.2 4.2 0 0 1 4.6 4.1v1.3h-4.1z" />
      </>
    )
  },
  // ТСД / телефон со штрихкодом на экране
  devices: {
    color: ORANGE,
    art: (
      <>
        <rect x="9" y="5" width="12" height="20" rx="2.8" />
        <rect x="11" y="8" width="8" height="10.4" rx="1" fill={ORANGE} />
        <path d="M12.9 10.6v5.2M15 10.6v5.2M17.1 10.6v5.2" stroke="currentColor" strokeWidth="1.2" />
        <path d="M13.6 21.6h2.8" stroke={ORANGE} strokeWidth="1.6" strokeLinecap="round" />
      </>
    )
  },
  // чек с оторванным краем
  receipt: {
    color: PURPLE,
    art: (
      <>
        <path d="M8.5 8.4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v15.4l-2.2-1.5-2.15 1.5L15 22.3l-2.15 1.5-2.15-1.5-2.2 1.5z" />
        <path d="M11.8 10.8h6.4M11.8 14.3h6.4M11.8 17.8h3.4" stroke={PURPLE} strokeWidth="1.7" strokeLinecap="round" />
      </>
    )
  },
  // штрихкод
  names: {
    color: CYAN,
    art: (
      <path d="M7 8.6h2.2v12.8H7zM10.6 8.6h1.2v12.8h-1.2zM13.3 8.6h2.6v12.8h-2.6zM17.4 8.6h1.2v12.8h-1.2zM20 8.6h3v12.8h-3z" />
    )
  },
  // профиль компании в чатах
  chat: {
    color: BLUE,
    art: (
      <path d="M15 6.8c-4.7 0-8.4 3.1-8.4 7 0 2 .9 3.8 2.5 5l-1 3.7 3.7-1.5c1 .2 2.1.3 3.2.3 4.7 0 8.4-3.1 8.4-7s-3.7-7.5-8.4-7.5Z" />
    )
  },
  // замок / сменить пароль
  password: {
    color: GRAY,
    art: (
      <>
        <path d="M11 13.2v-2.4a4 4 0 0 1 8 0v2.4" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
        <rect x="8.2" y="13" width="13.6" height="9.8" rx="2.6" />
        <circle cx="15" cy="17.8" r="1.4" fill={GRAY} />
      </>
    )
  },
  help: {
    color: BLUE,
    art: (
      <>
        <circle cx="15" cy="15" r="9" />
        <path d="M12 12a3 3 0 1 1 4.5 2.6Q15 15.4 15 17" fill="none" stroke={BLUE} strokeWidth="2" strokeLinecap="round" />
        <circle cx="15" cy="20" r="1.2" fill={BLUE} />
      </>
    )
  },
  features: {
    color: PURPLE,
    art: <path d="M13 6Q14 15 22 16Q14 17 13 25Q12 17 5 16Q12 15 13 6ZM21 5Q21.5 9 25 9.5Q21.5 10 21 14Q20.5 10 17 9.5Q20.5 9 21 5Z" />
  },
  beta: {
    color: ORANGE,
    art: (
      <>
        <path d="M11 6h8v2h-1v5l5 8a2 2 0 0 1-1.7 3H8.7A2 2 0 0 1 7 21l5-8V8h-1Z" />
        <path d="M14 8h2v5.5l2 3.5h-6l2-3.5Z" fill={ORANGE} />
      </>
    )
  },
  // настройки нативного приложения
  app: {
    color: TEAL,
    art: (
      <>
        <rect x="8" y="8" width="14" height="14" rx="4" />
        <path d="M11.6 12.6h6.8M11.6 17.4h6.8" stroke={TEAL} strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="13.5" cy="12.6" r="1.3" />
        <circle cx="16.8" cy="17.4" r="1.3" />
      </>
    )
  }
};

/** Значок строки в «Настройках»: белый предмет на цветной плитке, как в Telegram */
export function RowTile({ name }: { name: RowTileName }) {
  const { color, art } = ART[name];
  return (
    <svg viewBox="0 0 30 30" fill="currentColor" aria-hidden="true" focusable="false" className="row-tile size-7.5 shrink-0 text-white">
      <rect width="30" height="30" rx="8" fill={color} />
      {art}
    </svg>
  );
}
