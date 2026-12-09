import { cn } from '../../lib/utils';

export interface CircleProgressProps {
  progress: number; // 0..1
  size?: number;
  strokeWidth?: number;
  radius?: number;
  trackClassName?: string;
  indicatorClassName?: string;
  className?: string;
}

/**
 * 21st.dev (serafimcloud/21st) CircleProgress component styled with Tarmaq tokens.
 */
export function CircleProgress({
  progress,
  size = 24,
  strokeWidth = 3,
  radius = 9,
  trackClassName = 'text-line',
  indicatorClassName = 'text-accent',
  className
}: CircleProgressProps) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const center = size / 2;
  const circumference = 2 * Math.PI * radius;

  return (
    <svg
      height={size}
      width={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn('shrink-0 -rotate-90', className)}
      aria-hidden="true"
    >
      <circle
        className={trackClassName}
        cx={center}
        cy={center}
        fill="transparent"
        r={radius}
        stroke="currentColor"
        strokeWidth={strokeWidth}
      />
      <circle
        className={cn('transition-[stroke-dashoffset] duration-300', indicatorClassName)}
        cx={center}
        cy={center}
        fill="transparent"
        r={radius}
        stroke="currentColor"
        strokeDasharray={`${circumference}`}
        strokeLinecap="round"
        strokeWidth={strokeWidth}
        strokeDashoffset={`${circumference * (1 - clamped)}`}
      />
    </svg>
  );
}
