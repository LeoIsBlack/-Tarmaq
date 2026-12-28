import { flushSync } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import { Trash2 } from 'lucide-react';
import type { Product, ProductBatch, StockMove } from '../types';
import { ApiError, apiFetch, formatDay, formatTenge, formatWhen, markupPercent, whenInline } from '../lib/api';
import { MAX_PACK, MAX_STOCK, barcodeError, cleanBarcodeInput, normalizeBarcode } from '../lib/limits';
import { isSameCode, prettyCode } from '../lib/codes';
import { draftNumbers, draftProblem, isSharedCodeError, saveProductDraft, type ProductCardDraft } from '../lib/productDraft';
import { useAccess } from '../lib/auth';
import { useFormScan } from '../hooks/useFormScan';
import { FormGroup, FormMore, FormRow, MoneyInput, Stepper, TarmaqModal } from './ui';
import { InlineListSkeleton } from './StoreSkeleton';
import { CodeStrip, NameField, PhotoTile } from './ProductIntake';
import { CreatableSelect } from './CreatableSelect';
import { Select } from './Select';
import { ScanButton } from './ScanButton';
import { UnitRow } from './UnitPicker';
import { VariantPicker } from './VariantPicker';
import { confirmDialog } from './ConfirmDialog';

type CardTab = 'about' | 'stock' | 'history';

const MOVE_LABELS: Record<StockMove['type'], string> = {
  receipt: 'Приёмка',
  issue: 'Выдача',
  adjust: 'Пересчёт',
  writeoff: 'Списание',
  initial: 'Ввод остатка'
};
/** «Приёмка ПР-0003», «Ревизия РВ-0001» */
const moveTitle = (m: StockMove) => {
  const kind = m.ref_type === 'stocktake' ? 'Ревизия' : m.ref_type === 'stocktake_undo' ? 'Отмена ревизии' : MOVE_LABELS[m.type] || m.type;
  return [kind, m.ref_number].filter(Boolean).join(' ');
};

export const STOCK_REASONS = {
  set: [
    { value: 'inventory', label: 'Инвентаризация' },
    { value: 'found', label: 'Излишек' },
    { value: 'lost', label: 'Недостача' },
    { value: 'other', label: 'Другое' }
  ],
  writeoff: [
    { value: 'defect', label: 'Брак' },
    { value: 'expired', label: 'Просрочка' },
    { value: 'lost', label: 'Недостача' },
    { value: 'other', label: 'Другое' }
  ]
};

const DAY_MS = 86_400_000;
/** Сколько дней до конца срока; меньше нуля — просрочен */
function daysLeft(isoDate: string): number | null {
  const end = new Date(`${isoDate}T00:00:00`).getTime();
  return Number.isNaN(end) ? null : Math.ceil((end - Date.now()) / DAY_MS);
}

const num = (n: number) => n.toLocaleString('ru-RU');

interface ProductCardProps {
  categoryNames: string[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDelete?: (productId: number) => void;
  /** Отсканировали другой товар, а в этом ничего не меняли */
  onNextScan?: (code: string) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

/** Карточка товара из каталога. Новый товар заводится в NewProductSheet */
export function ProductCardModal({ draft, ...rest }: ProductCardProps & { draft: ProductCardDraft | null }) {
  // Пока окно уезжает, в нём остаётся тот же товар; новый товар — новая карточка с нуля
  const last = useRef<{ draft: ProductCardDraft; key: number } | null>(null);
  if (draft && draft !== last.current?.draft) last.current = { draft, key: (last.current?.key ?? 0) + 1 };
  if (!last.current) return null;
  return <ProductCard key={last.current.key} open={Boolean(draft)} start={last.current.draft} {...rest} />;
}

function ProductCard({
  open,
  start,
  categoryNames,
  onClose,
  onSaved,
  onDelete,
  onNextScan,
  onNotify
}: ProductCardProps & { open: boolean; start: ProductCardDraft }) {
  const acc = useAccess();
  const canEdit = acc.can('catalog');
  const productId = start.id!;
  const [draft, setDraft] = useState(start);
  const [tab, setTab] = useState<CardTab>('about');
  const [saving, setSaving] = useState(false);
  const [revealMore, setRevealMore] = useState(0);
  const nameRef = useRef<HTMLTextAreaElement | null>(null);
  const patch = (p: Partial<ProductCardDraft>) => setDraft((d) => ({ ...d, ...p }));
  /** Остаток меняется отдельно, с причиной, — в «несохранённое» он не входит */
  const changed = useMemo(
    () => JSON.stringify({ ...draft, stock: '' }) !== JSON.stringify({ ...start, stock: '' }),
    [draft, start]
  );

  const n = draftNumbers(draft);
  const unit = draft.unit.trim() || 'шт';
  const code = normalizeBarcode(draft.barcode);
  const stock = Math.floor(Number(draft.stock) || 0);

  // Ещё один штрихкод
  const [addingCode, setAddingCode] = useState(false);
  const [extraCode, setExtraCode] = useState('');
  const [extraQty, setExtraQty] = useState('1');

  /** Есть что сохранять: и код, который ввели, но не нажали «Добавить» */
  const unsaved = changed || Boolean(extraCode.trim());

  /** Карточка вместе с кодом, который ввели, но не нажали «Добавить»; null — с кодом что-то не так */
  const withExtraCode = (raw: string): ProductCardDraft | null => {
    const extra = normalizeBarcode(raw);
    if (!extra) return draft;
    const problem = barcodeError(extra);
    if (problem) {
      onNotify('error', problem);
      return null;
    }
    if ([draft.barcode, draft.box_barcode, ...draft.extra_barcodes.map((x) => x.code)].some((c) => c && isSameCode(normalizeBarcode(c), extra))) {
      onNotify('warning', 'Этот код уже есть у товара', prettyCode(extra));
      return null;
    }
    const qty = Math.max(1, Math.min(MAX_PACK, Math.floor(Number(extraQty) || 1)));
    return { ...draft, extra_barcodes: [...draft.extra_barcodes, { code: extra, qty }] };
  };
  const addExtraCode = (raw = extraCode) => {
    const next = withExtraCode(raw);
    if (!next || next === draft) return;
    setDraft(next);
    setExtraCode('');
    setExtraQty('1');
    setAddingCode(false);
  };

  // Наценка и цена пересчитывают друг друга; пока печатают наценку, показываем её как набрали
  const [markupText, setMarkupText] = useState<string | null>(null);
  const markup = markupPercent(n.wholesale, n.purchase);
  const changeMarkup = (raw: string) => {
    setMarkupText(raw);
    const pct = Number(raw);
    if (raw.trim() && n.purchase > 0 && Number.isFinite(pct) && pct >= -99 && pct <= 5000) {
      patch({ wholesale_price: String(Math.max(1, Math.round(n.purchase * (1 + pct / 100)))) });
    }
  };

  // ---------- История и партии ----------
  const [history, setHistory] = useState<{
    moves: StockMove[];
    batches: ProductBatch[];
    receipts: { receipt_number: string; supplier_name: string; posted_at: string; cost_price: number; qty: number }[];
  } | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const loadHistory = useCallback(async () => {
    setHistoryFailed(false);
    try {
      const res = await apiFetch<NonNullable<typeof history> & { product: Product }>(`/api/products/${productId}/history`);
      setHistory({ moves: res.moves || [], batches: res.batches || [], receipts: res.receipts || [] });
      setDraft((d) => ({ ...d, stock: String(res.product.stock) }));
    } catch {
      setHistoryFailed(true);
    }
  }, [productId]);
  useEffect(() => {
    if (open && tab !== 'about') void loadHistory();
  }, [open, tab, loadHistory]);

  // ---------- Пересчёт и списание ----------
  const [adjust, setAdjust] = useState<{ mode: 'set' | 'writeoff'; qty: string; reason: string; comment: string } | null>(null);
  const adjustRef = useRef<HTMLInputElement | null>(null);
  const adjustQty = Math.max(0, Math.floor(Number(adjust?.qty) || 0));
  const startAdjust = (mode: 'set' | 'writeoff') => {
    flushSync(() => setAdjust({ mode, qty: mode === 'set' ? String(Math.max(0, stock)) : '1', reason: STOCK_REASONS[mode][0].value, comment: '' }));
    adjustRef.current?.focus({ preventScroll: true });
  };
  const submitAdjust = async () => {
    if (!adjust || saving) return;
    setSaving(true);
    try {
      const { product } = await apiFetch<{ product: Product }>(`/api/products/${productId}/stock`, {
        method: 'POST',
        body: JSON.stringify({ mode: adjust.mode, qty: adjustQty, reason: adjust.reason, comment: adjust.comment.trim() })
      });
      patch({ stock: String(product.stock) });
      setAdjust(null);
      await Promise.all([onSaved(), loadHistory()]);
      onNotify('success', adjust.mode === 'writeoff' ? 'Списано' : 'Остаток записан', `На складе ${num(product.stock)} ${product.unit}`);
    } catch (err) {
      onNotify('error', 'Остаток не изменился', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  // ---------- Сохранение ----------
  const save = async (allowShared = false) => {
    if (saving) return;
    const next = withExtraCode(extraCode);
    if (!next) return;
    if (!changed && next === draft) {
      onClose();
      return;
    }
    const problem = draftProblem(next);
    if (problem) {
      setTab('about');
      onNotify('error', problem.message);
      if (problem.field === 'name') nameRef.current?.focus({ preventScroll: true });
      return;
    }
    setSaving(true);
    try {
      const product = await saveProductDraft(next, allowShared);
      if (draft.photo !== start.photo) {
        await apiFetch(`/api/products/${productId}/photo`, {
          ...(draft.photo ? { method: 'POST', body: JSON.stringify({ data: draft.photo }) } : { method: 'DELETE' })
        }).catch((err) =>
          onNotify('warning', 'Карточка сохранена, но фото не загрузилось', err instanceof Error ? err.message : undefined)
        );
      }
      await onSaved();
      onNotify('success', 'Сохранено', product.name);
      onClose();
    } catch (err) {
      if (isSharedCodeError(err) && !allowShared) {
        setSaving(false);
        const ok = await confirmDialog({
          title: 'Такой штрихкод уже есть в каталоге',
          message: `${err.message}. Если это другой вариант того же товара, например «Оригинал» и «Копия», подтвердите: при скане продавец выберет нужный.`,
          confirmLabel: 'Сохранить как вариант',
          cancelLabel: 'Изменить код'
        });
        if (!ok) return;
        if (!draft.variant.trim()) {
          setTab('about');
          setRevealMore((x) => x + 1);
          onNotify('warning', 'Укажите вариант', 'Например «Оригинал» или «Копия», чтобы отличать товары');
          return;
        }
        await save(true);
        return;
      }
      if (err instanceof ApiError && err.code === 'VARIANT_REQUIRED') {
        setTab('about');
        setRevealMore((x) => x + 1);
      }
      onNotify(
        'error',
        'Изменения карточки не сохранились',
        err instanceof Error ? err.message : 'Проверьте связь с сервером и нажмите «Сохранить» ещё раз'
      );
    } finally {
      setSaving(false);
    }
  };

  useFormScan((scanned) => {
    if (saving || isOwnCode(draft, scanned)) return;
    if (!code && tab === 'about') patch({ barcode: scanned });
    else if (changed || adjust) onNotify('warning', 'Сначала сохраните этот товар', 'Потом сканируйте следующий');
    else onNextScan?.(scanned);
  }, open);

  const stopEnter = (e: React.KeyboardEvent) => {
    // Сканер в конце жмёт Enter — карточку он сохранять не должен
    if (e.key === 'Enter') e.preventDefault();
  };
  const stockTone = stock <= 0 ? 'text-danger' : stock <= n.minStock ? 'text-warning' : 'text-ink';
  const more =
    [draft.brand, draft.variant, unit !== 'шт' && unit, draft.sku].filter(Boolean).join(', ') || 'бренд, вариант, артикул';

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      grouped
      title="Товар"
      maxWidthClass="max-w-xl"
      dirty={unsaved || Boolean(adjust)}
      footer={
        adjust ? (
          <>
            <button type="button" onClick={() => setAdjust(null)} className="t-btn-secondary !bg-fill-2">
              Отмена
            </button>
            <button
              type="submit"
              form="product-card-form"
              disabled={saving || (adjust.mode === 'writeoff' && adjustQty < 1)}
              className={adjust.mode === 'writeoff' ? 't-btn-danger' : 't-btn-primary'}
            >
              {saving
                ? 'Записываем…'
                : `${adjust.mode === 'writeoff' ? 'Списать' : 'Записать'} ${num(adjustQty)} ${unit}`}
            </button>
          </>
        ) : (
          <>
            {!canEdit && <span className="mr-auto text-[13px] text-muted">Только просмотр: нет доступа «Товары и остатки»</span>}
            {/* Закрыть можно внизу, под большим пальцем: до крестика наверху на телефоне не дотянуться */}
            <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2">
              {canEdit && unsaved ? 'Отмена' : 'Закрыть'}
            </button>
            {canEdit && unsaved && (
              <button type="submit" form="product-card-form" disabled={saving || !draft.name.trim()} className="t-btn-primary">
                {saving ? 'Сохраняем…' : 'Сохранить'}
              </button>
            )}
          </>
        )
      }
    >
      <form
        id="product-card-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (adjust) void submitAdjust();
          else void save();
        }}
      >
        <div className="form-stack">
          <div className="form-box">
            <div className="flex items-start gap-3.5 px-4 pt-4 pb-3.5">
              <PhotoTile
                photo={draft.photo}
                loading={false}
                disabled={!canEdit}
                onPhoto={(v) => patch({ photo: v })}
                onError={(m) => onNotify('error', 'Фото не подходит', m)}
              />
              <div className="min-w-0 flex-1">
                <NameField
                  id="pc-name"
                  value={draft.name}
                  onChange={(v) => patch({ name: v })}
                  placeholder="Название товара"
                  inputRef={nameRef}
                  readOnly={!canEdit}
                />
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] tabular-nums">
                  <span className={`font-semibold ${stockTone}`}>{stock === 0 ? 'Нет в наличии' : `${num(stock)} ${unit}`}</span>
                  {draft.shelf && <span className="t-shelf">{draft.shelf}</span>}
                  {draft.variant && <span className="text-muted">{draft.variant}</span>}
                </div>
              </div>
            </div>
            {code && (
              <div className="border-t border-line px-4 py-2.5">
                <CodeStrip code={code} />
              </div>
            )}
          </div>

          <SegmentedControl
            label="Разделы карточки"
            layout="fill"
            value={tab}
            onChange={(v) => {
              setTab(v as CardTab);
              setAdjust(null);
            }}
          >
            <SegmentedControlItem value="about" label="О товаре" />
            <SegmentedControlItem value="stock" label="Остаток" />
            <SegmentedControlItem value="history" label="История" />
          </SegmentedControl>

          {tab === 'about' && (
            <fieldset disabled={!canEdit} className="form-stack">
              {acc.canPrice && (
                <FormGroup
                  title="Цены"
                  note={
                    n.purchase > 0 && n.wholesale > 0 ? (
                      n.wholesale < n.purchase ? (
                        <span className="font-medium text-danger">Опт ниже закупа: продажа в убыток.</span>
                      ) : (
                        `Прибыль ${formatTenge(n.wholesale - n.purchase)} с 1 ${unit}${
                          n.pack > 1 ? `, коробка стоит ${formatTenge(n.wholesale * n.pack)}` : ''
                        }`
                      )
                    ) : undefined
                  }
                >
                  <FormRow label={`Опт за 1 ${unit}, ₸`} htmlFor="pc-wholesale">
                    <MoneyInput
                      id="pc-wholesale"
                      value={draft.wholesale_price}
                      onChange={(v) => {
                        setMarkupText(null);
                        patch({ wholesale_price: v });
                      }}
                      placeholder="Обязательно"
                      className="t-input w-full tabular-nums !font-semibold"
                    />
                  </FormRow>
                  <FormRow label="Закуп, ₸" htmlFor="pc-purchase">
                    <MoneyInput
                      id="pc-purchase"
                      value={draft.purchase_price}
                      onChange={(v) => {
                        setMarkupText(null);
                        patch({ purchase_price: v });
                      }}
                      placeholder="Придёт из приёмки"
                      className="t-input w-full tabular-nums"
                    />
                  </FormRow>
                  {n.purchase > 0 && (
                    <FormRow label="Наценка, %" htmlFor="pc-markup">
                      <input
                        id="pc-markup"
                        type="number"
                        inputMode="decimal"
                        step="any"
                        value={markupText ?? (markup !== null ? String(markup) : '')}
                        onChange={(e) => changeMarkup(e.target.value)}
                        onBlur={() => setMarkupText(null)}
                        className="t-input w-full tabular-nums"
                      />
                    </FormRow>
                  )}
                  <FormRow label="Крупный опт, ₸" htmlFor="pc-bulk">
                    <MoneyInput
                      id="pc-bulk"
                      value={draft.bulk_price}
                      onChange={(v) => patch({ bulk_price: v })}
                      placeholder="Как опт"
                      className="t-input w-full tabular-nums"
                    />
                  </FormRow>
                </FormGroup>
              )}

              <FormGroup>
                <FormRow label="Полка" htmlFor="pc-shelf">
                  <input
                    id="pc-shelf"
                    value={draft.shelf}
                    maxLength={40}
                    onChange={(e) => patch({ shelf: e.target.value })}
                    placeholder="А-01"
                    className="t-input w-full"
                  />
                </FormRow>
                <FormRow label="Категория" htmlFor="pc-cat">
                  <CreatableSelect
                    id="pc-cat"
                    ariaLabel="Категория"
                    title="Категория"
                    value={draft.category}
                    onChange={(v) => patch({ category: v })}
                    options={categoryNames.map((c) => ({ value: c }))}
                    emptyLabel="Без категории"
                    newLabel="+ Новая категория…"
                  />
                </FormRow>
              </FormGroup>

              <FormGroup
                title="Штрихкоды"
                note={code ? undefined : 'Без штрихкода товар не найти сканером. Оставите пустым, программа создаст свой код.'}
              >
                <FormRow label="Штука" htmlFor="pc-bc">
                  <input
                    id="pc-bc"
                    data-scan
                    inputMode="numeric"
                    value={draft.barcode}
                    onChange={(e) => patch({ barcode: cleanBarcodeInput(e.target.value) })}
                    onKeyDown={stopEnter}
                    placeholder="Отсканируйте"
                    className="t-input w-full tabular-nums"
                  />
                  {canEdit && (
                    <ScanButton
                      onCode={(c) => patch({ barcode: c })}
                      title="Отсканировать код штуки"
                      className="t-btn-secondary t-btn-sm"
                    />
                  )}
                </FormRow>
                <FormRow label="Коробка" htmlFor="pc-box-bc">
                  <input
                    id="pc-box-bc"
                    data-scan
                    inputMode="numeric"
                    value={draft.box_barcode}
                    onChange={(e) => patch({ box_barcode: cleanBarcodeInput(e.target.value) })}
                    onKeyDown={stopEnter}
                    placeholder="Если есть"
                    className="t-input w-full tabular-nums"
                  />
                  {canEdit && (
                    <ScanButton
                      onCode={(c) => patch({ box_barcode: c })}
                      title="Отсканировать код коробки"
                      className="t-btn-secondary t-btn-sm"
                    />
                  )}
                </FormRow>
                <FormRow label={`В коробке, ${unit}`} htmlFor="pc-pack">
                  <input
                    id="pc-pack"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_PACK}
                    value={draft.pack_size}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => patch({ pack_size: e.target.value })}
                    className="t-input w-full tabular-nums"
                  />
                </FormRow>
                {draft.extra_barcodes.map((eb) => (
                  <div key={eb.code} className="form-item">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] tabular-nums text-ink">{prettyCode(eb.code)}</span>
                      <span className="block text-[13px] text-muted">
                        Один скан добавляет {num(eb.qty)} {unit}
                      </span>
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => patch({ extra_barcodes: draft.extra_barcodes.filter((x) => x.code !== eb.code) })}
                        aria-label={`Удалить код ${eb.code}`}
                        className="-mr-1 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] font-medium text-muted cursor-pointer hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-4 w-4 shrink-0" />
                        <span>Удалить</span>
                      </button>
                    )}
                  </div>
                ))}
                {addingCode && (
                  <>
                    <FormRow label="Новый код" htmlFor="pc-extra">
                      <input
                        id="pc-extra"
                        data-scan
                        inputMode="numeric"
                        value={extraCode}
                        onChange={(e) => setExtraCode(cleanBarcodeInput(e.target.value))}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return;
                          e.preventDefault();
                          addExtraCode();
                        }}
                        placeholder="Отсканируйте"
                        className="t-input w-full tabular-nums"
                      />
                      <ScanButton onCode={(c) => addExtraCode(c)} title="Отсканировать ещё один код" className="t-btn-secondary t-btn-sm" />
                    </FormRow>
                    <FormRow label={`Один скан добавляет, ${unit}`} htmlFor="pc-extra-qty">
                      <input
                        id="pc-extra-qty"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={MAX_PACK}
                        value={extraQty}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => setExtraQty(e.target.value)}
                        className="t-input w-full tabular-nums"
                      />
                    </FormRow>
                  </>
                )}
                {canEdit && draft.extra_barcodes.length < 20 && (
                  <button
                    type="button"
                    onClick={() => (addingCode && extraCode ? addExtraCode() : setAddingCode(!addingCode))}
                    className="form-more font-medium text-accent"
                  >
                    {!addingCode ? 'Добавить ещё один код' : extraCode ? 'Добавить этот код' : 'Не добавлять'}
                  </button>
                )}
              </FormGroup>

              <FormMore storageKey="product-card" summary={more} reveal={revealMore}>
                <FormRow label="Бренд" htmlFor="pc-brand">
                  <input
                    id="pc-brand"
                    value={draft.brand}
                    maxLength={80}
                    onChange={(e) => patch({ brand: e.target.value })}
                    placeholder="Не указан"
                    className="t-input w-full"
                  />
                </FormRow>
                <FormRow label="Вариант" htmlFor="pc-variant">
                  <VariantPicker id="pc-variant" value={draft.variant} onChange={(v) => patch({ variant: v })} />
                </FormRow>
                <UnitRow id="pc-unit" value={draft.unit} onChange={(u) => patch({ unit: u })} />
                <FormRow label="Артикул" htmlFor="pc-sku">
                  <input
                    id="pc-sku"
                    value={draft.sku}
                    maxLength={60}
                    onChange={(e) => patch({ sku: e.target.value })}
                    placeholder="Не указан"
                    className="t-input w-full"
                  />
                </FormRow>
                <FormRow label="Спрашивать срок годности при приёмке">
                  <Switch
                    size="sm"
                    label="Срок годности"
                    isLabelHidden
                    isDisabled={!canEdit}
                    value={draft.track_expiry}
                    onChange={(checked) => patch({ track_expiry: checked })}
                  />
                </FormRow>
                <FormRow label="Примечание" htmlFor="pc-note" stacked>
                  <textarea
                    id="pc-note"
                    rows={2}
                    maxLength={500}
                    value={draft.note}
                    onChange={(e) => patch({ note: e.target.value })}
                    placeholder="Условия хранения, поставщик, особенности"
                    className="t-input w-full resize-none leading-snug"
                  />
                </FormRow>
              </FormMore>

              {onDelete && acc.canPrice && (
                <div className="form-box">
                  <button type="button" onClick={() => onDelete(productId)} className="form-more !justify-center font-medium text-danger">
                    Удалить товар
                  </button>
                </div>
              )}
            </fieldset>
          )}

          {tab === 'stock' && (
            <fieldset disabled={!canEdit} className="form-stack">
              <FormGroup note="Приход оформляется в «Приёмке», а здесь правят расхождения. Каждая правка попадёт в историю.">
                <div className="px-4 pt-3.5 pb-3">
                  <div className="text-[13px] text-muted">На складе</div>
                  <div className={`text-[30px] font-bold leading-9 tracking-tight tabular-nums ${stockTone}`}>
                    {num(stock)} {unit}
                  </div>
                  <div className="text-[13px] leading-[18px] text-muted tabular-nums">
                    {[
                      n.pack > 1 && stock >= n.pack && `${num(Math.floor(stock / n.pack))} кор. по ${num(n.pack)}`,
                      stock > 0 && n.wholesale > 0 && `по опту ${formatTenge(stock * n.wholesale)}`,
                      stock > 0 && acc.seesCosts && n.purchase > 0 && `по закупу ${formatTenge(stock * n.purchase)}`
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </div>
                </div>
                {!adjust && canEdit && (
                  <>
                    <button type="button" onClick={() => startAdjust('set')} className="form-more font-medium text-accent">
                      Пересчитать остаток
                    </button>
                    {stock > 0 && (
                      <button type="button" onClick={() => startAdjust('writeoff')} className="form-more font-medium text-accent">
                        Списать брак или недостачу
                      </button>
                    )}
                  </>
                )}
              </FormGroup>

              {adjust && (
                <FormGroup
                  title={adjust.mode === 'writeoff' ? 'Списание' : 'Пересчёт'}
                  note={
                    adjust.mode === 'writeoff'
                      ? adjustQty > stock
                        ? <span className="text-danger">На складе только {num(stock)} {unit}.</span>
                        : `Останется ${num(stock - adjustQty)} ${unit}.`
                      : adjustQty === stock
                      ? 'Совпадает с тем, что в программе.'
                      : `В программе ${num(stock)} ${unit}, это на ${num(Math.abs(adjustQty - stock))} ${unit} ${adjustQty > stock ? 'меньше' : 'больше'}, чем есть на самом деле.`
                  }
                >
                  <FormRow
                    label={adjust.mode === 'writeoff' ? `Сколько списать, ${unit}` : `Сколько на самом деле, ${unit}`}
                    htmlFor="pc-adjust"
                  >
                    <Stepper
                      id="pc-adjust"
                      inputRef={adjustRef}
                      label="Количество"
                      min={adjust.mode === 'writeoff' ? 1 : 0}
                      max={adjust.mode === 'writeoff' ? Math.max(1, stock) : MAX_STOCK}
                      value={adjust.qty}
                      onChange={(v) => setAdjust({ ...adjust, qty: v })}
                    />
                  </FormRow>
                  <FormRow label="Причина" htmlFor="pc-reason">
                    <Select
                      id="pc-reason"
                      ariaLabel="Причина"
                      title="Причина"
                      className="w-full"
                      value={adjust.reason}
                      onChange={(v) => setAdjust({ ...adjust, reason: v })}
                      options={STOCK_REASONS[adjust.mode]}
                    />
                  </FormRow>
                  <FormRow label="Комментарий" htmlFor="pc-comment">
                    <input
                      id="pc-comment"
                      value={adjust.comment}
                      maxLength={200}
                      onChange={(e) => setAdjust({ ...adjust, comment: e.target.value })}
                      placeholder="Необязательно"
                      className="t-input w-full"
                    />
                  </FormRow>
                </FormGroup>
              )}

              <FormGroup note="Столько или меньше, и товар попадёт в «Заканчиваются».">
                <FormRow label={`Предупредить, когда останется, ${unit}`} htmlFor="pc-min">
                  <input
                    id="pc-min"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_STOCK}
                    value={draft.min_stock}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => patch({ min_stock: e.target.value })}
                    className="t-input w-full tabular-nums"
                  />
                </FormRow>
              </FormGroup>

              {history && history.batches.length > 0 && (
                <FormGroup title="Партии и сроки годности">
                  {history.batches.map((b) => {
                    const left = b.expiry_date ? daysLeft(b.expiry_date) : null;
                    return (
                      <div key={b.id} className="form-item">
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] tabular-nums text-ink">
                            {b.expiry_date ? `Годен до ${formatDay(b.expiry_date)}` : 'Срок не указан'}
                          </span>
                          <span className="block truncate text-[13px] text-muted">
                            {[b.receipt_number, b.batch && `партия ${b.batch}`].filter(Boolean).join(', ')}
                          </span>
                        </span>
                        <span className="shrink-0 text-right tabular-nums">
                          <span className="block text-[15px] text-ink">
                            {num(b.qty)} {unit}
                          </span>
                          {left !== null && left <= 30 && (
                            <span className={`block text-[13px] font-medium ${left < 0 ? 'text-danger' : 'text-warning'}`}>
                              {left < 0 ? 'Просрочено' : left === 0 ? 'Последний день' : `Осталось ${left} дн.`}
                            </span>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </FormGroup>
              )}
            </fieldset>
          )}

          {tab === 'history' &&
            (historyFailed ? (
              <div className="form-box">
                <div className="px-4 py-8 text-center space-y-2">
                  <div className="text-[15px] font-semibold text-ink">Не удалось загрузить историю движения товара</div>
                  <div className="text-[13px] text-muted">Проверьте связь с сервером и обновите вкладку.</div>
                  <button type="button" onClick={() => void loadHistory()} className="t-btn-secondary mt-1">
                    Повторить загрузку
                  </button>
                </div>
              </div>
            ) : !history ? (
              <div className="form-box">
                <InlineListSkeleton label="Загружаем историю товара…" rows={3} />
              </div>
            ) : (
              <>
                {acc.seesCosts && history.receipts.length > 0 && (
                  <FormGroup title="Почём привозили">
                    {history.receipts.map((r, i) => (
                      <div key={`${r.receipt_number}-${i}`} className="form-item">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] text-ink">{r.supplier_name || 'Без поставщика'}</span>
                          <span className="block truncate text-[13px] text-muted">
                            {r.receipt_number}, {whenInline(r.posted_at)}
                          </span>
                        </span>
                        <span className="shrink-0 text-right tabular-nums">
                          <span className="block text-[15px] font-semibold text-ink">
                            {r.cost_price > 0 ? formatTenge(r.cost_price) : 'Без цены'}
                          </span>
                          <span className="block text-[13px] text-muted">
                            {num(r.qty)} {unit}
                          </span>
                        </span>
                      </div>
                    ))}
                  </FormGroup>
                )}
                <FormGroup title="Движение по складу">
                  {history.moves.length === 0 ? (
                    <div className="px-4 py-8 text-center text-[15px] text-muted">Товар ещё не приходил и не уходил</div>
                  ) : (
                    history.moves.map((m) => (
                      <div key={m.id} className="form-item">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] text-ink">
                            {moveTitle(m)}
                          </span>
                          <span className="line-clamp-2 text-[13px] text-muted">
                            {[formatWhen(m.created_at), m.user_name, m.note !== MOVE_LABELS[m.type] && m.note !== moveTitle(m) && m.note].filter(Boolean).join(', ')}
                          </span>
                        </span>
                        <span className="shrink-0 text-right tabular-nums">
                          <span className={`block text-[15px] font-semibold ${m.qty > 0 ? 'text-success' : 'text-ink'}`}>
                            {m.qty > 0 ? `+${num(m.qty)}` : `−${num(Math.abs(m.qty))}`} {unit}
                          </span>
                          <span className="block text-[13px] text-muted">стало {num(m.stock_after)}</span>
                        </span>
                      </div>
                    ))
                  )}
                </FormGroup>
              </>
            ))}
        </div>
      </form>
    </TarmaqModal>
  );
}

/** Код этого же товара: штуки, коробки или один из добавленных */
function isOwnCode(draft: ProductCardDraft, scanned: string): boolean {
  return [draft.barcode, draft.box_barcode, ...draft.extra_barcodes.map((x) => x.code)].some(
    (c) => c && isSameCode(normalizeBarcode(c), scanned)
  );
}
