import { useState } from 'react';
import { ScanBarcode } from 'lucide-react';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { normalizeBarcode } from '../lib/limits';

/**
 * Кнопка «сканировать камерой». Ручной сканер (ТСД, USB) работает и без неё:
 * он печатает код в поле или на странице, как клавиатура.
 */
export function ScanButton({
  onCode,
  title = 'Сканировать штрихкод',
  label,
  className = 't-btn-secondary'
}: {
  onCode: (code: string) => void;
  title?: string;
  /** Подпись рядом со значком; без неё — только значок */
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label ? undefined : title}
        title={title}
        className={`${className} ${label ? '' : '!w-11 !px-0'} shrink-0`}
      >
        <ScanBarcode className="h-5 w-5" />
        {label}
      </button>
      <BarcodeScannerModal
        open={open}
        title={title}
        onClose={() => setOpen(false)}
        onDetected={(code) => {
          setOpen(false);
          onCode(normalizeBarcode(code));
        }}
      />
    </>
  );
}
