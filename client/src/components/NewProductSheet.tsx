import { useEffect, useMemo, useRef, useState } from 'react';
import { Switch } from '@astryxdesign/core/Switch';
import { Package } from 'lucide-react';
import type { Product } from '../types';
import { ApiError, apiFetch, formatTenge, hasPhysicalKeyboard, markupPercent, productLabel, showName } from '../lib/api';
import { MAX_PACK, MAX_STOCK, cleanBarcodeInput, normalizeBarcode } from '../lib/limits';
import { isBoxCodeOf, isSameCode, matchCode } from '../lib/codes';
import { findSimilarProducts } from '../lib/productMatch';
import { suggestUnit } from '../lib/units';
import {
  draftNumbers,
  draftProblem,
  isSharedCodeError,
  roundPrice,
  saveProductDraft,
  type ProductCardDraft
} from '../lib/productDraft';
import { useBarcodeProduct, type FoundFields } from '../hooks/useBarcodeProduct';
import { useFormScan } from '../hooks/useFormScan';
import { FormGroup, FormMore, FormRow, MoneyInput, ProductImage, Stepper, TarmaqModal } from './ui';
import { ProductIntakeCard } from './ProductIntake';
import { confirmDialog } from './ConfirmDialog';
import { ScanButton } from './ScanButton';
import { CreatableSelect } from './CreatableSelect';
import { UnitRow } from './UnitPicker';
import { VariantPicker } from './VariantPicker';

interface NewProductSheetProps {
  products: Product[];
  categoryNames: string[];
  /** Подпись главной кнопки, если после создания происходит ещё что-то: «Создать и продать» */
  submitLabel?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onCreated?: (p: Product) => void;
  /** Товар уже есть — открыть его карточку */
  onOpenExisting?: (p: Product) => void;
  /** Отсканировали другой товар: этот уже сохранён (или его не начинали заполнять) */
  onNextScan?: (code: string) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

/**
 * Новый товар на одной странице: отсканировали код, название и фото нашлись сами, осталось вписать цену и остаток.
 * Всё остальное — под «Ещё». start — с чего начать; null — окно закрыто.
 */
export function NewProductSheet({ start, ...rest }: NewProductSheetProps & { start: ProductCardDraft | null }) {
  // Пока окно уезжает, в нём остаётся то же содержимое; новое открытие — пустая форма
  const last = useRef<{ start: ProductCardDraft; key: number } | null>(null);
  if (start && start !== last.current?.start) last.current = { start, key: (last.current?.key ?? 0) + 1 };
  if (!last.current) return null;
  return <Sheet key={last.current.key} open={Boolean(start)} start={last.current.start} {...rest} />;
}

function Sheet({
  open,
  start,
  products,
  categoryNames,
  submitLabel = 'Создать товар',
  onClose,
  onSaved,
  onCreated,
  onOpenExisting,
  onNextScan,
  onNotify
}: NewProductSheetProps & { open: boolean; start: ProductCardDraft }) {
  const [draft, setDraft] = useState<ProductCardDraft>(start);
  const [saving, setSaving] = useState(false);
  const [unitTouched, setUnitTouched] = useState(start.unit !== 'шт');
  const [dupDismissed, setDupDismissed] = useState(false);
  const [revealMore, setRevealMore] = useState(0);
  const nameRef = useRef<HTMLTextAreaElement | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);
  const priceRef = useRef<HTMLInputElement | null>(null);
  const packRef = useRef<HTMLInputElement | null>(null);

  const patch = (p: Partial<ProductCardDraft>) => setDraft((d) => ({ ...d, ...p }));
  const code = normalizeBarcode(draft.barcode);
  const lookup = useBarcodeProduct({ code, enabled: open, fields: draft, onFill: patch });
  const { status } = lookup;
  const edit = (field: keyof FoundFields, value: string) => {
    lookup.touch(field);
    patch({ [field]: value });
  };

  const unitHint = useMemo(() => suggestUnit(draft.name, draft.category, products), [draft.name, draft.category, products]);
  useEffect(() => {
    if (unitTouched || lookup.isAuto('unit')) return;
    patch({ unit: unitHint?.strong ? unitHint.unit : 'шт' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitHint, unitTouched]);

  // Пришедший ответ не должен открывать клавиатуру телефона.
  useEffect(() => {
    if (!open) return;
    if (status === 'found') {
      if (hasPhysicalKeyboard()) priceRef.current?.focus({ preventScroll: true });
    } else if (status === 'unknown' || status === 'offline' || status === 'internal') {
      if (hasPhysicalKeyboard() && !nameRef.current?.value) nameRef.current?.focus({ preventScroll: true });
    }
  }, [open, status]);
  useEffect(() => {
    if (open && !code && hasPhysicalKeyboard()) codeRef.current?.focus({ preventScroll: true });
    // только при открытии
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const owner = useMemo(
    () => (open && /^\d{8,14}$/.test(code) ? matchCode(products, code)[0]?.product ?? null : null),
    [open, code, products]
  );
  const similar = useMemo(
    () => (open && !owner ? findSimilarProducts(draft.name, products) : []),
    [open, owner, draft.name, products]
  );
  const existing = owner ? [owner] : dupDismissed ? [] : similar;

  const n = draftNumbers(draft);
  const unitLabel = draft.unit.trim() || 'шт';
  const markup = markupPercent(n.wholesale, n.purchase);
  const suggested = n.purchase > 0 && n.wholesale <= 0 ? roundPrice(n.purchase * 1.25) : 0;
  const packHint = lookup.choices[Math.max(0, lookup.chosen)]?.pack || 0;

  const save = async (allowShared = false): Promise<Product | null> => {
    if (saving) return null;
    const problem = draftProblem(draft);
    if (problem) {
      onNotify('error', problem.message);
      if (problem.field === 'name') nameRef.current?.focus({ preventScroll: true });
      if (problem.field === 'price') priceRef.current?.focus({ preventScroll: true });
      if (problem.field === 'codes') setRevealMore((x) => x + 1);
      return null;
    }
    setSaving(true);
    try {
      const product = await saveProductDraft(draft, allowShared);
      if (draft.photo.startsWith('data:')) {
        await apiFetch(`/api/products/${product.id}/photo`, {
          method: 'POST',
          body: JSON.stringify({ data: draft.photo })
        }).catch(() =>
          onNotify('warning', 'Товар создан без фото', 'Откройте карточку товара и загрузите снимок ещё раз')
        );
      }
      await onSaved();
      onNotify('success', 'Товар создан', productLabel(product));
      onCreated?.(product);
      return product;
    } catch (err) {
      if (isSharedCodeError(err) && !allowShared) {
        setSaving(false);
        const ok = await confirmDialog({
          title: 'Такой штрихкод уже есть в каталоге',
          message: `${err.message}. Если это другой вариант того же товара, например «Оригинал» и «Копия», подтвердите: при скане продавец выберет нужный.`,
          confirmLabel: 'Сохранить как вариант',
          cancelLabel: 'Изменить код'
        });
        if (!ok) return null;
        if (!draft.variant.trim()) {
          setRevealMore((x) => x + 1);
          onNotify('warning', 'Укажите вариант', 'Например «Оригинал» или «Копия», чтобы отличать товары');
          return null;
        }
        return save(true);
      }
      if (err instanceof ApiError && err.code === 'VARIANT_REQUIRED') setRevealMore((x) => x + 1);
      onNotify(
        'error',
        'Не удалось сохранить товар',
        err instanceof Error ? err.message : 'Проверьте заполненные поля и связь со складским компьютером'
      );
      return null;
    } finally {
      setSaving(false);
    }
  };

  useFormScan(async (scanned) => {
    if (saving || isSameCode(scanned, code)) return;
    if (!code) {
      patch({ barcode: scanned });
    } else if (isBoxCodeOf(scanned, code)) {
      patch({ box_barcode: scanned });
      onNotify('info', 'Это код коробки', 'Укажите, сколько штук внутри');
      setRevealMore((x) => x + 1);
      if (hasPhysicalKeyboard()) window.setTimeout(() => packRef.current?.focus({ preventScroll: true }), 60);
    } else if (!onNextScan) {
      onNotify('warning', 'Сначала сохраните этот товар', 'Потом сканируйте следующий');
    } else if ((['wholesale_price', 'purchase_price', 'stock'] as const).every((k) => draft[k] === start[k])) {
      // Ещё ничего не вписали руками: просто показываем следующий товар
      onNextScan(scanned);
    } else if (await save()) {
      onNextScan(scanned);
    }
  }, open);

  const summary =
    [
      draft.category,
      draft.shelf && `полка ${draft.shelf}`,
      unitLabel !== 'шт' && unitLabel,
      n.pack > 1 && `в коробке ${n.pack}`,
      draft.variant
    ]
      .filter(Boolean)
      .join(', ') || 'категория, полка, коробка';

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      grouped
      title="Новый товар"
      maxWidthClass="max-w-lg"
      dirty={Boolean(code || draft.name.trim())}
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button type="submit" form="new-product-form" disabled={saving || Boolean(owner)} className="t-btn-primary">
            {saving ? 'Сохраняем…' : submitLabel}
          </button>
        </>
      }
    >
      <form
        id="new-product-form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (await save()) onClose();
        }}
        className="form-stack"
      >
        <ProductIntakeCard
          code={code}
          name={draft.name}
          photo={draft.photo}
          lookup={lookup}
          nameRef={nameRef}
          onName={(v) => {
            edit('name', v);
            setDupDismissed(false);
          }}
          onPhoto={(v) => edit('photo', v)}
          onPhotoError={(m) => onNotify('error', 'Фото не подходит', m)}
        >
          {!start.barcode && (
            <div className="border-t border-line">
              <FormRow
                label="Штрихкод"
                htmlFor="np-barcode"
                note={draft.barcode ? undefined : 'Отсканируйте, и название с фото найдутся сами. Нет кода? Оставьте пустым, создадим свой.'}
              >
                <input
                  ref={codeRef}
                  id="np-barcode"
                  data-scan
                  inputMode="numeric"
                  value={draft.barcode}
                  onChange={(e) => patch({ barcode: cleanBarcodeInput(e.target.value) })}
                  onKeyDown={(e) => {
                    // Сканер в конце жмёт Enter — форму он сохранять не должен
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  placeholder="Отсканируйте"
                  className="t-input w-full tabular-nums"
                />
                <ScanButton onCode={(c) => patch({ barcode: c })} title="Штрихкод товара" className="t-btn-secondary t-btn-sm" />
              </FormRow>
            </div>
          )}
        </ProductIntakeCard>

        {existing.length > 0 && (
          <FormGroup title={owner ? 'Этот штрихкод уже есть в каталоге' : 'Похоже, такой товар уже есть'}>
            {existing.map((p) => (
              <div key={p.id} className="form-item">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-fill">
                  <ProductImage src={p.photo} empty={<Package className="h-5 w-5 text-faint" />} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[15px] font-medium leading-snug text-ink">{showName(productLabel(p))}</span>
                  <span className="block truncate text-[13px] text-muted tabular-nums">
                    {formatTenge(p.wholesale_price)}, остаток {p.stock.toLocaleString('ru-RU')} {p.unit}
                  </span>
                </span>
                {onOpenExisting && (
                  <button type="button" onClick={() => onOpenExisting(p)} className="t-btn-secondary t-btn-sm shrink-0">
                    Открыть
                  </button>
                )}
              </div>
            ))}
            {!owner && (
              <button type="button" onClick={() => setDupDismissed(true)} className="form-more text-accent">
                Это другой товар
              </button>
            )}
          </FormGroup>
        )}

        <FormGroup
          note={
            markup !== null && n.wholesale > 0 ? (
              n.wholesale < n.purchase ? (
                <span className="font-medium text-danger">Опт ниже закупа: продажа в убыток.</span>
              ) : (
                `Наценка ${markup.toLocaleString('ru-RU')}%, прибыль ${formatTenge(n.wholesale - n.purchase)} с 1 ${unitLabel}`
              )
            ) : suggested ? (
              <button type="button" onClick={() => patch({ wholesale_price: String(suggested) })} className="font-semibold text-accent cursor-pointer">
                Поставить опт {formatTenge(suggested)}: закуп + 25%
              </button>
            ) : undefined
          }
        >
          <FormRow label={`Цена опт за 1 ${unitLabel}, ₸`} htmlFor="np-wholesale">
            <MoneyInput
              ref={priceRef}
              id="np-wholesale"
              value={draft.wholesale_price}
              onChange={(v) => patch({ wholesale_price: v })}
              placeholder="Обязательно"
              className="t-input w-full tabular-nums !font-semibold"
            />
          </FormRow>
          <FormRow label="Закуп, ₸" htmlFor="np-purchase">
            <MoneyInput
              id="np-purchase"
              value={draft.purchase_price}
              onChange={(v) => patch({ purchase_price: v })}
              placeholder="Не указан"
              className="t-input w-full tabular-nums"
            />
          </FormRow>
        </FormGroup>

        <FormGroup>
          <FormRow label={`На складе сейчас, ${unitLabel}`} htmlFor="np-stock">
            <Stepper
              id="np-stock"
              label="Остаток"
              min={0}
              max={MAX_STOCK}
              value={draft.stock || '0'}
              onChange={(v) => patch({ stock: v })}
            />
          </FormRow>
        </FormGroup>

        <FormMore storageKey="new-product" summary={summary} reveal={revealMore}>
          <FormRow label="Категория" htmlFor="np-cat">
            <CreatableSelect
              id="np-cat"
              ariaLabel="Категория"
              title="Категория"
              value={draft.category}
              onChange={(v) => edit('category', v)}
              options={categoryNames.map((c) => ({ value: c }))}
              emptyLabel="Без категории"
              newLabel="+ Новая категория…"
            />
          </FormRow>
          <FormRow label="Полка" htmlFor="np-shelf">
            <input
              id="np-shelf"
              value={draft.shelf}
              maxLength={40}
              onChange={(e) => edit('shelf', e.target.value)}
              placeholder="А-01"
              className="t-input w-full"
            />
          </FormRow>
          <FormRow label="Бренд" htmlFor="np-brand">
            <input
              id="np-brand"
              value={draft.brand}
              maxLength={80}
              onChange={(e) => edit('brand', e.target.value)}
              placeholder="Не указан"
              className="t-input w-full"
            />
          </FormRow>
          <FormRow label="Вариант" htmlFor="np-variant">
            <VariantPicker id="np-variant" value={draft.variant} onChange={(v) => edit('variant', v)} />
          </FormRow>
          <UnitRow
            id="np-unit"
            value={draft.unit}
            suggestion={unitHint}
            autoApplied={!unitTouched && Boolean(unitHint?.strong)}
            onChange={(u) => {
              setUnitTouched(true);
              edit('unit', u);
            }}
          />
          <FormRow
            label={`В коробке, ${unitLabel}`}
            htmlFor="np-pack"
            note={
              packHint > 1 && n.pack === 1 ? (
                <button type="button" onClick={() => patch({ pack_size: String(packHint) })} className="font-semibold text-accent cursor-pointer">
                  Обычно {packHint}. Поставить
                </button>
              ) : undefined
            }
          >
            <input
              ref={packRef}
              id="np-pack"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_PACK}
              value={draft.pack_size}
              onFocus={(e) => e.target.select()}
              onChange={(e) => edit('pack_size', e.target.value)}
              className="t-input w-full tabular-nums"
            />
          </FormRow>
          <FormRow label="Штрихкод коробки" htmlFor="np-box">
            <input
              id="np-box"
              data-scan
              inputMode="numeric"
              value={draft.box_barcode}
              onChange={(e) => patch({ box_barcode: cleanBarcodeInput(e.target.value) })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
              }}
              placeholder="Если есть"
              className="t-input w-full tabular-nums"
            />
          </FormRow>
          {start.barcode && (
            <FormRow label="Штрихкод штуки" htmlFor="np-barcode">
              <input
                id="np-barcode"
                data-scan
                inputMode="numeric"
                value={draft.barcode}
                onChange={(e) => patch({ barcode: cleanBarcodeInput(e.target.value) })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault();
                }}
                className="t-input w-full tabular-nums"
              />
            </FormRow>
          )}
          <FormRow label="Крупный опт, ₸" htmlFor="np-bulk">
            <MoneyInput
              id="np-bulk"
              value={draft.bulk_price}
              onChange={(v) => patch({ bulk_price: v })}
              placeholder="Как опт"
              className="t-input w-full tabular-nums"
            />
          </FormRow>
          <FormRow label="Артикул" htmlFor="np-sku">
            <input
              id="np-sku"
              value={draft.sku}
              maxLength={60}
              onChange={(e) => patch({ sku: e.target.value })}
              placeholder="Создадим сами"
              className="t-input w-full"
            />
          </FormRow>
          <FormRow label={`Предупредить, когда меньше, ${unitLabel}`} htmlFor="np-min">
            <input
              id="np-min"
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_STOCK}
              value={draft.min_stock}
              onChange={(e) => patch({ min_stock: e.target.value })}
              className="t-input w-full tabular-nums"
            />
          </FormRow>
          <FormRow label="Спрашивать срок годности при приёмке">
            <Switch
              size="sm"
              label="Срок годности"
              isLabelHidden
              value={draft.track_expiry}
              onChange={(checked) => patch({ track_expiry: checked })}
            />
          </FormRow>
          <FormRow label="Примечание" htmlFor="np-note" stacked>
            <textarea
              id="np-note"
              rows={2}
              value={draft.note}
              onChange={(e) => patch({ note: e.target.value })}
              placeholder="Условия хранения, поставщик, особенности"
              className="t-input w-full resize-none leading-snug"
            />
          </FormRow>
        </FormMore>
      </form>
    </TarmaqModal>
  );
}
