import { useEffect, useRef, useState } from 'react';

interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

let show: ((p: Pending) => void) | null = null;

/** Замена window.confirm в стиле iOS. Возвращает true, если пользователь подтвердил. */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) {
      resolve(window.confirm(options.title));
      return;
    }
    show({ ...options, resolve });
  });
}

/** Подключается один раз в корне приложения */
export function ConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    show = setPending;
    return () => {
      show = null;
    };
  }, []);

  const finish = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  useEffect(() => {
    if (!pending) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        finish(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!pending) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/35 backdrop-blur-[2px] p-6"
      onClick={() => finish(false)}
      role="presentation"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={pending.title}
        className="select-pop w-full max-w-[300px] rounded-[18px] bg-white/95 overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.25)] text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-4">
          <div className="text-[17px] font-semibold leading-snug">{pending.title}</div>
          {pending.message && <div className="mt-1 text-[13px] text-[#6E6E73] leading-snug">{pending.message}</div>}
        </div>
        <div className="grid grid-cols-2 border-t border-[#E5E5EA]">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => finish(false)}
            className="h-12 text-[17px] text-[#2F6BEA] border-r border-[#E5E5EA] cursor-pointer hover:bg-[#F2F2F7] outline-none focus-visible:bg-[#F2F2F7]"
          >
            {pending.cancelLabel || 'Отмена'}
          </button>
          <button
            type="button"
            onClick={() => finish(true)}
            className={`h-12 text-[17px] font-semibold cursor-pointer hover:bg-[#F2F2F7] outline-none focus-visible:bg-[#F2F2F7] ${
              pending.danger ? 'text-[#D70015]' : 'text-[#2F6BEA]'
            }`}
          >
            {pending.confirmLabel || 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
}
