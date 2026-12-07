import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JsBarcode from 'jsbarcode';
import { Check, Printer, Search, Tag } from 'lucide-react';
import type { Product } from '../types';
import { formatTenge } from '../lib/api';
import { useHotkeys } from '../hooks/useHotkeys';

interface LabelPrintPanelProps {
  products: Product[];
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

function BarcodeSvg({ code, height = 38 }: { code: string; height?: number }) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || !code) return;
    const isEan13 = /^\d{13}$/.test(code);
    try {
      JsBarcode(svgRef.current, code, {
        format: isEan13 ? 'EAN13' : 'CODE128',
        width: 1.5,
        height,
        displayValue: true,
        fontSize: 11,
        margin: 2,
        background: '#ffffff',
        lineColor: '#000000'
      });
    } catch {
      try {
        JsBarcode(svgRef.current, code, {
          format: 'CODE128',
          width: 1.4,
          height,
          displayValue: true,
          fontSize: 11,
          margin: 2
        });
      } catch {
        // ignore invalid barcode
      }
    }
  }, [code, height]);

  return <svg ref={svgRef} className="max-w-full h-auto mx-auto" />;
}

function SingleThermalLabel({
  product,
  codeType,
  size,
  showPrice,
  showSku
}: {
  product: Product;
  codeType: 'unit' | 'box';
  size: '58x40' | '40x30';
  showPrice: boolean;
  showSku: boolean;
}) {
  const code =
    codeType === 'box' && product.box_barcode
      ? product.box_barcode
      : product.barcode || product.sku || String(product.id);
  const isLarge = size === '58x40';

  return (
    <div
      style={{
        width: isLarge ? '58mm' : '40mm',
        height: isLarge ? '40mm' : '30mm'
      }}
      className="thermal-label bg-white border border-[#D1D1D6] rounded-xs print:border-0 print:rounded-none p-1.5 flex flex-col justify-between text-slate-950 overflow-hidden"
    >
      <div className="flex items-start justify-between gap-1">
        <div
          className={`font-bold leading-tight line-clamp-2 ${
            isLarge ? 'text-[10px]' : 'text-[8px]'
          }`}
        >
          {product.name}
        </div>
        {codeType === 'box' && (
          <span className="shrink-0 rounded bg-[#1D1D1F] px-1 py-0.5 text-[8px] font-bold text-white">
            ×{product.pack_size}
          </span>
        )}
      </div>

      <div className="my-auto">
        <BarcodeSvg code={code} height={isLarge ? 34 : 24} />
      </div>

      <div className="flex items-center justify-between text-[9px] font-semibold border-t border-slate-200 pt-0.5">
        {showSku ? (
          <span className="font-mono text-[8px] text-slate-600">
            {product.sku || product.shelf || 'Tarmaq'}
          </span>
        ) : (
          <span className="text-[8px] text-slate-500">{product.shelf || 'Tarmaq'}</span>
        )}
        {showPrice && (
          <span className="font-extrabold text-[10px] tabular-nums">
            {formatTenge(product.wholesale_price)}
          </span>
        )}
      </div>
    </div>
  );
}

export function LabelPrintPanel({ products, onNotify }: LabelPrintPanelProps) {
  const [selected, setSelected] = useState<Record<number, number>>(() => {
    const initial: Record<number, number> = {};
    for (const p of products.slice(0, 3)) {
      initial[p.id] = 1;
    }
    return initial;
  });
  const [labelSize, setLabelSize] = useState<'58x40' | '40x30'>('58x40');
  const [codeType, setCodeType] = useState<'unit' | 'box'>('unit');
  const [showPrice, setShowPrice] = useState(true);
  const [showSku, setShowSku] = useState(true);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onAfterPrint = () => {
      document.body.classList.remove('print-mode-labels');
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      document.body.classList.remove('print-mode-labels');
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.includes(q))
    );
  }, [products, query]);

  const labelsQueue = useMemo(() => {
    const list: { key: string; product: Product }[] = [];
    for (const p of products) {
      const count = selected[p.id] || 0;
      for (let i = 0; i < count; i += 1) {
        list.push({ key: `${p.id}-${i}`, product: p });
      }
    }
    return list;
  }, [products, selected]);

  const toggleProduct = (id: number) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
      } else {
        next[id] = 1;
      }
      return next;
    });
  };

  const setCount = (id: number, count: number) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (count <= 0) {
        delete next[id];
      } else {
        next[id] = Math.min(100, count);
      }
      return next;
    });
  };

  const handlePrint = useCallback(() => {
    if (labelsQueue.length === 0) {
      onNotify?.('warning', 'Выберите хотя бы один товар для печати этикеток');
      return;
    }
    document.body.classList.remove('print-mode-invoice');
    document.body.classList.add('print-mode-labels');
    window.print();
  }, [labelsQueue.length, onNotify]);

  useHotkeys({ F9: handlePrint }, true);

  return (
    <>
      <div className="space-y-3">
        {/* Unified Top Toolbar */}
        <div className="t-toolbar">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="h-4 w-4 text-[#6E6E73] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск товара или штрихкода..."
                className="t-input w-full pl-8 pr-3 bg-[#F5F5F7] focus:bg-white"
              />
            </div>

            <div className="t-tabs">
              <button
                type="button"
                onClick={() => setLabelSize('58x40')}
                className={`t-tab ${labelSize === '58x40' ? 't-tab-active' : ''}`}
              >
                58×40 мм
              </button>
              <button
                type="button"
                onClick={() => setLabelSize('40x30')}
                className={`t-tab ${labelSize === '40x30' ? 't-tab-active' : ''}`}
              >
                40×30 мм
              </button>
            </div>

            <div className="t-tabs">
              <button
                type="button"
                onClick={() => setCodeType('unit')}
                className={`t-tab ${codeType === 'unit' ? 't-tab-active' : ''}`}
              >
                Штучный
              </button>
              <button
                type="button"
                onClick={() => setCodeType('box')}
                className={`t-tab ${codeType === 'box' ? 't-tab-active' : ''}`}
              >
                Коробка
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              role="switch"
              aria-checked={showPrice}
              onClick={() => setShowPrice((v) => !v)}
              className={`t-btn-secondary ${showPrice ? '!bg-[#EEF3FE] !text-[#2F6BEA]' : '!text-[#6E6E73]'}`}
            >
              {showPrice ? <Check className="h-4 w-4" strokeWidth={2.5} /> : <span className="h-4 w-4 rounded-full border-[1.5px] border-[#C7C7CC]" />}
              Цена на этикетке
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={showSku}
              onClick={() => setShowSku((v) => !v)}
              className={`t-btn-secondary ${showSku ? '!bg-[#EEF3FE] !text-[#2F6BEA]' : '!text-[#6E6E73]'}`}
            >
              {showSku ? <Check className="h-4 w-4" strokeWidth={2.5} /> : <span className="h-4 w-4 rounded-full border-[1.5px] border-[#C7C7CC]" />}
              Артикул
            </button>
            {labelsQueue.length > 0 && (
              <button
                type="button"
                onClick={() => setSelected({})}
                className="t-btn-secondary"
              >
                Сбросить
              </button>
            )}
            <button
              type="button"
              disabled={labelsQueue.length === 0}
              onClick={handlePrint}
              className="t-btn-primary"
            >
              <Printer className="h-3.5 w-3.5" />
              Печать ({labelsQueue.length})
              <span className="kbd-chip">F9</span>
            </button>
          </div>
        </div>

        {/* Split Workspace matching SellerView */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          {/* Left: High-Density Table */}
          <div className="lg:col-span-7 t-panel overflow-hidden">
            <div className="h-12 px-4 border-b border-[#E5E5EA] flex items-center justify-between">
              <span className="text-[15px] font-semibold text-[#1D1D1F] flex items-center gap-2">
                <Tag className="h-4 w-4 text-[#2F6BEA]" />
                Что печатаем
              </span>
              <button
                type="button"
                onClick={() => {
                  const all: Record<number, number> = {};
                  for (const p of filtered) all[p.id] = 1;
                  setSelected(all);
                }}
                className="text-xs font-semibold text-[#2F6BEA] hover:underline cursor-pointer"
              >
                Выбрать все ({filtered.length})
              </button>
            </div>

            <div className="max-h-[calc(100vh-240px)] overflow-auto">
              <table className="t-table">
                <thead>
                  <tr>
                    <th className="w-10 text-center"><span className="sr-only">Выбрано</span></th>
                    <th className="text-left">Товар</th>
                    <th className="text-left w-40 hidden sm:table-cell">Штрихкод</th>
                    <th className="text-right w-24">Цена</th>
                    <th className="text-right w-20">Копий</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => {
                    const count = selected[p.id] || 0;
                    const isChecked = count > 0;
                    return (
                      <tr
                        key={p.id}
                        onClick={() => toggleProduct(p.id)}
                        className={`cursor-pointer ${isChecked ? 't-row-active' : ''}`}
                      >
                        <td className="text-center">
                          <span
                            className={`inline-flex h-[22px] w-[22px] items-center justify-center rounded-full align-middle transition-colors ${
                              isChecked ? 'bg-[#2F6BEA] text-white' : 'border-[1.5px] border-[#C7C7CC]'
                            }`}
                          >
                            {isChecked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                          </span>
                        </td>
                        <td className="font-semibold text-[#1D1D1F] w-full max-w-0 truncate">
                          {p.name}
                        </td>
                        <td className="font-mono text-xs text-[#6E6E73] tabular-nums hidden sm:table-cell">
                          {codeType === 'box' && p.box_barcode
                            ? p.box_barcode
                            : p.barcode || p.sku || '—'}
                        </td>
                        <td className="text-right font-semibold tabular-nums text-[#1D1D1F] whitespace-nowrap">
                          {formatTenge(p.wholesale_price)}
                        </td>
                        <td className="text-right" onClick={(e) => e.stopPropagation()}>
                          {isChecked ? (
                            <input
                              type="number"
                              min={1}
                              max={100}
                              value={count}
                              onChange={(e) => setCount(p.id, Number(e.target.value))}
                              aria-label={`Копий: ${p.name}`}
                              className="t-input !h-9 w-14 !px-1.5 text-center text-[14px] font-bold tabular-nums"
                            />
                          ) : (
                            <span className="text-xs text-[#6E6E73]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right: Preview Stage */}
          <div className="lg:col-span-5 t-panel overflow-hidden">
            <div className="h-12 px-4 border-b border-[#E5E5EA] flex items-center justify-between">
              <span className="text-[15px] font-semibold text-[#1D1D1F]">Так будет на этикетке</span>
              <span className="t-badge badge-info tabular-nums">
                {labelSize.replace('x', '×')} мм • {labelsQueue.length} шт.
              </span>
            </div>

            <div className="p-4 bg-[#F2F2F7] min-h-[280px]">
              {labelsQueue.length === 0 ? (
                <div className="py-16 text-center text-xs text-[#6E6E73]">
                  Отметьте товары в таблице слева для генерации этикеток
                </div>
              ) : (
                <div className="flex flex-wrap gap-3 justify-center sm:justify-start">
                  {labelsQueue.slice(0, 8).map((item) => (
                    <SingleThermalLabel
                      key={item.key}
                      product={item.product}
                      codeType={codeType}
                      size={labelSize}
                      showPrice={showPrice}
                      showSku={showSku}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {createPortal(
        <div id="print-labels-root">
          {labelsQueue.map((item) => (
            <SingleThermalLabel
              key={item.key}
              product={item.product}
              codeType={codeType}
              size={labelSize}
              showPrice={showPrice}
              showSku={showSku}
            />
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
