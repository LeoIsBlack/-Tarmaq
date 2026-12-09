import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JsBarcode from 'jsbarcode';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import { ArrowDown, ArrowUp, Check, Printer, Search, SlidersHorizontal } from 'lucide-react';
import type { Product, Settings } from '../types';
import { formatTenge } from '../lib/api';
import { useHotkeys } from '../hooks/useHotkeys';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { normalizeBarcode } from '../lib/limits';
import { ScanButton } from './ScanButton';

interface LabelPrintPanelProps {
  products: Product[];
  settings?: Settings;
  preselect?: { items: { productId: number; qty: number }[]; nonce: number } | null;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

type LabelSize = '58x40' | '40x30' | '30x20' | 'custom';
type CodeType = 'unit' | 'box';
type LabelPartId = 'logo' | 'title' | 'barcode' | 'footer';
type LabelAlign = 'left' | 'center' | 'right';

const PREVIEW_LIMIT = 8;
const MAX_COPIES = 100;

/** Код для этикетки. Без кода этикетка бесполезна: сканер её не узнает */
function labelCode(p: Product, codeType: CodeType): string | null {
  if (codeType === 'box') return p.box_barcode || null;
  return p.barcode || p.sku || null;
}

function BarcodeSvg({ code, height = 38 }: { code: string; height?: number }) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || !code) return;
    const base = { height, displayValue: true, fontSize: 11, margin: 2, background: '#ffffff', lineColor: '#000000' };
    try {
      JsBarcode(svgRef.current, code, { ...base, format: /^\d{13}$/.test(code) ? 'EAN13' : 'CODE128', width: 1.5 });
    } catch {
      try {
        JsBarcode(svgRef.current, code, { ...base, format: 'CODE128', width: 1.4 });
      } catch {
        // код не печатается ни одним форматом — этикетка останется без штрихкода
      }
    }
  }, [code, height]);

  return <svg ref={svgRef} className="max-w-full h-auto mx-auto" />;
}

function ThermalLabel({
  product,
  code,
  codeType,
  widthMm,
  heightMm,
  showPrice,
  showSku,
  showLogo,
  storeLogo,
  companyName,
  align,
  order
}: {
  product: Product;
  code: string;
  codeType: CodeType;
  widthMm: number;
  heightMm: number;
  showPrice: boolean;
  showSku: boolean;
  showLogo: boolean;
  storeLogo?: string;
  companyName?: string;
  align: LabelAlign;
  order: LabelPartId[];
}) {
  const isLarge = widthMm >= 50 && heightMm >= 35;
  const isTiny = heightMm <= 24;
  const footLeft = showSku ? product.sku || product.shelf : product.shelf;
  const alignCls = align === 'center' ? 'text-center items-center' : align === 'right' ? 'text-right items-end' : 'text-left items-start';
  const barcodeHeight = isTiny ? 16 : isLarge ? 32 : 22;

  return (
    <div
      style={{ width: `${widthMm}mm`, height: `${heightMm}mm` }}
      className="thermal-label bg-white text-black border border-line-strong print:border-0 p-1.5 flex flex-col justify-between overflow-hidden"
    >
      {order.map((part) => {
        if (part === 'logo') {
          if (!showLogo) return null;
          return (
            <div key="logo" className={`flex flex-col ${alignCls} shrink-0`}>
              {storeLogo ? (
                <img src={storeLogo} alt="" className={`${isTiny ? 'h-2.5' : 'h-3.5'} w-auto object-contain`} />
              ) : (
                <span className="text-[7px] font-bold uppercase tracking-wider truncate max-w-full">
                  {companyName || 'Tarmaq'}
                </span>
              )}
            </div>
          );
        }
        if (part === 'title') {
          return (
            <div key="title" className={`flex flex-col ${alignCls} shrink-0`}>
              <div className={`font-bold leading-tight line-clamp-2 ${isLarge ? 'text-[10px]' : 'text-[8px]'}`}>
                {product.name}
                {product.variant ? ` (${product.variant})` : ''}
              </div>
              {codeType === 'box' && (
                <div className={`font-semibold ${isLarge ? 'text-[9px]' : 'text-[7px]'}`}>
                  Коробка · {product.pack_size} {product.unit}
                </div>
              )}
            </div>
          );
        }
        if (part === 'barcode') {
          return (
            <div key="barcode" className="my-auto">
              <BarcodeSvg code={code} height={barcodeHeight} />
            </div>
          );
        }
        if (part === 'footer') {
          if (!footLeft && !showPrice) return null;
          return (
            <div key="footer" className="flex items-center justify-between gap-1 border-t border-black/15 pt-0.5 shrink-0">
              <span className="text-[8px] truncate">{footLeft}</span>
              {showPrice && (
                <span className={`font-bold tabular-nums ${isLarge ? 'text-[11px]' : 'text-[9px]'}`}>
                  {formatTenge(codeType === 'box' ? product.wholesale_price * product.pack_size : product.wholesale_price)}
                </span>
              )}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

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
  const [labelSize, setLabelSize] = useState<LabelSize>('58x40');
  const [customW, setCustomW] = useState(58);
  const [customH, setCustomH] = useState(40);
  const [codeType, setCodeType] = useState<CodeType>('unit');
  const [showPrice, setShowPrice] = useState(true);
  const [showSku, setShowSku] = useState(true);
  const [showLogo, setShowLogo] = useState(false);
  const [labelAlign, setLabelAlign] = useState<LabelAlign>('left');
  const [partOrder, setPartOrder] = useState<LabelPartId[]>(['logo', 'title', 'barcode', 'footer']);
  const [designOpen, setDesignOpen] = useState(false);
  const [query, setQuery] = useState('');

  const effW = labelSize === '58x40' ? 58 : labelSize === '40x30' ? 40 : labelSize === '30x20' ? 30 : customW;
  const effH = labelSize === '58x40' ? 40 : labelSize === '40x30' ? 30 : labelSize === '30x20' ? 20 : customH;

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

  useBarcodeWedge(addByBarcode, true);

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
    window.print();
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
              value={labelSize}
              onChange={(v) => setLabelSize(v as LabelSize)}
            >
              <SegmentedControlItem value="58x40" label="58×40" />
              <SegmentedControlItem value="40x30" label="40×30" />
              <SegmentedControlItem value="30x20" label="30×20" />
              <SegmentedControlItem value="custom" label="Свой" />
            </SegmentedControl>

            <SegmentedControl
              label="Какой штрихкод"
              size="md"
              value={codeType}
              onChange={(v) => setCodeType(v as CodeType)}
            >
              <SegmentedControlItem value="unit" label="На штуку" />
              <SegmentedControlItem value="box" label="На коробку" />
            </SegmentedControl>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Switch
              size="sm"
              label="Цена"
              value={showPrice}
              onChange={(checked) => setShowPrice(checked)}
            />
            <Switch
              size="sm"
              label="Артикул"
              value={showSku}
              onChange={(checked) => setShowSku(checked)}
            />
            <button
              type="button"
              onClick={() => setDesignOpen((v) => !v)}
              className={designOpen ? 't-btn-dark' : 't-btn-secondary'}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span className="hidden sm:inline">Макет</span>
            </button>
            <button type="button" disabled={labelsQueue.length === 0} onClick={handlePrint} className="t-btn-primary">
              <Printer className="h-4 w-4" />
              {labelsQueue.length > 0 ? `Печать · ${labelsQueue.length}` : 'Печать'}
            </button>
          </div>
        </div>

        {(designOpen || labelSize === 'custom') && (
          <div className="t-panel p-3.5 flex flex-wrap items-center justify-between gap-3 text-[13px]">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-muted">Размер, мм:</span>
                <input
                  type="number"
                  min={20}
                  max={150}
                  value={effW}
                  onChange={(e) => {
                    setLabelSize('custom');
                    setCustomW(Math.max(20, Math.min(150, Number(e.target.value) || 58)));
                  }}
                  aria-label="Ширина этикетки мм"
                  className="t-input !h-8 w-16 text-center tabular-nums"
                />
                <span>×</span>
                <input
                  type="number"
                  min={15}
                  max={150}
                  value={effH}
                  onChange={(e) => {
                    setLabelSize('custom');
                    setCustomH(Math.max(15, Math.min(150, Number(e.target.value) || 40)));
                  }}
                  aria-label="Высота этикетки мм"
                  className="t-input !h-8 w-16 text-center tabular-nums"
                />
              </div>
              <Switch size="sm" label="Лого магазина" value={showLogo} onChange={setShowLogo} />
              <SegmentedControl
                label="Выравнивание текста этикетки"
                size="sm"
                value={labelAlign}
                onChange={(v) => setLabelAlign(v as LabelAlign)}
              >
                <SegmentedControlItem value="left" label="Слева" />
                <SegmentedControlItem value="center" label="Центр" />
                <SegmentedControlItem value="right" label="Справа" />
              </SegmentedControl>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] text-muted mr-1">Порядок:</span>
              {partOrder.map((pid, idx) => {
                const titles: Record<LabelPartId, string> = {
                  logo: 'Лого',
                  title: 'Название',
                  barcode: 'Штрихкод',
                  footer: 'Цена'
                };
                return (
                  <div key={pid} className="inline-flex items-center gap-0.5 rounded-[8px] bg-fill px-2 py-1 text-[12px] font-medium">
                    <span>{titles[pid]}</span>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() =>
                        setPartOrder((arr) => {
                          const n = [...arr];
                          [n[idx - 1], n[idx]] = [n[idx], n[idx - 1]];
                          return n;
                        })
                      }
                      className="h-5 w-5 rounded hover:bg-white flex items-center justify-center disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === partOrder.length - 1}
                      onClick={() =>
                        setPartOrder((arr) => {
                          const n = [...arr];
                          [n[idx + 1], n[idx]] = [n[idx], n[idx + 1]];
                          return n;
                        })
                      }
                      className="h-5 w-5 rounded hover:bg-white flex items-center justify-center disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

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
              <span className="text-[13px] text-muted tabular-nums">{effW}×{effH} мм</span>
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
                      codeType={codeType}
                      widthMm={effW}
                      heightMm={effH}
                      showPrice={showPrice}
                      showSku={showSku}
                      showLogo={showLogo}
                      storeLogo={settings?.store_logo}
                      companyName={settings?.company_name}
                      align={labelAlign}
                      order={partOrder}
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
              codeType={codeType}
              widthMm={effW}
              heightMm={effH}
              showPrice={showPrice}
              showSku={showSku}
              showLogo={showLogo}
              storeLogo={settings?.store_logo}
              companyName={settings?.company_name}
              align={labelAlign}
              order={partOrder}
            />
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
