import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Building2, MapPin, Phone } from 'lucide-react';
import type { Client, Order, OrderItem, Settings } from '../types';
import { formatDateTime, formatTenge, showName } from '../lib/api';
import { printPage } from '../lib/native';
import { QrCodeImg } from './QrCodeImg';
import { TarmaqLogo } from './TarmaqLogo';
import { PayIcon, payIconModeOfOrder } from './PayIcon';
import type { BlockAlign, PaperPreset, ReceiptBlockConfig, ReceiptBlockId, ReceiptTemplate } from '../lib/receiptTemplate';

/** До этой ширины — чековая лента, шире — лист (A5, A4) */
export const isTape = (template: ReceiptTemplate) => template.widthMm <= 95;

const PX_PER_MM = 96 / 25.4;

const PAID_WITH: Record<string, string> = {
  cash: 'оплачено наличными',
  kaspi: 'оплачено через Kaspi',
  card: 'оплачено картой',
  transfer: 'оплачено переводом'
};

function paymentLine(order: Order): string {
  switch (order.payment_status) {
    case 'paid':
      return PAID_WITH[order.payment_method] || 'оплачено';
    case 'debt':
      return 'в долг';
    case 'partial':
      return `оплачено ${formatTenge(order.paid_amount)}, остаток в долг`;
    default:
      return 'не оплачено';
  }
}

const alignCls = (align: BlockAlign) =>
  align === 'center' ? 'text-center items-center' : align === 'right' ? 'text-right items-end' : 'text-left items-start';

const flexJustify = (align: BlockAlign) =>
  align === 'center' ? 'justify-center' : align === 'right' ? 'justify-end' : 'justify-start';

interface ReceiptContent {
  order: Order;
  items: OrderItem[];
  client: Client | null;
  settings: Settings;
  template: ReceiptTemplate;
}

/** Чек или накладная. С onSelect части нажимаются: так их выбирают в настройках вида */
export function ReceiptDocumentSheet({
  order,
  items,
  client,
  settings,
  template,
  forPrint = false,
  selectedId,
  onSelect
}: ReceiptContent & {
  /** Для бумаги: поля листа задаёт сама страница, иначе они сложились бы дважды */
  forPrint?: boolean;
  selectedId?: ReceiptBlockId | null;
  onSelect?: (id: ReceiptBlockId) => void;
}) {
  const storeLogo = settings.store_logo;
  const isThermal = isTape(template);
  const totalQty = items.reduce((acc, it) => acc + it.qty, 0);
  const payMode = payIconModeOfOrder(order);
  const blockMap = new Map<ReceiptBlockId, ReceiptBlockConfig>(template.blocks.map((b) => [b.id, b]));

  const useCompactRow =
    template.compactHeaderRow &&
    !isThermal &&
    (blockMap.get('logo')?.visible || blockMap.get('company')?.visible || blockMap.get('qr')?.visible);

  /** Часть чека: класс и, если части нажимаются, само нажатие */
  const part = (id: ReceiptBlockId, className = '') =>
    onSelect
      ? {
          'data-part': id,
          className: `${className} receipt-part ${selectedId === id ? 'is-selected' : ''}`,
          onClick: (e: MouseEvent) => {
            e.stopPropagation();
            onSelect(id);
          }
        }
      : { className: className || undefined };

  const renderLogo = (align: BlockAlign) => {
    if (template.logoMode === 'custom' && storeLogo) {
      return (
        <div className={`flex ${flexJustify(align)}`}>
          <img
            src={storeLogo}
            alt={settings.company_name}
            style={{ height: `${template.logoHeightPx}px` }}
            className="w-auto max-w-full object-contain"
          />
        </div>
      );
    }
    return (
      <div className={`flex ${flexJustify(align)}`}>
        <TarmaqLogo variant="light" height={template.logoHeightPx} compact={isThermal && template.logoHeightPx < 30} />
      </div>
    );
  };

  const renderCompany = (align: BlockAlign) => (
    <div className={`flex flex-col ${alignCls(align)} space-y-0.5`}>
      <div className="font-bold tracking-tight" style={{ fontSize: `${template.fontSizePx + 2}px` }}>
        {settings.company_name}
      </div>
      {settings.bin && (
        <div className="text-muted tabular-nums" style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}>
          {template.showContactIcons && <Building2 className="inline h-3 w-3 mr-1 -mt-0.5" />}
          БИН <span className="font-semibold text-ink">{settings.bin}</span>
          {settings.city && `, ${settings.city}`}
        </div>
      )}
      {settings.address && (
        <div className="text-muted" style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}>
          {template.showContactIcons && <MapPin className="inline h-3 w-3 mr-1 -mt-0.5" />}
          {settings.address}
        </div>
      )}
      {settings.phone && (
        <div className="text-muted tabular-nums" style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}>
          {template.showContactIcons && <Phone className="inline h-3 w-3 mr-1 -mt-0.5" />}
          Тел. {settings.phone}
        </div>
      )}
    </div>
  );

  const renderQr = (align: BlockAlign) => (
    <div className={`flex flex-col ${alignCls(align)}`}>
      <QrCodeImg value={order.qr_token} size={template.qrSizePx} alt={`QR ${order.order_number}`} />
      {template.qrCaption && (
        <div className="mt-1 text-muted font-medium" style={{ fontSize: `${Math.max(9, template.fontSizePx - 2)}px` }}>
          {template.qrCaption}
        </div>
      )}
    </div>
  );

  const defaultDocTitle = isThermal ? 'Товарный чек' : 'Расходная накладная';
  const headingText = `${template.docTitle.trim() || defaultDocTitle} № ${order.order_number}`;
  // Место в таблице — названиям товаров: остальные столбцы ровно по содержимому
  const cell = 'border border-line-strong px-2 py-1';
  const narrow = `${cell} w-px whitespace-nowrap`;
  const skuCell = items.some((it) => (it.sku || '').length > 14) ? `${cell} min-w-24 break-all` : narrow;

  return (
    <div
      style={{
        width: forPrint && !isThermal ? '100%' : `${template.widthMm}mm`,
        maxWidth: '100%',
        padding: forPrint && !isThermal ? 0 : `${template.marginMm}mm`,
        fontSize: `${template.fontSizePx}px`
      }}
      className="receipt-sheet bg-white text-ink mx-auto rounded-[10px] print:rounded-none space-y-3 leading-snug"
    >
      {useCompactRow && (
        <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-ink pb-3">
          <div className="space-y-1.5 max-w-md">
            {blockMap.get('logo')?.visible && <div {...part('logo')}>{renderLogo(blockMap.get('logo')!.align)}</div>}
            {blockMap.get('company')?.visible && <div {...part('company')}>{renderCompany(blockMap.get('company')!.align)}</div>}
          </div>
          {blockMap.get('qr')?.visible && <div {...part('qr')}>{renderQr('center')}</div>}
        </div>
      )}

      {template.blocks.map((block) => {
        if (!block.visible) return null;
        if (useCompactRow && (block.id === 'logo' || block.id === 'company' || block.id === 'qr')) {
          return null;
        }

        switch (block.id) {
          case 'logo':
            return (
              <div key={block.id} {...part(block.id)}>
                {renderLogo(block.align)}
              </div>
            );

          case 'company':
            return (
              <div key={block.id} {...part(block.id, isThermal ? 'border-b border-dashed border-ink/40 pb-2' : '')}>
                {renderCompany(block.align)}
              </div>
            );

          case 'title':
            return (
              <div
                key={block.id}
                {...part(block.id, `flex flex-col ${alignCls(block.align)} ${isThermal ? 'border-b border-dashed border-ink/40 pb-2' : ''}`)}
              >
                <div className="font-bold tracking-tight" style={{ fontSize: `${template.fontSizePx + (isThermal ? 2 : 5)}px` }}>
                  {headingText}
                </div>
                <div className="text-muted tabular-nums" style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}>
                  {formatDateTime(order.created_at)}
                </div>
              </div>
            );

          case 'buyer':
            return (
              <div key={block.id} {...part(block.id, `flex flex-col ${alignCls(block.align)} gap-1`)}>
                <div>
                  <span className="text-muted">Покупатель: </span>
                  <span className="font-bold">{order.client_name}</span>
                  {(client?.phone || client?.city) && (
                    <span className="text-muted"> ({[client?.phone, client?.city].filter(Boolean).join(', ')})</span>
                  )}
                </div>
                <div>
                  <span className="text-muted">Продавец: </span>
                  <span>{order.seller_name}</span>
                </div>
                {order.comment && (
                  <div>
                    <span className="text-muted">Комментарий: </span>
                    {order.comment}
                  </div>
                )}
              </div>
            );

          case 'pay':
            return (
              <div
                key={block.id}
                {...part(block.id, `flex ${flexJustify(block.align)} ${isThermal ? 'border-b border-dashed border-ink/40 pb-2' : ''}`)}
              >
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-muted">Оплата: </span>
                  {template.showPayIcon && <PayIcon mode={payMode} className="h-3.5 w-3.5 inline-block" />}
                  <span className="font-semibold">{paymentLine(order)}</span>
                </div>
              </div>
            );

          case 'items':
            if (isThermal) {
              return (
                <div key={block.id} {...part(block.id, 'divide-y divide-dashed divide-ink/25 border-b border-dashed border-ink/40 pb-2')}>
                  {items.map((item, idx) => {
                    const boxes =
                      template.showBoxesHint && item.pack_size > 1 && item.qty >= item.pack_size
                        ? Math.floor(item.qty / item.pack_size)
                        : 0;
                    const rem = boxes > 0 ? item.qty % item.pack_size : 0;
                    return (
                      <div key={item.id} className="py-1.5 space-y-0.5">
                        <div className="font-semibold leading-tight">
                          {template.showIndexCol && <span className="text-muted mr-1">{idx + 1}.</span>}
                          {showName(item.product_name)}
                          {template.showShelfBadge && item.shelf && (
                            <span className="ml-1 px-1 py-0.2 rounded bg-ink text-white text-[9px] font-bold">
                              {item.shelf}
                            </span>
                          )}
                        </div>
                        <div className="flex items-baseline justify-between gap-2 tabular-nums">
                          <span className="text-muted" style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}>
                            {template.showSkuCol && item.sku ? `${item.sku}, ` : ''}
                            {item.qty} {template.showUnitCol ? item.unit : ''} × {formatTenge(item.unit_price)}
                            {boxes > 0 && ` (${boxes} кор.${rem > 0 ? `+${rem}` : ''})`}
                          </span>
                          <span className="font-bold whitespace-nowrap">{formatTenge(item.line_total)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            }
            return (
              <div key={block.id} {...part(block.id, 'overflow-x-auto print:overflow-visible')}>
                <table className="w-full border-collapse" style={{ fontSize: `${template.fontSizePx}px` }}>
                  <thead>
                    <tr className="bg-fill print:bg-[#f2f2f2]">
                      {template.showIndexCol && <th className={`${narrow} text-center`}>№</th>}
                      <th className={`${cell} w-full text-left`}>Товар</th>
                      {template.showSkuCol && <th className={`${skuCell} text-left`}>Артикул</th>}
                      {template.showUnitCol && <th className={`${narrow} text-center`}>Ед.</th>}
                      <th className={`${narrow} text-right`}>Кол-во</th>
                      <th className={`${narrow} text-right`}>Цена</th>
                      <th className={`${narrow} text-right`}>Сумма</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, idx) => {
                      const boxes =
                        template.showBoxesHint && item.pack_size > 1 && item.qty >= item.pack_size
                          ? Math.floor(item.qty / item.pack_size)
                          : 0;
                      const rem = boxes > 0 ? item.qty % item.pack_size : 0;
                      return (
                        <tr key={item.id}>
                          {template.showIndexCol && <td className={`${cell} text-center tabular-nums`}>{idx + 1}</td>}
                          <td className={`${cell} font-medium`}>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{showName(item.product_name)}</span>
                              {template.showShelfBadge && item.shelf && (
                                <span className="px-1.5 py-0.5 rounded bg-ink text-white text-[10px] font-bold">
                                  {item.shelf}
                                </span>
                              )}
                            </div>
                            {boxes > 0 && (
                              <div className="text-[10px] font-normal text-muted">
                                {boxes} кор.{rem > 0 ? ` + ${rem} ${item.unit}` : ''}
                              </div>
                            )}
                          </td>
                          {template.showSkuCol && <td className={`${skuCell} tabular-nums text-[11px]`}>{item.sku}</td>}
                          {template.showUnitCol && <td className={`${narrow} text-center`}>{item.unit}</td>}
                          <td className={`${cell} text-right font-semibold tabular-nums`}>{item.qty}</td>
                          <td className={`${cell} text-right tabular-nums whitespace-nowrap`}>
                            {formatTenge(item.unit_price)}
                          </td>
                          <td className={`${cell} text-right font-semibold tabular-nums whitespace-nowrap`}>
                            {formatTenge(item.line_total)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );

          case 'totals':
            return (
              <div key={block.id} {...part(block.id, `flex flex-col ${alignCls(block.align)} space-y-0.5 tabular-nums break-inside-avoid`)}>
                <div className="text-muted" style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}>
                  Позиций: <span className="font-semibold text-ink">{items.length}</span>, единиц:{' '}
                  <span className="font-semibold text-ink">{totalQty}</span>
                </div>
                <div className="font-extrabold" style={{ fontSize: `${template.fontSizePx + 4}px` }}>
                  ИТОГО: {formatTenge(order.total_amount)}
                </div>
                {order.payment_status === 'partial' && <div>Оплачено: {formatTenge(order.paid_amount)}</div>}
                {order.debt_amount > 0 && <div className="font-semibold">В долг по чеку: {formatTenge(order.debt_amount)}</div>}
                {template.showClientTotalDebt && client && client.debt > 0 && (
                  <div className="text-muted" style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}>
                    Общий долг клиента: <span className="font-semibold text-ink">{formatTenge(client.debt)}</span>
                  </div>
                )}
              </div>
            );

          case 'qr':
            return (
              <div key={block.id} {...part(block.id, 'pt-1 break-inside-avoid')}>
                {renderQr(block.align)}
              </div>
            );

          case 'signatures':
            return (
              <div
                key={block.id}
                {...part(block.id, `pt-4 border-t border-line grid break-inside-avoid ${isThermal ? 'grid-cols-1 gap-4' : 'grid-cols-3 gap-6'}`)}
                style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}
              >
                {[
                  { who: 'Продавец', sign: 'подпись, ФИО' },
                  { who: 'Выдал кладовщик', sign: 'подпись, ФИО' },
                  { who: 'Получил клиент', sign: 'подпись, претензий нет' }
                ].map((s) => (
                  <div key={s.who}>
                    <div className="text-muted mb-5">{s.who}</div>
                    <div className="border-b border-faint" />
                    <div className="mt-1 text-[10px] text-muted">{s.sign}</div>
                  </div>
                ))}
              </div>
            );

          case 'note':
            return settings.invoice_note ? (
              <div
                key={block.id}
                {...part(block.id, `border-t border-line pt-2 text-muted flex flex-col ${alignCls(block.align)}`)}
                style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}
              >
                {settings.invoice_note}
              </div>
            ) : null;
        }
      })}
    </div>
  );
}

/* ───── Лист на экране ───── */

/**
 * Во сколько раз уменьшить лист, чтобы он поместился по ширине: A4 на телефоне видно целиком.
 * setBox — на блок, внутри которого лежит лист. На саму печать не влияет.
 */
export function useSheetFit(template: ReceiptTemplate) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    if (!box) return;
    // Появилась полоса прокрутки — лист чуть меньше; обратно не растём, иначе он мигал бы туда-сюда
    const measure = () => {
      const width = box.clientWidth;
      setAvailable((prev) => (width < prev || width - prev > 24 ? width : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [box]);
  const sheetPx = template.widthMm * PX_PER_MM;
  return { setBox, sheetPx, fit: available > 0 ? Math.min(1, available / sheetPx) : 1 };
}

/** Лист с тенью в нужном масштабе */
export function SheetOnScreen({ sheetPx, zoom, children }: { sheetPx: number; zoom: number; children: ReactNode }) {
  return (
    <div
      className="receipt-paper mx-auto"
      style={{ width: `${sheetPx}px`, zoom, ['--sheet-zoom' as string]: zoom }}
    >
      {children}
    </div>
  );
}

/* ───── Печать ───── */

const PAGE_STYLE_ID = 'receipt-page-size';

const PAGE_MM: Partial<Record<PaperPreset, [number, number]>> = { a4: [210, 297], a5: [148, 210] };

/**
 * На второй лист уехали бы только подписи или последняя фраза — чуть уменьшаем накладную, чтобы хватило одного.
 * Не хватает больше чем на 12 % — оставляем как есть, мельчить текст нельзя.
 */
function fitOnePage(template: ReceiptTemplate) {
  const root = document.getElementById('print-invoice-root');
  const sheet = root?.firstElementChild as HTMLElement | null | undefined;
  if (!root || !sheet) return;
  sheet.style.removeProperty('zoom');
  const page = PAGE_MM[template.paper];
  if (!page) return;
  const [width, height] = page.map((mm) => (mm - 2 * template.marginMm) * PX_PER_MM);
  root.style.cssText = `display:block;position:absolute;visibility:hidden;left:0;top:0;width:${width}px`;
  const need = sheet.offsetHeight;
  root.style.cssText = '';
  if (need > height && need <= height * 1.12) sheet.style.setProperty('zoom', (0.985 * (height / need)).toFixed(3));
}

function endReceiptPrint() {
  document.body.classList.remove('print-mode-invoice');
  document.getElementById(PAGE_STYLE_ID)?.remove();
}

/** Напечатать лист, который лежит в ReceiptPrintRoot */
export function printReceipt(order: Order, template: ReceiptTemplate) {
  document.getElementById('label-page-size')?.remove();
  let pageStyle = document.getElementById(PAGE_STYLE_ID);
  if (!pageStyle) {
    pageStyle = document.createElement('style');
    pageStyle.id = PAGE_STYLE_ID;
    document.head.appendChild(pageStyle);
  }
  const named = template.paper === 'a4' ? 'A4' : template.paper === 'a5' ? 'A5' : null;
  const size = named ? `${named} portrait` : `${template.widthMm}mm auto`;
  pageStyle.textContent = `@page { size: ${size}; margin: ${isTape(template) ? 0 : template.marginMm}mm; }`;
  fitOnePage(template);
  document.body.classList.remove('print-mode-labels');
  document.body.classList.add('print-mode-invoice');
  // В приложении Android печатает система: ей нужен размер бумаги
  printPage(`Накладная ${order.order_number}`, named ?? `${template.widthMm}x0`);
}

/** Лист для бумаги: на экране его нет. На странице он может быть только один */
export function ReceiptPrintRoot(props: ReceiptContent) {
  useEffect(() => {
    window.addEventListener('afterprint', endReceiptPrint);
    return () => {
      window.removeEventListener('afterprint', endReceiptPrint);
      endReceiptPrint();
    };
  }, []);
  return createPortal(
    <div id="print-invoice-root">
      <ReceiptDocumentSheet {...props} forPrint />
    </div>,
    document.body
  );
}
