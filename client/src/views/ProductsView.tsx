import { useEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { Package, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { ExcelIcon } from '../components/ExcelIcon';
import { barcodeError, normalizeBarcode } from '../lib/limits';
import type { Product, SectionStart } from '../types';
import { apiFetch, formatMarkup, formatTenge, goodsCount, hasPhysicalKeyboard, lowStockLimit, markupPercent, productLabel, stockHint, showName } from '../lib/api';
import { lookupAllFast, searchProductsFast } from '../lib/db';
import { EmptyState, KpiCard, MoreRow, ProductImage, useIsPhone, useListPart } from '../components/ui';
import { Select } from '../components/Select';
import { chooseDialog, confirmDialog } from '../components/ConfirmDialog';
import { ScanButton } from '../components/ScanButton';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { ImportExportModal } from '../components/ImportExportModal';
import { useAccess } from '../lib/auth';
import { ProductCardModal } from '../components/ProductCardModal';
import { NewProductSheet } from '../components/NewProductSheet';
import { emptyProductDraft, productToDraft, type ProductCardDraft } from '../lib/productDraft';

interface ProductsViewProps {
  isActive?: boolean;
  products: Product[];
  start?: SectionStart | null;
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

type StockFilter = 'all' | 'low' | 'zero';
/** Пункт в списке категорий: товары, которые сканером не найти */
const NO_BARCODE = '__nobarcode__';

export function ProductsView({ isActive = true, products, start, onRefreshAll, onNotify }: ProductsViewProps) {
  const acc = useAccess();
  // Склад: остатки, полки, штрихкоды и инвентаризация. Без закупа, наценки, импорта и удаления
  const isAdmin = acc.canPrice;
  const isPhone = useIsPhone();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Все');
  const [stockFilter, setStockFilter] = useState<StockFilter>(start?.view === 'low' ? 'low' : 'all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [navigated, setNavigated] = useState(false);

  const [draft, setDraft] = useState<ProductCardDraft | null>(() => {
    const p = start?.productId ? products.find((x) => x.id === start.productId) : undefined;
    return p ? productToDraft(p) : null;
  });
  const [importModalOpen, setImportModalOpen] = useState(start?.view === 'excel' && isAdmin);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});

  useEffect(() => {
    if (isActive && hasPhysicalKeyboard()) searchRef.current?.focus();
  }, [isActive]);

  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (draft) return;
      const target = e.target as HTMLElement | null;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';
      if (e.key === '/' && !isInput) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, isActive]);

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
    if (category === 'Все' && stockFilter === 'all' && !search.trim()) return products;
    const { items } = searchProductsFast(products, search, category === NO_BARCODE ? 'Все' : category, stockFilter === 'low');
    return items.filter((p) => (stockFilter !== 'zero' || p.stock <= 0) && (category !== NO_BARCODE || !p.barcode));
  }, [products, search, category, stockFilter]);

  const page = useListPart(filteredProducts, `${category}|${stockFilter}|${search}`, 100, 24);

  useEffect(() => {
    setActiveIndex((prev) => (filteredProducts.length === 0 ? 0 : Math.min(prev, filteredProducts.length - 1)));
  }, [filteredProducts.length]);

  const highlightIdx = navigated || search.trim() ? activeIndex : -1;
  useEffect(() => {
    const active = filteredProducts[highlightIdx];
    if (active) rowRefs.current[active.id]?.scrollIntoView({ block: 'nearest' });
  }, [highlightIdx, filteredProducts]);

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
      void chooseDialog<Product>({
        title: 'Какой товар открыть?',
        message: `Штрихкод ${code} у ${goodsCount(matches.length, 'gen')}`,
        options: matches.map((m) => ({
          value: m.product,
          label: productLabel(m.product),
          hint: stockHint(m.product),
          side: formatTenge(m.product.wholesale_price),
          image: m.product.photo || ''
        }))
      }).then((p) => {
        if (p) setDraft(productToDraft(p));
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
    setDraft({ ...emptyProductDraft(), barcode: code });
  };

  useBarcodeWedge(openByBarcode, isActive && !draft);

  // Код отсканировали на главном экране: такого товара в каталоге нет, заводим его здесь
  const startCode = useRef(start?.code);
  useEffect(() => {
    const code = startCode.current;
    startCode.current = undefined;
    if (code) openByBarcode(code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      else setActiveIndex((i) => Math.min(page.shown.length - 1, i + 1));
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

  const showOnly = (filter: StockFilter) => {
    setStockFilter(filter);
    setActiveIndex(0);
    setNavigated(false);
  };

  const closeDraft = () => {
    setDraft(null);
    if (hasPhysicalKeyboard()) searchRef.current?.focus();
  };

  const deleteProduct = async (p: Product) => {
    const ok = await confirmDialog({
      title: `Удалить «${p.name}»?`,
      message: 'Товар пропадёт из каталога. Накладные, где он уже есть, не изменятся.',
      confirmLabel: 'Удалить товар',
      danger: true
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/products/${p.id}`, { method: 'DELETE' });
      await onRefreshAll();
      onNotify('info', 'Товар удалён', p.name);
    } catch (err) {
      onNotify(
        'error',
        'Не удалось удалить товар',
        err instanceof Error ? err.message : 'Проверьте связь со складским компьютером и попробуйте ещё раз'
      );
    }
  };

  return (
    <div className="space-y-3">
      <div className="kpi-strip grid-cols-3 lg:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.5fr)]">
        {(
          [
            { id: 'all', label: 'Все товары', count: products.length, hint: `Категорий: ${categoryNames.length}`, tone: 'default' },
            { id: 'low', label: isPhone ? 'Мало на складе' : 'Заканчиваются', count: stats.low, hint: 'Меньше нужного остатка', tone: 'warning' },
            { id: 'zero', label: 'Нет в наличии', count: stats.zero, hint: undefined, tone: 'danger' }
          ] as const
        ).map((k) => (
          <KpiCard
            key={k.id}
            label={k.label}
            value={k.count.toLocaleString('ru-RU')}
            hint={k.hint}
            tone={k.count > 0 ? k.tone : 'default'}
            selected={stockFilter === k.id}
            onClick={() => showOnly(k.id)}
          />
        ))}
        <KpiCard
          label="Товара на складе по опту"
          value={formatTenge(stats.wholesaleValue)}
          hint={
            isAdmin && stats.purchaseValue > 0
              ? `По закупу ${formatTenge(stats.purchaseValue)}`
              : `Штук: ${stats.units.toLocaleString('ru-RU')}`
          }
          className="max-lg:hidden"
        />
      </div>

      <div className="t-toolbar @container">
        <div className="relative flex-1 min-w-0 sm:min-w-52">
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
            placeholder={isPhone ? 'Поиск' : 'Название или код'}
            className="t-input w-full !pl-9"
          />
        </div>
        <ScanButton onCode={openByBarcode} title="Найти товар по штрихкоду" label={isPhone ? undefined : 'Скан'} />

        <div className="@max-3xl:order-3 @max-3xl:w-full flex items-center gap-2">
          <Select
            ariaLabel="Категория"
            title="Категория"
            value={category}
            onChange={(v) => {
              setCategory(v);
              setActiveIndex(0);
              setNavigated(false);
            }}
            className="flex-1 min-w-0 @3xl:flex-none @3xl:w-44"
            options={[
              { value: 'Все', label: 'Все категории' },
              ...categoryNames.map((c) => ({ value: c, label: c })),
              ...(stats.noBarcode > 0 ? [{ value: NO_BARCODE, label: 'Без штрихкода', hint: String(stats.noBarcode) }] : [])
            ]}
          />
          {isAdmin && (
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="t-btn-secondary shrink-0"
              title="Загрузить каталог из Excel, 1С, МойСклад, UMAG или выгрузить его"
            >
              <ExcelIcon className="h-5 w-5" />
              Excel
            </button>
          )}
        </div>

        {isAdmin && (
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setDraft(emptyProductDraft(categoryNames.includes(category) ? category : ''))}
              aria-label="Новый товар"
              className="t-btn-primary @max-sm:!w-11 @max-sm:!px-0"
            >
              <Plus className="h-5 w-5 lg:h-4 lg:w-4" />
              <span className="@max-sm:hidden lg:hidden">Добавить</span>
              <span className="max-lg:hidden">Новый товар</span>
            </button>
          </div>
        )}
      </div>

      <div className="t-panel overflow-hidden">
        <div className="sm:max-h-[calc(100vh-280px)] sm:overflow-auto">
          <table className="t-table">
            <thead>
              <tr>
                <th className="text-left">Товар</th>
                <th className="text-left max-sm:hidden">Штрихкод</th>
                <th className="text-left max-lg:hidden">Полка</th>
                {isAdmin && <th className="text-right max-[1440px]:hidden">Закуп</th>}
                <th className="text-right max-sm:hidden">{isAdmin ? 'Опт / наценка' : 'Опт'}</th>
                <th className="text-right max-[1440px]:hidden">Кр. опт</th>
                <th className="text-right max-sm:!pr-4 max-[1440px]:!pr-5">Остаток</th>
                <th className="w-px max-[1440px]:hidden" />
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 8 : 7} className="!p-0">
                    {products.length === 0 ? (
                      <EmptyState
                        title="В каталоге пока нет товаров"
                        hint="Создайте первую карточку вручную, примите поставку сканером или загрузите прайс из Excel."
                        actions={
                          isAdmin ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setDraft(emptyProductDraft(''))}
                                className="t-btn-primary"
                              >
                                <Plus className="h-4 w-4" />
                                Создать товар
                              </button>
                              <button
                                type="button"
                                onClick={() => setImportModalOpen(true)}
                                className="t-btn-secondary"
                              >
                                <ExcelIcon className="h-4 w-4" />
                                Загрузить из Excel
                              </button>
                            </>
                          ) : undefined
                        }
                      />
                    ) : search.trim() || category !== 'Все' ? (
                      <EmptyState
                        title="По вашему запросу товары не найдены"
                        hint="Проверьте название или штрихкод, снимите фильтр категории либо добавьте новый товар."
                        actions={
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setSearch('');
                                setCategory('Все');
                                setStockFilter('all');
                              }}
                              className="t-btn-secondary"
                            >
                              Сбросить поиск и фильтры
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft({
                                    ...emptyProductDraft(categoryNames.includes(category) ? category : ''),
                                    ...(/^\d{8,14}$/.test(normalizeBarcode(search.trim()))
                                      ? { barcode: normalizeBarcode(search.trim()) }
                                      : { name: search.trim() })
                                  })
                                }
                                className="t-btn-primary"
                              >
                                <Plus className="h-4 w-4" />
                                Новый товар
                              </button>
                            )}
                          </>
                        }
                      />
                    ) : (
                      <EmptyState
                        title={stockFilter === 'low' ? 'Товаров с низким остатком нет' : 'Нулевых остатков нет'}
                        hint="Запасов по всем позициям на складе достаточно."
                        actions={
                          <button type="button" onClick={() => setStockFilter('all')} className="t-btn-secondary">
                            Показать весь каталог
                          </button>
                        }
                      />
                    )}
                  </td>
                </tr>
              ) : (
                page.shown.map((p, idx) => {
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
                      <td className="w-full max-w-0 lg:min-w-56 max-sm:!py-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="h-9 w-9 rounded-[8px] bg-fill border border-line/60 overflow-hidden shrink-0 hidden sm:flex items-center justify-center">
                            <ProductImage src={p.photo} empty={<Package className="h-4 w-4 text-faint" />} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-ink leading-snug max-sm:line-clamp-2">{showName(p.name)}</span>
                              {p.variant && <span className="t-badge badge-info !text-[11px]">{p.variant}</span>}
                            </div>
                            <div className="text-[12px] text-muted font-normal max-sm:hidden line-clamp-2 break-words">
                              {[p.brand, p.sku, p.category, p.pack_size > 1 ? `в коробке ${p.pack_size}` : '']
                                .filter(Boolean)
                                .join(', ')}
                            </div>
                            <div className="sm:hidden text-[13px] text-muted tabular-nums truncate">
                              {p.shelf && (
                                <span className="t-shelf !h-[18px] !text-[11px] mr-1.5 align-[1px]">{p.shelf}</span>
                              )}
                              <span className="font-semibold text-ink">{formatTenge(p.wholesale_price)}</span>
                              {mk !== null && (
                                <span className={`ml-2 ${mk < 0 ? 'text-danger' : 'text-success'}`}>{formatMarkup(mk)}</span>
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
                        <td data-l="Закуп" className="text-right tabular-nums text-[13px] text-muted whitespace-nowrap max-[1440px]:hidden">
                          {p.purchase_price > 0 ? formatTenge(p.purchase_price) : '—'}
                        </td>
                      )}
                      <td data-l="Опт" className="text-right tabular-nums whitespace-nowrap max-sm:hidden">
                        <div className="font-semibold text-ink">{formatTenge(p.wholesale_price)}</div>
                        {mk !== null && (
                          <div className={`text-[11px] font-medium ${mk < 0 ? 'text-danger' : 'text-success'}`}>
                            {formatMarkup(mk)}
                          </div>
                        )}
                      </td>
                      <td data-l="Кр. опт" className="text-right tabular-nums text-ink whitespace-nowrap max-[1440px]:hidden">
                        {formatTenge(p.bulk_price)}
                      </td>
                      <td
                        data-l="Остаток"
                        className={`text-right tabular-nums font-semibold whitespace-nowrap max-sm:!pr-4 max-[1440px]:!pr-5 ${
                          p.stock <= 0 ? 'text-danger' : p.stock <= limit ? 'text-warning' : 'text-ink'
                        }`}
                      >
                        <div>{p.stock === 0 ? 'Нет' : `${p.stock.toLocaleString('ru-RU')} ${p.unit}`}</div>
                        <div className="text-[11px] font-normal text-muted max-sm:hidden">мин. {limit}</div>
                      </td>
                      <td className="text-right whitespace-nowrap max-[1440px]:hidden">
                        <div className="inline-flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                          <Tooltip content="Открыть карточку товара" hasHoverIndication={false}>
                            <button
                              type="button"
                              onClick={() => setDraft(productToDraft(p))}
                              aria-label={`Изменить: ${p.name}`}
                              className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] bg-fill px-3 text-[13px] font-semibold text-ink hover:bg-fill-2 hover:text-accent cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5 shrink-0" />
                              <span>Изменить</span>
                            </button>
                          </Tooltip>
                          {isAdmin && (
                            <Tooltip content="Удалить товар из каталога" hasHoverIndication={false}>
                              <button
                                type="button"
                                onClick={() => deleteProduct(p)}
                                aria-label={`Удалить: ${p.name}`}
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                <span>Удалить</span>
                              </button>
                            </Tooltip>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
              <MoreRow rest={page.rest} onMore={page.more} colSpan={8} />
            </tbody>
          </table>
        </div>
      </div>

      <NewProductSheet
        start={draft && !draft.id ? draft : null}
        products={products}
        categoryNames={categoryNames}
        onClose={closeDraft}
        onSaved={onRefreshAll}
        onOpenExisting={(p) => setDraft(productToDraft(p))}
        onNextScan={openByBarcode}
        onNotify={onNotify}
      />

      <ProductCardModal
        draft={draft?.id ? draft : null}
        categoryNames={categoryNames}
        onClose={closeDraft}
        onSaved={onRefreshAll}
        onNextScan={openByBarcode}
        onDelete={(id) => {
          const p = products.find((x) => x.id === id);
          setDraft(null);
          if (p) void deleteProduct(p);
        }}
        onNotify={onNotify}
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
