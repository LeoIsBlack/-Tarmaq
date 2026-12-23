import { useEffect, useMemo, useRef, useState } from 'react';
import { Package, PackagePlus, Plus, Search } from 'lucide-react';
import type { Product } from '../types';
import { formatTenge, goodsCount, hasPhysicalKeyboard, productLabel, showName } from '../lib/api';
import { feedbackError, feedbackOk } from '../lib/feedback';
import { normalizeBarcode } from '../lib/limits';
import { matchCode, prettyCode } from '../lib/codes';
import { matchesProduct, searchTokens } from '../lib/search';
import { MoreRow, ProductImage, Stepper, TarmaqModal, useListPart } from './ui';
import { Select } from './Select';
import { useFormScan } from '../hooks/useFormScan';

const ALL = '';
const LOW = '__low';
const MAX_QTY = 99_999;

interface CatalogPickerModalProps {
  open: boolean;
  products: Product[];
  /** Сколько каждого товара уже в приёмке: productId → кол-во */
  inReceipt: Record<number, number>;
  onClose: () => void;
  /** true — добавлено, окно можно закрыть */
  onAdd: (lines: { product: Product; qty: number }[]) => Promise<boolean>;
  /** Товара нет в каталоге — завести новый (с названием или штрихкодом из поиска) */
  onCreateNew: (prefill: { name?: string; code?: string }) => void;
}

const isLow = (p: Product) => p.stock <= Math.max(0, p.min_stock || 0);

/** Окно «Из каталога»: найти товары (поиском, категорией или сканом), отметить количество и добавить разом */
export function CatalogPickerModal({ open, products, inReceipt, onClose, onAdd, onCreateNew }: CatalogPickerModalProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(ALL);
  /** Отмеченное: productId → что стоит в поле количества. Пустое поле — человек стёр число и сейчас наберёт новое */
  const [picked, setPicked] = useState<Record<number, string>>({});
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<{ text: string; code?: string } | null>(null);
  const [scanned, setScanned] = useState<{ id: number; n: number } | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCategory(ALL);
    setPicked({});
    setNotice(null);
    setScanned(null);
    if (hasPhysicalKeyboard()) window.setTimeout(() => searchRef.current?.focus(), 50);
  }, [open]);

  const categories = useMemo(() => {
    const names = new Set<string>();
    for (const p of products) {
      const c = (p.category || '').trim();
      if (c) names.add(c);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [products]);
  const lowCount = useMemo(() => products.filter(isLow).length, [products]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = normalizeBarcode(q);
    let list = products;
    if (category === LOW) list = list.filter(isLow);
    else if (category) list = list.filter((p) => (p.category || '').trim() === category);
    if (q) {
      if (/^\d{6,}$/.test(digits)) {
        list = list.filter(
          (p) =>
            (p.barcode || '').includes(digits) ||
            (p.box_barcode || '').includes(digits) ||
            (p.extra_barcodes || []).some((e) => e.code.includes(digits))
        );
      } else {
        const tokens = searchTokens(q);
        list = list.filter((p) => matchesProduct(p, tokens));
      }
    }
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }, [products, query, category]);
  const page = useListPart(filtered, `${category}|${query}`);

  const setQty = (p: Product, raw: string) => {
    setPicked((prev) => {
      const next = { ...prev };
      const n = Math.min(MAX_QTY, Math.floor(Number(raw)) || 0);
      if (raw === '') next[p.id] = '';
      else if (n > 0) next[p.id] = String(n);
      else delete next[p.id];
      return next;
    });
  };
  const add = (p: Product, units: number) => {
    setPicked((prev) => ({ ...prev, [p.id]: String(Math.min(MAX_QTY, (Number(prev[p.id]) || 0) + units)) }));
  };

  // Скан внутри окна: товар отмечается (+1 штука или +коробка), а не уходит сразу в приёмку
  const handleCode = (raw: string): boolean => {
    const code = normalizeBarcode(raw.trim());
    if (!/^\d{6,}$/.test(code)) return false;
    const hits = matchCode(products, code);
    if (hits.length === 1) {
      const { product, units } = hits[0];
      add(product, units);
      setScanned((prev) => ({ id: product.id, n: (prev?.n || 0) + 1 }));
      setNotice({ text: `+${units} ${product.unit}: ${productLabel(product)}` });
      feedbackOk();
      return true;
    }
    feedbackError();
    if (hits.length > 1) {
      setCategory(ALL);
      setQuery(code);
      setNotice({ text: 'Такой штрихкод у нескольких товаров. Отметьте нужный' });
      return true;
    }
    setNotice({ text: `Штрихкода ${prettyCode(code)} нет в каталоге`, code });
    return true;
  };
  useFormScan((code) => void handleCode(code), open);
  // Отсканировали — показываем строку: видно, что и сколько отметилось
  useEffect(() => {
    if (scanned) listRef.current?.querySelector(`[data-id="${scanned.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [scanned]);

  const pickedLines = useMemo(
    () =>
      Object.entries(picked)
        .map(([id, qty]) => ({ product: products.find((p) => p.id === Number(id)), qty: Number(qty) || 0 }))
        .filter((l): l is { product: Product; qty: number } => Boolean(l.product) && l.qty > 0),
    [picked, products]
  );
  const pickedCount = pickedLines.length;

  const submit = async (): Promise<boolean> => {
    if (adding) return false;
    setAdding(true);
    try {
      return await onAdd(pickedLines);
    } finally {
      setAdding(false);
    }
  };

  /** Отмеченное сначала уходит в приёмку: иначе окно нового товара закрыло бы его без следа */
  const createNew = async (prefill: { name?: string; code?: string }) => {
    if (pickedCount > 0 && !(await submit())) return;
    onCreateNew(prefill);
  };

  const trimmedQuery = query.trim();
  const queryIsCode = /^\d{6,}$/.test(normalizeBarcode(trimmedQuery));

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      title="Из каталога"
      subtitle="Отметьте, что привезли. Можно сканировать"
      maxWidthClass="max-w-2xl"
      dirty={pickedCount > 0}
      onEscape={() => {
        // Esc сначала очищает поиск; с отмеченными товарами окно по Esc не закрывается — только «Отмена» или ×
        if (query) {
          setQuery('');
          return true;
        }
        return pickedCount > 0;
      }}
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button
            type="button"
            onClick={() => void submit().then((ok) => ok && onClose())}
            disabled={pickedCount === 0 || adding}
            className="t-btn-primary"
          >
            {adding ? 'Добавляем…' : pickedCount > 0 ? `Добавить ${goodsCount(pickedCount)}` : 'Добавить'}
          </button>
        </>
      }
    >
      <div className="min-h-[52vh]">
        <div className="sticky top-0 z-10 -mx-5 px-5 pb-2 bg-white space-y-2">
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="h-4 w-4 text-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setNotice(null);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  // Штрихкод набрали руками: отмечаем товар и очищаем поле
                  if (queryIsCode && matchCode(products, normalizeBarcode(trimmedQuery)).length === 1) {
                    handleCode(trimmedQuery);
                    setQuery('');
                  } else if (filtered.length === 1) {
                    add(filtered[0], 1);
                  }
                }}
                placeholder="Название, бренд или штрихкод"
                aria-label="Поиск по каталогу"
                className="t-input w-full !pl-9"
              />
            </div>
            <Select
              ariaLabel="Категория"
              title="Категория"
              value={category}
              onChange={setCategory}
              className="w-full sm:w-[190px]"
              options={[
                { value: ALL, label: 'Все категории' },
                ...(lowCount > 0 ? [{ value: LOW, label: 'Заканчиваются', hint: goodsCount(lowCount) }] : []),
                ...categories.map((c) => ({ value: c, label: c }))
              ]}
            />
          </div>
          {notice && (
            <div className="flex min-h-11 items-center gap-3 rounded-[10px] bg-accent-soft/70 px-3 py-1.5 text-[14px] text-ink" role="status">
              <span className="min-w-0 flex-1 leading-snug">{notice.text}</span>
              {notice.code && (
                <button
                  type="button"
                  disabled={adding}
                  onClick={() => void createNew({ code: notice.code })}
                  className="relative shrink-0 font-semibold text-accent cursor-pointer after:absolute after:-inset-3"
                >
                  Завести товар
                </button>
              )}
            </div>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-3">
            <div className="space-y-1">
              <div className="text-[15px] font-semibold text-ink">
                {products.length === 0
                  ? 'В каталоге пока нет товаров'
                  : `По запросу${trimmedQuery && !queryIsCode ? ` «${trimmedQuery}»` : ''} ничего не найдено`}
              </div>
              <div className="text-[13px] text-muted">
                {products.length === 0
                  ? 'Заведите первый товар прямо сейчас, и он сразу добавится в документ.'
                  : category !== ALL
                  ? 'Снимите фильтр категории или заведите новый товар в каталог.'
                  : 'Проверьте название или заведите новую карточку товара.'}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {(trimmedQuery || category !== ALL) && products.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setCategory(ALL);
                  }}
                  className="t-btn-secondary"
                >
                  Сбросить поиск
                </button>
              )}
              <button
                type="button"
                disabled={adding}
                onClick={() => void createNew(queryIsCode ? { code: normalizeBarcode(trimmedQuery) } : { name: trimmedQuery })}
                className="t-btn-primary max-w-full"
              >
                <PackagePlus className="h-4 w-4 shrink-0" />
                <span className="truncate">{trimmedQuery && !queryIsCode ? `Завести «${trimmedQuery.slice(0, 40)}»` : 'Завести новый товар'}</span>
              </button>
            </div>
          </div>
        ) : (
          <ul ref={listRef} className="-mx-5 divide-y divide-line">
            {page.shown.map((p) => {
              const qty = picked[p.id];
              const isPicked = qty !== undefined;
              const already = inReceipt[p.id] || 0;
              const label = productLabel(p);
              return (
                <li
                  key={p.id}
                  data-id={p.id}
                  className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-2.5 transition-colors ${isPicked ? 'bg-accent-soft/50' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => (isPicked ? setQty(p, '0') : add(p, 1))}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                    aria-label={isPicked ? `Убрать: ${label}` : `Выбрать: ${label}`}
                  >
                    <span className="h-11 w-11 shrink-0 rounded-[10px] bg-fill overflow-hidden flex items-center justify-center">
                      <ProductImage src={p.photo} empty={<Package className="h-5 w-5 text-faint" />} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block line-clamp-2 text-[15px] font-semibold leading-snug text-ink">{showName(label)}</span>
                      <span className="block truncate text-[13px] text-muted tabular-nums">
                        <span className={isLow(p) ? 'font-medium text-warning' : ''}>
                          {p.stock > 0 ? `Остаток ${p.stock.toLocaleString('ru-RU')} ${p.unit}` : 'Нет на складе'}
                        </span>
                        {p.purchase_price > 0 && `, закуп ${formatTenge(p.purchase_price)}`}
                      </span>
                      {already > 0 && (
                        <span className="block text-[13px] text-accent tabular-nums">
                          Уже в приёмке: {already.toLocaleString('ru-RU')} {p.unit}
                        </span>
                      )}
                    </span>
                  </button>

                  {isPicked ? (
                    // Телефон: количество отдельной строкой под названием, чтобы попадать пальцем и видеть товар целиком
                    <span
                      key={scanned?.id === p.id ? scanned.n : 0}
                      className="cart-item-enter flex shrink-0 items-center gap-2 max-sm:w-full max-sm:flex-row-reverse max-sm:justify-end max-sm:pl-[56px]"
                    >
                      {p.pack_size > 1 && (
                        <button type="button" onClick={() => add(p, p.pack_size)} className="t-btn-secondary t-btn-sm is-tint tabular-nums">
                          + коробка {p.pack_size}
                        </button>
                      )}
                      <Stepper label={`Количество: ${label}`} value={qty} onChange={(v) => setQty(p, v)} min={0} max={MAX_QTY} />
                    </span>
                  ) : (
                    <button type="button" onClick={() => add(p, 1)} aria-label={`Выбрать: ${label}`} className="round-step">
                      <Plus className="h-5 w-5" strokeWidth={2.5} />
                    </button>
                  )}
                </li>
              );
            })}
            <MoreRow rest={page.rest} onMore={page.more} />
          </ul>
        )}
      </div>
    </TarmaqModal>
  );
}
