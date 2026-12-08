import { COLORS } from '../lib/colors';

interface TarmaqLogoProps {
  variant?: 'dark' | 'light';
  compact?: boolean;
}

/**
 * Знак Tarmaq: буква T из линий-«схемы» (левая половина синяя, правая — белая),
 * кубик-товар в центре, кольца-узлы на концах. Перерисовано в SVG с client/public/brand/tarmaq-logo.jpg.
 * variant="dark" — для тёмного фона (#1D1D1F), "light" — для белого (накладная A4).
 */
export function TarmaqMark({ variant = 'dark', size = 32 }: { variant?: 'dark' | 'light'; size?: number }) {
  const blue = COLORS.accent;
  const second = variant === 'dark' ? COLORS.white : COLORS.ink;
  const ringFill = variant === 'dark' ? COLORS.ink : COLORS.white;
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg" className="shrink-0" aria-hidden="true">
      <g fill="none" strokeWidth="4.6" strokeLinecap="square" strokeLinejoin="miter">
        {/* синяя половина */}
        <path d="M15.7 33V11H54.6L79 36.6" stroke={blue} />
        <path d="M21.5 39H46.4V55" stroke={blue} />
        <path d="M64 25V50" stroke={blue} />
        <path d="M46.4 83V113.5H68.6" stroke={blue} />
        {/* белая половина */}
        <path d="M104.7 12.2H72L46.4 37.4" stroke={second} />
        <path d="M110.5 18V40.1H79V55.3" stroke={second} />
        <path d="M79 83V106.5" stroke={second} />
        <path d="M64 93L75 104.5" stroke={second} />
        {/* кубик */}
        <path d="M63.2 53L76.2 60.5V75.5L63.2 83L50.2 75.5V60.5Z M50.2 60.5L63.2 68L76.2 60.5 M63.2 68V83" stroke={blue} strokeLinejoin="round" strokeLinecap="round" />
      </g>
      {/* узлы */}
      <circle cx="15.7" cy="39" r="5.6" fill={ringFill} stroke={blue} strokeWidth="4.4" />
      <circle cx="110.5" cy="12.2" r="5.6" fill={ringFill} stroke={second} strokeWidth="4.4" />
      <circle cx="79" cy="112.3" r="5.6" fill={ringFill} stroke={second} strokeWidth="4.4" />
    </svg>
  );
}

export function TarmaqLogo({ variant = 'dark', compact = false }: TarmaqLogoProps) {
  const textColor = variant === 'dark' ? COLORS.white : COLORS.ink;
  return (
    <div className="inline-flex items-center gap-2 select-none" aria-label="Tarmaq">
      <TarmaqMark variant={variant} size={compact ? 30 : 34} />
      {!compact && (
        <span
          style={{ color: textColor, fontFamily: '"Urbanist", "Inter", sans-serif' }}
          className="text-[22px] font-extrabold tracking-tight leading-none"
        >
          Tarmaq
        </span>
      )}
    </div>
  );
}
