import { useEffect, useRef, useState } from 'react';
import { EMPTY_FOUND, useBarcodeProduct, type FoundFields } from '../hooks/useBarcodeProduct';
import { useFormScan } from '../hooks/useFormScan';
import { isSameCode } from '../lib/codes';
import { TarmaqModal } from './ui';
import { ProductIntakeCard } from './ProductIntake';

/**
 * Продавец отсканировал товар, которого нет в каталоге, а заводить товары ему нельзя:
 * показываем, что это за товар, и к кому идти. Следующий скан закрывает окно сам.
 */
export function UnknownCodeSheet({
  code,
  onClose,
  onNextScan
}: {
  /** null — окно закрыто */
  code: string | null;
  onClose: () => void;
  onNextScan: (code: string) => void;
}) {
  const last = useRef('');
  if (code) last.current = code;
  const nameRef = useRef<HTMLTextAreaElement | null>(null);
  const okRef = useRef<HTMLButtonElement | null>(null);
  const [found, setFound] = useState<FoundFields>(EMPTY_FOUND);
  const lookup = useBarcodeProduct({
    code: last.current,
    enabled: Boolean(code),
    fields: found,
    onFill: (p) => setFound((f) => ({ ...f, ...p }))
  });
  useEffect(() => {
    if (code) okRef.current?.focus({ preventScroll: true });
  }, [code]);
  useFormScan((next) => {
    if (!isSameCode(next, code)) onNextScan(next);
  }, Boolean(code));

  return (
    <TarmaqModal
      open={Boolean(code)}
      onClose={onClose}
      grouped
      title="Товара нет в каталоге"
      maxWidthClass="max-w-md"
      footer={
        <button ref={okRef} type="button" onClick={onClose} className="t-btn-primary">
          Понятно
        </button>
      }
    >
      <div className="form-stack">
        <ProductIntakeCard
          readOnly
          code={last.current}
          name={found.name}
          photo={found.photo}
          lookup={lookup}
          nameRef={nameRef}
          onName={() => undefined}
          onPhoto={() => undefined}
          onPhotoError={() => undefined}
        />
        <p className="px-4 text-[15px] leading-snug text-ink">
          Продать его пока нельзя. Попросите офис или владельца добавить товар: достаточно отсканировать этот же штрихкод в разделе
          «Товары» и указать цену.
        </p>
      </div>
    </TarmaqModal>
  );
}
