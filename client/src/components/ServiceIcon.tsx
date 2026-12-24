import type { ReactNode } from 'react';
import { COLORS } from '../lib/colors';
import { ExcelIcon } from './ExcelIcon';

/** Цветные значки разделов и сервисов главного экрана: предметы со склада и из кассы, в цветах знака Tarmaq */
export type ServiceIconName =
  | 'chats'
  | 'sale'
  | 'orders'
  | 'warehouse'
  | 'receiving'
  | 'products'
  | 'labels'
  | 'stocktake'
  | 'reports'
  | 'cabinet'
  | 'price'
  | 'debts'
  | 'newReceipt'
  | 'low'
  | 'suppliers'
  | 'today'
  | 'staff'
  | 'excel';

const BLUE = COLORS.accent;
const SKY = '#9DBDF8';
const NAVY = '#0F1E36';
const WHITE = COLORS.white;
const LINE = '#C5CBD4';
// Картон: те же коробки, что лежат на полках
const BOX = '#E2A85C';
const BOX_DARK = '#C4853A';
const BOX_INSIDE = '#7A5222';
const RED = COLORS.danger;

/** Закрытая коробка с лентой: x, y — левый верхний угол */
const box = (x: number, y: number, w: number, h: number, motion?: string) => (
  <g className={motion}>
    <rect x={x} y={y} width={w} height={h} rx="1.6" fill={BOX} />
    <rect x={x + w / 2 - w * 0.11} y={y} width={w * 0.22} height={h * 0.45} fill={BOX_DARK} />
  </g>
);

/** Классы mv-… — подвижные части рисунка. Сами движения и их включение — в index.css, «Живые значки» */
const ART: Record<Exclude<ServiceIconName, 'excel'>, ReactNode> = {
  chats: (
    <>
      <path fill={NAVY} d="M21 34Q22 41 36 40L44 44L42 35Q49 19 34 17Z" />
      <path fill={BLUE} d="M20 4C-1 4-2 22 7 29L4 37L15 33C45 38 46 4 20 4Z" />
      <path className="mv-write" stroke={WHITE} strokeWidth="3" strokeLinecap="round" d="M12 16H29M12 22H23" />
    </>
  ),
  // чек с итогом
  sale: (
    <>
      <path d="M10 6a3 3 0 0 1 3-3h22a3 3 0 0 1 3 3v38l-4.7-3.2L28.7 44 24 40.8 19.3 44l-4.6-3.2L10 44z" fill={BLUE} />
      <g stroke={WHITE} strokeWidth="3" strokeLinecap="round">
        <path d="M16.5 12.5h15" className="mv-write" />
        <path d="M16.5 19h15" className="mv-write mv-2" />
        <path d="M16.5 25.5h8" className="mv-write mv-3" />
      </g>
      <g className="mv-pop mv-3">
        <circle cx="35" cy="33" r="9" fill={NAVY} />
        <path d="M35 28.8v8.4M30.8 33h8.4" stroke={WHITE} strokeWidth="2.8" strokeLinecap="round" />
      </g>
    </>
  ),
  // планшет с отмеченными строками
  orders: (
    <>
      <rect x="8" y="6" width="32" height="38" rx="5" fill={NAVY} />
      <rect x="12" y="11" width="24" height="29" rx="2" fill={WHITE} />
      <rect x="16" y="3" width="16" height="9" rx="3" fill={BLUE} />
      <g fill="none" stroke={BLUE} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15.5 20l2.2 2.2 4-4.2" pathLength={1} className="mv-draw" />
        <path d="M15.5 30l2.2 2.2 4-4.2" pathLength={1} className="mv-draw mv-3" />
      </g>
      <g stroke={LINE} strokeWidth="2.8" strokeLinecap="round">
        <path d="M26 20.5h6.5" className="mv-write mv-2" />
        <path d="M26 30.5h6.5" className="mv-write mv-4" />
      </g>
    </>
  ),
  // стеллаж с коробками
  warehouse: (
    <>
      {box(10, 9, 12, 10, 'mv-drop mv-3')}
      <rect x="25" y="7" width="13" height="12" rx="1.6" fill={BLUE} className="mv-drop mv-4" />
      <rect x="10" y="25.5" width="13" height="12" rx="1.6" fill={SKY} className="mv-drop" />
      {box(26, 27.5, 12, 10, 'mv-drop mv-2')}
      <path d="M6 5v39M42 5v39" stroke={NAVY} strokeWidth="3.6" strokeLinecap="round" />
      <path d="M6 21h36M6 39.4h36" stroke={NAVY} strokeWidth="3.6" />
    </>
  ),
  // грузовик
  receiving: (
    <g className="mv-drive">
      <rect x="2" y="10" width="27" height="24" rx="3" fill={BLUE} />
      <path d="M31 17h7.2a3 3 0 0 1 2.5 1.3l4.8 7.2a3 3 0 0 1 .5 1.7V31a3 3 0 0 1-3 3H31z" fill={NAVY} />
      <path d="M34.5 20.5h3.2l3.3 5.2h-6.5z" fill={SKY} />
      <circle cx="12" cy="35.5" r="5.4" fill={NAVY} />
      <circle cx="12" cy="35.5" r="2" fill={WHITE} />
      <circle cx="36.5" cy="35.5" r="5.4" fill={NAVY} stroke={WHITE} strokeWidth="1.4" />
      <circle cx="36.5" cy="35.5" r="2" fill={WHITE} />
    </g>
  ),
  // коробка с торца и сверху; под крышкой тёмное нутро, его видно, только когда крышка приподнята
  products: (
    <>
      <path d="M24 4l18 8.6v21.8L24 43.6 6 34.4V12.6z" fill={BOX} />
      <path d="M24 21.4l18-8.8v21.8l-18 9.2z" fill={BOX_DARK} />
      <path d="M24 5.6l14.7 7L24 19.8 9.3 12.6z" fill={BOX_INSIDE} />
      <path d="M32.6 17.3v8.2l-5 2.5v-8.3z" fill={BLUE} />
      <g className="mv-lift">
        <path d="M24 4l18 8.6-18 8.8L6 12.6z" fill="#F2C688" />
        <path d="M14.4 8.6l18.2 8.7-5 2.4L9.6 10.9z" fill={BLUE} />
      </g>
    </>
  ),
  // этикетка со штрихкодом из принтера
  labels: (
    <>
      <rect x="5" y="4" width="38" height="17" rx="4.5" fill={NAVY} />
      <circle cx="36" cy="10.5" r="2" fill={SKY} />
      {/* Вложенный svg обрезает этикетку по щели принтера: из неё она и выезжает */}
      <svg x="0" y="15" width="48" height="30">
        <g className="mv-feed">
          <rect x="10.5" y="0" width="27" height="29" rx="2.4" fill={BLUE} />
          <rect x="13.5" y="4" width="21" height="22" rx="1.4" fill={WHITE} />
          <path d="M17 8.5v9M20.6 8.5v9M23.4 8.5v9M27.4 8.5v9M31 8.5v9" stroke={NAVY} strokeWidth="1.9" />
          <path d="M17 22h14" stroke={LINE} strokeWidth="2.2" strokeLinecap="round" />
        </g>
      </svg>
    </>
  ),
  // коробка под лупой
  stocktake: (
    <>
      <g className="mv-seek">
        <path d="M32.5 32.5L42 42" stroke={NAVY} strokeWidth="7" strokeLinecap="round" />
        <circle cx="20" cy="20" r="15" fill={WHITE} stroke={BLUE} strokeWidth="4" />
      </g>
      {box(12.5, 14, 15, 12.5)}
    </>
  ),
  // столбики
  reports: (
    <>
      <rect x="5" y="25" width="10" height="18" rx="2.6" fill={SKY} className="mv-grow" />
      <rect x="19" y="15" width="10" height="28" rx="2.6" fill={BLUE} className="mv-grow mv-2" />
      <rect x="33" y="5" width="10" height="38" rx="2.6" fill={NAVY} className="mv-grow mv-3" />
    </>
  ),
  // пропуск сотрудника
  cabinet: (
    <g className="mv-swing">
      <rect x="4" y="11" width="40" height="32" rx="5" fill={NAVY} />
      <rect x="17.5" y="5" width="13" height="10" rx="3" fill={BLUE} />
      <circle cx="16.5" cy="24" r="4.6" fill={SKY} />
      <path d="M8.5 37a8 8 0 0 1 16 0z" fill={SKY} />
      <path d="M30 23h8M30 29.5h8M30 36h5" stroke={WHITE} strokeWidth="2.8" strokeLinecap="round" />
    </g>
  ),
  // штрихкод в рамке сканера
  price: (
    <>
      <path d="M5 14V8a3 3 0 0 1 3-3h6M34 5h6a3 3 0 0 1 3 3v6M43 34v6a3 3 0 0 1-3 3h-6M14 43H8a3 3 0 0 1-3-3v-6" fill="none" stroke={BLUE} strokeWidth="3.8" strokeLinecap="round" />
      <path d="M13 13v22M18.5 13v22M23 13v22M29.5 13v22M35 13v22" stroke={NAVY} strokeWidth="2.9" />
      <path d="M7 24h34" stroke={RED} strokeWidth="2.6" strokeLinecap="round" className="mv-scan" />
    </>
  ),
  // долговая книга — та же, что у оплаты «в долг»
  debts: (
    <>
      <rect x="8" y="4" width="32" height="40" rx="4" fill="#B25000" />
      <path d="M8 8a4 4 0 0 1 4-4h3v40h-3a4 4 0 0 1-4-4z" fill="#7A3700" />
      <rect x="20" y="11" width="15" height="12" rx="2" fill="#FFE7CC" />
      <g stroke="#7A3700" strokeWidth="2.1" strokeLinecap="round">
        <path d="M23.5 15.2h8" className="mv-write" />
        <path d="M23.5 19h5" className="mv-write mv-2" />
      </g>
      <path d="M30 28v12l3-2.4L36 40V28z" fill={RED} className="mv-drop mv-2" />
    </>
  ),
  // коробка и плюс
  newReceipt: (
    <>
      <rect x="4" y="13" width="34" height="29" rx="3" fill={BOX} />
      <path d="M4 16a3 3 0 0 1 3-3h28a3 3 0 0 1 3 3v5H4z" fill={BOX_DARK} />
      <rect x="17" y="13" width="8" height="14" fill="#F2C688" />
      <g className="mv-pop">
        <circle cx="36" cy="14" r="10" fill={BLUE} />
        <path d="M36 9.2v9.6M31.2 14h9.6" stroke={WHITE} strokeWidth="3" strokeLinecap="round" />
      </g>
    </>
  ),
  // на полке осталась одна коробка
  low: (
    <>
      <path d="M6 5v39M42 5v39" stroke={NAVY} strokeWidth="3.6" strokeLinecap="round" />
      <path d="M6 38.5h36" stroke={NAVY} strokeWidth="3.6" />
      {box(10.5, 24, 14, 12.5)}
      <rect x="27.5" y="25" width="10" height="11" rx="1.6" fill="none" stroke={LINE} strokeWidth="2" strokeDasharray="3 2.6" />
      <g className="mv-swing">
        <circle cx="24" cy="11" r="8" fill={COLORS.warning} />
        <path d="M24 7v4.6" stroke={WHITE} strokeWidth="2.8" strokeLinecap="round" />
        <circle cx="24" cy="15.4" r="1.5" fill={WHITE} />
      </g>
    </>
  ),
  // оптовый склад поставщика
  suppliers: (
    <>
      <path d="M4 19.5a3 3 0 0 1 1.7-2.7l17-8.2a3 3 0 0 1 2.6 0l17 8.2a3 3 0 0 1 1.7 2.7V43H4z" fill={NAVY} />
      <rect x="11" y="22" width="26" height="21" fill={SKY} />
      <path d="M11 26.5h26M11 31h26" stroke={BLUE} strokeWidth="1.8" />
      {box(13.5, 33, 10, 10, 'mv-drop')}
      {box(25, 33, 10, 10, 'mv-drop mv-2')}
    </>
  ),
  // календарь с сегодняшними столбиками
  today: (
    <>
      <rect x="5" y="8" width="38" height="36" rx="5" fill={BLUE} />
      <path d="M8 19h32v18a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4z" fill={WHITE} />
      <path d="M15 4v8M33 4v8" stroke={NAVY} strokeWidth="3.8" strokeLinecap="round" />
      <g stroke={NAVY} strokeWidth="4.4" strokeLinecap="round">
        <path d="M16 36v-5" className="mv-grow" />
        <path d="M24 36V24" className="mv-grow mv-2" />
        <path d="M32 36v-8.5" className="mv-grow mv-3" />
      </g>
    </>
  ),
  // двое сотрудников
  staff: (
    <>
      <g fill={SKY} className="mv-lift mv-low mv-2">
        <circle cx="32.5" cy="15" r="6.6" />
        <path d="M22 41a11 11 0 0 1 22 0z" />
      </g>
      <g className="mv-lift mv-low">
        <circle cx="18" cy="14.5" r="8" fill={NAVY} />
        <path d="M4 42a14 14 0 0 1 28 0z" fill={BLUE} />
      </g>
    </>
  )
};

/** isLive — предмет один раз делает своё дело: грузовик подъезжает, этикетка печатается, столбики растут */
export function ServiceIcon({ name, isLive = false, className = 'h-9 w-9' }: { name: ServiceIconName; isLive?: boolean; className?: string }) {
  const classes = `overflow-visible ${isLive ? 'is-live' : ''} ${className}`;
  if (name === 'excel') return <ExcelIcon className={classes} />;
  return (
    <svg viewBox="0 0 48 48" className={classes} aria-hidden="true" focusable="false">
      {ART[name]}
    </svg>
  );
}
