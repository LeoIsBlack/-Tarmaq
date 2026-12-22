import { useEffect, useMemo, useRef, useState } from 'react';
import { Package } from 'lucide-react';
import type { Product, ReceiptDetails, ReceiptItem } from '../types';
import { apiFetch, formatTenge, hasPhysicalKeyboard, productLabel, showName } from '../lib/api';
import { MAX_LINE_QTY, MAX_PACK, MAX_PRICE, barcodeError, cleanBarcodeInput, normalizeBarcode } from '../lib/limits';
import { isBoxCodeOf, isSameCode, matchCode } from '../lib/codes';
import { findSimilarProducts } from '../lib/productMatch';
import { suggestUnit } from '../lib/units';
import { useBarcodeProduct, type FoundFields } from '../hooks/useBarcodeProduct';
import { useFormScan } from '../hooks/useFormScan';
import { FormGroup, FormMore, FormRow, Stepper, TarmaqModal } from './ui';
import { ProductIntakeCard } from './ProductIntake';
import { ScanButton } from './ScanButton';
import { CreatableSelect } from './CreatableSelect';
import { UnitRow } from './UnitPicker';
import { VariantPicker } from './VariantPicker';

interface Draft extends FoundFields {
  barcode: string;
  box_barcode: string;
  qty: string;
  cost: string;
}

function startDraft(item: ReceiptItem | null, prefill: { code?: string; name?: string }): Draft {
  return {
    name: item?.product_name ?? prefill.name ?? '',
    brand: item?.brand ?? '',
    variant: item?.variant ?? '',
    category: item?.category ?? '',
    shelf: item?.shelf ?? '',
    unit: item?.unit || 'шт',
    pack_size: String(item?.pack_size || 1),
    photo: item?.photo ?? '',
    barcode: item?.barcode ?? prefill.code ?? '',
    box_barcode: item?.box_barcode ?? '',
    qty: String(item?.qty || 1),
    cost: item?.cost_price ? String(item.cost_price) : ''
  };
}

const vibrate = (pattern: number | number[]) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* нет вибро */
  }
};

interface ReceiptItemSheetProps {
  open: boolean;
  receiptId: number;
  /** Правим новый товар, который уже в приёмке; null — добавляем */
  item: ReceiptItem | null;
  prefill: { code?: string; name?: string };
  products: Product[];
  seesCosts: boolean;
  onClose: () => void;
  /** Сохранено: свежая приёмка, строка и на сколько она пополнилась */
  onSaved: (details: ReceiptDetails, itemId: number, delta: number) => void;
  /** Товар уже есть в каталоге — добавить его, а не дубль. bindCode — запомнить за ним и этот штрихкод */
  onAddExisting: (p: Product, qty: number, bindCode: string) => Promise<void>;
  /** Отсканировали следующий товар: этот уже сохранён */
  onNextScan: (code: string) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

/**
 * Новый товар в приёмке. Отсканировали — название и фото нашлись сами, осталось количество.
 * Сканер работает и здесь: тот же код — ещё одна штука, другой — этот товар сохраняется и открывается следующий.
 * Монтируется заново на каждое открытие (key), поэтому начальные значения берёт один раз.
 */
export function ReceiptItemSheet({
  open,
  receiptId,
  item,
  prefill,
  products,
  seesCosts,
  onClose,
  onSaved,
  onAddExisting,
  onNextScan,
  onNotify
}: ReceiptItemSheetProps) {
  const [draft, setDraft] = useState<Draft>(() => startDraft(item, prefill));
  const [saving, setSaving] = useState(false);
  const [dupDismissed, setDupDismissed] = useState(false);
  const [unitTouched, setUnitTouched] = useState(Boolean(item));
  const nameRef = useRef<HTMLTextAreaElement | null>(null);
  const qtyRef = useRef<HTMLInputElement | null>(null);
  const packRef = useRef<HTMLInputElement | null>(null);
  const [revealMore, setRevealMore] = useState(0);

  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const code = normalizeBarcode(draft.barcode);
  const lookup = useBarcodeProduct({ code, enabled: open && !item, fields: draft, onFill: patch });
  /** Поле исправили руками */
  const edit = (field: keyof FoundFields, value: string) => {
    lookup.touch(field);
    patch({ [field]: value });
  };

  const categories = useMemo(
    () =>
      Array.from(new Set(products.map((p) => (p.category || '').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'ru')
      ),
    [products]
  );

  // Единицу подставляем по явным словам в названии («развес», «метраж»), пока её не выбрали руками
  const unitHint = useMemo(() => suggestUnit(draft.name, draft.category, products), [draft.name, draft.category, products]);
  useEffect(() => {
    if (unitTouched || lookup.isAuto('unit')) return;
    patch({ unit: unitHint?.strong ? unitHint.unit : 'шт' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitHint, unitTouched]);

  // Название нашлось — курсор в количестве: набрал число, Enter — готово. Не нашлось — в названии.
  // На телефоне курсор ставим только туда, где без набора не обойтись: иначе клавиатура закроет пол-экрана
  const { status } = lookup;
  useEffect(() => {
    if (!open) return;
    if (status === 'found') {
      if (hasPhysicalKeyboard()) qtyRef.current?.focus();
    } else if (status === 'unknown' || status === 'offline' || status === 'internal') {
      if (!nameRef.current?.value) nameRef.current?.focus();
    }
  }, [open, status]);
  useEffect(() => {
    if (open && !code && hasPhysicalKeyboard()) nameRef.current?.focus();
    // только при открытии
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Дубли: штрихкод уже есть у товара каталога или название почти то же
  const owner = useMemo(
    () => (open && /^\d{8,14}$/.test(code) ? matchCode(products, code)[0]?.product ?? null : null),
    [open, code, products]
  );
  const similar = useMemo(
    () => (open && !item && !owner ? findSimilarProducts(draft.name, products) : []),
    [open, item, owner, draft.name, products]
  );
  const existing = item || dupDismissed ? [] : owner ? [owner] : similar;
  const canBind = !owner && /^\d{8,14}$/.test(code);

  const qty = Math.max(1, Math.min(MAX_LINE_QTY, Math.floor(Number(draft.qty) || 1)));
  const pack = Math.max(1, Math.min(MAX_PACK, Math.floor(Number(draft.pack_size) || 1)));
  const cost = Math.max(0, Number(draft.cost) || 0);
  const ready = draft.name.trim() !== '';

  const save = async (): Promise<boolean> => {
    if (!ready || saving) return false;
    const problem =
      barcodeError(code) ||
      barcodeError(normalizeBarcode(draft.box_barcode), 'Штрихкод коробки') ||
      (cost > MAX_PRICE ? `Закуп не больше ${formatTenge(MAX_PRICE)}` : null);
    if (problem) {
      onNotify('error', problem);
      return false;
    }
    setSaving(true);
    try {
      const common = {
        variant: draft.variant.trim(),
        brand: draft.brand.trim(),
        barcode: code,
        box_barcode: normalizeBarcode(draft.box_barcode),
        pack_size: pack,
        unit: draft.unit.trim() || 'шт',
        category: draft.category.trim(),
        shelf: draft.shelf.trim(),
        cost_price: cost
      };
      let details: ReceiptDetails;
      let itemId: number;
      if (item) {
        itemId = item.id;
        details = await apiFetch<ReceiptDetails>(`/api/receipts/${receiptId}/items/${item.id}`, {
          method: 'PUT',
          body: JSON.stringify({ ...common, product_name: draft.name.trim(), qty })
        });
      } else {
        const res = await apiFetch<ReceiptDetails & { scanned_item_id: number }>(`/api/receipts/${receiptId}/items`, {
          method: 'POST',
          body: JSON.stringify({ qty, new_product: { ...common, name: draft.name.trim() } })
        });
        details = res;
        itemId = res.scanned_item_id;
      }
      // Товар уже сохранён: если фото не прошло, приёмка просто останется без него
      const photoUrl = `/api/receipts/${receiptId}/items/${itemId}/photo`;
      try {
        if (draft.photo.startsWith('data:')) {
          details = await apiFetch<ReceiptDetails>(photoUrl, { method: 'POST', body: JSON.stringify({ data: draft.photo }) });
        } else if (item?.photo && !draft.photo) {
          details = await apiFetch<ReceiptDetails>(photoUrl, { method: 'DELETE' });
        }
      } catch (err) {
        onNotify('warning', 'Товар сохранён, но фото не загрузилось', err instanceof Error ? err.message : undefined);
      }
      onSaved(details, itemId, item ? 0 : qty);
      onNotify('success', item ? 'Товар изменён' : `Добавлено: ${qty.toLocaleString('ru-RU')} ${common.unit}`, draft.name.trim());
      return true;
    } catch (err) {
      onNotify('error', item ? 'Не сохранилось' : 'Не удалось добавить товар', err instanceof Error ? err.message : undefined);
      return false;
    } finally {
      setSaving(false);
    }
  };

  // ---------- Сканер внутри листа ----------
  // Следующий товар отсканировали, пока этот ещё ищется: дождёмся ответа и сохраним
  const nextCode = useRef<string | null>(null);
  const finishAndGo = async (next: string) => {
    if (!ready || lookup.needsChoice) {
      vibrate([60, 40, 60]);
      onNotify('warning', ready ? 'Сначала выберите название' : 'Сначала назовите этот товар', 'Потом сканируйте следующий');
      if (!ready) nameRef.current?.focus();
      return;
    }
    if (await save()) onNextScan(next);
  };
  useEffect(() => {
    const next = nextCode.current;
    if (status === 'loading' || !next) return;
    nextCode.current = null;
    void finishAndGo(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useFormScan((scanned) => {
    if (saving) return;
    if (isSameCode(scanned, code)) {
      patch({ qty: String(Math.min(MAX_LINE_QTY, qty + 1)) });
      vibrate(25);
    } else if (draft.box_barcode && isSameCode(scanned, normalizeBarcode(draft.box_barcode))) {
      patch({ qty: String(Math.min(MAX_LINE_QTY, qty + pack)) });
      vibrate(25);
    } else if (!code) {
      patch({ barcode: scanned });
      vibrate(25);
    } else if (isBoxCodeOf(scanned, code)) {
      patch({ box_barcode: scanned });
      onNotify('info', 'Это код коробки', 'Укажите, сколько штук внутри');
      setRevealMore((n) => n + 1);
      window.setTimeout(() => packRef.current?.focus(), 60);
    } else if (item) {
      vibrate([60, 40, 60]);
      onNotify('warning', 'Сначала сохраните этот товар', 'Потом сканируйте следующий');
    } else if (status === 'loading') {
      nextCode.current = scanned;
    } else {
      void finishAndGo(scanned);
    }
  }, open);

  const unitLabel = draft.unit.trim() || 'шт';
  const packHint = lookup.choices[Math.max(0, lookup.chosen)]?.pack || 0;
  const summary =
    [
      draft.category,
      draft.shelf && `полка ${draft.shelf}`,
      unitLabel !== 'шт' && unitLabel,
      pack > 1 && `в коробке ${pack}`,
      draft.variant
    ]
      .filter(Boolean)
      .join(', ') || 'категория, полка, коробка';

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      grouped
      title={item ? 'Изменить товар' : 'Новый товар'}
      maxWidthClass="max-w-lg"
      dirty={!item && (ready || Boolean(code))}
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button type="submit" form="receipt-item-form" disabled={saving || !ready} className="t-btn-primary">
            {saving ? 'Сохраняем…' : item ? 'Сохранить' : `Добавить ${qty.toLocaleString('ru-RU')} ${unitLabel}`}
          </button>
        </>
      }
    >
      <form
        id="receipt-item-form"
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
          {!prefill.code && !item?.barcode && (
            <div className="border-t border-line">
              <FormRow label="Штрихкод" htmlFor="ri-barcode" note={draft.barcode ? undefined : 'Нет штрихкода? Оставьте пустым, программа создаст свой.'}>
                <input
                  id="ri-barcode"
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
          <FormGroup
            title={owner ? 'Этот штрихкод уже есть в каталоге' : 'Похоже, такой товар уже есть в каталоге'}
            note={canBind ? 'Если это он, добавим его и запомним новый штрихкод.' : undefined}
          >
            {existing.map((p) => (
              <div key={p.id} className="form-item">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-fill">
                  {p.photo ? <img src={p.photo} alt="" className="h-full w-full object-cover" /> : <Package className="h-5 w-5 text-faint" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[15px] font-medium leading-snug text-ink">{showName(productLabel(p))}</span>
                  <span className="block truncate text-[13px] text-muted tabular-nums">
                    Остаток {p.stock.toLocaleString('ru-RU')} {p.unit}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    await onAddExisting(p, qty, canBind ? code : '');
                    setSaving(false);
                  }}
                  className="t-btn-secondary t-btn-sm shrink-0"
                >
                  Добавить его
                </button>
              </div>
            ))}
            {!owner && (
              <button type="button" onClick={() => setDupDismissed(true)} className="form-more text-accent">
                Это другой товар
              </button>
            )}
          </FormGroup>
        )}

        <FormGroup>
          <FormRow label={`Количество, ${unitLabel}`} htmlFor="ri-qty">
            <Stepper id="ri-qty" inputRef={qtyRef} label="Количество" value={draft.qty} onChange={(v) => patch({ qty: v })} />
          </FormRow>
          {seesCosts && (
            <FormRow
              label={`Закуп за 1 ${unitLabel}, ₸`}
              htmlFor="ri-cost"
              note={cost > 0 ? `Всего ${formatTenge(cost * qty)}` : undefined}
            >
              <input
                id="ri-cost"
                type="number"
                inputMode="decimal"
                min={0}
                max={MAX_PRICE}
                step="any"
                value={draft.cost}
                onChange={(e) => patch({ cost: e.target.value })}
                placeholder="Заполнит офис"
                className="t-input w-full tabular-nums"
              />
            </FormRow>
          )}
        </FormGroup>

        <FormMore storageKey="receipt-item" summary={summary} reveal={revealMore}>
          <FormRow label="Категория" htmlFor="ri-cat">
            <CreatableSelect
              id="ri-cat"
              ariaLabel="Категория"
              title="Категория"
              value={draft.category}
              onChange={(v) => edit('category', v)}
              options={categories.map((c) => ({ value: c }))}
              emptyLabel="Без категории"
              newLabel="+ Новая категория…"
            />
          </FormRow>
          <FormRow label="Полка" htmlFor="ri-shelf">
            <input
              id="ri-shelf"
              value={draft.shelf}
              maxLength={40}
              onChange={(e) => edit('shelf', e.target.value)}
              placeholder="А-01"
              className="t-input w-full"
            />
          </FormRow>
          <FormRow label="Бренд" htmlFor="ri-brand">
            <input
              id="ri-brand"
              value={draft.brand}
              maxLength={80}
              onChange={(e) => edit('brand', e.target.value)}
              placeholder="Не указан"
              className="t-input w-full"
            />
          </FormRow>
          <FormRow label="Вариант" htmlFor="ri-variant">
            <VariantPicker id="ri-variant" value={draft.variant} onChange={(v) => edit('variant', v)} />
          </FormRow>
          <UnitRow
            id="ri-unit"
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
            htmlFor="ri-pack"
            note={
              packHint > 1 && pack === 1 ? (
                <button type="button" onClick={() => patch({ pack_size: String(packHint) })} className="font-semibold text-accent cursor-pointer">
                  Обычно {packHint}. Поставить
                </button>
              ) : undefined
            }
          >
            <input
              ref={packRef}
              id="ri-pack"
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
          <FormRow label="Штрихкод коробки" htmlFor="ri-box">
            <input
              id="ri-box"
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
          {(prefill.code || item?.barcode) && (
            <FormRow label="Штрихкод штуки" htmlFor="ri-barcode">
              <input
                id="ri-barcode"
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
        </FormMore>
      </form>
    </TarmaqModal>
  );
}
