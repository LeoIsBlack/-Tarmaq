import { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Database,
  Download,
  Edit3,
  FileSpreadsheet,
  Package,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload
} from 'lucide-react';
import type { Product } from '../types';
import { apiFetch, formatTenge } from '../lib/api';
import { searchProductsFast } from '../lib/db';
import { KpiCard, TarmaqModal } from '../components/ui';
import { Select } from '../components/Select';
import { confirmDialog } from '../components/ConfirmDialog';

interface ProductsViewProps {
  products: Product[];
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function ProductsView({ products, onRefreshAll, onNotify }: ProductsViewProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Все');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const [editingProduct, setEditingProduct] = useState<Partial<Product> | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editingProduct) return;
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';
      if (e.key === '/' && !isInput) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingProduct]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.category) set.add(p.category);
    }
    return ['Все', ...Array.from(set)];
  }, [products]);

  const stats = useMemo(() => {
    let totalStock = 0;
    let totalStockValue = 0;
    let lowCount = 0;
    for (const p of products) {
      const s = Math.max(0, p.stock || 0);
      totalStock += s;
      totalStockValue += s * (p.wholesale_price || 0);
      if (p.stock <= 10) lowCount += 1;
    }
    return { totalStock, totalStockValue, lowCount };
  }, [products]);

  const { items: filteredProducts } = useMemo(
    () => searchProductsFast(products, search, category, onlyLowStock),
    [products, search, category, onlyLowStock]
  );

  useEffect(() => {
    setActiveIndex((prev) => {
      if (filteredProducts.length === 0) return 0;
      return Math.min(prev, filteredProducts.length - 1);
    });
  }, [filteredProducts.length]);

  useEffect(() => {
    const active = filteredProducts[activeIndex];
    if (active && rowRefs.current[active.id]) {
      rowRefs.current[active.id]?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, filteredProducts]);

  const handleTableKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (filteredProducts.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(filteredProducts.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredProducts[activeIndex];
      if (target) setEditingProduct(target);
    } else if (e.key === 'Escape') {
      setSearch('');
    }
  };

  const generateBarcode = async () => {
    try {
      const res = await apiFetch<{ barcode: string }>('/api/products/generate-barcode', {
        method: 'POST'
      });
      setEditingProduct((prev) => (prev ? { ...prev, barcode: res.barcode } : prev));
    } catch (err) {
      onNotify('error', 'Ошибка генерации штрихкода', err instanceof Error ? err.message : undefined);
    }
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct || !editingProduct.name?.trim()) return;
    setSavingProduct(true);
    try {
      if (editingProduct.id) {
        await apiFetch(`/api/products/${editingProduct.id}`, {
          method: 'PUT',
          body: JSON.stringify(editingProduct)
        });
        onNotify('success', 'Товар обновлён', editingProduct.name);
      } else {
        await apiFetch('/api/products', {
          method: 'POST',
          body: JSON.stringify(editingProduct)
        });
        onNotify('success', 'Товар добавлен', editingProduct.name);
      }
      setEditingProduct(null);
      await onRefreshAll();
      searchRef.current?.focus();
    } catch (err) {
      onNotify('error', 'Ошибка сохранения товара', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingProduct(false);
    }
  };

  const deleteProduct = async (p: Product) => {
    const ok = await confirmDialog({
      title: 'Удалить товар?',
      message: `«${p.name}» исчезнет из каталога.`,
      confirmLabel: 'Удалить',
      danger: true
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/products/${p.id}`, { method: 'DELETE' });
      await onRefreshAll();
      onNotify('info', 'Товар удалён', p.name);
    } catch (err) {
      onNotify('error', 'Ошибка удаления', err instanceof Error ? err.message : undefined);
    }
  };

  const downloadExcelTemplate = () => {
    const sampleRows = [
      {
        Наименование: 'Сахар-песок 1 кг',
        Артикул: 'BAK-010',
        Штрихкод: '',
        'Штрихкод коробки': '',
        'В упаковке': 10,
        Ед: 'шт',
        Категория: 'Бакалея',
        Полка: 'Б-05',
        Опт: 430,
        'Крупный опт': 405,
        Остаток: 120
      }
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Товары');
    XLSX.writeFile(wb, 'Tarmaq_Шаблон_Товаров.xlsx');
    onNotify('info', 'Шаблон Excel скачан');
  };

  const exportExcelCatalog = () => {
    const rows = products.map((p) => ({
      Наименование: p.name,
      Артикул: p.sku || '',
      Штрихкод: p.barcode || '',
      'Штрихкод коробки': p.box_barcode || '',
      'В упаковке': p.pack_size,
      Ед: p.unit,
      Категория: p.category,
      Полка: p.shelf,
      Опт: p.wholesale_price,
      'Крупный опт': p.bulk_price,
      Остаток: p.stock
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Номенклатура');
    XLSX.writeFile(wb, 'Tarmaq_Номенклатура.xlsx');
    onNotify('success', 'Номенклатура выгружена в Excel');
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
              if (actualKey.trim().toLowerCase() === k.toLowerCase()) {
                return r[actualKey];
              }
            }
          }
          return '';
        };
        return {
          name: String(pick('Наименование', 'Название', 'Товар', 'name', 'title')).trim(),
          sku: String(pick('Артикул', 'Код', 'sku')).trim(),
          barcode: String(pick('Штрихкод', 'barcode', 'ean13')).trim(),
          box_barcode: String(pick('Штрихкод коробки', 'box_barcode')).trim(),
          pack_size: Number(pick('В упаковке', 'Упаковка', 'pack_size')) || 1,
          unit: String(pick('Ед', 'Единица', 'unit')).trim() || 'шт',
          category: String(pick('Категория', 'category')).trim() || 'Общее',
          shelf: String(pick('Полка', 'Ячейка', 'shelf')).trim(),
          wholesale_price: Number(pick('Опт', 'Цена опт', 'Цена', 'wholesale_price')) || 0,
          bulk_price: Number(pick('Крупный опт', 'bulk_price')) || 0,
          stock: Number(pick('Остаток', 'Количество', 'stock')) || 0
        };
      });

      const res = await apiFetch<{ created: number; updated: number; skipped: number }>(
        '/api/products/import',
        {
          method: 'POST',
          body: JSON.stringify({ rows: mapped })
        }
      );

      await onRefreshAll();
      onNotify(
        'success',
        'Импорт Excel завершён',
        `Добавлено: ${res.created}, обновлено: ${res.updated}, пропущено: ${res.skipped}`
      );
    } catch (err) {
      onNotify('error', 'Ошибка чтения Excel', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-3">
      {/* Unified KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Позиций (SKU)"
          value={`${products.length}`}
          hint={`Категорий: ${Math.max(0, categories.length - 1)}`}
          tone="accent"
        />
        <KpiCard
          label="Единиц на складе"
          value={stats.totalStock.toLocaleString('ru-RU')}
          hint="Суммарный физический остаток"
          tone="default"
        />
        <KpiCard
          label="Оценка склада (опт)"
          value={formatTenge(stats.totalStockValue)}
          hint="По базовой оптовой цене"
          tone="success"
        />
        <KpiCard
          label="Требуют закупки (≤10)"
          value={`${stats.lowCount}`}
          hint={stats.lowCount > 0 ? 'Низкий остаток на полках' : 'Дефицита нет'}
          tone={stats.lowCount > 0 ? 'warning' : 'success'}
        />
      </div>

      {/* Unified Toolbar */}
      <div className="t-toolbar">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="h-4 w-4 text-[#6E6E73] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleTableKeyDown}
              placeholder="Название, артикул, штрихкод или полка"
              className="t-input w-full pl-8 pr-3 bg-[#F5F5F7] focus:bg-white"
            />
          </div>

          <Select
            ariaLabel="Категория"
            title="Категория"
            value={category}
            onChange={(v) => {
              setCategory(v);
              setActiveIndex(0);
            }}
            className="min-w-[180px]"
            options={categories.map((c) => ({ value: c, label: c === 'Все' ? 'Все категории' : c }))}
          />

          <button
            type="button"
            onClick={() => setOnlyLowStock((v) => !v)}
            className={onlyLowStock ? 't-badge badge-warning !h-9 !px-3 cursor-pointer' : 't-btn-secondary'}
          >
            Остаток ≤ 10 ({stats.lowCount})
          </button>

          <span className="hidden sm:inline-flex t-badge badge-info tabular-nums">
            <Database className="h-3 w-3" />
            Показано {filteredProducts.length} из {products.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleExcelUpload}
            className="hidden"
          />
          <button type="button" onClick={downloadExcelTemplate} className="t-btn-secondary !hidden sm:!inline-flex">
            <Download className="h-3.5 w-3.5 text-[#6E6E73]" />
            Шаблон
          </button>
          <button type="button" onClick={() => fileInputRef.current?.click()} className="t-btn-secondary !hidden sm:!inline-flex">
            <Upload className="h-3.5 w-3.5 text-[#2F6BEA]" />
            Импорт Excel
          </button>
          <button type="button" onClick={exportExcelCatalog} className="t-btn-secondary !hidden sm:!inline-flex">
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#248A3D]" />
            Экспорт
          </button>
          <button
            type="button"
            onClick={() =>
              setEditingProduct({
                name: '',
                sku: '',
                barcode: '',
                box_barcode: '',
                pack_size: 12,
                unit: 'шт',
                category: 'Бакалея',
                shelf: '',
                wholesale_price: 0,
                bulk_price: 0,
                stock: 0,
                emoji: ''
              })
            }
            className="t-btn-primary"
          >
            <Plus className="h-3.5 w-3.5" />
            Товар
          </button>
        </div>
      </div>

      {/* High-Density Katana / Linear Table */}
      <div className="t-panel overflow-hidden">
        <div className="max-h-[calc(100vh-280px)] overflow-auto">
          <table className="t-table t-table-stack stack-one">
            <thead>
              <tr>
                <th className="text-left">Товар</th>
                <th className="text-left w-40">Штрихкод шт / кор</th>
                <th className="text-center w-20">Полка</th>
                <th className="text-right w-20">В коробке</th>
                <th className="text-right w-28">Опт</th>
                <th className="text-right w-28">Крупный опт</th>
                <th className="text-right w-32">Остаток</th>
                <th className="text-right w-20">Действия</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-8 text-xs text-[#6E6E73]">
                    По вашему запросу товары не найдены
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p, idx) => {
                  const isActive = idx === activeIndex;

                  return (
                    <tr
                      key={p.id}
                      ref={(el) => {
                        rowRefs.current[p.id] = el;
                      }}
                      onClick={() => setActiveIndex(idx)}
                      onDoubleClick={() => setEditingProduct(p)}
                      className={`cursor-pointer ${isActive ? 't-row-active' : ''}`}
                    >
                      <td className="min-w-0">
                        <div className="font-semibold text-[#1D1D1F] leading-snug">{p.name}</div>
                        <div className="text-[12px] text-[#6E6E73] font-normal">
                          <span className="font-mono">{p.sku || 'без артикула'}</span> · {p.category}
                        </div>
                      </td>
                      <td className="text-[11px] text-[#1D1D1F] tabular-nums leading-snug">
                        <div className="font-mono text-right sm:text-left">
                          <div>{p.barcode || '—'}</div>
                          {p.box_barcode && <div className="text-[#8E8E93]">{p.box_barcode}</div>}
                        </div>
                      </td>
                      <td className="text-center font-mono text-xs font-semibold text-[#1D1D1F]">
                        {p.shelf || '—'}
                      </td>
                      <td className="text-right tabular-nums text-xs text-[#6E6E73] whitespace-nowrap">
                        {p.pack_size} {p.unit}
                      </td>
                      <td className="text-right tabular-nums font-bold text-[#1D1D1F] whitespace-nowrap">
                        {formatTenge(p.wholesale_price)}
                      </td>
                      <td className="text-right tabular-nums font-semibold text-[#2F6BEA] whitespace-nowrap">
                        {formatTenge(p.bulk_price)}
                      </td>
                      <td
                        className={`text-right tabular-nums font-bold ${
                          p.stock <= 0
                            ? 'text-[#D70015]'
                            : p.stock <= 10
                            ? 'text-[#B25000]'
                            : 'text-[#1D1D1F]'
                        }`}
                      >
                        <span className="whitespace-nowrap">
                          {p.stock.toLocaleString('ru-RU')} {p.unit}
                        </span>
                        {p.stock <= 10 && (
                          <span className={`ml-1.5 t-badge ${p.stock <= 0 ? 'badge-danger' : 'badge-warning'}`}>
                            {p.stock <= 0 ? 'Нет' : 'Мало'}
                          </span>
                        )}
                      </td>
                      <td className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingProduct(p);
                            }}
                            title="Редактировать"
                            className="rounded p-1 text-[#6E6E73] hover:bg-[#F2F2F7] hover:text-[#2F6BEA] cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteProduct(p);
                            }}
                            title="Удалить"
                            className="rounded p-1 text-[#6E6E73] hover:bg-[#FDECEE] hover:text-[#D70015] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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

      {/* Unified Tarmaq Modal for Add/Edit Product */}
      <TarmaqModal
        open={Boolean(editingProduct)}
        title={editingProduct?.id ? 'Редактировать товар' : 'Новый товар'}
        subtitle={editingProduct?.sku || undefined}
        icon={<Package className="h-4 w-4" />}
        maxWidthClass="max-w-lg"
        onClose={() => setEditingProduct(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditingProduct(null)}
              className="t-btn-secondary"
            >
              Отмена
            </button>
            <button
              type="submit"
              form="product-edit-form"
              disabled={savingProduct}
              className="t-btn-primary"
            >
              {savingProduct ? 'Сохранение...' : 'Сохранить'}
            </button>
          </>
        }
      >
        {editingProduct && (
          <form id="product-edit-form" onSubmit={saveProduct} className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="t-label">Наименование *</label>
              <input
                required
                autoFocus
                value={editingProduct.name || ''}
                onChange={(e) =>
                  setEditingProduct((p) => (p ? { ...p, name: e.target.value } : p))
                }
                className="t-input w-full"
              />
            </div>

            <div>
              <label className="t-label">Артикул (SKU)</label>
              <input
                value={editingProduct.sku || ''}
                onChange={(e) =>
                  setEditingProduct((p) => (p ? { ...p, sku: e.target.value } : p))
                }
                className="t-input w-full font-mono"
              />
            </div>

            <div>
              <label className="t-label">Полка на складе</label>
              <input
                value={editingProduct.shelf || ''}
                onChange={(e) =>
                  setEditingProduct((p) => (p ? { ...p, shelf: e.target.value } : p))
                }
                placeholder="А-04"
                className="t-input w-full font-mono"
              />
            </div>

            <div className="col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="t-label !mb-0">Штрихкод штучный (EAN-13)</label>
                <button
                  type="button"
                  onClick={generateBarcode}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6BEA] hover:text-[#1F57CC] cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Сгенерировать EAN-13
                </button>
              </div>
              <input
                value={editingProduct.barcode || ''}
                onChange={(e) =>
                  setEditingProduct((p) => (p ? { ...p, barcode: e.target.value } : p))
                }
                placeholder="Оставьте пустым для автогенерации 487..."
                className="t-input w-full font-mono"
              />
            </div>

            <div>
              <label className="t-label">Штрихкод коробки</label>
              <input
                value={editingProduct.box_barcode || ''}
                onChange={(e) =>
                  setEditingProduct((p) => (p ? { ...p, box_barcode: e.target.value } : p))
                }
                className="t-input w-full font-mono"
              />
            </div>

            <div>
              <label className="t-label">Штук в коробке</label>
              <input
                type="number"
                min={1}
                value={editingProduct.pack_size ?? 1}
                onChange={(e) =>
                  setEditingProduct((p) =>
                    p ? { ...p, pack_size: Number(e.target.value) || 1 } : p
                  )
                }
                className="t-input w-full tabular-nums"
              />
            </div>

            <div>
              <label className="t-label">Цена Опт (₸) *</label>
              <input
                type="number"
                required
                min={0}
                value={editingProduct.wholesale_price ?? 0}
                onChange={(e) =>
                  setEditingProduct((p) =>
                    p ? { ...p, wholesale_price: Number(e.target.value) || 0 } : p
                  )
                }
                className="t-input w-full font-bold tabular-nums"
              />
            </div>

            <div>
              <label className="t-label">Цена Крупный опт (₸)</label>
              <input
                type="number"
                min={0}
                value={editingProduct.bulk_price ?? 0}
                onChange={(e) =>
                  setEditingProduct((p) =>
                    p ? { ...p, bulk_price: Number(e.target.value) || 0 } : p
                  )
                }
                className="t-input w-full font-bold tabular-nums"
              />
            </div>

            <div>
              <label className="t-label">Остаток на складе</label>
              <input
                type="number"
                value={editingProduct.stock ?? 0}
                onChange={(e) =>
                  setEditingProduct((p) => (p ? { ...p, stock: Number(e.target.value) || 0 } : p))
                }
                className="t-input w-full font-bold tabular-nums"
              />
            </div>

            <div>
              <label className="t-label">Категория</label>
              <input
                value={editingProduct.category || ''}
                onChange={(e) =>
                  setEditingProduct((p) => (p ? { ...p, category: e.target.value } : p))
                }
                className="t-input w-full"
              />
            </div>
          </form>
        )}
      </TarmaqModal>
    </div>
  );
}
