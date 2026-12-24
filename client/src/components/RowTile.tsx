import type { ReactNode } from 'react';
import { colorVars } from '@astryxdesign/core/theme/tokens.stylex';

export type RowTileName = 'company' | 'receipt' | 'devices' | 'names';

// Цвет строки постоянный: по нему её находят взглядом. Бирюзовый, оранжевый и красный не берём: они значат статус
const BLUE = colorVars['--color-icon-blue'];
const PURPLE = colorVars['--color-icon-purple'];
const GRAY = colorVars['--color-icon-gray'];
const SKY = colorVars['--color-icon-cyan'];

/** Белое — сам предмет, прорези в нём — цвета плитки */
const ART: Record<RowTileName, { color: string; art: ReactNode }> = {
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
  // ТСД со штрихкодом на экране
  devices: {
    color: GRAY,
    art: (
      <>
        <rect x="9" y="5" width="12" height="20" rx="2.8" />
        <rect x="11" y="8" width="8" height="10.4" rx="1" fill={GRAY} />
        <path d="M12.9 10.6v5.2M15 10.6v5.2M17.1 10.6v5.2" stroke="currentColor" strokeWidth="1.1" />
        <path d="M13.6 21.6h2.8" stroke={GRAY} strokeWidth="1.6" strokeLinecap="round" />
      </>
    )
  },
  // штрихкод
  names: {
    color: SKY,
    art: (
      <path d="M7 8.6h2.2v12.8H7zM10.6 8.6h1.2v12.8h-1.2zM13.3 8.6h2.6v12.8h-2.6zM17.4 8.6h1.2v12.8h-1.2zM20 8.6h3v12.8h-3z" />
    )
  }
};

/** Значок строки в «Кабинете»: белый предмет на цветной плитке, как в настройках Telegram */
export function RowTile({ name }: { name: RowTileName }) {
  const { color, art } = ART[name];
  return (
    <svg viewBox="0 0 30 30" fill="currentColor" aria-hidden="true" focusable="false" className="row-tile size-7.5 text-white">
      <rect width="30" height="30" rx="8" fill={color} />
      {art}
    </svg>
  );
}
