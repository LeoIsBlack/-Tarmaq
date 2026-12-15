import { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { CheckCircle2, ClipboardList, Download, FileSpreadsheet, Upload } from 'lucide-react';
import type { Product } from '../types';
import { apiFetch, formatTenge, lowStockLimit } from '../lib/api';
import { saveWorkbook } from '../lib/native';
import { TarmaqModal } from './ui';
import { Select } from './Select';
import { ExcelIcon } from './ExcelIcon';

type ModalTab = 'import' | 'export';
type ImportMode = 'full' | 'stock_only' | 'prices_only';

interface FieldSpec {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
}

const FIELDS: FieldSpec[] = [
  {
    key: 'name',
    label: 'Наименование товара *',
    required: true,
    aliases: ['наименование', 'название', 'номенклатура', 'товар', 'имя', 'name', 'title', 'product', 'позиция']
  },
  {
    key: 'wholesale_price',
    label: 'Цена опт / продажи, ₸',
    aliases: ['опт', 'цена опт', 'оптовая цена', 'цена продажи', 'цена', 'розничная цена', 'wholesale_price', 'price']
  },
  {
    key: 'purchase_price',
    label: 'Закупочная / себестоимость, ₸',
    aliases: ['закуп', 'закупочная', 'закупочная цена', 'себестоимость', 'цена закупа', 'приходная цена', 'purchase_price', 'cost']
  },
  {
    key: 'bulk_price',
    label: 'Крупный опт, ₸',
    aliases: ['крупный опт', 'кр. опт', 'цена крупный опт', 'спеццена', 'дилерская цена', 'bulk_price']
  },
  {
    key: 'stock',
    label: 'Остаток на складе (или Факт)',
    aliases: ['факт', 'фактический остаток', 'остаток', 'количество', 'доступно', 'кол-во', 'на складе', 'stock', 'qty']
  },
  {
    key: 'barcode',
    label: 'Штрихкод штуки',
    aliases: ['штрихкод', 'штрих-код', 'шк', 'код ean', 'ean13', 'ean', 'barcode']
  },
  {
    key: 'sku',
    label: 'Артикул / Код (1С, UMAG, МойСклад)',
    aliases: ['артикул', 'код', 'код товара', 'внешний код', 'sku', 'vendor code', 'article']
  },
  {
    key: 'shelf',
    label: 'Полка / ячейка / стеллаж',
    aliases: ['полка', 'ячейка', 'стеллаж', 'место хранения', 'ряд', 'адрес хранения', 'shelf', 'location']
  },
  {
    key: 'category',
    label: 'Категория / группа',
    aliases: ['категория', 'группа', 'группа товаров', 'раздел', 'вид номенклатуры', 'category', 'group']
  },
  {
    key: 'brand',
    label: 'Бренд / производитель',
    aliases: ['бренд', 'производитель', 'торговая марка', 'марка', 'brand']
  },
  {
    key: 'variant',
    label: 'Вариант (Оригинал / Копия)',
    aliases: ['вариант', 'модификация', 'характеристика', 'исполнение', 'variant']
  },
  {
    key: 'pack_size',
    label: 'В коробке / кратность',
    aliases: ['в коробке', 'в упаковке', 'упаковка', 'кратность', 'фасовка', 'коэффициент', 'pack_size', 'pack']
  },
  {
    key: 'box_barcode',
    label: 'Штрихкод коробки',
    aliases: ['штрихкод коробки', 'шк коробки', 'штрихкод упаковки', 'itf14', 'box_barcode']
  },
  {
    key: 'unit',
    label: 'Единица измерения',
    aliases: ['ед', 'ед.', 'ед. изм.', 'единица', 'единица измерения', 'unit']
  },
  {
    key: 'min_stock',
    label: 'Мин. остаток (неснижаемый)',
    aliases: ['мин. остаток', 'минимальный остаток', 'минимум', 'неснижаемый остаток', 'min_stock']
  }
];

function autoDetectHeaderAndRows(aoa: unknown[][]): { headers: string[]; rows: Record<string, unknown>[] } {
  // В выгрузках 1С и МойСклад сверху часто 3–10 строк шапки отчёта: ищем строку с максимальным числом известных колонок
  const allAliases = new Set(FIELDS.flatMap((f) => f.aliases));
  let bestRow = 0;
  let bestScore = -1;

  for (let r = 0; r < Math.min(15, aoa.length); r++) {
    const row = aoa[r] || [];
    let score = 0;
    let nonEmpty = 0;
    for (const cell of row) {
      const text = String(cell ?? '').trim().toLowerCase();
      if (!text) continue;
      nonEmpty += 1;
      if (allAliases.has(text)) score += 3;
      else if ([...allAliases].some((a) => text.includes(a))) score += 1;
    }
    if (score > bestScore || (score === bestScore && nonEmpty > (aoa[bestRow]?.length || 0))) {
      bestScore = score;
      bestRow = r;
    }
  }

  const rawHeaders = (aoa[bestRow] || []).map((c, idx) => {
    const s = String(c ?? '').trim();
    return s || `Колонка ${idx + 1}`;
  });
  // Уникальные имена заголовков
  const seen = new Map<string, number>();
  const headers = rawHeaders.map((h) => {
    const cnt = seen.get(h) || 0;
    seen.set(h, cnt + 1);
    return cnt > 0 ? `${h} (${cnt + 1})` : h;
  });

  const rows: Record<string, unknown>[] = [];
  for (let r = bestRow + 1; r < aoa.length; r++) {
    const arr = aoa[r] || [];
    const nonEmpty = arr.some((c) => String(c ?? '').trim() !== '');
    if (!nonEmpty) continue;
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = arr[i] ?? '';
    }
    rows.push(obj);
  }
  return { headers, rows };
}

function autoMapColumns(headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const used = new Set<string>();

  // Сначала точные совпадения
  for (const f of FIELDS) {
    const exact = headers.find((h) => !used.has(h) && f.aliases.includes(h.trim().toLowerCase()));
    if (exact) {
      mapping[f.key] = exact;
      used.add(exact);
    }
  }
  // Затем частичные совпадения
  for (const f of FIELDS) {
    if (mapping[f.key]) continue;
    const partial = headers.find((h) => {
      if (used.has(h)) return false;
      const low = h.trim().toLowerCase();
      return f.aliases.some((a) => a.length >= 4 && low.includes(a));
    });
    if (partial) {
      mapping[f.key] = partial;
      used.add(partial);
    }
  }
  return mapping;
}

function parseCellNum(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\u00A0/g, '').replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

interface ImportExportModalProps {
  open: boolean;
  products: Product[];
  initialTab?: ModalTab;
  onClose: () => void;
  onImported: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function ImportExportModal({
  open,
  products,
  initialTab = 'import',
  onClose,
  onImported,
  onNotify
}: ImportExportModalProps) {
  const [tab, setTab] = useState<ModalTab>(initialTab);
  const [mode, setMode] = useState<ImportMode>('full');
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
      const { headers: h, rows } = autoDetectHeaderAndRows(aoa);
      if (rows.length === 0) {
        onNotify('error', 'Файл пуст', 'В таблице не найдено строк с товарами');
        return;
      }
      setFileName(file.name);
      setHeaders(h);
      setRawRows(rows);
      setMapping(autoMapColumns(h));
    } catch (err) {
      onNotify('error', 'Не удалось прочитать файл', err instanceof Error ? err.message : undefined);
    }
  };

  const preparedRows = useMemo(() => {
    if (!mapping.name) return [];
    return rawRows
      .map((r) => {
        const str = (key: string) => (mapping[key] ? String(r[mapping[key]] ?? '').trim() : '');
        const num = (key: string) => (mapping[key] ? parseCellNum(r[mapping[key]]) : null);
        return {
          name: str('name'),
          sku: str('sku'),
          barcode: str('barcode'),
          box_barcode: str('box_barcode'),
          pack_size: mode === 'full' ? num('pack_size') : null,
          unit: mode === 'full' ? str('unit') : '',
          category: mode === 'full' ? str('category') : '',
          brand: mode === 'full' ? str('brand') : '',
          variant: mode === 'full' ? str('variant') : '',
          shelf: mode !== 'prices_only' ? str('shelf') : '',
          purchase_price: mode !== 'stock_only' ? num('purchase_price') : null,
          wholesale_price: mode !== 'stock_only' ? num('wholesale_price') : null,
          bulk_price: mode !== 'stock_only' ? num('bulk_price') : null,
          min_stock: mode === 'full' ? num('min_stock') : null,
          stock: mode !== 'prices_only' ? num('stock') : null
        };
      })
      .filter((x) => x.name.length > 0 && !/^итого\b/i.test(x.name));
  }, [rawRows, mapping, mode]);

  const handleRunImport = async () => {
    if (preparedRows.length === 0 || importing) return;
    setImporting(true);
    try {
      const res = await apiFetch<{ created: number; updated: number; skipped: number; no_price: number }>(
        '/api/products/import',
        {
          method: 'POST',
          body: JSON.stringify({ rows: preparedRows })
        }
      );
      await onImported();
      const parts = [`новых: ${res.created}`, `обновлено: ${res.updated}`];
      if (res.no_price > 0) parts.push(`новых без цены пропущено: ${res.no_price}`);
      if (res.skipped > 0) parts.push(`пропущено: ${res.skipped}`);
      onNotify('success', 'Импорт завершён', parts.join(', '));
      setRawRows([]);
      setFileName('');
      onClose();
    } catch (err) {
      onNotify('error', 'Ошибка загрузки', err instanceof Error ? err.message : undefined);
    } finally {
      setImporting(false);
    }
  };

  // ---------- Выгрузки ----------
  const exportFullCatalog = (format: 'xlsx' | 'csv') => {
    const rows = products.map((p) => ({
      Наименование: p.name,
      Бренд: p.brand || '',
      Вариант: p.variant || '',
      Артикул: p.sku || '',
      Штрихкод: p.barcode || '',
      'Штрихкод коробки': p.box_barcode || '',
      'В коробке': p.pack_size,
      'Ед. изм.': p.unit,
      Категория: p.category,
      Полка: p.shelf,
      'Закупочная цена': p.purchase_price || 0,
      'Цена опт': p.wholesale_price,
      'Крупный опт': p.bulk_price,
      'Мин. остаток': lowStockLimit(p),
      Остаток: p.stock
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Номенклатура');
    saveWorkbook(wb, format === 'csv' ? 'Tarmaq — номенклатура.csv' : 'Tarmaq — номенклатура.xlsx', {
      bookType: format === 'csv' ? 'csv' : 'xlsx'
    });
  };

  const exportWarehouseSheet = () => {
    const sorted = [...products].sort((a, b) => {
      const sa = a.shelf || 'ЯЯЯ';
      const sb = b.shelf || 'ЯЯЯ';
      if (sa !== sb) return sa.localeCompare(sb, 'ru', { numeric: true });
      return a.name.localeCompare(b.name, 'ru');
    });
    const rows = sorted.map((p) => ({
      Полка: p.shelf || '',
      Артикул: p.sku || '',
      Штрихкод: p.barcode || '',
      Наименование: p.variant ? `${p.name} (${p.variant})` : p.name,
      Категория: p.category || '',
      'В коробке': p.pack_size,
      'Ед. изм.': p.unit,
      'Учётный остаток': p.stock,
      Факт: '',
      Примечание: ''
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Склад и инвентаризация');
    saveWorkbook(wb, `Tarmaq — складская ведомость (${new Date().toLocaleDateString('ru-RU')}).xlsx`);
  };

  const downloadTemplate = () => {
    const ws = XLSX.utils.json_to_sheet([
      {
        Наименование: 'Чай Пиала Gold 250 г',
        Бренд: 'RG Brands',
        Вариант: '',
        Артикул: 'BAK-001',
        Штрихкод: '4870200020018',
        'Штрихкод коробки': '4879200020011',
        'В коробке': 20,
        'Ед. изм.': 'шт',
        Категория: 'Бакалея',
        Полка: 'Б-01',
        'Закупочная цена': 940,
        'Цена опт': 1180,
        'Крупный опт': 1090,
        'Мин. остаток': 20,
        Остаток: 160
      }
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Шаблон');
    saveWorkbook(wb, 'Tarmaq — шаблон миграции.xlsx');
  };

  const colOptions = [
    { value: '', label: '— Не загружать —' },
    ...headers.map((h) => ({ value: h, label: h }))
  ];

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      title="Импорт и выгрузка номенклатуры"
      subtitle="Перенос базы из 1С, МойСклад, UMAG, Kaspi и складские ведомости"
      icon={<ExcelIcon className="h-5 w-5" />}
      maxWidthClass="max-w-2xl"
      footer={
        tab === 'import' && rawRows.length > 0 ? (
          <>
            <button
              type="button"
              onClick={() => {
                setRawRows([]);
                setFileName('');
              }}
              className="t-btn-secondary mr-auto"
            >
              Выбрать другой файл
            </button>
            <button type="button" onClick={onClose} className="t-btn-secondary">
              Отмена
            </button>
            <button
              type="button"
              disabled={importing || preparedRows.length === 0 || !mapping.name}
              onClick={handleRunImport}
              className="t-btn-primary"
            >
              {importing ? 'Загружаем…' : `Загрузить (${preparedRows.length} поз.)`}
            </button>
          </>
        ) : (
          <button type="button" onClick={onClose} className="t-btn-secondary">
            Закрыть
          </button>
        )
      }
    >
      <div className="space-y-4">
        <SegmentedControl
          label="Импорт или выгрузка"
          size="md"
          layout="fill"
          value={tab}
          onChange={(v) => setTab(v as ModalTab)}
        >
          <SegmentedControlItem value="import" label="Загрузить из файла (1С / UMAG / Excel)" />
          <SegmentedControlItem value="export" label="Выгрузить базу и склад" />
        </SegmentedControl>

        {tab === 'import' ? (
          <>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleFileChange} className="hidden" />

            {rawRows.length === 0 ? (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="w-full rounded-[16px] border-2 border-dashed border-line-strong hover:border-accent bg-fill/50 hover:bg-accent-soft/40 p-8 text-center cursor-pointer transition-colors space-y-2"
                >
                  <Upload className="h-8 w-8 text-accent mx-auto" />
                  <div className="text-[16px] font-bold text-ink">Выберите файл Excel (.xlsx, .xls) или CSV</div>
                  <div className="text-[13px] text-muted max-w-md mx-auto">
                    Подойдёт выгрузка из <strong>1С</strong>, <strong>МойСклад</strong>, <strong>UMAG</strong>,{' '}
                    <strong>Kaspi Магазина</strong> или заполненная складская ведомость — колонки определятся сами
                  </div>
                </button>

                <div className="rounded-[12px] bg-sidebar border border-line p-3.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <span className="text-muted">Начинаете с нуля и нужна чистая таблица?</span>
                  <button type="button" onClick={downloadTemplate} className="t-btn-secondary t-btn-sm">
                    <Download className="h-3.5 w-3.5" />
                    Скачать шаблон Excel
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-[12px] bg-success-soft/70 px-3.5 py-2.5 flex items-center justify-between gap-2 text-[13px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
                    <span className="font-semibold text-ink truncate">{fileName}</span>
                  </div>
                  <span className="text-success font-semibold shrink-0 tabular-nums">
                    Найдено строк: {preparedRows.length}
                  </span>
                </div>

                <div>
                  <div className="t-label">Что обновляем в базе</div>
                  <SegmentedControl
                    label="Режим импорта"
                    size="sm"
                    value={mode}
                    onChange={(v) => setMode(v as ImportMode)}
                  >
                    <SegmentedControlItem value="full" label="Всё (новые + обновление)" />
                    <SegmentedControlItem value="stock_only" label="Только остатки и полки (склад)" />
                    <SegmentedControlItem value="prices_only" label="Только цены" />
                  </SegmentedControl>
                </div>

                <div className="space-y-2">
                  <div className="text-[13px] font-semibold text-ink">Сопоставление колонок файла</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[240px] overflow-y-auto pr-1">
                    {FIELDS.filter((f) => {
                      if (mode === 'stock_only') {
                        return ['name', 'sku', 'barcode', 'stock', 'shelf'].includes(f.key);
                      }
                      if (mode === 'prices_only') {
                        return ['name', 'sku', 'barcode', 'purchase_price', 'wholesale_price', 'bulk_price'].includes(f.key);
                      }
                      return true;
                    }).map((f) => (
                      <div key={f.key}>
                        <label className="text-[11px] font-medium text-muted block mb-1">{f.label}</label>
                        <Select
                          ariaLabel={f.label}
                          value={mapping[f.key] || ''}
                          onChange={(v) => setMapping((m) => ({ ...m, [f.key]: v }))}
                          options={colOptions}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {preparedRows.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[12px] font-semibold text-muted">Предпросмотр первых позиций</div>
                    <div className="rounded-[10px] border border-line overflow-x-auto">
                      <table className="t-table !text-[12px]">
                        <thead>
                          <tr>
                            <th className="text-left">Товар</th>
                            <th className="text-left">Штрихкод / SKU</th>
                            <th className="text-left">Полка</th>
                            <th className="text-right">Закуп</th>
                            <th className="text-right">Опт</th>
                            <th className="text-right">Остаток</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preparedRows.slice(0, 4).map((r, i) => (
                            <tr key={i} className="!h-9">
                              <td className="font-medium max-w-[180px] truncate">{r.name}</td>
                              <td className="tabular-nums text-muted">{r.barcode || r.sku || 'авто'}</td>
                              <td>{r.shelf || '—'}</td>
                              <td className="text-right tabular-nums">
                                {r.purchase_price !== null ? formatTenge(r.purchase_price) : '—'}
                              </td>
                              <td className="text-right tabular-nums font-semibold">
                                {r.wholesale_price !== null ? formatTenge(r.wholesale_price) : '—'}
                              </td>
                              <td className="text-right tabular-nums">{r.stock !== null ? r.stock : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="space-y-3">
            <div className="rounded-[14px] border border-line p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 max-w-md">
                <div className="text-[15px] font-bold text-ink flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-success" />
                  Полная номенклатура ({products.length} поз.)
                </div>
                <div className="text-[13px] text-muted">
                  Все товары с артикулами, штрихкодами штук и коробок, брендами, закупом, оптом и остатками — для резервной копии, 1С или МойСклад.
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => exportFullCatalog('csv')} className="t-btn-secondary t-btn-sm">
                  CSV
                </button>
                <button type="button" onClick={() => exportFullCatalog('xlsx')} className="t-btn-primary t-btn-sm">
                  <Download className="h-4 w-4" />
                  Скачать Excel
                </button>
              </div>
            </div>

            <div className="rounded-[14px] border border-line p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 max-w-md">
                <div className="text-[15px] font-bold text-ink flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-accent" />
                  Складская ведомость и бланк инвентаризации
                </div>
                <div className="text-[13px] text-muted">
                  Отсортировано строго по полкам и стеллажам с колонками «Учётный остаток» и пустой колонкой «Факт». Заполните «Факт» и загрузите обратно во вкладке импорта!
                </div>
              </div>
              <button type="button" onClick={exportWarehouseSheet} className="t-btn-secondary t-btn-sm">
                <Download className="h-4 w-4" />
                Ведомость склада
              </button>
            </div>

            <div className="rounded-[14px] border border-line p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 max-w-md">
                <div className="text-[15px] font-bold text-ink">Чистый шаблон для заполнения</div>
                <div className="text-[13px] text-muted">
                  Пример файла со всеми поддерживаемыми колонками для быстрого переноса товаров.
                </div>
              </div>
              <button type="button" onClick={downloadTemplate} className="t-btn-secondary t-btn-sm">
                <Download className="h-4 w-4" />
                Шаблон .xlsx
              </button>
            </div>
          </div>
        )}
      </div>
    </TarmaqModal>
  );
}

