import { COLORS } from '../lib/colors';

/**
 * Знак Tarmaq «Склад»: синяя буква T и две коробки на полке (client/public/brand/README.md).
 * Контуры — те же, что в tarmaq-symbol.svg и в иконке приложения для Android, менять только вместе.
 */
const T_PATH = 'M64 28 H192 A36 36 0 0 1 228 64 V88 H154 V228 H102 V88 H28 V64 A36 36 0 0 1 64 28 Z';
const BOXES_PATH = 'M28 156 H86 V228 H52 A24 24 0 0 1 28 204 Z M228 156 H170 V228 H204 A24 24 0 0 0 228 204 Z';

type Variant = 'dark' | 'light';

/** На светлом фоне коробки графитовые, на тёмно-синем — белые. Буква T всегда синяя */
const boxesColor = (variant: Variant) => (variant === 'dark' ? COLORS.white : 'var(--color-ink)');

function SymbolPaths({ variant }: { variant: Variant }) {
  return (
    <>
      <path fill={COLORS.accent} d={T_PATH} />
      <path fill={boxesColor(variant)} d={BOXES_PATH} />
    </>
  );
}

/** Надпись Tarmaq из линий (tarmaq-wordmark.svg): по правилам бренда её не набирают шрифтом */
function WordmarkPaths({ color }: { color: string }) {
  return (
    <g fill="none" stroke={color} strokeWidth="36" strokeLinecap="butt">
      <path d="M0 30 H124 M62 48 V200" />
      <circle cx="194" cy="130" r="53.5" />
      <path d="M247.5 60 V200" />
      <path d="M290 200 V130 A52 52 0 0 1 342 78 H360" />
      <path d="M384 200 V120 A43 43 0 0 1 470 120 V200 M470 120 A43 43 0 0 1 556 120 V200" />
      <circle cx="646" cy="130" r="53.5" />
      <path d="M699.5 60 V200" />
      <circle cx="788" cy="130" r="53.5" />
      <path d="M841.5 60 V248" />
    </g>
  );
}

/** Только знак. variant="dark" — для тёмно-синего меню, variant="light" — для светлого фона */
export function TarmaqMark({ variant = 'dark', size = 32 }: { variant?: Variant; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <SymbolPaths variant={variant} />
    </svg>
  );
}

interface TarmaqLogoProps {
  variant?: Variant;
  /** Только знак, без надписи: узкая шапка, узкий чек */
  compact?: boolean;
  /** Высота логотипа в пикселях; ширина — по пропорциям (знак и надпись ≈ 4,3 : 1) */
  height?: number;
}

/** Логотип целиком: знак и надпись, как в tarmaq-logo.svg и tarmaq-logo-on-dark.svg */
export function TarmaqLogo({ variant = 'dark', compact = false, height = 34 }: TarmaqLogoProps) {
  if (compact) {
    return (
      <span role="img" aria-label="Tarmaq" className="inline-flex shrink-0 select-none">
        <TarmaqMark variant={variant} size={Math.round(height * 0.85)} />
      </span>
    );
  }
  return (
    <svg
      role="img"
      aria-label="Tarmaq"
      height={height}
      width={Math.round((height * 1112) / 256)}
      viewBox="-8 0 1112 256"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0 select-none"
    >
      <g transform="translate(-26.32 -14.32) scale(0.94)">
        <SymbolPaths variant={variant} />
      </g>
      <g transform="translate(236 0)">
        <WordmarkPaths color={variant === 'dark' ? COLORS.white : 'var(--color-ink)'} />
      </g>
    </svg>
  );
}
