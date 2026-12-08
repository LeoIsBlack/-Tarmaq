import { COLORS } from '../lib/colors';

interface TarmaqLogoProps {
  variant?: 'dark' | 'light';
  compact?: boolean;
}

/**
 * Знак Tarmaq «Склад»: синяя буква T, по бокам две коробки. Вместе — квадрат, как иконка приложения.
 * Мастер-файлы: client/public/brand/tarmaq-symbol*.svg. Геометрию меняйте там и здесь одновременно.
 * variant="light" — для светлого фона (коробки тёмные), "dark" — для тёмного (коробки белые).
 */
const T_PATH = 'M64 28 H192 A36 36 0 0 1 228 64 V88 H154 V228 H102 V88 H28 V64 A36 36 0 0 1 64 28 Z';
const BOXES_PATH = 'M28 156 H86 V228 H52 A24 24 0 0 1 28 204 Z M228 156 H170 V228 H204 A24 24 0 0 0 228 204 Z';

export function TarmaqMark({ variant = 'dark', size = 32 }: { variant?: 'dark' | 'light'; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="28 28 200 200"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <path fill={COLORS.accent} d={T_PATH} />
      <path fill={variant === 'dark' ? COLORS.white : COLORS.ink} d={BOXES_PATH} />
    </svg>
  );
}

/** Надпись Tarmaq, построенная геометрически (не зависит от шрифтов). Цвет — currentColor. */
function TarmaqWordmark({ height }: { height: number }) {
  return (
    <svg
      height={height}
      width={(height * 870) / 256}
      viewBox="-4 0 870 256"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" strokeWidth="36" strokeLinecap="butt">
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
    </svg>
  );
}

export function TarmaqLogo({ variant = 'dark', compact = false }: TarmaqLogoProps) {
  const textColor = variant === 'dark' ? COLORS.white : COLORS.ink;
  const mark = compact ? 26 : 28;
  return (
    <div className="inline-flex items-start gap-2.5 select-none" role="img" aria-label="Tarmaq">
      <TarmaqMark variant={variant} size={mark} />
      {/* Знак равен высоте заглавной T: у надписи заглавная занимает 188 из 256 единиц, сверху отступ 12 */}
      {!compact && (
        <span style={{ color: textColor, marginTop: -((mark * 12) / 188) }} className="leading-none">
          <TarmaqWordmark height={(mark * 256) / 188} />
        </span>
      )}
    </div>
  );
}
