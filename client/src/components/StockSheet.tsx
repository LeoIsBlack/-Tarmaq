import { useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import type { Product } from '../types';
import { apiFetch, productLabel, showName } from '../lib/api';
import { MAX_STOCK } from '../lib/limits';
import { useFormScan } from '../hooks/useFormScan';
import { FormGroup, FormRow, Stepper, TarmaqModal } from './ui';
import { STOCK_REASONS } from './ProductCardModal';
import { Select } from './Select';

interface StockSheetProps {
  onClose: () => void;
  onSaved: () => Promise<void>;
  onOpenCard: (p: Product) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

/** Быстрая правка остатка из списка: невысокое окно внизу экрана, всё под большим пальцем */
export function StockSheet({ product, ...rest }: StockSheetProps & { product: Product | null }) {
  // Пока окно уезжает, в нём остаётся тот же товар; открыли снова — всё с нуля
  const last = useRef<{ product: Product; key: number } | null>(null);
  const wasOpen = useRef(false);
  if (product) last.current = { product, key: (last.current?.key ?? 0) + (wasOpen.current ? 0 : 1) };
  wasOpen.current = Boolean(product);
  if (!last.current) return null;
  return <Sheet key={last.current.key} open={Boolean(product)} product={last.current.product} {...rest} />;
}

function Sheet({ open, product: p, onClose, onSaved, onOpenCard, onNotify }: StockSheetProps & { open: boolean; product: Product }) {
  const stock = Math.max(0, p.stock);
  const [mode, setMode] = useState<'set' | 'writeoff'>('set');
  const [text, setText] = useState(String(stock));
  const [reason, setReason] = useState(STOCK_REASONS.set[0].value);
  const [saving, setSaving] = useState(false);
  const isWriteoff = mode === 'writeoff';
  const num = (n: number) => `${n.toLocaleString('ru-RU')} ${p.unit}`;

  const qty = Math.max(0, Math.floor(Number(text) || 0));
  const isSame = !isWriteoff && qty === p.stock && text.trim() !== '';
  const isValid = text.trim() !== '' && (isWriteoff ? qty >= 1 && qty <= stock : qty <= MAX_STOCK && qty !== p.stock);
  const after = isWriteoff ? stock - qty : qty;

  const changeMode = (next: 'set' | 'writeoff') => {
    setMode(next);
    setText(next === 'set' ? String(stock) : '1');
    setReason(STOCK_REASONS[next][0].value);
  };

  const save = async () => {
    if (saving || !isValid) return;
    setSaving(true);
    try {
      const { product } = await apiFetch<{ product: Product }>(`/api/products/${p.id}/stock`, {
        method: 'POST',
        body: JSON.stringify({ mode, qty, reason, comment: '' })
      });
      onNotify('success', isWriteoff ? 'Списано' : 'Остаток записан', `На складе ${num(product.stock)}`);
      onClose();
      await onSaved();
    } catch (err) {
      onNotify('error', 'Остаток не изменился', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  // Скан не должен дописать цифры штрихкода в количество
  useFormScan(() => onNotify('warning', 'Сначала закройте остаток', 'Потом сканируйте следующий товар'), open);

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      grouped
      title={showName(productLabel(p))}
      subtitle={`В программе ${num(p.stock)}${p.shelf ? `, полка ${p.shelf}` : ''}`}
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2">
            {isValid ? 'Отмена' : 'Закрыть'}
          </button>
          {isValid && (
            <button type="button" onClick={() => void save()} disabled={saving} className={isWriteoff ? 't-btn-danger' : 't-btn-primary'}>
              {saving ? 'Записываем…' : `${isWriteoff ? 'Списать' : 'Записать'} ${num(qty)}`}
            </button>
          )}
        </>
      }
    >
      <div className="form-stack">
        {stock > 0 && (
          <SegmentedControl
            label="Что сделать с остатком"
            layout="fill"
            value={mode}
            onChange={(v) => changeMode(v as 'set' | 'writeoff')}
          >
            <SegmentedControlItem value="set" label="Пересчитать" />
            <SegmentedControlItem value="writeoff" label="Списать" />
          </SegmentedControl>
        )}
        <FormGroup
          note={
            isWriteoff && qty > stock ? (
              <span className="text-danger">На складе только {num(stock)}.</span>
            ) : isValid ? (
              `Станет ${num(after)}.`
            ) : (
              // Подсказка есть всегда: иначе окно подрастает и кнопки «− +» уезжают из-под пальца
              isSame ? 'Столько же, сколько в программе.' : 'Введите количество.'
            )
          }
        >
          <FormRow label={isWriteoff ? 'Сколько списать' : 'Сколько есть'} htmlFor="stock-qty">
            <Stepper
              id="stock-qty"
              label="Количество"
              min={isWriteoff ? 1 : 0}
              max={isWriteoff ? Math.max(1, stock) : MAX_STOCK}
              value={text}
              onChange={setText}
            />
          </FormRow>
          <FormRow label="Причина" htmlFor="stock-reason">
            <Select
              id="stock-reason"
              ariaLabel="Причина"
              title="Причина"
              className="w-full"
              value={reason}
              onChange={setReason}
              options={STOCK_REASONS[mode]}
            />
          </FormRow>
        </FormGroup>
        <div className="form-box">
          <button type="button" onClick={() => onOpenCard(p)} className="form-more font-medium text-accent">
            Вся карточка товара
          </button>
        </div>
      </div>
    </TarmaqModal>
  );
}
