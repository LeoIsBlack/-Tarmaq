import { useEffect } from 'react';
import { Package } from 'lucide-react';
import { TarmaqModal } from './ui';
import { formatTenge } from '../lib/api';

export interface BarcodeCandidate {
  id: number;
  name: string;
  variant?: string;
  brand?: string;
  shelf?: string;
  photo?: string;
  price?: number;
  stock?: number;
  unit?: string;
  suggestedQty?: number;
}

interface BarcodePickerModalProps {
  open: boolean;
  code: string;
  subtitle?: string;
  candidates: BarcodeCandidate[];
  onPick: (candidate: BarcodeCandidate) => void;
  onClose: () => void;
}

/**
 * Выбор варианта, когда один штрихкод у нескольких товаров (например «Оригинал» и «Копия»).
 * Поддерживает выбор клавишами 1–9.
 */
export function BarcodePickerModal({
  open,
  code,
  subtitle = 'Этот штрихкод указан у нескольких товаров — выберите нужный',
  candidates,
  onPick,
  onClose
}: BarcodePickerModalProps) {
  useEffect(() => {
    if (!open || candidates.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < candidates.length && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onPick(candidates[idx]);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, candidates, onPick]);

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      title={`Штрихкод ${code}`}
      subtitle={subtitle}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-2">
        {candidates.map((c, idx) => (
          <button
            key={c.id}
            type="button"
            onClick={() => onPick(c)}
            className="w-full text-left rounded-[12px] border border-line bg-white hover:bg-accent-soft/60 hover:border-accent/40 p-3 flex items-center gap-3 cursor-pointer transition-colors"
          >
            <div className="h-12 w-12 rounded-[10px] bg-fill border border-line/60 overflow-hidden shrink-0 flex items-center justify-center">
              {c.photo ? (
                <img src={c.photo} alt="" className="h-full w-full object-cover" />
              ) : (
                <Package className="h-5 w-5 text-faint" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[15px] font-semibold text-ink truncate">{c.name}</span>
                {c.variant && (
                  <span className="t-badge badge-info shrink-0">{c.variant}</span>
                )}
              </div>
              <div className="text-[12px] text-muted mt-0.5 flex items-center gap-2 flex-wrap tabular-nums">
                {c.brand && <span>{c.brand}</span>}
                {c.shelf && <span className="t-shelf !h-[18px] !text-[11px]">{c.shelf}</span>}
                {c.stock !== undefined && (
                  <span>
                    Остаток: {c.stock.toLocaleString('ru-RU')} {c.unit || 'шт'}
                  </span>
                )}
                {c.suggestedQty && c.suggestedQty > 1 && (
                  <span className="text-accent font-medium">Коробка · ×{c.suggestedQty}</span>
                )}
              </div>
            </div>
            <div className="text-right shrink-0 space-y-1">
              {c.price !== undefined && (
                <div className="text-[15px] font-bold text-ink tabular-nums">{formatTenge(c.price)}</div>
              )}
              {idx < 9 && <span className="kbd-chip-light hidden sm:inline-flex">{idx + 1}</span>}
            </div>
          </button>
        ))}
      </div>
    </TarmaqModal>
  );
}
