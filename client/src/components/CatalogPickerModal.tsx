import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Minus, Package, PackagePlus, Plus, Search, X } from 'lucide-react';
import type { Product } from '../types';
import { formatTenge, hasPhysicalKeyboard, productLabel } from '../lib/api';
import { normalizeBarcode } from '../lib/limits';
import { TarmaqModal } from './ui';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';

const SHOW_LIMIT = 80;
const LOW = '__low';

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

/** Какие товары и сколько штук означает этот код: штука, коробка или доп. штрихкод */
function matchCode(products: Product[], code: string): { product: Product; units: number }[] {
  const out: { product: Product; units: number }[] = [];
  for (const p of products) {
    if (p.barcode === code) out.push({ product: p, units: 1 });
    else if (p.box_barcode === code) out.push({ product: p, units: Math.max(1, p.pack_size || 1) });
    else {
      const ex = (p.extra_barcodes || []).find((e) => e.code === code);
      if (ex) out.push({ product: p, units: Math.max(1, ex.qty || 1) });
    }
  }
  return out;
}

/** Окно «Из каталога»: найти товары (поиском, категорией или сканом), отметить количество и добавить разом */
export function CatalogPickerModal({ open, products, inReceipt, onClose, onAdd, onCreateNew }: CatalogPickerModalProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<{ text: string; code?: string } | null>(null);
  const [bumpId, setBumpId] = useState<{ id: number; n: number } | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCategory('');
    setPicked({});
    setNotice(null);
    setBumpId(null);
    if (hasPhysicalKeyboard()) window.setTimeout(() => searchRef.current?.focus(), 50);
  }, [open]);

  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) {
      const c = (p.category || '').trim();
      if (c) m.set(c, (m.get(c) || 0) + 1);
    }
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0], 'ru'));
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
        const tokens = q.split(/\s+/).filter(Boolean);
        list = list.filter((p) => {
          const hay = [p.name, p.brand, p.variant, p.sku, p.barcode, p.shelf].filter(Boolean).join(' ').toLowerCase();
          return tokens.every((t) => hay.includes(t));
        });
      }
    }
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }, [products, query, category]);

  const setQty = (p: Product, qty: number) => {
    setPicked((prev) => {
      const next = { ...prev };
      const q = Math.max(0, Math.min(99999, Math.floor(qty) || 0));
      if (q > 0) next[p.id] = q;
      else delete next[p.id];
      return next;
    });
  };
  const bump = (p: Product, by: number) => {
    setPicked((prev) => ({ ...prev, [p.id]: Math.min(99999, (prev[p.id] || 0) + by) }));
    setBumpId((prev) => ({ id: p.id, n: (prev?.n || 0) + 1 }));
  };

  // Скан внутри окна: товар отмечается (+1 штука или +коробка), а не уходит сразу в приёмку
  const handleCode = (raw: string): boolean => {
    const code = normalizeBarcode(raw.trim());
    if (!/^\d{6,}$/.test(code)) return false;
    const hits = matchCode(products, code);
    if (hits.length === 1) {
      bump(hits[0].product, hits[0].units);
      setNotice({ text: `+${hits[0].units} ${hits[0].product.unit} · ${productLabel(hits[0].product)}` });
      try {
        navigator.vibrate?.(25);
      } catch {
        /* нет вибро */
      }
      return true;
    }
    if (hits.length > 1) {
      setCategory('');
      setQuery(code);
      setNotice({ text: `У штрихкода ${code} несколько товаров — отметьте нужный` });
      return true;
    }
    setNotice({ text: `Штрихкода ${code} нет в каталоге`, code });
    try {
      navigator.vibrate?.([60, 40, 60]);
    } catch {
      /* нет вибро */
    }
    return true;
  };
  useBarcodeWedge((code) => void handleCode(code), open);

  const pickedLines = useMemo(
    () =>
      Object.entries(picked)
        .map(([id, qty]) => ({ product: products.find((p) => p.id === Number(id)), qty }))
        .filter((l): l is { product: Product; qty: number } => Boolean(l.product) && l.qty > 0),
    [picked, products]
  );
  const pickedCount = pickedLines.length;

  const submit = async () => {
    if (pickedCount === 0 || adding) return;
    setAdding(true);
    try {
      if (await onAdd(pickedLines)) onClose();
    } finally {
      setAdding(false);
    }
  };

  const shown = filtered.slice(0, SHOW_LIMIT);
  const trimmedQuery = query.trim();
  const queryIsCode = /^\d{6,}$/.test(normalizeBarcode(trimmedQuery));

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      title="Добавить из каталога"
      subtitle="Найдите или отсканируйте товары, отметьте количество и добавьте разом"
      icon={<BookOpen className="h-5 w-5" />}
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
          <span className="mr-auto text-[13px] text-muted tabular-nums">
            {pickedCount > 0 ? (
              <>
                Выбрано: <span className="font-semibold text-ink">{pickedCount} поз.</span>
              </>
            ) : (
              'Ничего не выбрано'
            )}
          </span>
          <button type="button" onClick={onClose} className="t-btn-secondary hidden sm:inline-flex">
            Отмена
          </button>
          <button type="button" onClick={() => void submit()} disabled={pickedCount === 0 || adding} className="t-btn-primary">
            {adding ? 'Добавляем…' : pickedCount > 0 ? `Добавить ${pickedCount} поз.` : 'Добавить'}
          </button>
        </>
      }
    >
      <div className="min-h-[52vh]">
        <div className="sticky top-0 z-10 -mx-5 px-5 pb-2 bg-white space-y-2">
          <div className="relative">
            <Search className="h-4 w-4 text-muted absolute left-3 top-3.5 pointer-events-none" />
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
                // Штрихкод в поле поиска (сканер или набрали руками): отмечаем товар и очищаем поле
                if (queryIsCode && matchCode(products, normalizeBarcode(trimmedQuery)).length === 1) {
                  handleCode(trimmedQuery);
                  setQuery('');
                } else if (filtered.length === 1) {
                  bump(filtered[0], 1);
                }
              }}
              placeholder="Название, бренд, артикул или штрихкод"
              aria-label="Поиск по каталогу"
              className="t-input w-full !pl-9 !pr-9"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
                aria-label="Очистить поиск"
                className="absolute right-2 top-2.5 h-6 w-6 rounded-full bg-fill text-muted hover:bg-fill-2 flex items-center justify-center cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-5 px-5 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible">
            <button type="button" onClick={() => setCategory('')} className={`t-chip shrink-0 ${category === '' ? 't-chip-active' : ''}`}>
              Все · {products.length}
            </button>
            {lowCount > 0 && (
              <button
                type="button"
                onClick={() => setCategory(category === LOW ? '' : LOW)}
                title="Остаток на минимуме или ниже — их обычно и привозят"
                className={`t-chip shrink-0 ${category === LOW ? 't-chip-active' : ''}`}
              >
                Заканчиваются · {lowCount}
              </button>
            )}
            {categories.map(([c, n]) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(category === c ? '' : c)}
                className={`t-chip shrink-0 ${category === c ? 't-chip-active' : ''}`}
              >
                {c} · {n}
              </button>
            ))}
          </div>
          {notice && (
            <div className="flex items-center gap-2 rounded-[10px] bg-accent-soft/70 px-3 py-2 text-[13px] text-ink">
              <span className="min-w-0 flex-1 truncate">{notice.text}</span>
              {notice.code && (
                <button
                  type="button"
                  onClick={() => onCreateNew({ code: notice.code })}
                  className="shrink-0 font-semibold text-accent hover:underline cursor-pointer"
                >
                  Завести новый →
                </button>
              )}
            </div>
          )}
        </div>

        {shown.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <div className="text-[14px] text-muted">
              {products.length === 0 ? 'Каталог пока пуст' : 'Ничего не нашли'}
              {trimmedQuery && !queryIsCode ? ` по «${trimmedQuery}»` : ''}
            </div>
            <button
              type="button"
              onClick={() => onCreateNew(queryIsCode ? { code: normalizeBarcode(trimmedQuery) } : { name: trimmedQuery })}
              className="t-btn-secondary"
            >
              <PackagePlus className="h-4 w-4" />
              {trimmedQuery && !queryIsCode ? `Завести «${trimmedQuery.slice(0, 40)}»` : 'Завести новый товар'}
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {shown.map((p) => {
              const qty = picked[p.id] || 0;
              const already = inReceipt[p.id] || 0;
              const low = isLow(p);
              return (
                <li
                  key={p.id}
                  className={`flex items-center gap-3 py-2.5 -mx-2 px-2 rounded-[10px] transition-colors ${qty > 0 ? 'bg-accent-soft/50' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => (qty > 0 ? setQty(p, 0) : bump(p, 1))}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                    aria-label={qty > 0 ? `Убрать: ${productLabel(p)}` : `Выбрать: ${productLabel(p)}`}
                  >
                    <span className="h-10 w-10 shrink-0 rounded-[8px] bg-fill border border-line/60 overflow-hidden flex items-center justify-center">
                      {p.photo ? <img src={p.photo} alt="" className="h-full w-full object-cover" /> : <Package className="h-4 w-4 text-faint" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="line-clamp-2 sm:truncate text-[14px] font-semibold leading-snug text-ink">{productLabel(p)}</span>
                        {already > 0 && (
                          <span className="t-badge badge-info shrink-0" title="Уже есть в этой приёмке">
                            в приёмке {already}
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[12px] text-muted tabular-nums">
                        <span className={low ? 'text-warning font-semibold' : ''}>
                          остаток {p.stock} {p.unit}
                        </span>
                        {p.shelf ? ` · полка ${p.shelf}` : ''}
                        {p.purchase_price > 0 ? ` · закуп ${formatTenge(p.purchase_price)}` : ''}
                        {p.pack_size > 1 ? ` · в кор. ${p.pack_size}` : ''}
                      </span>
                    </span>
                  </button>

                  {qty > 0 ? (
                    <span key={bumpId?.id === p.id ? bumpId.n : 0} className="cart-item-enter flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setQty(p, qty - 1)}
                        aria-label="Меньше"
                        className="h-9 w-9 rounded-[8px] bg-white border border-line flex items-center justify-center text-ink hover:bg-fill cursor-pointer"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={qty}
                        onChange={(e) => setQty(p, Number(e.target.value))}
                        aria-label={`Количество: ${productLabel(p)}`}
                        className="t-input !h-9 !w-12 sm:!w-16 !px-1 text-center tabular-nums font-semibold"
                      />
                      <button
                        type="button"
                        onClick={() => bump(p, 1)}
                        aria-label="Больше"
                        className="h-9 w-9 rounded-[8px] bg-white border border-line flex items-center justify-center text-ink hover:bg-fill cursor-pointer"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                      {p.pack_size > 1 && (
                        <button
                          type="button"
                          onClick={() => bump(p, p.pack_size)}
                          title={`+1 коробка (${p.pack_size} ${p.unit})`}
                          className="hidden sm:inline-flex h-9 px-2 rounded-[8px] bg-white border border-line items-center text-[12px] font-semibold tabular-nums text-ink hover:bg-fill cursor-pointer"
                        >
                          +{p.pack_size}
                        </button>
                      )}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => bump(p, 1)}
                      aria-label={`Выбрать: ${productLabel(p)}`}
                      className="h-9 w-9 shrink-0 rounded-full bg-fill text-accent hover:bg-accent-soft flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="h-4 w-4" strokeWidth={2.5} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {filtered.length > SHOW_LIMIT && (
          <div className="pt-3 text-center text-[12px] text-muted">
            Показано {SHOW_LIMIT} из {filtered.length} — уточните поиск или выберите категорию
          </div>
        )}
      </div>
    </TarmaqModal>
  );
}
