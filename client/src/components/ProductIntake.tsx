import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import JsBarcode from 'jsbarcode';
import { Camera, Check, Loader2, Package, Pencil, X } from 'lucide-react';
import type { BarcodeProduct } from '../hooks/useBarcodeProduct';
import { isValidGtin, prettyCode } from '../lib/codes';
import { compressImageFile } from '../lib/photo';

/** Настоящие полоски этого кода — видно, что именно прочитал сканер */
function Bars({ code }: { code: string }) {
  const ref = useRef<SVGSVGElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const base = { height: 26, width: 1, margin: 0, displayValue: false, background: 'transparent', lineColor: 'currentColor' };
    try {
      JsBarcode(el, code, { ...base, format: code.length === 13 && isValidGtin(code) ? 'EAN13' : 'CODE128', flat: true });
    } catch {
      el.replaceChildren();
    }
  }, [code]);
  return <svg ref={ref} aria-hidden="true" />;
}

export function CodeStrip({ code, reading = false, children }: { code: string; reading?: boolean; children?: ReactNode }) {
  return (
    <div className="code-strip">
      <span className={`code-bars ${reading ? 'is-reading' : ''}`}>
        <Bars code={code} />
        {reading && (
          <span className="code-beam">
            <Bars code={code} />
          </span>
        )}
      </span>
      <span className="min-w-0 truncate text-[14px] tabular-nums text-muted">{prettyCode(code)}</span>
      {children && <span className="ml-auto inline-flex shrink-0 items-center">{children}</span>}
    </div>
  );
}

/** Фото товара: нажать — снять камерой или выбрать файл */
export function PhotoTile({
  photo,
  loading,
  disabled,
  onPhoto,
  onError
}: {
  photo: string;
  loading: boolean;
  disabled?: boolean;
  onPhoto: (dataUrl: string) => void;
  onError: (message: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  return (
    <div className="relative h-21 w-21 shrink-0">
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          try {
            onPhoto(await compressImageFile(file));
          } catch (err) {
            onError(err instanceof Error ? err.message : 'Попробуйте другой файл');
          }
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => fileRef.current?.click()}
        aria-label={photo ? 'Заменить фото' : 'Добавить фото'}
        className="flex h-full w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-[14px] bg-fill text-muted cursor-pointer disabled:cursor-default"
      >
        {photo ? (
          <img src={photo} alt="" className="h-full w-full rounded-[14px] border border-line bg-white object-contain photo-in" />
        ) : loading ? (
          <Loader2 className="h-5 w-5 animate-spin text-accent" />
        ) : disabled ? (
          <Package className="h-7 w-7 text-faint" strokeWidth={1.6} />
        ) : (
          <>
            <Camera className="h-6 w-6" strokeWidth={1.8} />
            <span className="text-[12px] font-medium">Фото</span>
          </>
        )}
      </button>
      {photo && !disabled && (
        <button
          type="button"
          onClick={() => onPhoto('')}
          aria-label="Убрать фото"
          className="absolute -left-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-fill-2 text-ink-2 cursor-pointer after:absolute after:-inset-2.5"
        >
          <X className="h-3.5 w-3.5" strokeWidth={2.5} />
        </button>
      )}
    </div>
  );
}

/** Название — как заголовок: нашлось само, но его можно нажать и поправить */
export function NameField({
  id,
  value,
  onChange,
  placeholder,
  inputRef,
  readOnly
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  readOnly?: boolean;
}) {
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value, inputRef]);
  return (
    <label htmlFor={id} className={`name-field ${value ? 'has-value' : ''}`}>
      <textarea
        ref={inputRef}
        id={id}
        rows={1}
        maxLength={200}
        readOnly={readOnly}
        value={value}
        placeholder={placeholder}
        aria-label="Название товара"
        onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
      />
      {value && !readOnly && <Pencil className="name-field-pencil h-4 w-4" aria-hidden="true" />}
    </label>
  );
}

const REASONS: Partial<Record<BarcodeProduct['status'], string>> = {
  loading: 'Ищем товар по штрихкоду…',
  unknown: 'Этого кода нет в справочниках. Введите название один раз, потом товар будет находиться сам.',
  offline: 'Нет интернета, а в справочнике на компьютере этого кода нет. Введите название сами.',
  check: 'Код прочитан не полностью. Отсканируйте ещё раз.',
  internal: 'Это внутренний код магазина или весов. Введите название сами.'
};
/** То же, когда вводить название нельзя */
const VIEW_REASONS: typeof REASONS = {
  loading: REASONS.loading,
  unknown: 'В справочниках этого кода тоже нет.',
  offline: 'Нет интернета, поэтому название не найти.',
  check: REASONS.check,
  internal: 'Это внутренний код магазина или весов.'
};

/**
 * Верх листа «Новый товар»: фото, название и штрихкод.
 * По коду всё находится само; спорное название человек выбирает одним нажатием.
 */
export function ProductIntakeCard({
  code,
  name,
  photo,
  lookup,
  nameRef,
  readOnly,
  onName,
  onPhoto,
  onPhotoError,
  codeAction,
  children
}: {
  code: string;
  name: string;
  photo: string;
  lookup: BarcodeProduct;
  nameRef: RefObject<HTMLTextAreaElement | null>;
  readOnly?: boolean;
  onName: (v: string) => void;
  onPhoto: (dataUrl: string) => void;
  onPhotoError: (message: string) => void;
  /** Кнопка справа от кода: «Изменить» */
  codeAction?: ReactNode;
  /** Строка кода, пока его нет: поле и камера */
  children?: ReactNode;
}) {
  const { status, data, choices } = lookup;
  const maker = !name.trim() && data && !data.found ? data.maker : null;
  const makerName = maker ? [maker.type, maker.brand].filter(Boolean).join(' ') : '';
  const own = data?.source === 'receipt';
  const reason = (readOnly ? VIEW_REASONS : REASONS)[status];
  const [showOthers, setShowOthers] = useState(false);

  return (
    <div className="space-y-3">
      <div className="form-box">
        <div className="flex items-start gap-3.5 px-4 pt-4 pb-3.5">
          <PhotoTile photo={photo} loading={lookup.photoLoading} disabled={readOnly} onPhoto={onPhoto} onError={onPhotoError} />
          <div className="min-w-0 flex-1">
            <NameField
              id="intake-name"
              value={name}
              onChange={onName}
              inputRef={nameRef}
              readOnly={readOnly}
              placeholder={status === 'loading' ? 'Ищем…' : readOnly ? 'Неизвестный товар' : 'Название товара'}
            />
            {data?.original && (
              <div className="mt-0.5 truncate text-[15px] text-muted" title="Так товар назван на упаковке">
                {data.original}
              </div>
            )}
            {makerName && !readOnly && (
              <button
                type="button"
                onClick={() => {
                  onName(`${makerName} `);
                  nameRef.current?.focus({ preventScroll: true });
                }}
                className="t-chip mt-1.5 max-w-full"
              >
                <span className="truncate">{makerName}</span>
              </button>
            )}
          </div>
        </div>
        {children}
        {code && (
          <div className="border-t border-line px-4 py-2.5">
            <CodeStrip code={code} reading={status === 'loading'}>
              {codeAction ??
                (status === 'found' && !lookup.needsChoice && (
                  <span
                    title={own ? undefined : data?.source_label}
                    className="inline-flex items-center gap-1 text-[13px] font-semibold text-success"
                  >
                    <Check className="h-4 w-4" strokeWidth={2.5} />
                    Найден
                  </span>
                ))}
            </CodeStrip>
          </div>
        )}
      </div>

      {status === 'found' && own && (
        <p className="px-4 text-[13px] leading-[18px] text-muted">
          Этот товар уже вписан в приёмку {data?.source_label}. Данные взяли оттуда.
        </p>
      )}
      {reason && (
        <p aria-live="polite" className={`px-4 text-[13px] leading-[18px] ${status === 'check' ? 'text-danger' : 'text-muted'}`}>
          {reason}
          {status === 'offline' && (
            <button type="button" onClick={lookup.retry} className="ml-1.5 font-semibold text-accent cursor-pointer">
              Повторить
            </button>
          )}
        </p>
      )}

      {choices.length > 1 && !readOnly && !data?.conflict && !showOthers && (
        <button type="button" onClick={() => setShowOthers(true)} className="px-4 text-[13px] font-semibold text-accent cursor-pointer">
          Другое название
        </button>
      )}
      {choices.length > 1 && !readOnly && (data?.conflict || showOthers) && (
        <section className="form-group" role="radiogroup" aria-label="Название из справочников">
          <h4 className="form-group-title">
            {data?.conflict ? 'Справочники называют его по-разному. Что написано на упаковке?' : 'Названия из справочников'}
          </h4>
          <div className="form-box">
            {choices.map((o, i) => (
              <button
                key={o.source_label + o.name}
                type="button"
                role="radio"
                aria-checked={lookup.chosen === i}
                onClick={() => lookup.choose(i)}
                className="form-choice"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] leading-snug text-ink">{o.name}</span>
                  <span className="block text-[13px] text-muted">{o.source_label}</span>
                </span>
                <Check className="form-choice-check h-5 w-5" strokeWidth={2.5} />
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
