import { useEffect, useState } from 'react';
import { FilePlus2, Package, Tag } from 'lucide-react';
import type { Product } from '../types';
import { formatTenge, lowStockLimit, productLabel } from '../lib/api';
import { ProductImage, TarmaqModal } from './ui';

/** Отсканировали или нашли товар на главном экране: цена, остаток и что с ним сделать */
export function ProductPeek({
  product,
  onClose,
  onSell,
  onOpenCard,
  onPrintLabel
}: {
  product: Product | null;
  onClose: () => void;
  onSell?: (p: Product) => void;
  onOpenCard: (p: Product) => void;
  onPrintLabel?: (p: Product) => void;
}) {
  // Окно уезжает вниз с последним товаром, а не пустым
  const [last, setLast] = useState(product);
  useEffect(() => {
    if (product) setLast(product);
  }, [product]);
  const p = product ?? last;
  if (!p) return null;
  const empty = p.stock <= 0;
  const low = !empty && p.stock <= lowStockLimit(p);

  return (
    <TarmaqModal
      open={product !== null}
      title="Товар"
      onClose={onClose}
      footer={
        <div className="grid w-full gap-2">
          {onSell && (
            <button type="button" onClick={() => onSell(p)} disabled={empty} className="t-btn-primary w-full">
              <FilePlus2 className="h-5 w-5" />
              {empty ? 'Нет на складе' : 'В накладную'}
            </button>
          )}
          <div className={`grid gap-2 ${onPrintLabel ? 'grid-cols-2' : ''}`}>
            <button type="button" onClick={() => onOpenCard(p)} className="t-btn-secondary w-full">
              Открыть карточку
            </button>
            {onPrintLabel && (
              <button type="button" onClick={() => onPrintLabel(p)} className="t-btn-secondary w-full">
                <Tag className="h-4 w-4" />
                Этикетка
              </button>
            )}
          </div>
        </div>
      }
    >
      <div key={p.id} className="ios-section flex flex-col items-center text-center">
        <span className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-[20px] bg-fill text-faint">
          <ProductImage src={p.photo} empty={<Package className="h-10 w-10" strokeWidth={1.5} />} />
        </span>
        <div className="mt-3 line-clamp-3 max-w-full break-words text-[17px] font-semibold leading-snug text-ink">{productLabel(p)}</div>
        <div className="mt-1 max-w-full break-words text-[32px] font-bold leading-tight tracking-[-0.02em] tabular-nums text-ink">
          {formatTenge(p.wholesale_price)}
        </div>
        <div className="mt-2 flex max-w-full flex-wrap items-center justify-center gap-2 text-[15px]">
          <span className={`font-semibold tabular-nums ${empty ? 'text-danger' : low ? 'text-warning' : 'text-success'}`}>
            {empty ? 'Нет на складе' : `Остаток ${p.stock.toLocaleString('ru-RU')} ${p.unit}`}
          </span>
          {p.shelf && <span className="t-shelf">{p.shelf}</span>}
        </div>
      </div>
    </TarmaqModal>
  );
}
