import { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { Barcode, Download, FileSpreadsheet, Package, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';
import { ExcelIcon } from '../components/ExcelIcon';
import { MAX_PACK, MAX_PRICE, MAX_STOCK, barcodeError, cleanBarcodeInput, normalizeBarcode } from '../lib/limits';
import type { Product } from '../types';
import { apiFetch, formatTenge, hasPhysicalKeyboard } from '../lib/api';
import { searchProductsFast } from '../lib/db';
import { KpiCard, TarmaqModal } from '../components/ui';
import { Select } from '../components/Select';
import { MenuButton } from '../components/Menu';
import { confirmDialog } from '../components/ConfirmDialog';
import { ScanButton } from '../components/ScanButton';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';

interface ProductsViewProps {
  products: Product[];
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const LOW_STOCK = 10;

/** Форма хранит числа строками: поле можно очистить и набрать заново, не борясь с «0» */
interface ProductDraft {
  id?: number;
  name: string;
  sku: string;
  barcode: string;
  box_barcode: string;
  pack_size: string;
  unit: string;
  category: string;
  shelf: string;
  wholesale_price: string;
  bulk_price: string;
  stock: string;
}

function toDraft(p: Product): ProductDraft {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku || '',
    barcode: p.barcode || '',
    box_barcode: p.box_barcode || '',
    pack_size: String(p.pack_size || 1),
    unit: p.unit || 'шт',
    category: p.category || '',
    shelf: p.shelf || '',
    wholesale_price: String(p.wholesale_price),
    bulk_price: p.bulk_price && p.bulk_price !== p.wholesale_price ? String(p.bulk_price) : '',
    stock: String(p.stock)
  };
}

function emptyDraft(category: string): ProductDraft {
  return {
    name: '',
    sku: '',
    barcode: '',
    box_barcode: '',
    pack_size: '1',
    unit: 'шт',
    category,
    shelf: '',
    wholesale_price: '',
    bulk_price: '',
    stock: ''
  };
}

const NEW_CATEGORY = '__new__';

export function ProductsView({ products, onRefreshAll, onNotify }: ProductsViewProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Все');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  // Строку подсвечиваем и открываем по Enter, только если её выбрали стрелками или что-то ввели в поиск
  const [navigated, setNavigated] = useState(false);

  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [newCategory, setNewCategory] = useState(false);
  useEffect(() => setNewCategory(false), [draft?.id, draft === null]);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});

  useEffect(() => {
    if (hasPhysicalKeyboard()) searchRef.current?.focus();
  }, []);

  // «/» — быстро в поиск, как в большинстве каталогов
  useEffect(() => {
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
  }, [draft]);

  const categoryNames = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) if (p.category) set.add(p.category);
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [products]);

  const stats = useMemo(() => {
    let units = 0;
    let value = 0;
    let low = 0;
    for (const p of products) {
      const s = Math.max(0, p.stock || 0);
      units += s;
      value += s * (p.wholesale_price || 0);
      if (p.stock <= LOW_STOCK) low += 1;
    }
    return { units, value, low };
  }, [products]);

  const { items: filteredProducts } = useMemo(
    () => searchProductsFast(products, search, category, onlyLowStock),
    [products, search, category, onlyLowStock]
  );

  useEffect(() => {
    setActiveIndex((prev) => (filteredProducts.length === 0 ? 0 : Math.min(prev, filteredProducts.length - 1)));
  }, [filteredProducts.length]);

  useEffect(() => {
    const active = filteredProducts[activeIndex];
    if (active) rowRefs.current[active.id]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, filteredProducts]);

  const highlightIdx = navigated || search.trim() ? activeIndex : -1;

  // Скан на странице товаров: есть такой — открываем карточку, нет — новый товар с этим кодом
  const openByBarcode = (raw: string) => {
    const code = normalizeBarcode(raw.trim());
    if (!code) return;
    const found = products.find((p) => p.barcode === code || p.box_barcode === code);
    if (found) {
      setDraft(toDraft(found));
      return;
    }
    if (barcodeError(code)) {
      onNotify('error', 'Это не штрихкод товара', `«${code}»: нужно от 8 до 14 цифр`);
      return;
    }
    setDraft({ ...emptyDraft(category === 'Все' ? '' : category), barcode: code });
    onNotify('info', 'Новый товар', `Штрихкода ${code} ещё нет в каталоге`);
  };

  useBarcodeWedge(openByBarcode, !draft);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Сканер в поле поиска печатает код и Enter
    if (e.key === 'Enter' && /^d{8,}$/.test(normalizeBarcode(search.trim()))) {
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
      // Первое нажатие только показывает текущую строку, дальше — шаг вниз
      if (highlightIdx < 0) setNavigated(true);
      else setActiveIndex((i) => Math.min(filteredProducts.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (highlightIdx < 0) setNavigated(true);
      else setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = highlightIdx >= 0 ? filteredProducts[highlightIdx] : undefined;
      if (target) setDraft(toDraft(target));
    }
  };

  const setField = (key: keyof ProductDraft) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setDraft((d) => (d ? { ...d, [key]: value } : d));
  };

  const generateBarcode = async () => {
    try {
      const res = await apiFetch<{ barcode: string }>('/api/products/generate-barcode', { method: 'POST' });
      setDraft((d) => (d ? { ...d, barcode: res.barcode } : d));
    } catch (err) {
      onNotify('error', 'Штрихкод не создан', err instanceof Error ? err.message : undefined);
    }
  };

  const wholesaleNum = Number(draft?.wholesale_price) || 0;
  const bulkNum = draft?.bulk_price.trim() ? Number(draft.bulk_price) || 0 : 0;

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !draft.name.trim() || savingProduct) return;
    if (wholesaleNum <= 0) {
      onNotify('error', 'Укажите оптовую цену');
      return;
    }
    const packNum = Math.floor(Number(draft.pack_size) || 1);
    const unitCode = normalizeBarcode(draft.barcode);
    const boxCode = normalizeBarcode(draft.box_barcode);
    const stockNum = Math.floor(Number(draft.stock) || 0);
    const problem =
      wholesaleNum > MAX_PRICE || bulkNum > MAX_PRICE
        ? `Цена не больше ${formatTenge(MAX_PRICE)}`
        : bulkNum > wholesaleNum
        ? 'Крупный опт не может быть дороже опта'
        : packNum > MAX_PACK
        ? `В коробке не больше ${MAX_PACK.toLocaleString('ru-RU')} шт`
        : stockNum > MAX_STOCK
        ? `Остаток не больше ${MAX_STOCK.toLocaleString('ru-RU')}`
        : barcodeError(unitCode) || barcodeError(boxCode, 'Штрихкод коробки');
    if (problem) {
      onNotify('error', problem);
      return;
    }
    const payload = {
      name: draft.name.trim(),
      sku: draft.sku.trim(),
      barcode: unitCode,
      box_barcode: boxCode,
      pack_size: Math.max(1, Math.floor(Number(draft.pack_size) || 1)),
      unit: draft.unit.trim() || 'шт',
      category: draft.category.trim(),
      shelf: draft.shelf.trim(),
      wholesale_price: wholesaleNum,
      // пусто — та же цена, что и опт
      bulk_price: bulkNum > 0 ? bulkNum : wholesaleNum,
      stock: Math.floor(Number(draft.stock) || 0)
    };
    setSavingProduct(true);
    try {
      if (draft.id) {
        await apiFetch(`/api/products/${draft.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        onNotify('success', 'Сохранено', payload.name);
      } else {
        await apiFetch('/api/products', { method: 'POST', body: JSON.stringify(payload) });
        onNotify('success', 'Товар добавлен', payload.name);
      }
      setDraft(null);
      await onRefreshAll();
      if (hasPhysicalKeyboard()) searchRef.current?.focus();
    } catch (err) {
      onNotify('error', 'Не сохранилось', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingProduct(false);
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

  const downloadExcelTemplate = () => {
    const ws = XLSX.utils.json_to_sheet([
      {
        Наименование: 'Сахар-песок 1 кг',
        Артикул: 'BAK-010',
        Штрихкод: '',
        'Штрихкод коробки': '',
        'В коробке': 10,
        Ед: 'шт',
        Категория: 'Бакалея',
        Полка: 'Б-05',
        Опт: 430,
        'Крупный опт': 405,
        Остаток: 120
      }
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Товары');
    XLSX.writeFile(wb, 'Tarmaq — шаблон товаров.xlsx');
  };

  const exportExcelCatalog = () => {
    const ws = XLSX.utils.json_to_sheet(
      products.map((p) => ({
        Наименование: p.name,
        Артикул: p.sku || '',
        Штрихкод: p.barcode || '',
        'Штрихкод коробки': p.box_barcode || '',
        'В коробке': p.pack_size,
        Ед: p.unit,
        Категория: p.category,
        Полка: p.shelf,
        Опт: p.wholesale_price,
        'Крупный опт': p.bulk_price,
        Остаток: p.stock
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Товары');
    XLSX.writeFile(wb, 'Tarmaq — товары.xlsx');
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });

      const mapped = rawRows.map((r) => {
        const pick = (...keys: string[]) => {
          for (const k of keys) {
            for (const actualKey of Object.keys(r)) {
              if (actualKey.trim().toLowerCase() === k.toLowerCase()) return r[actualKey];
            }
          }
          return '';
        };
        // Пустая ячейка — null: сервер оставит у существующего товара прежнее значение
        const num = (v: unknown) => {
          const s = String(v ?? '').replace(/\s/g, '').replace(',', '.');
          if (s === '') return null;
          const n = Number(s);
          return Number.isFinite(n) ? n : null;
        };
        return {
          name: String(pick('Наименование', 'Название', 'Товар', 'name', 'title')).trim(),
          sku: String(pick('Артикул', 'Код', 'sku')).trim(),
          barcode: String(pick('Штрихкод', 'barcode', 'ean13')).trim(),
          box_barcode: String(pick('Штрихкод коробки', 'box_barcode')).trim(),
          pack_size: num(pick('В коробке', 'В упаковке', 'Упаковка', 'pack_size')),
          unit: String(pick('Ед', 'Единица', 'unit')).trim(),
          category: String(pick('Категория', 'category')).trim(),
          shelf: String(pick('Полка', 'Ячейка', 'shelf')).trim(),
          wholesale_price: num(pick('Опт', 'Цена опт', 'Цена', 'wholesale_price')),
          // нет колонки — сервер поставит цену опта
          bulk_price: num(pick('Крупный опт', 'bulk_price')),
          stock: num(pick('Остаток', 'Количество', 'stock'))
        };
      });

      if (mapped.length === 0) {
        onNotify('error', 'В файле нет строк', 'Заполните таблицу по шаблону, по одному товару в строке');
        return;
      }

      const res = await apiFetch<{ created: number; updated: number; skipped: number; no_price: number }>('/api/products/import', {
        method: 'POST',
        body: JSON.stringify({ rows: mapped })
      });

      await onRefreshAll();
      const parts = [`новых: ${res.created}`, `обновлено: ${res.updated}`];
      if (res.skipped > 0) parts.push(`без названия пропущено: ${res.skipped}`);
      if (res.no_price > 0) parts.push(`новых без цены опта пропущено: ${res.no_price}`);
      if (res.created + res.updated === 0) onNotify('error', 'Ничего не загружено', parts.join(', '));
      else onNotify('success', 'Товары загружены', parts.join(', '));
    } catch (err) {
      onNotify('error', 'Не удалось прочитать файл', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-3">
      <div className="kpi-strip grid-cols-2 lg:grid-cols-4" data-tour="prod-kpi">
        <KpiCard label="Товаров" value={String(products.length)} hint={`Категорий: ${categoryNames.length}`} />
        <KpiCard label="Штук на складе" value={stats.units.toLocaleString('ru-RU')} className="max-sm:hidden" />
        <KpiCard label="Склад по оптовой цене" value={formatTenge(stats.value)} className="max-sm:hidden" />
        <KpiCard
          label="Заканчиваются"
          value={String(stats.low)}
          hint={`Осталось ${LOW_STOCK} и меньше`}
          tone={stats.low > 0 ? 'warning' : 'default'}
        />
      </div>

      {/* Телефон: [поиск][+] / [категория][заканчиваются]. Компьютер: всё в одну строку, Excel справа. */}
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
            placeholder="Название или код"
            className="t-input w-full !pl-9"
          />
        </div>
        <ScanButton onCode={openByBarcode} title="Найти товар по штрихкоду" />

        {/* На узком телефоне фильтры переносятся на две строки, а не обрезаются */}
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
            className="flex-1 min-w-[170px] sm:flex-none sm:min-w-[180px]"
            options={[
              { value: 'Все', label: 'Все категории' },
              ...categoryNames.map((c) => ({ value: c, label: c }))
            ]}
          />

          <button
            type="button"
            onClick={() => {
              setOnlyLowStock((v) => !v);
              setActiveIndex(0);
              setNavigated(false);
            }}
            aria-pressed={onlyLowStock}
            className={`t-btn-secondary flex-1 whitespace-nowrap sm:flex-none ${onlyLowStock ? 'is-on-warning' : ''}`}
          >
            <span>
              Заканчиваются<span className="hidden sm:inline"> ({stats.low})</span>
            </span>
          </button>
        </div>

        <div className="ml-auto flex items-center gap-2" data-tour="prod-actions">
          <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleExcelUpload} className="hidden" />
          {/* Excel нужен редко и на компьютере — убран в одно меню */}
          <MenuButton
            label="Excel"
            icon={<ExcelIcon className="h-5 w-5" />}
            className="hidden sm:block"
            items={[
              {
                label: 'Загрузить товары',
                hint: 'Новые добавятся, совпавшие по штрихкоду или артикулу обновятся',
                icon: <Upload className="h-4 w-4" />,
                onSelect: () => fileInputRef.current?.click()
              },
              {
                label: 'Скачать шаблон',
                hint: 'Пустая таблица с нужными колонками',
                icon: <Download className="h-4 w-4" />,
                onSelect: downloadExcelTemplate
              },
              {
                label: 'Выгрузить каталог',
                hint: 'Все товары с ценами и остатками',
                icon: <FileSpreadsheet className="h-4 w-4" />,
                onSelect: exportExcelCatalog
              }
            ]}
          />
          <button
            type="button"
            onClick={() => setDraft(emptyDraft(category === 'Все' ? '' : category))}
            className="t-btn-primary max-sm:!w-12 max-sm:!px-0"
            aria-label="Новый товар"
            title="Новый товар"
            data-tour="prod-add"
          >
            <Plus className="h-5 w-5 sm:h-4 sm:w-4" />
            <span className="hidden sm:inline">Товар</span>
          </button>
        </div>
      </div>

      <div className="t-panel overflow-hidden" data-tour="prod-list">
        <div className="sm:max-h-[calc(100vh-280px)] sm:overflow-auto">
          <table className="t-table">
            <thead>
              <tr>
                <th className="text-left">Товар</th>
                <th className="text-left max-sm:hidden">Штрихкод</th>
                <th className="text-left max-sm:hidden">Полка</th>
                <th className="text-right max-xl:hidden">В коробке</th>
                <th className="text-right max-sm:hidden">Опт</th>
                <th className="text-right max-xl:hidden">Крупный опт</th>
                <th className="text-right">Остаток</th>
                <th className="w-px max-xl:hidden" />
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center !py-10 text-[14px] text-muted">
                    {products.length === 0 ? 'Каталог пуст. Добавьте товар или загрузите Excel' : 'Ничего не найдено'}
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p, idx) => (
                  <tr
                    key={p.id}
                    ref={(el) => {
                      rowRefs.current[p.id] = el;
                    }}
                    onClick={() => {
                      setActiveIndex(idx);
                      setDraft(toDraft(p));
                    }}
                    className={`cursor-pointer ${idx === highlightIdx ? 't-row-active' : ''}`}
                  >
                    <td className="min-w-0 max-sm:w-full max-sm:max-w-0 max-sm:!py-2.5">
                      <div className="font-semibold text-ink leading-snug max-sm:line-clamp-2">{p.name}</div>
                      <div className="text-[12px] text-muted font-normal max-sm:hidden">
                        {[p.sku, p.category].filter(Boolean).join(' · ')}
                        {p.pack_size > 1 && <span className="xl:hidden"> · кор. {p.pack_size} {p.unit}</span>}
                      </div>
                      <div className="sm:hidden text-[13px] text-muted tabular-nums truncate">
                        {p.shelf && <span className="t-shelf !h-[18px] !text-[11px] mr-1.5 align-[1px]">{p.shelf}</span>}
                        <span className="font-semibold text-ink">{formatTenge(p.wholesale_price)}</span>
                        {p.bulk_price !== p.wholesale_price && <> · кр. опт {formatTenge(p.bulk_price)}</>}
                      </div>
                    </td>
                    <td data-l="Штрихкод" className="text-[13px] text-ink tabular-nums leading-snug max-sm:hidden">
                      <div className="text-right sm:text-left">
                        <div className="max-w-[150px] truncate" title={p.barcode || undefined}>{p.barcode || <span className="text-muted">нет</span>}</div>
                        {p.box_barcode && <div className="text-muted max-w-[150px] truncate whitespace-nowrap" title={p.box_barcode}>кор. {p.box_barcode}</div>}
                      </div>
                    </td>
                    <td data-l="Полка" className="max-sm:hidden">
                      {p.shelf && <span className="t-shelf">{p.shelf}</span>}
                    </td>
                    <td data-l="В коробке" className="text-right tabular-nums text-[13px] text-muted whitespace-nowrap max-xl:hidden">
                      {p.pack_size > 1 ? `${p.pack_size} ${p.unit}` : ''}
                    </td>
                    <td data-l="Опт" className="text-right tabular-nums font-semibold text-ink whitespace-nowrap max-sm:hidden">
                      {formatTenge(p.wholesale_price)}
                      {p.bulk_price !== p.wholesale_price && (
                        <div className="xl:hidden text-[12px] font-normal text-muted">кр. {formatTenge(p.bulk_price)}</div>
                      )}
                    </td>
                    <td data-l="Крупный опт" className="text-right tabular-nums text-ink whitespace-nowrap max-xl:hidden">
                      {formatTenge(p.bulk_price)}
                    </td>
                    <td
                      data-l="Остаток"
                      className={`text-right tabular-nums font-semibold whitespace-nowrap ${
                        p.stock <= 0 ? 'text-danger' : p.stock <= LOW_STOCK ? 'text-warning' : 'text-ink'
                      }`}
                    >
                      {p.stock === 0 ? 'Нет' : `${p.stock.toLocaleString('ru-RU')} ${p.unit}`}
                    </td>
                    <td className="text-right whitespace-nowrap max-xl:hidden">
                      <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setDraft(toDraft(p))}
                          aria-label={`Изменить: ${p.name}`}
                          title="Изменить"
                          className="h-9 w-9 rounded-full inline-flex items-center justify-center text-muted hover:bg-fill hover:text-accent cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteProduct(p)}
                          aria-label={`Удалить: ${p.name}`}
                          title="Удалить"
                          className="h-9 w-9 rounded-full inline-flex items-center justify-center text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <TarmaqModal
        open={Boolean(draft)}
        title={draft?.id ? 'Изменить товар' : 'Новый товар'}
        subtitle={draft?.id ? draft.name : undefined}
        icon={<Package className="h-5 w-5" />}
        maxWidthClass="max-w-lg"
        onClose={() => setDraft(null)}
        footer={
          <>
            {draft?.id ? (
              <button
                type="button"
                onClick={() => {
                  const p = products.find((x) => x.id === draft.id);
                  if (p) {
                    setDraft(null);
                    void deleteProduct(p);
                  }
                }}
                className="t-btn-secondary !text-danger sm:mr-auto"
              >
                Удалить
              </button>
            ) : null}
            <button type="button" onClick={() => setDraft(null)} className="t-btn-secondary max-sm:hidden">
              Отмена
            </button>
            <button
              type="submit"
              form="product-edit-form"
              disabled={savingProduct || !draft?.name.trim() || wholesaleNum <= 0}
              className="t-btn-primary"
            >
              {savingProduct ? 'Сохраняем…' : draft?.id ? 'Сохранить' : 'Добавить'}
            </button>
          </>
        }
      >
        {draft && (
          <form id="product-edit-form" onSubmit={saveProduct} className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label htmlFor="pf-name" className="t-label">
                Название
              </label>
              <input
                id="pf-name"
                required
                autoFocus={!draft.id}
                value={draft.name}
                onChange={setField('name')}
                placeholder="Масло подсолнечное 1 л"
                className="t-input w-full"
              />
            </div>

            <div>
              <label htmlFor="pf-wholesale" className="t-label">
                Опт, ₸
              </label>
              <input
                id="pf-wholesale"
                type="number"
                inputMode="decimal"
                required
                min={1}
                max={MAX_PRICE}
                data-clamp
                step="any"
                value={draft.wholesale_price}
                onChange={setField('wholesale_price')}
                className="t-input w-full font-semibold tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="pf-bulk" className="t-label">
                Крупный опт, ₸
              </label>
              <input
                id="pf-bulk"
                type="number"
                inputMode="decimal"
                min={0}
                max={MAX_PRICE}
                data-clamp
                step="any"
                value={draft.bulk_price}
                onChange={setField('bulk_price')}
                placeholder={wholesaleNum > 0 ? `как опт, ${wholesaleNum}` : 'как опт'}
                className="t-input w-full font-semibold tabular-nums"
              />
            </div>

            <div className="col-span-2">
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="pf-barcode" className="t-label !mb-0">
                  Штрихкод штуки
                </label>
                <button
                  type="button"
                  onClick={generateBarcode}
                  className="inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:text-accent-hover cursor-pointer"
                >
                  <Barcode className="h-4 w-4" />
                  Создать штрихкод
                </button>
              </div>
              <div className="flex gap-2">
              <input
                id="pf-barcode"
                inputMode="numeric"
                value={draft.barcode}
                onChange={(e) => {
                  const v = cleanBarcodeInput(e.target.value);
                  setDraft((d) => (d ? { ...d, barcode: v } : d));
                }}
                onBlur={() => setDraft((d) => (d ? { ...d, barcode: normalizeBarcode(d.barcode) } : d))}
                onKeyDown={(e) => {
                  // сканер жмёт Enter после кода — это конец кода, а не «Сохранить»
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setDraft((d) => (d ? { ...d, barcode: normalizeBarcode(d.barcode) } : d));
                  }
                }}
                aria-invalid={barcodeError(normalizeBarcode(draft.barcode)) !== null}
                placeholder={draft.id ? 'Нет штрихкода' : 'Отсканируйте или оставьте пустым, код создастся сам'}
                className="t-input w-full min-w-0 tabular-nums"
              />
              <ScanButton
                title={'Сканировать штрихкод штуки'}
                onCode={(code) => setDraft((d) => (d ? { ...d, barcode: cleanBarcodeInput(code) } : d))}
              />
              </div>
            </div>

            <div>
              <label htmlFor="pf-pack" className="t-label">
                Штук в коробке
              </label>
              <input
                id="pf-pack"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_PACK}
                data-clamp
                value={draft.pack_size}
                onChange={setField('pack_size')}
                className="t-input w-full tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="pf-box" className="t-label">
                Штрихкод коробки
              </label>
              <div className="flex gap-2">
              <input
                id="pf-box"
                inputMode="numeric"
                value={draft.box_barcode}
                onChange={(e) => {
                  const v = cleanBarcodeInput(e.target.value);
                  setDraft((d) => (d ? { ...d, box_barcode: v } : d));
                }}
                onBlur={() => setDraft((d) => (d ? { ...d, box_barcode: normalizeBarcode(d.box_barcode) } : d))}
                onKeyDown={(e) => {
                  // сканер жмёт Enter после кода — это конец кода, а не «Сохранить»
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setDraft((d) => (d ? { ...d, box_barcode: normalizeBarcode(d.box_barcode) } : d));
                  }
                }}
                aria-invalid={barcodeError(normalizeBarcode(draft.box_barcode)) !== null}
                placeholder={(Number(draft.pack_size) || 1) > 1 ? 'Если есть' : 'Нужен, если в коробке > 1 шт'}
                className="t-input w-full min-w-0 tabular-nums"
              />
              <ScanButton
                title={'Сканировать штрихкод коробки'}
                onCode={(code) => setDraft((d) => (d ? { ...d, box_barcode: cleanBarcodeInput(code) } : d))}
              />
              </div>
            </div>

            <div>
              <label htmlFor="pf-stock" className="t-label">
                Остаток
              </label>
              <input
                id="pf-stock"
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_STOCK}
                data-clamp
                value={draft.stock}
                onChange={setField('stock')}
                placeholder="0"
                className="t-input w-full tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="pf-unit" className="t-label">
                Единица
              </label>
              <Select
                id="pf-unit"
                title="Единица"
                value={draft.unit || 'шт'}
                options={Array.from(new Set(['шт', 'уп', 'кор', 'кг', 'л', 'м', draft.unit || 'шт'])).map((u) => ({
                  value: u,
                  label: u
                }))}
                onChange={(v) => setDraft((d) => (d ? { ...d, unit: v } : d))}
                className="w-full"
              />
            </div>

            <div>
              <label htmlFor="pf-category" className="t-label">
                Категория
              </label>
              {newCategory ? (
                <input
                  id="pf-category"
                  autoFocus
                  value={draft.category}
                  onChange={setField('category')}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && categoryNames.length > 0) {
                      e.stopPropagation();
                      setNewCategory(false);
                      setDraft((d) => (d ? { ...d, category: categoryNames[0] } : d));
                    }
                  }}
                  placeholder="Новая категория"
                  className="t-input w-full"
                />
              ) : (
                <Select
                  id="pf-category"
                  title="Категория"
                  value={draft.category || 'Общее'}
                  options={[
                    ...Array.from(new Set([...categoryNames, draft.category || 'Общее'])).map((c) => ({ value: c, label: c })),
                    { value: NEW_CATEGORY, label: '+ Новая категория' }
                  ]}
                  onChange={(v) => {
                    if (v === NEW_CATEGORY) {
                      setNewCategory(true);
                      setDraft((d) => (d ? { ...d, category: '' } : d));
                    } else {
                      setDraft((d) => (d ? { ...d, category: v } : d));
                    }
                  }}
                  className="w-full"
                />
              )}
            </div>
            <div>
              <label htmlFor="pf-shelf" className="t-label">
                Полка
              </label>
              <input
                id="pf-shelf"
                value={draft.shelf}
                onChange={setField('shelf')}
                placeholder="А-04"
                className="t-input w-full"
              />
            </div>

            <div className="col-span-2">
              <label htmlFor="pf-sku" className="t-label">
                Артикул
              </label>
              <input
                id="pf-sku"
                value={draft.sku}
                onChange={setField('sku')}
                placeholder={draft.id ? '' : 'Присвоится сам, если пусто'}
                className="t-input w-full"
              />
            </div>
          </form>
        )}
      </TarmaqModal>
    </div>
  );
}
