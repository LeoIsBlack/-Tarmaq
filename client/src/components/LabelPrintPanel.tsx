import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Check, LayoutTemplate, Printer, Search } from 'lucide-react';
import type { Product, Settings } from '../types';
import { apiFetch } from '../lib/api';
import { printPage } from '../lib/native';
import { useHotkeys } from '../hooks/useHotkeys';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { normalizeBarcode } from '../lib/limits';
import { ScanButton } from './ScanButton';
import { ThermalLabel, labelCode } from './ThermalLabel';
import { LabelDesigner } from './LabelDesigner';
import { LABEL_SIZE_PRESETS, parseLabelTemplate, type LabelTemplate } from '../lib/labelTemplate';

interface LabelPrintPanelProps {
  products: Product[];
  settings?: Settings;
  preselect?: { items: { productId: number; qty: number }[]; nonce: number } | null;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const PREVIEW_LIMIT = 8;
const MAX_COPIES = 100;

/** Число копий: поле можно очистить и набрать заново, товар при этом не снимается с печати */
function CopiesInput({ value, label, onCommit }: { value: number; label: string; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Math.floor(Number(draft));
    if (Number.isFinite(n) && n > 0) onCommit(Math.min(MAX_COPIES, n));
    setDraft(null);
  };
  return (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      max={MAX_COPIES}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(null);
      }}
      aria-label={label}
      className="t-input !h-9 w-16 !px-1.5 text-center font-semibold tabular-nums"
    />
  );
}

export function LabelPrintPanel({ products, settings, preselect, onNotify }: LabelPrintPanelProps) {
  const [selected, setSelected] = useState<Record<number, number>>({});
  const lastPreselectNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!preselect || preselect.nonce === lastPreselectNonce.current) return;
    lastPreselectNonce.current = preselect.nonce;
    const next: Record<number, number> = {};
    for (const it of preselect.items) {
      next[it.productId] = Math.max(1, Math.min(MAX_COPIES, Math.floor(it.qty) || 1));
    }
    setSelected(next);
  }, [preselect]);
  // Макет этикетки хранится на сервере (настройки) — одинаково печатается с любого устройства
  const [template, setTemplate] = useState<LabelTemplate>(() => parseLabelTemplate(settings?.label_template));
  const [designOpen, setDesignOpen] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [query, setQuery] = useState('');
  const lastSyncedRaw = useRef(settings?.label_template || '');
  const saveTimer = useRef<number | null>(null);

  // Макет поменяли на другом устройстве — подхватываем, если здесь нет несохранённых правок
  useEffect(() => {
    const raw = settings?.label_template || '';
    if (raw === lastSyncedRaw.current || saveTimer.current !== null) return;
    lastSyncedRaw.current = raw;
    setTemplate(parseLabelTemplate(raw));
  }, [settings?.label_template]);

  const pendingTpl = useRef<LabelTemplate | null>(null);
  const mounted = useRef(true);
  const flushSave = useCallback(async () => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const next = pendingTpl.current;
    pendingTpl.current = null;
    if (!next) return;
    const raw = JSON.stringify(next);
    try {
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ label_template: raw }) });
      lastSyncedRaw.current = raw;
      if (mounted.current) setSaveState('saved');
    } catch {
      if (mounted.current) setSaveState('error');
    }
  }, []);
  // Сохраняем через полсекунды после последней правки, чтобы не дёргать сервер на каждое нажатие
  const updateTemplate = useCallback(
    (next: LabelTemplate) => {
      setTemplate(next);
      setSaveState('saving');
      pendingTpl.current = next;
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void flushSave(), 500);
    },
    [flushSave]
  );
  // Ушли с экрана сразу после правки — не теряем её
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void flushSave();
    };
  }, [flushSave]);

  const codeType = template.codeType;
  const effW = template.widthMm;
  const effH = template.heightMm;

  useEffect(() => {
    const onAfterPrint = () => {
      document.body.classList.remove('print-mode-labels');
      document.getElementById('label-page-size')?.remove();
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      onAfterPrint();
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.includes(q)) ||
        (p.box_barcode && p.box_barcode.includes(q))
    );
  }, [products, query]);

  const labelsQueue = useMemo(() => {
    const list: { key: string; product: Product; code: string }[] = [];
    for (const p of products) {
      const count = selected[p.id] || 0;
      const code = labelCode(p, codeType);
      if (!code) continue;
      for (let i = 0; i < count; i += 1) list.push({ key: `${p.id}-${i}`, product: p, code });
    }
    return list;
  }, [products, selected, codeType]);

  const printable = filtered.filter((p) => labelCode(p, codeType));
  const allSelected = printable.length > 0 && printable.every((p) => selected[p.id]);

  const toggleProduct = (id: number) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (next[id]) delete next[id];
      else next[id] = 1;
      return next;
    });
  };

  // Скан товара: отмечает его для печати, каждый следующий скан — ещё одна этикетка
  const addByBarcode = (raw: string) => {
    const code = normalizeBarcode(raw.trim());
    if (!code) return;
    const p =
      products.find((x) => x.barcode === code || x.box_barcode === code) ||
      products.find((x) => (x.extra_barcodes || []).some((e) => e.code === code));
    if (!p) {
      onNotify?.('error', 'Товар не найден', `Штрихкода ${code} нет в каталоге`);
      return;
    }
    if (!labelCode(p, codeType)) {
      onNotify?.('warning', 'Нет штрихкода коробки', p.name);
      return;
    }
    setSelected((prev) => ({ ...prev, [p.id]: Math.min(MAX_COPIES, (prev[p.id] || 0) + 1) }));
    onNotify?.('success', p.name, `Этикеток: ${Math.min(MAX_COPIES, (selected[p.id] || 0) + 1)}`);
  };

  useBarcodeWedge(addByBarcode, !designOpen);

  const toggleAll = () => {
    setSelected((prev) => {
      const next = { ...prev };
      for (const p of printable) {
        if (allSelected) delete next[p.id];
        else if (!next[p.id]) next[p.id] = 1;
      }
      return next;
    });
  };

  const handlePrint = useCallback(() => {
    if (labelsQueue.length === 0) {
      onNotify?.('warning', 'Отметьте товары для печати');
      return;
    }
    // Страница = размер этикетки, без полей: иначе термопринтер напечатает её на «листе A4»
    let style = document.getElementById('label-page-size');
    if (!style) {
      style = document.createElement('style');
      style.id = 'label-page-size';
      document.head.appendChild(style);
    }
    style.textContent = `@page { size: ${effW}mm ${effH}mm; margin: 0; }`;
    document.body.classList.remove('print-mode-invoice');
    document.body.classList.add('print-mode-labels');
    printPage('Этикетки Tarmaq', `${effW}x${effH}`);
  }, [labelsQueue.length, effW, effH, onNotify]);

  useHotkeys({ F9: handlePrint }, true);

  const hiddenInPreview = labelsQueue.length - PREVIEW_LIMIT;

  return (
    <>
      <div className="space-y-3">
        <div className="t-toolbar" data-tour="labels-options">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="h-4 w-4 text-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Поиск товара"
                placeholder="Название или код"
                className="t-input w-full !pl-9"
                onKeyDown={(e) => {
                  // сканер в поле поиска: код и Enter
                  if (e.key === 'Enter' && /^\d{8,}$/.test(normalizeBarcode(query.trim()))) {
                    e.preventDefault();
                    addByBarcode(query);
                    setQuery('');
                  }
                }}
              />
            </div>
            <ScanButton onCode={addByBarcode} title="Добавить товар сканом" />

            <SegmentedControl
              label="Размер этикетки"
              size="md"
              value={template.sizePreset}
              onChange={(v) => {
                const p = LABEL_SIZE_PRESETS.find((x) => x.id === v);
                if (p) updateTemplate({ ...template, sizePreset: p.id, widthMm: p.w, heightMm: p.h });
                else setDesignOpen(true);
              }}
            >
              {LABEL_SIZE_PRESETS.map((p) => (
                <SegmentedControlItem key={p.id} value={p.id} label={p.label} />
              ))}
              <SegmentedControlItem
                value="custom"
                label={template.sizePreset === 'custom' ? `${template.widthMm}×${template.heightMm}` : 'Свой'}
              />
            </SegmentedControl>

            <SegmentedControl
              label="Какой штрихкод"
              size="md"
              value={codeType}
              onChange={(v) => updateTemplate({ ...template, codeType: v as LabelTemplate['codeType'] })}
            >
              <SegmentedControlItem value="unit" label="На штуку" />
              <SegmentedControlItem value="box" label="На коробку" />
            </SegmentedControl>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setDesignOpen(true)} className="t-btn-secondary">
              <LayoutTemplate className="h-4 w-4" />
              <span>Макет этикетки</span>
            </button>
            <button type="button" disabled={labelsQueue.length === 0} onClick={handlePrint} className="t-btn-primary">
              <Printer className="h-4 w-4" />
              {labelsQueue.length > 0 ? `Печать · ${labelsQueue.length}` : 'Печать'}
            </button>
          </div>
        </div>

        <LabelDesigner
          open={designOpen}
          template={template}
          onChange={updateTemplate}
          onClose={() => {
            setDesignOpen(false);
            void flushSave();
          }}
          products={products}
          preferredIds={Object.keys(selected).map(Number)}
          storeLogo={settings?.store_logo}
          companyName={settings?.company_name}
          saveState={saveState}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <section className="lg:col-span-7 t-panel overflow-hidden" data-tour="labels-list">
            <div className="h-12 px-4 border-b border-line flex items-center justify-between gap-3">
              <h2 className="section-title">Что печатаем</h2>
              <div className="flex items-center gap-4">
                {labelsQueue.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelected({})}
                    className="text-[14px] font-medium text-muted hover:text-ink cursor-pointer"
                  >
                    Очистить
                  </button>
                )}
                {printable.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleAll}
                    className="text-[14px] font-medium text-accent cursor-pointer"
                  >
                    {allSelected ? 'Снять все' : 'Выбрать все'}
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-[calc(100vh-240px)] overflow-auto">
              <table className="t-table">
                <thead>
                  <tr>
                    <th className="w-10 text-center">
                      <span className="sr-only">Выбрано</span>
                    </th>
                    <th className="text-left">Товар</th>
                    <th className="text-left w-40 hidden sm:table-cell">
                      {codeType === 'box' ? 'Штрихкод коробки' : 'Штрихкод'}
                    </th>
                    <th className="text-right w-20">Копий</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={4} className="text-center !py-10 text-[14px] text-muted">
                        Ничего не найдено
                      </td>
                    </tr>
                  )}
                  {filtered.map((p) => {
                    const code = labelCode(p, codeType);
                    const count = code ? selected[p.id] || 0 : 0;
                    const isChecked = count > 0;
                    return (
                      <tr
                        key={p.id}
                        onClick={() => code && toggleProduct(p.id)}
                        aria-disabled={!code}
                        className={!code ? 'text-faint' : `cursor-pointer ${isChecked ? 't-row-active' : ''}`}
                      >
                        <td className="text-center">
                          <span
                            className={`inline-flex h-[22px] w-[22px] items-center justify-center rounded-full align-middle transition-colors ${
                              isChecked
                                ? 'bg-accent text-white'
                                : code
                                ? 'border-[1.5px] border-line-strong'
                                : 'border-[1.5px] border-line'
                            }`}
                          >
                            {isChecked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                          </span>
                        </td>
                        <td className="w-full max-w-0">
                          <div className={`truncate ${code ? 'font-medium text-ink' : ''}`}>{p.name}</div>
                          {!code && (
                            <div className="text-[12px]">
                              {codeType === 'box' ? 'Нет штрихкода коробки' : 'Нет штрихкода и артикула'}
                            </div>
                          )}
                        </td>
                        <td className="text-[13px] text-muted tabular-nums hidden sm:table-cell">{code}</td>
                        <td className="text-right" onClick={(e) => e.stopPropagation()}>
                          {isChecked && (
                            <CopiesInput
                              value={count}
                              label={`Копий: ${p.name}`}
                              onCommit={(n) => setSelected((prev) => ({ ...prev, [p.id]: n }))}
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section
            className={`lg:col-span-5 t-panel overflow-hidden ${labelsQueue.length === 0 ? 'max-lg:hidden' : ''}`}
            data-tour="labels-preview"
          >
            <div className="h-12 px-4 border-b border-line flex items-center justify-between">
              <h2 className="section-title">Так будет на этикетке</h2>
              <span className="flex items-center gap-3">
                <span className="text-[13px] text-muted tabular-nums">{effW}×{effH} мм</span>
                <button
                  type="button"
                  onClick={() => setDesignOpen(true)}
                  className="text-[14px] font-medium text-accent cursor-pointer"
                >
                  Изменить макет
                </button>
              </span>
            </div>

            <div className="p-4 bg-fill min-h-[280px]">
              {labelsQueue.length === 0 ? (
                <div className="py-16 text-center text-[14px] text-muted">Отметьте товары, и здесь появятся этикетки</div>
              ) : (
                <div className="flex flex-wrap gap-3 justify-center sm:justify-start">
                  {labelsQueue.slice(0, PREVIEW_LIMIT).map((item) => (
                    <ThermalLabel
                      key={item.key}
                      product={item.product}
                      code={item.code}
                      template={template}
                      storeLogo={settings?.store_logo}
                      companyName={settings?.company_name}
                    />
                  ))}
                  {hiddenInPreview > 0 && (
                    <div className="self-center text-[14px] text-muted tabular-nums">и ещё {hiddenInPreview}</div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Телефон: кнопка печати всегда под пальцем, без прокрутки наверх */}
        {labelsQueue.length > 0 && (
          <div className="lg:hidden sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px)+10px)] z-20">
            <button
              type="button"
              onClick={handlePrint}
              className="t-btn-primary w-full !h-14 !rounded-[16px] !text-[17px] shadow-[0_8px_24px_rgba(15,30,54,0.18)]"
            >
              <Printer className="h-5 w-5" />
              Печать · {labelsQueue.length}
            </button>
          </div>
        )}
      </div>

      {createPortal(
        <div id="print-labels-root">
          {labelsQueue.map((item) => (
            <ThermalLabel
              key={item.key}
              product={item.product}
              code={item.code}
              template={template}
              storeLogo={settings?.store_logo}
              companyName={settings?.company_name}
            />
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
