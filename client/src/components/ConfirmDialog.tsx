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

export interface ChoiceOption<T> {
  value: T;
  label: string;
  hint?: string;
  /** Картинка слева: фото товара */
  image?: string;
}

interface ChoiceRequest<T> {
  title: string;
  message?: string;
  options: ChoiceOption<T>[];
  resolve: (value: T | null) => void;
}

let showChoice: ((p: ChoiceRequest<unknown>) => void) | null = null;

/**
 * Выбор из нескольких вариантов: «Какой товар отсканировали — оригинал или копия?»
 * Цифры 1–9 выбирают сразу, Esc — отмена. Возвращает выбранное значение или null.
 */
export function chooseDialog<T>(options: Omit<ChoiceRequest<T>, 'resolve'>): Promise<T | null> {
  return new Promise((resolve) => {
    if (!showChoice) {
      resolve(options.options[0]?.value ?? null);
      return;
    }
    showChoice({ ...options, resolve } as ChoiceRequest<unknown>);
  });
}

function ChoiceHost() {
  const [req, setReq] = useState<ChoiceRequest<unknown> | null>(null);
  const firstRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    showChoice = setReq;
    return () => {
      showChoice = null;
    };
  }, []);

  const finish = (value: unknown) => {
    req?.resolve(value);
    setReq(null);
  };

  useEffect(() => {
    if (!req) return;
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        finish(null);
        return;
      }
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= req.options.length) {
        e.preventDefault();
        e.stopImmediatePropagation();
        finish(req.options[n - 1].value);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!req) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/35 sm:backdrop-blur-[2px] sm:p-6 ios-backdrop"
      onClick={() => finish(null)}
      role="presentation"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={req.title}
        className="ios-sheet w-full sm:max-w-[400px] rounded-t-[22px] sm:rounded-[18px] bg-white overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.25)] safe-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-3">
          <div className="text-[17px] font-semibold leading-snug">{req.title}</div>
          {req.message && <div className="mt-1 text-[13px] text-muted leading-snug">{req.message}</div>}
        </div>
        <ul className="border-t border-line divide-y divide-line max-h-[60vh] overflow-y-auto">
          {req.options.map((o, i) => (
            <li key={i}>
              <button
                ref={i === 0 ? firstRef : undefined}
                type="button"
                onClick={() => finish(o.value)}
                className="w-full min-h-14 px-5 py-2.5 flex items-center gap-3 text-left cursor-pointer hover:bg-fill outline-none focus-visible:bg-accent-soft"
              >
                {o.image !== undefined && (
                  <span className="h-11 w-11 shrink-0 rounded-[10px] bg-fill overflow-hidden flex items-center justify-center text-[20px]">
                    {o.image ? <img src={o.image} alt="" className="h-full w-full object-cover" /> : '📦'}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-ink leading-snug">{o.label}</span>
                  {o.hint && <span className="block text-[13px] text-muted leading-snug">{o.hint}</span>}
                </span>
                {req.options.length > 1 && i < 9 && <span className="kbd-chip-light max-sm:hidden">{i + 1}</span>}
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => finish(null)}
          className="w-full h-12 border-t border-line text-[17px] text-accent cursor-pointer hover:bg-fill"
        >
          Отмена
        </button>
      </div>
    </div>
  );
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

  if (!pending) return <><ChoiceHost /></>;

  return (
    <>
    <ChoiceHost />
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
          {pending.message && <div className="mt-1 text-[13px] text-muted leading-snug">{pending.message}</div>}
        </div>
        <div className="grid grid-cols-2 border-t border-line">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => finish(false)}
            className="h-12 text-[17px] text-accent border-r border-line cursor-pointer hover:bg-fill outline-none focus-visible:bg-fill"
          >
            {pending.cancelLabel || 'Отмена'}
          </button>
          <button
            type="button"
            onClick={() => finish(true)}
            className={`h-12 text-[17px] font-semibold cursor-pointer hover:bg-fill outline-none focus-visible:bg-fill ${
              pending.danger ? 'text-danger' : 'text-accent'
            }`}
          >
            {pending.confirmLabel || 'OK'}
          </button>
        </div>
      </div>
    </div>
    </>
  );
}
