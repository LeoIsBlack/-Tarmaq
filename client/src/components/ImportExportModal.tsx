import { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { ChevronDown, Download } from 'lucide-react';
import type { Product } from '../types';
import { apiFetch, formatTenge, goodsCount as goods, lowStockLimit } from '../lib/api';
import { isValidGtin, prettyCode, sameCodes } from '../lib/codes';
import {
  IMPORT_FIELDS,
  isBrokenCode,
  mapColumns,
  readRows,
  readTable,
  type ImportField,
  type ImportMapping,
  type ImportMode,
  type ImportRow,
  type SheetTable
} from '../lib/excelImport';
import { saveWorkbook } from '../lib/native';
import { FormGroup, FormRow, TarmaqModal } from './ui';
import { Select } from './Select';
import { ExcelIcon } from './ExcelIcon';

/** Столько кодов сервер ищет за один запрос */
const LOOKUP_PART = 500;
/** Строк в списках окна сразу; остальные — по кнопке */
const LIST_STEP = 8;

const MODES: { value: ImportMode; label: string }[] = [
  { value: 'full', label: 'Всё' },
  { value: 'stock', label: 'Только остатки и полки' },
  { value: 'prices', label: 'Только цены' }
];

interface FoundName {
  name: string;
  brand: string;
  category: string;
  /** Справочники называют товар по-разному */
  conflict: boolean;
}

type RowState = 'new' | 'update' | 'same' | 'no_name' | 'no_price' | 'not_here';

interface PlannedRow {
  row: ImportRow;
  key: string;
  state: RowState;
  title: string;
  found?: FoundName;
  /** Название нужно вписать или проверить */
  ask: 'unknown' | 'conflict' | null;
}

/** Колонки, ради которых файл загружают: без них строке нечего сообщить о товаре */
const VALUE_FIELDS: Record<ImportMode, { keys: ImportField[]; what: string }> = {
  full: { keys: ['wholesale_price', 'purchase_price', 'bulk_price', 'stock', 'shelf'], what: 'цена' },
  stock: { keys: ['stock', 'shelf'], what: 'остаток' },
  prices: { keys: ['wholesale_price', 'purchase_price', 'bulk_price'], what: 'цена' }
};

const hasData = ({ barcode: _b, sku: _s, ...rest }: ImportRow) => Object.values(rest).some((v) => v !== null && v !== '');

const count = (n: number) => n.toLocaleString('ru-RU');

interface ImportExportModalProps {
  open: boolean;
  products: Product[];
  onClose: () => void;
  onImported: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function ImportExportModal({ open, products, onClose, onImported, onNotify }: ImportExportModalProps) {
  const [tab, setTab] = useState<'import' | 'export'>('import');
  const [mode, setMode] = useState<ImportMode>('full');
  const [file, setFile] = useState<{ name: string; table: SheetTable } | null>(null);
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [found, setFound] = useState<Record<string, FoundName>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [searching, setSearching] = useState<{ done: number; total: number } | null>(null);
  const [offline, setOffline] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const asked = useRef(new Set<string>());

  const openFile = async (f: File) => {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const table = readTable(XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' }));
      if (table.rows.length === 0) {
        onNotify('error', 'В файле нет товаров', 'Проверьте, что таблица на первом листе');
        return;
      }
      const map = mapColumns(table);
      setFile({ name: f.name, table });
      setMapping(map);
      setTyped({});
      setOffline(false);
      setColumnsOpen((!map.barcode && !map.name && !map.sku) || !VALUE_FIELDS.full.keys.some((k) => map[k]));
    } catch {
      onNotify('error', 'Файл не открылся', 'Нужна таблица Excel (xlsx, xls) или CSV');
    }
  };

  const rows = useMemo(() => (file ? readRows(file.table.rows, mapping, mode) : []), [file, mapping, mode]);
  const brokenCodes = useMemo(() => {
    const h = mapping.barcode;
    return file && h ? file.table.rows.filter((r) => isBrokenCode(r[h])).length : 0;
  }, [file, mapping.barcode]);

  /** Какой товар базы стоит за строкой файла: те же правила, что при загрузке на сервере */
  const findExisting = useMemo(() => {
    const bySku = new Map<string, Product>();
    const byCode = new Map<string, Product>();
    const byName = new Map<string, Product>();
    for (const p of products) {
      if (p.sku) bySku.set(p.sku, p);
      for (const c of p.barcode ? sameCodes(p.barcode) : []) if (!byCode.has(c)) byCode.set(c, p);
      if (!byName.has(`${p.name}|${p.variant || ''}`)) byName.set(`${p.name}|${p.variant || ''}`, p);
    }
    for (const p of products) {
      for (const e of p.extra_barcodes || []) {
        if ((e.qty || 1) <= 1) for (const c of sameCodes(e.code)) if (!byCode.has(c)) byCode.set(c, p);
      }
    }
    return (r: ImportRow) =>
      (r.sku && bySku.get(r.sku)) ||
      (r.barcode && byCode.get(r.barcode)) ||
      (!r.sku && !r.barcode && byName.get(`${r.name}|${r.variant}`)) ||
      undefined;
  }, [products]);

  /** Коды новых товаров, у которых в файле нет названия */
  const nameless = useMemo(() => {
    if (mode !== 'full') return [];
    const codes = rows.filter((r) => !r.name && isValidGtin(r.barcode) && !findExisting(r)).map((r) => r.barcode);
    return [...new Set(codes)];
  }, [rows, mode, findExisting]);

  useEffect(() => {
    const todo = nameless.filter((c) => !asked.current.has(c));
    if (!open || todo.length === 0) {
      setSearching(null);
      return;
    }
    let stopped = false;
    void (async () => {
      setOffline(false);
      setSearching({ done: 0, total: todo.length });
      for (let i = 0; i < todo.length; i += LOOKUP_PART) {
        const part = todo.slice(i, i + LOOKUP_PART);
        try {
          const res = await apiFetch<{ items: Record<string, FoundName>; offline: boolean }>('/api/barcode-lookup/batch', {
            method: 'POST',
            body: JSON.stringify({ codes: part })
          });
          if (stopped) return;
          setFound((f) => ({ ...f, ...res.items }));
          // Не ответил каталог в интернете — ненайденные спросим ещё раз по кнопке
          for (const c of part) if (res.items[c] || !res.offline) asked.current.add(c);
          if (res.offline) setOffline(true);
        } catch {
          if (stopped) return;
          setOffline(true);
          break;
        }
        setSearching({ done: Math.min(todo.length, i + LOOKUP_PART), total: todo.length });
      }
      setSearching(null);
    })();
    return () => {
      stopped = true;
    };
  }, [nameless, open, attempt]);

  const plan = useMemo<PlannedRow[]>(() => {
    const created = new Set<string>();
    return rows.map((row) => {
      const key = row.barcode || row.sku;
      const existing = findExisting(row);
      const hit = row.barcode ? found[row.barcode] : undefined;
      const title = row.name || existing?.name || (typed[key] ?? hit?.name ?? '').trim();
      const priced = (row.wholesale_price ?? 0) > 0;
      let state: RowState;
      if (existing || (key && created.has(key))) state = hasData(row) ? 'update' : 'same';
      else if (mode !== 'full') state = 'not_here';
      else if (!priced) state = 'no_price';
      else state = title ? 'new' : 'no_name';
      const ask = !row.name && (state === 'new' || state === 'no_name') ? (!hit ? 'unknown' : hit.conflict ? 'conflict' : null) : null;
      if (key && (state === 'new' || state === 'no_name')) created.add(key);
      return { row, key, state, title, found: hit, ask };
    });
  }, [rows, found, typed, mode, findExisting]);

  const total = (state: RowState) => plan.filter((p) => p.state === state).length;
  const created = total('new');
  const updated = total('update');
  const ready = created + updated;
  const noPrice = total('no_price');
  const notHere = total('not_here');
  const foundCount = nameless.filter((c) => found[c]).length;

  const runImport = async () => {
    if (ready === 0 || importing) return;
    setImporting(true);
    try {
      const res = await apiFetch<{ created: number; updated: number }>('/api/products/import', {
        method: 'POST',
        body: JSON.stringify({
          rows: plan
            .filter((p) => p.state === 'new' || p.state === 'update')
            .map(({ row, state, title, found: hit }) =>
              state === 'update'
                ? row
                : { ...row, name: title, brand: row.brand || hit?.brand || '', category: row.category || hit?.category || '' }
            )
        })
      });
      await onImported();
      onNotify(
        'success',
        `Загрузили ${goods(res.created + res.updated)}`,
        res.created && res.updated
          ? `Новых ${count(res.created)}, обновили ${count(res.updated)}`
          : res.created
          ? 'Все новые'
          : 'Все уже были в базе, обновили'
      );
      setFile(null);
      onClose();
    } catch (err) {
      onNotify('error', 'Файл не загрузился', err instanceof Error ? err.message : undefined);
    } finally {
      setImporting(false);
    }
  };

  // ---------- Выгрузка ----------
  const saveSheet = (rowsOut: Record<string, unknown>[], sheetName: string, fileName: string, csv = false) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rowsOut), sheetName);
    saveWorkbook(wb, fileName, { bookType: csv ? 'csv' : 'xlsx' });
  };

  const exportCatalog = (csv: boolean) =>
    saveSheet(
      products.map((p) => ({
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
      })),
      'Номенклатура',
      csv ? 'Tarmaq — номенклатура.csv' : 'Tarmaq — номенклатура.xlsx',
      csv
    );

  const exportShelves = () =>
    saveSheet(
      [...products]
        .sort((a, b) => (a.shelf || 'ЯЯЯ').localeCompare(b.shelf || 'ЯЯЯ', 'ru', { numeric: true }) || a.name.localeCompare(b.name, 'ru'))
        .map((p) => ({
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
        })),
      'Склад и инвентаризация',
      `Tarmaq — складская ведомость (${new Date().toLocaleDateString('ru-RU')}).xlsx`
    );

  const exportTemplate = () =>
    saveSheet(
      [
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
      ],
      'Шаблон',
      'Tarmaq — пустая таблица.xlsx'
    );

  const fields = IMPORT_FIELDS.filter((f) => f.modes.includes(mode));
  const mapped = fields.filter((f) => mapping[f.key]);
  const noKey = !mapping.barcode && !mapping.name && !mapping.sku;
  const noValue = !VALUE_FIELDS[mode].keys.some((k) => mapping[k]);
  // Рядом с колонкой — что в ней лежит: по «300, 350, 400» видно, что это цена
  const columnOptions = useMemo(
    () => [
      { value: '', label: 'Нет в файле' },
      ...(file?.table.headers || []).map((h) => ({
        value: h,
        label: h,
        hint: (file?.table.rows || [])
          .slice(0, 30)
          .map((r) => String(r[h] ?? '').trim())
          .filter(Boolean)
          .slice(0, 3)
          .join(', ')
          .slice(0, 60)
      }))
    ],
    [file]
  );

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      grouped
      dirty={Boolean(file)}
      title="Excel"
      maxWidthClass="max-w-xl"
      footer={
        tab === 'import' && file ? (
          <>
            <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
              Отмена
            </button>
            <button
              type="button"
              disabled={importing || Boolean(searching) || ready === 0}
              onClick={runImport}
              className="t-btn-primary"
            >
              {importing
                ? 'Загружаем…'
                : searching
                ? 'Ищем названия…'
                : ready > 0
                ? `Загрузить ${goods(ready)}`
                : 'Загружать нечего'}
            </button>
          </>
        ) : undefined
      }
    >
      <div className="form-stack">
        <SegmentedControl
          label="Загрузить или выгрузить"
          layout="fill"
          value={tab}
          onChange={(v) => setTab(v as 'import' | 'export')}
        >
          <SegmentedControlItem value="import" label="Загрузить" />
          <SegmentedControlItem value="export" label="Выгрузить" />
        </SegmentedControl>

        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          aria-label="Файл с товарами"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void openFile(f);
          }}
          className="hidden"
        />

        {tab === 'import' && !file && (
          <>
            <FormGroup note="Названия вписывать не обязательно: хватит штрихкодов и цен, остальное подставим сами.">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void openFile(f);
                }}
                className={`flex w-full cursor-pointer flex-col items-center gap-2 px-6 py-9 text-center transition-colors ${
                  dragOver ? 'bg-accent-soft' : 'hover:bg-row-hover'
                }`}
              >
                <ExcelIcon className="h-11 w-11" />
                <span className="mt-1 text-[17px] font-semibold text-accent">Выберите файл</span>
                <span className="text-[14px] text-muted">
                  <span className="pointer-coarse:hidden">или перетащите его сюда. </span>
                  Подойдёт Excel или CSV из 1С, МойСклад, UMAG, Kaspi и своя таблица.
                </span>
              </button>
            </FormGroup>
            <FormGroup>
              <button type="button" onClick={exportTemplate} className="form-more font-medium text-accent">
                Скачать пустую таблицу
              </button>
            </FormGroup>
          </>
        )}

        {tab === 'import' && file && (
          <>
            <FormGroup
              note={
                noKey ? (
                  <span className="font-medium text-danger">Укажите, в какой колонке штрихкод или название.</span>
                ) : noValue ? (
                  <span className="font-medium text-danger">Укажите, в какой колонке {VALUE_FIELDS[mode].what}.</span>
                ) : undefined
              }
            >
              <div className="form-item">
                <ExcelIcon className="h-7 w-7 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium text-ink">{file.name}</span>
                  <span className="block text-[13px] text-muted tabular-nums">Строк: {count(file.table.rows.length)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="relative shrink-0 cursor-pointer text-[15px] font-medium text-accent after:absolute after:-inset-3"
                >
                  Другой файл
                </button>
              </div>
              <FormRow label="Что загрузить" htmlFor="xl-mode">
                <Select<ImportMode> id="xl-mode" title="Что загрузить" value={mode} onChange={setMode} options={MODES} />
              </FormRow>
              <button type="button" onClick={() => setColumnsOpen(!columnsOpen)} aria-expanded={columnsOpen} className="form-more">
                <span className="shrink-0 text-ink">Колонки</span>
                <span className="min-w-0 flex-1 truncate text-right text-muted">
                  {!columnsOpen && (mapped.map((f) => f.label).join(', ') || 'не указаны')}
                </span>
                <ChevronDown className={`h-4 w-4 shrink-0 text-faint transition-transform ${columnsOpen ? 'rotate-180' : ''}`} />
              </button>
              {columnsOpen &&
                fields.map((f) => (
                  <FormRow key={f.key} label={f.label} htmlFor={`xl-${f.key}`}>
                    <Select<string>
                      id={`xl-${f.key}`}
                      title={`${f.label}: какая колонка`}
                      value={mapping[f.key] || ''}
                      onChange={(v) => setMapping((m) => ({ ...m, [f.key as ImportField]: v || undefined }))}
                      options={columnOptions}
                    />
                  </FormRow>
                ))}
            </FormGroup>

            {plan.length > 0 && !noKey && !noValue && (
              <FormGroup title="Что загрузится">
                {(created > 0 || updated === 0) && <PlanLine label="Новые товары" value={count(created)} />}
                {updated > 0 && <PlanLine label="Обновим" value={count(updated)} />}
                {nameless.length > 0 && (
                  <PlanLine
                    label="Названия по штрихкодам"
                    value={searching ? `Ищем, ${count(searching.done)} из ${count(searching.total)}` : `${count(foundCount)} из ${count(nameless.length)}`}
                    progress={searching ? searching.done / searching.total : undefined}
                    note={
                      offline && !searching ? 'Каталог Казахстана не ответил, часть названий не нашли.' : undefined
                    }
                  />
                )}
                {offline && !searching && nameless.length > 0 && (
                  <button type="button" onClick={() => setAttempt((n) => n + 1)} className="form-more font-medium text-accent">
                    Искать названия ещё раз
                  </button>
                )}
                {noPrice > 0 && (
                  <PlanLine
                    label="Без цены, не загрузим"
                    value={count(noPrice)}
                    note={
                      mapping.wholesale_price
                        ? 'Новому товару нужна цена опт.'
                        : 'Укажите, в какой колонке цена опт: откройте «Колонки».'
                    }
                  />
                )}
                {notHere > 0 && (
                  <PlanLine label="Нет в базе, не загрузим" value={count(notHere)} note="Новые товары создаёт режим «Всё»." />
                )}
                {brokenCodes > 0 && (
                  <PlanLine
                    label="Испорченные штрихкоды"
                    value={count(brokenCodes)}
                    note="Excel сократил их до вида 4,87E+12. Сделайте колонку текстовой и сохраните файл ещё раз."
                  />
                )}
              </FormGroup>
            )}

            {!searching && (
              <>
                <NameList
                  title="Впишите названия"
                  note="Этих штрихкодов нет в справочниках. Пустые строки не загрузим."
                  rows={plan.filter((p) => p.ask === 'unknown')}
                  typed={typed}
                  onType={(key, value) => setTyped((t) => ({ ...t, [key]: value }))}
                />
                <NameList
                  title="Проверьте названия"
                  note="Справочники называют эти товары по-разному."
                  rows={plan.filter((p) => p.ask === 'conflict')}
                  typed={typed}
                  onType={(key, value) => setTyped((t) => ({ ...t, [key]: value }))}
                />
              </>
            )}

            {ready > 0 && (
              <FormGroup title="Первые товары">
                {plan
                  .filter((p) => p.state === 'new' || p.state === 'update')
                  .slice(0, 4)
                  .map((p, i) => (
                    <div key={`${p.key}-${i}`} className="form-item">
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-[15px] font-medium leading-snug text-ink">{p.title}</span>
                        <span className="block truncate text-[13px] text-muted tabular-nums">
                          {p.row.barcode ? prettyCode(p.row.barcode) : p.row.sku || 'Штрихкод создадим сами'}
                        </span>
                      </span>
                      <span className="shrink-0 text-right tabular-nums">
                        {p.row.wholesale_price !== null && (
                          <span className="block text-[15px] font-semibold text-ink">{formatTenge(p.row.wholesale_price)}</span>
                        )}
                        {p.row.stock !== null && (
                          <span className="block text-[13px] text-muted">
                            {count(p.row.stock)} {p.row.unit || 'шт'}
                          </span>
                        )}
                      </span>
                    </div>
                  ))}
              </FormGroup>
            )}
          </>
        )}

        {tab === 'export' && (
          <>
            <FormGroup title={`Все товары, ${count(products.length)}`} note="Цены, остатки и штрихкоды: для 1С, МойСклад или резервной копии.">
              <ExportRow label="Таблица Excel" onClick={() => exportCatalog(false)} />
              <ExportRow label="Файл CSV" onClick={() => exportCatalog(true)} />
            </FormGroup>
            <FormGroup title="Пересчёт склада" note="Товары по порядку полок и пустая колонка «Факт». Заполните её и загрузите файл обратно: остатки исправятся.">
              <ExportRow label="Ведомость по полкам" onClick={exportShelves} />
            </FormGroup>
            <FormGroup title="Для своей таблицы" note="Все колонки и одна строка для примера.">
              <ExportRow label="Пустая таблица" onClick={exportTemplate} />
            </FormGroup>
          </>
        )}
      </div>
    </TarmaqModal>
  );
}

function PlanLine({ label, value, note, progress }: { label: string; value: string; note?: string; progress?: number }) {
  return (
    <FormRow label={label} note={note}>
      <span className="text-[15px] font-semibold text-ink tabular-nums">{value}</span>
      {progress !== undefined && (
        <span className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-fill">
          <span
            className="block h-full origin-left bg-accent transition-transform duration-500"
            style={{ transform: `scaleX(${Math.max(0.06, progress)})` }}
          />
        </span>
      )}
    </FormRow>
  );
}

/** Коды, которым нужно имя: подпись — код и цена, поле — название */
function NameList({
  title,
  note,
  rows,
  typed,
  onType
}: {
  title: string;
  note: string;
  rows: PlannedRow[];
  typed: Record<string, string>;
  onType: (key: string, value: string) => void;
}) {
  const [shown, setShown] = useState(LIST_STEP);
  if (rows.length === 0) return null;
  const rest = rows.length - shown;
  return (
    <FormGroup title={`${title}: ${count(rows.length)}`} note={note}>
      {rows.slice(0, shown).map((p) => (
        <FormRow
          key={p.key}
          stacked
          htmlFor={`xl-name-${p.key}`}
          label={
            <span className="tabular-nums">
              Название товара ({p.row.barcode ? prettyCode(p.row.barcode) : p.row.sku}, {formatTenge(p.row.wholesale_price)})
            </span>
          }
        >
          <input
            id={`xl-name-${p.key}`}
            value={typed[p.key] ?? p.found?.name ?? ''}
            maxLength={200}
            onChange={(e) => onType(p.key, e.target.value)}
            placeholder="Например: Чай Пиала 250 г"
            className="t-input w-full"
          />
        </FormRow>
      ))}
      {rest > 0 && (
        <button type="button" onClick={() => setShown(shown + 40)} className="form-more font-medium text-accent">
          Показать ещё {count(Math.min(40, rest))}
        </button>
      )}
    </FormGroup>
  );
}

function ExportRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="form-more">
      <span className="flex-1 font-medium text-accent">{label}</span>
      <Download className="h-5 w-5 shrink-0 text-accent" />
    </button>
  );
}
