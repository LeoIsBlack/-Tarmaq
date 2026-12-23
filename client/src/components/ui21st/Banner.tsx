import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

const bannerVariants = cva('relative w-full rounded-[14px] border', {
  variants: {
    variant: {
      default: 'bg-surface border-line text-ink',
      info: 'bg-accent-soft border-accent/20 text-ink',
      success: 'bg-success-soft border-success/20 text-ink',
      warning: 'bg-warning-soft border-warning/25 text-ink',
      danger: 'bg-danger-soft border-danger-line text-ink'
    },
    size: {
      sm: 'px-3.5 py-2.5 text-[13px]',
      default: 'px-4 py-3.5 text-[14px]',
      lg: 'p-4 text-[14px]'
    }
  },
  defaultVariants: {
    variant: 'default',
    size: 'default'
  }
});

export interface BannerProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof bannerVariants> {
  icon?: React.ReactNode;
  action?: React.ReactNode;
  onClose?: () => void;
  isClosable?: boolean;
}

/**
 * 21st.dev (serafimcloud/21st) Banner primitive using cva + cn, styled with Tarmaq tokens.
 */
export const Banner = React.forwardRef<HTMLDivElement, BannerProps>(
  ({ className, variant, size, icon, action, onClose, isClosable, children, ...props }, ref) => {
    return (
      <div ref={ref} className={cn(bannerVariants({ variant, size }), className)} {...props}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            {icon && <div className="shrink-0 mt-0.5">{icon}</div>}
            <div className="min-w-0 flex-1">{children}</div>
          </div>
          {(action || isClosable) && (
            <div className="flex items-center gap-2 shrink-0">
              {action}
              {isClosable && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Закрыть уведомление"
                  className="h-11 w-11 -mr-2 -my-1.5 rounded-full text-muted hover:bg-black/5 flex items-center justify-center cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
);
Banner.displayName = 'Banner';
