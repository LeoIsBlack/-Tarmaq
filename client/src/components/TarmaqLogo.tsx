import { COLORS } from '../lib/colors';

interface TarmaqLogoProps {
  variant?: 'dark' | 'light';
  compact?: boolean;
}

/**
 * Фирменный знак Tarmaq: буква T из маршрутных линий с 3D-кубом (коробкой) в центре и узлами сети.
 * variant="dark" — для тёмно-синей шапки (#0F1E36), variant="light" — в тёмно-синей плашке для светлого фона.
 */
export function TarmaqMark({ variant = 'dark', size = 32 }: { variant?: 'dark' | 'light'; size?: number }) {
  const withTile = variant === 'light';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      {withTile && <rect width="128" height="128" rx="28" fill="#0F1E36" />}
      {/* Правая белая ветвь T и нижний маршрут */}
      <g fill="none" stroke="#FFFFFF" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M52 46 L74 24 H98" />
        <path d="M106 32 V52 H80 V60" />
        <path d="M68 94 L80 108" />
      </g>
      <circle cx="106" cy="24" r="6.5" fill="#0F1E36" stroke="#FFFFFF" strokeWidth="5.5" />
      <circle cx="84" cy="112" r="6.5" fill="#0F1E36" stroke="#FFFFFF" strokeWidth="5.5" />

      {/* Левая синяя ветвь T и вертикальная стойка */}
      <g fill="none" stroke="#2F6BEA" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 44 V24 H54 L76 46" />
        <path d="M28 52 H48 V112 H62" />
        <path d="M64 36 V56" />
      </g>
      <circle cx="22" cy="52" r="6.5" fill="#0F1E36" stroke="#2F6BEA" strokeWidth="5.5" />

      {/* Центральный 3D-куб склада */}
      <g stroke="#0F1E36" strokeWidth="3" strokeLinejoin="round">
        <polygon points="64,54 84,65 64,76 44,65" fill="#3B7BF6" />
        <polygon points="44,65 64,76 64,98 44,87" fill="#2F6BEA" />
        <polygon points="84,65 64,76 64,98 84,87" fill="#1D52C4" />
      </g>
    </svg>
  );
}

export function TarmaqLogo({ variant = 'dark', compact = false }: TarmaqLogoProps) {
  const textColor = variant === 'dark' ? COLORS.white : COLORS.ink;
  const markSize = compact ? 28 : 32;
  return (
    <div className="inline-flex items-center gap-2.5 select-none shrink-0" role="img" aria-label="Tarmaq">
      <TarmaqMark variant={variant} size={markSize} />
      {!compact && (
        <span
          style={{ color: textColor }}
          className="text-[22px] font-extrabold tracking-[-0.03em] leading-none"
        >
          Tarmaq
        </span>
      )}
    </div>
  );
}
