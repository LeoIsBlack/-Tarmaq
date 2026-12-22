import { forwardRef, useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import type { Product } from '../types';
import { formatTenge } from '../lib/api';
import { labelRows, type LabelElement, type LabelElementId, type LabelTemplate } from '../lib/labelTemplate';

const MM = 3.78; // пикселей в миллиметре на экране

/** Размер шрифта (px при этикетке 58×40) для S / M / L */
const FONT: Record<LabelElementId, [number, number, number]> = {
  logo: [6, 7.5, 9.5],
  name: [7, 9, 11.5],
  details: [6, 7, 8.5],
  box: [6.5, 8, 10],
  barcode: [0, 0, 0],
  price: [9, 12, 17],
  sku: [6, 7.5, 9],
  shelf: [6.5, 8.5, 11]
};
const BARCODE_FRACTION = { s: 0.2, m: 0.3, l: 0.42 };
const SIZE_IDX = { s: 0, m: 1, l: 2 } as const;
const LINE_CLAMP = { 1: 'line-clamp-1', 2: 'line-clamp-2', 3: 'line-clamp-3' } as const;

function BarcodeSvg({ code, heightPx, showDigits, fontPx }: { code: string; heightPx: number; showDigits: boolean; fontPx: number }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  useEffect(() => {
    if (!svgRef.current || !code) return;
    const base = {
      height: Math.max(12, Math.round(heightPx)),
      displayValue: showDigits,
      fontSize: Math.max(8, Math.round(fontPx)),
      margin: 0,
      // Запас под цифрами: без него на печати их низ срезался краем картинки
      marginBottom: showDigits ? 2 : 0,
      textMargin: 0,
      background: '#ffffff',
      lineColor: '#000000'
    };
    try {
      JsBarcode(svgRef.current, code, { ...base, format: /^\d{13}$/.test(code) ? 'EAN13' : 'CODE128', width: 1.5 });
    } catch {
      try {
        JsBarcode(svgRef.current, code, { ...base, format: 'CODE128', width: 1.4 });
      } catch {
        // код не печатается ни одним форматом — этикетка останется без штрихкода
      }
    }
  }, [code, heightPx, showDigits, fontPx]);
  return <svg ref={svgRef} className="max-w-full h-auto overflow-visible" />;
}

export function labelCode(p: Product, codeType: LabelTemplate['codeType']): string | null {
  if (codeType === 'box') return p.box_barcode || null;
  return p.barcode || p.sku || null;
}

const justify = (a: LabelElement['align']) => (a === 'center' ? 'justify-center text-center' : a === 'right' ? 'justify-end text-right' : 'justify-start text-left');

/**
 * Термоэтикетка по шаблону. Строки и их порядок задаёт LabelTemplate; шрифт сам подстраивается под размер этикетки.
 * В конструкторе по элементу можно нажать — он выделится и откроется в списке настроек.
 */
export const ThermalLabel = forwardRef<
  HTMLDivElement,
  {
    product: Product;
    code: string;
    template: LabelTemplate;
    storeLogo?: string;
    companyName?: string;
    selectedId?: LabelElementId | null;
    onSelect?: (id: LabelElementId) => void;
  }
>(function ThermalLabel({ product, code, template: t, storeLogo, companyName, selectedId, onSelect }, ref) {
  // Масштаб текста от размера этикетки: на 30×20 мельче, на 100×70 крупнее
  const k = Math.max(0.6, Math.min(2.5, Math.min(t.widthMm / 58, t.heightMm / 40)));
  const font = (e: LabelElement) => FONT[e.id][SIZE_IDX[e.size]] * k;
  const isBox = t.codeType === 'box';
  const unitPrice = t.priceKind === 'bulk' && product.bulk_price > 0 ? product.bulk_price : product.wholesale_price;
  const details = [product.brand, product.variant].filter(Boolean).join(', ');

  const available = (e: LabelElement) => {
    switch (e.id) {
      case 'details':
        return Boolean(details);
      case 'box':
        return isBox && product.pack_size > 1;
      case 'sku':
        return Boolean(product.sku);
      case 'shelf':
        return Boolean(product.shelf);
      default:
        return true;
    }
  };
  const rows = labelRows(t, available);

  const pick = (e: LabelElement) =>
    onSelect
      ? {
          onClick: (ev: React.MouseEvent) => {
            ev.stopPropagation();
            onSelect(e.id);
          },
          className: `receipt-part ${selectedId === e.id ? 'is-selected' : ''}`
        }
      : { className: '' };

  const renderEl = (e: LabelElement) => {
    const p = pick(e);
    const style = { fontSize: `${font(e)}px` };
    const weight = e.bold ? 'font-bold' : 'font-medium';
    switch (e.id) {
      case 'logo':
        return storeLogo ? (
          <img key={e.id} src={storeLogo} alt="" onClick={p.onClick} className={`w-auto object-contain ${p.className}`} style={{ height: `${font(e) * 1.6}px` }} />
        ) : (
          <span key={e.id} onClick={p.onClick} className={`uppercase tracking-wider truncate ${weight} ${p.className}`} style={style}>
            {companyName || 'Tarmaq'}
          </span>
        );
      case 'name':
        return (
          <span key={e.id} onClick={p.onClick} className={`leading-tight min-w-0 ${LINE_CLAMP[t.nameLines]} ${weight} ${p.className}`}
            // Высота строки — целое число пикселей: дробная при печати округлялась вверх,
            // и под названием проступали верхушки букв следующей строки
            style={{ ...style, lineHeight: `${Math.ceil(font(e) * 1.2)}px` }}
          >
            {product.name}
          </span>
        );
      case 'details':
        return (
          <span key={e.id} onClick={p.onClick} className={`truncate min-w-0 ${weight} ${p.className}`} style={style}>
            {details}
          </span>
        );
      case 'box':
        return (
          <span key={e.id} onClick={p.onClick} className={`whitespace-nowrap ${weight} ${p.className}`} style={style}>
            Коробка {product.pack_size} {product.unit}
          </span>
        );
      case 'sku':
        return (
          <span key={e.id} onClick={p.onClick} className={`truncate min-w-0 tabular-nums ${weight} ${p.className}`} style={style}>
            {product.sku}
          </span>
        );
      case 'shelf':
        return (
          <span
            key={e.id}
            onClick={p.onClick}
            className={`inline-block rounded-[2px] bg-black text-white px-[0.6em] leading-[1.35] whitespace-nowrap ${weight} ${p.className}`}
            style={style}
          >
            {product.shelf}
          </span>
        );
      case 'price':
        return (
          <span key={e.id} onClick={p.onClick} className={`whitespace-nowrap tabular-nums leading-none ${weight} ${p.className}`} style={style}>
            {formatTenge(isBox ? unitPrice * product.pack_size : unitPrice)}
            {isBox && <span style={{ fontSize: `${font(e) * 0.55}px` }} className="font-medium"> /кор.</span>}
          </span>
        );
      case 'barcode':
        return (
          <span key={e.id} onClick={p.onClick} className={`inline-flex max-w-full ${p.className}`}>
            <BarcodeSvg
              code={code}
              heightPx={t.heightMm * MM * BARCODE_FRACTION[e.size]}
              showDigits={t.barcodeDigits}
              fontPx={10 * k}
            />
          </span>
        );
    }
  };

  return (
    <div
      ref={ref}
      style={{ width: `${t.widthMm}mm`, height: `${t.heightMm}mm`, padding: `${t.paddingMm}mm` }}
      className={`thermal-label bg-white text-black flex flex-col justify-between gap-[0.4mm] overflow-hidden ${
        t.showBorder ? 'border border-black' : 'border border-line-strong print:border-0'
      }`}
    >
      {rows.map((row) =>
        row.length === 1 ? (
          <div key={row[0].id} className={`flex min-w-0 ${justify(row[0].align)} ${row[0].id === 'barcode' ? 'flex-1 min-h-0 items-center' : 'shrink-0'}`}>
            {renderEl(row[0])}
          </div>
        ) : (
          <div key={row.map((e) => e.id).join('+')} className="flex items-center justify-between gap-[1mm] min-w-0 shrink-0">
            {row.map((e) => renderEl(e))}
          </div>
        )
      )}
    </div>
  );
});
