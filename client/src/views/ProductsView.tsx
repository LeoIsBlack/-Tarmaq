import { useEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { Package, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { ExcelIcon } from '../components/ExcelIcon';
import { barcodeError, normalizeBarcode } from '../lib/limits';
import type { Product } from '../types';
import { apiFetch, formatTenge, hasPhysicalKeyboard, lowStockLimit, markupPercent } from '../lib/api';
import { lookupAllFast, searchProductsFast } from '../lib/db';
import { KpiCard } from '../components/ui';
import { Select } from '../components/Select';
import { confirmDialog } from '../components/ConfirmDialog';
import { ScanButton } from '../components/ScanButton';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { BarcodePickerModal, type BarcodeCandidate } from '../components/BarcodePickerModal';
import { ImportExportModal } from '../components/ImportExportModal';
import { useAccess } from '../lib/auth';
import {
  ProductCardModal,
  emptyProductDraft,
  productToDraft,
  type ProductCardDraft
} from '../components/ProductCardModal';

interface ProductsViewProps {
  products: Product[];
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

type StockFilter = 'all' | 'low' | 'zero' | 'nobarcode';

export function ProductsView({ products, onRefreshAll, onNotify }: ProductsViewProps) {
  const acc = useAccess();
  // Склад: остатки, полки, штрихкоды и инвентаризация. Без закупа, наценки, импорта и удаления
  const isAdmin = acc.canPrice;
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Все');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [navigated, setNavigated] = useState(false);

  const [draft, setDraft] = useState<ProductCardDraft | null>(null);
  const [pickerState, setPickerState] = useState<{ code: string; candidates: BarcodeCandidate[] } | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});

  useEffect(() => {
    if (hasPhysicalKeyboard()) searchRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (draft || pickerState) return;
      const target = e.target as HTMLElement | null;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';
      if (e.key === '/' && !isInput) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, pickerState]);

  const categoryNames = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) if (p.category) set.add(p.category);
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [products]);

  const stats = useMemo(() => {
    let units = 0;
    let wholesaleValue = 0;
    let purchaseValue = 0;
    let low = 0;
    let zero = 0;
    let noBarcode = 0;
    for (const p of products) {
      const s = Math.max(0, p.stock || 0);
      units += s;
      wholesaleValue += s * (p.wholesale_price || 0);
      purchaseValue += s * (p.purchase_price || 0);
      if (p.stock <= lowStockLimit(p)) low += 1;
      if (p.stock <= 0) zero += 1;
      if (!p.barcode) noBarcode += 1;
    }
    return { units, wholesaleValue, purchaseValue, low, zero, noBarcode };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const { items } = searchProductsFast(products, search, category, stockFilter === 'low');
    if (stockFilter === 'zero') return items.filter((p) => p.stock <= 0);
    if (stockFilter === 'nobarcode') return items.filter((p) => !p.barcode);
    return items;
  }, [products, search, category, stockFilter]);

  useEffect(() => {
    setActiveIndex((prev) => (filteredProducts.length === 0 ? 0 : Math.min(prev, filteredProducts.length - 1)));
  }, [filteredProducts.length]);

  useEffect(() => {
    const active = filteredProducts[activeIndex];
    if (active) rowRefs.current[active.id]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, filteredProducts]);

  const highlightIdx = navigated || search.trim() ? activeIndex : -1;

  // Скан на странице товаров: 1 совпадение -> открыть карточку, 2+ -> выбор варианта, 0 -> новый товар
  const openByBarcode = (raw: string) => {
    const code = normalizeBarcode(raw.trim());
    if (!code) return;
    const matches = lookupAllFast(code);
    if (matches.length === 1) {
      setDraft(productToDraft(matches[0].product));
      return;
    }
    if (matches.length > 1) {
      setPickerState({
        code,
        candidates: matches.map((m) => ({
          id: m.product.id,
          name: m.product.name,
          variant: m.product.variant,
          brand: m.product.brand,
          shelf: m.product.shelf,
          photo: m.product.photo,
          price: m.product.wholesale_price,
          stock: m.product.stock,
          unit: m.product.unit,
          suggestedQty: m.suggestedQty
        }))
      });
      return;
    }
    if (barcodeError(code)) {
      onNotify('error', 'Это не штрихкод товара', `«${code}»: нужно от 8 до 14 цифр`);
      return;
    }
    if (!isAdmin) {
      onNotify('info', 'Такого товара нет в каталоге', `Штрихкод ${code}. Новый товар заводится через «Приёмку»`);
      return;
    }
    setDraft({ ...emptyProductDraft(category === 'Все' ? '' : category), barcode: code });
    onNotify('info', 'Новый товар', `Штрихкода ${code} ещё нет в каталоге`);
  };

  useBarcodeWedge(openByBarcode, !draft && !pickerState);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && /^\d{8,}$/.test(normalizeBarcode(search.trim()))) {
      e.preventDefault();
      openByBarcode(search);
      setSearch('');
      return;
    }
    if (e.key === 'Escape') {
      setSearch('');
      setNavigated(false);
      return;
    }
    if (filteredProducts.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (highlightIdx < 0) setNavigated(true);
      else setActiveIndex((i) => Math.min(filteredProducts.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (highlightIdx < 0) setNavigated(true);
      else setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = highlightIdx >= 0 ? filteredProducts[highlightIdx] : undefined;
      if (target) setDraft(productToDraft(target));
    }
  };

  const deleteProduct = async (p: Product) => {
    const ok = await confirmDialog({
      title: `Удалить «${p.name}»?`,
      message: 'Товар пропадёт из каталога. Накладные, где он уже есть, не изменятся.',
      confirmLabel: 'Удалить',
      danger: true
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/products/${p.id}`, { method: 'DELETE' });
      await onRefreshAll();
      onNotify('info', 'Товар удалён', p.name);
    } catch (err) {
      onNotify('error', 'Не удалось удалить', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-3">
      <div className={`kpi-strip grid-cols-2 ${isAdmin ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`} data-tour="prod-kpi">
        <KpiCard label="Товаров" value={String(products.length)} hint={`Категорий: ${categoryNames.length}`} />
        {isAdmin && (
        <KpiCard
          label="Склад по закупу"
          value={stats.purchaseValue > 0 ? formatTenge(stats.purchaseValue) : '—'}
          hint={`Штук: ${stats.units.toLocaleString('ru-RU')}`}
          className="max-sm:hidden"
        />
        )}
        <KpiCard label="Склад по опту" value={formatTenge(stats.wholesaleValue)} className="max-sm:hidden" />
        <KpiCard
          label="Ниже минимума"
          value={String(stats.low)}
          hint={stats.zero > 0 ? `Нет в наличии: ${stats.zero}` : 'По порогу каждого товара'}
          tone={stats.low > 0 ? 'warning' : 'default'}
          progress={products.length > 0 ? (products.length - stats.low) / products.length : 1}
        />
      </div>

      <div className="t-toolbar">
        <div className="relative flex-1 min-w-0 sm:min-w-[220px] sm:max-w-md" data-tour="prod-search">
          <Search className="h-4 w-4 text-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchRef}
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setActiveIndex(0);
              setNavigated(false);
            }}
            onKeyDown={handleSearchKeyDown}
            aria-label="Поиск товара"
            placeholder="Название, бренд, вариант или код"
            className="t-input w-full !pl-9"
          />
        </div>
        <ScanButton onCode={openByBarcode} title="Найти товар по штрихкоду" />

        <div className="order-3 sm:order-none w-full sm:w-auto flex flex-wrap items-center gap-2">
          <Select
            ariaLabel="Категория"
            title="Категория"
            value={category}
            onChange={(v) => {
              setCategory(v);
              setActiveIndex(0);
              setNavigated(false);
            }}
            className="flex-1 min-w-[160px] sm:flex-none sm:min-w-[175px]"
            options={[
              { value: 'Все', label: 'Все категории' },
              ...categoryNames.map((c) => ({ value: c, label: c }))
            ]}
          />

          <Select
            ariaLabel="Фильтр остатков"
            title="Фильтр остатков"
            value={stockFilter}
            onChange={(v) => {
              setStockFilter(v as StockFilter);
              setActiveIndex(0);
              setNavigated(false);
            }}
            className="flex-1 min-w-[160px] sm:flex-none sm:min-w-[185px]"
            options={[
              { value: 'all', label: 'Все товары' },
              { value: 'low', label: `Ниже минимума (${stats.low})` },
              { value: 'zero', label: `Нет в наличии (${stats.zero})` },
              { value: 'nobarcode', label: `Без штрихкода (${stats.noBarcode})` }
            ]}
          />
        </div>

        {isAdmin && (
        <div className="ml-auto flex items-center gap-2" data-tour="prod-actions">
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="t-btn-secondary max-sm:!px-3"
            title="Импорт из 1С, МойСклад, UMAG и выгрузка складской ведомости"
          >
            <ExcelIcon className="h-5 w-5" />
            <span className="hidden sm:inline">Импорт / Выгрузка</span>
          </button>
          <button
            type="button"
            onClick={() => setDraft(emptyProductDraft(category === 'Все' ? '' : category))}
            className="t-btn-primary max-sm:!w-12 max-sm:!px-0"
            aria-label="Новый товар"
            title="Новый товар"
            data-tour="prod-add"
          >
            <Plus className="h-5 w-5 sm:h-4 sm:w-4" />
            <span className="hidden sm:inline">Товар</span>
          </button>
        </div>
        )}
      </div>

      <div className="t-panel overflow-hidden" data-tour="prod-list">
        <div className="sm:max-h-[calc(100vh-280px)] sm:overflow-auto">
          <table className="t-table">
            <thead>
              <tr>
                <th className="text-left">Товар</th>
                <th className="text-left max-sm:hidden">Штрихкод</th>
                <th className="text-left max-lg:hidden">Полка</th>
                {isAdmin && <th className="text-right max-xl:hidden">Закуп</th>}
                <th className="text-right max-sm:hidden">{isAdmin ? 'Опт / наценка' : 'Опт'}</th>
                <th className="text-right max-xl:hidden">Кр. опт</th>
                <th className="text-right">Остаток</th>
                <th className="w-px max-xl:hidden" />
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 8 : 7} className="text-center !py-10 text-[14px] text-muted">
                    {products.length === 0 ? 'Каталог пуст. Добавьте товар или загрузите Excel' : 'Ничего не найдено'}
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p, idx) => {
                  const mk = isAdmin ? markupPercent(p.wholesale_price, p.purchase_price) : null;
                  const limit = lowStockLimit(p);
                  return (
                    <tr
                      key={p.id}
                      ref={(el) => {
                        rowRefs.current[p.id] = el;
                      }}
                      onClick={() => {
                        setActiveIndex(idx);
                        setDraft(productToDraft(p));
                      }}
                      className={`cursor-pointer ${idx === highlightIdx ? 't-row-active' : ''}`}
                    >
                      <td className="min-w-0 max-sm:w-full max-sm:max-w-0 max-sm:!py-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="h-9 w-9 rounded-[8px] bg-fill border border-line/60 overflow-hidden shrink-0 hidden sm:flex items-center justify-center">
                            {p.photo ? (
                              <img src={p.photo} alt="" className="h-full w-full object-cover" />
                            ) : (
                              <Package className="h-4 w-4 text-faint" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-ink leading-snug max-sm:line-clamp-2">{p.name}</span>
                              {p.variant && <span className="t-badge badge-info !text-[11px]">{p.variant}</span>}
                            </div>
                            <div className="text-[12px] text-muted font-normal max-sm:hidden truncate">
                              {[p.brand, p.sku, p.category, p.pack_size > 1 ? `кор. ×${p.pack_size}` : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                            <div className="sm:hidden text-[13px] text-muted tabular-nums truncate">
                              {p.shelf && (
                                <span className="t-shelf !h-[18px] !text-[11px] mr-1.5 align-[1px]">{p.shelf}</span>
                              )}
                              <span className="font-semibold text-ink">{formatTenge(p.wholesale_price)}</span>
                              {mk !== null && (
                                <span className={mk < 0 ? 'text-danger' : 'text-success'}> · {mk > 0 ? `+${mk}%` : `${mk}%`}</span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td data-l="Штрихкод" className="text-[13px] text-ink tabular-nums leading-snug max-sm:hidden">
                        <div className="text-right sm:text-left">
                          <div className="max-w-[150px] truncate" title={p.barcode || undefined}>
                            {p.barcode || <span className="text-muted">нет</span>}
                          </div>
                          {p.box_barcode && (
                            <div className="text-muted max-w-[150px] truncate whitespace-nowrap" title={p.box_barcode}>
                              кор. {p.box_barcode}
                            </div>
                          )}
                          {p.extra_barcodes?.length > 0 && (
                            <div className="text-[11px] text-accent">+{p.extra_barcodes.length} доп.</div>
                          )}
                        </div>
                      </td>
                      <td data-l="Полка" className="max-lg:hidden">
                        {p.shelf && <span className="t-shelf">{p.shelf}</span>}
                      </td>
                      {isAdmin && (
                        <td data-l="Закуп" className="text-right tabular-nums text-[13px] text-muted whitespace-nowrap max-xl:hidden">
                          {p.purchase_price > 0 ? formatTenge(p.purchase_price) : '—'}
                        </td>
                      )}
                      <td data-l="Опт" className="text-right tabular-nums whitespace-nowrap max-sm:hidden">
                        <div className="font-semibold text-ink">{formatTenge(p.wholesale_price)}</div>
                        {mk !== null && (
                          <div className={`text-[11px] font-medium ${mk < 0 ? 'text-danger' : 'text-success'}`}>
                            {mk > 0 ? `+${mk}%` : `${mk}%`}
                          </div>
                        )}
                      </td>
                      <td data-l="Кр. опт" className="text-right tabular-nums text-ink whitespace-nowrap max-xl:hidden">
                        {formatTenge(p.bulk_price)}
                      </td>
                      <td
                        data-l="Остаток"
                        className={`text-right tabular-nums font-semibold whitespace-nowrap ${
                          p.stock <= 0 ? 'text-danger' : p.stock <= limit ? 'text-warning' : 'text-ink'
                        }`}
                      >
                        <div>{p.stock === 0 ? 'Нет' : `${p.stock.toLocaleString('ru-RU')} ${p.unit}`}</div>
                        <div className="text-[11px] font-normal text-muted max-sm:hidden">мин. {limit}</div>
                      </td>
                      <td className="text-right whitespace-nowrap max-xl:hidden">
                        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          <Tooltip content="Открыть карточку" hasHoverIndication={false}>
                            <button
                              type="button"
                              onClick={() => setDraft(productToDraft(p))}
                              aria-label={`Изменить: ${p.name}`}
                              className="h-9 w-9 rounded-full inline-flex items-center justify-center text-muted hover:bg-fill hover:text-accent cursor-pointer"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                          </Tooltip>
                          {isAdmin && (
                          <Tooltip content="Удалить товар" hasHoverIndication={false}>
                            <button
                              type="button"
                              onClick={() => deleteProduct(p)}
                              aria-label={`Удалить: ${p.name}`}
                              className="h-9 w-9 rounded-full inline-flex items-center justify-center text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </Tooltip>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ProductCardModal
        draft={draft}
        categoryNames={categoryNames}
        onClose={() => {
          setDraft(null);
          if (hasPhysicalKeyboard()) searchRef.current?.focus();
        }}
        onSaved={onRefreshAll}
        onDelete={(id) => {
          const p = products.find((x) => x.id === id);
          setDraft(null);
          if (p) void deleteProduct(p);
        }}
        onNotify={onNotify}
      />

      <BarcodePickerModal
        open={Boolean(pickerState)}
        code={pickerState?.code || ''}
        subtitle="Выберите карточку товара, которую нужно открыть"
        candidates={pickerState?.candidates || []}
        onPick={(cand) => {
          const found = products.find((p) => p.id === cand.id);
          setPickerState(null);
          if (found) setDraft(productToDraft(found));
        }}
        onClose={() => setPickerState(null)}
      />

      <ImportExportModal
        open={importModalOpen}
        products={products}
        onClose={() => setImportModalOpen(false)}
        onImported={onRefreshAll}
        onNotify={onNotify}
      />
    </div>
  );
}
