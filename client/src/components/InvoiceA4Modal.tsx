import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Building2,
  Eye,
  EyeOff,
  ImagePlus,
  Link2,
  MapPin,
  MessageCircle,
  Phone,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react';
import type { Client, Order, OrderItem, Settings } from '../types';
import { apiFetch, formatDateTime, formatTenge, passUrl } from '../lib/api';
import { copyText, printPage } from '../lib/native';
import { QrCodeImg } from './QrCodeImg';
import { TarmaqLogo } from './TarmaqLogo';
import { PayIcon, payIconModeOfOrder } from './PayIcon';
import {
  BLOCK_LABELS,
  DEFAULT_RECEIPT_TEMPLATE,
  PAPER_PRESETS,
  applyPaperPreset,
  parseReceiptTemplate,
  type BlockAlign,
  type PaperPreset,
  type ReceiptBlockConfig,
  type ReceiptBlockId,
  type ReceiptTemplate
} from '../lib/receiptTemplate';

interface InvoiceA4ModalProps {
  open: boolean;
  order: Order;
  items: OrderItem[];
  client: Client | null;
  settings: Settings;
  initialEditMode?: boolean;
  onSettingsSaved?: (next: Settings) => void;
  onClose: () => void;
  onNotify?: (title: string, detail?: string) => void;
}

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

/** Сжать логотип с сохранением прозрачности (PNG/WebP) до 600px */
async function compressLogoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, width);
      canvas.height = Math.max(1, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Не удалось обработать логотип'));
        return;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Выберите файл изображения PNG, JPG или WebP'));
    };
    img.src = url;
  });
}

export function ReceiptDocumentSheet({
  order,
  items,
  client,
  settings,
  template,
  storeLogo
}: {
  order: Order;
  items: OrderItem[];
  client: Client | null;
  settings: Settings;
  template: ReceiptTemplate;
  storeLogo?: string;
}) {
  const isThermal = template.widthMm <= 95;
  const totalQty = items.reduce((acc, it) => acc + it.qty, 0);
  const payMode = payIconModeOfOrder(order);
  const blockMap = new Map<ReceiptBlockId, ReceiptBlockConfig>(template.blocks.map((b) => [b.id, b]));

  const useCompactRow =
    template.compactHeaderRow &&
    !isThermal &&
    (blockMap.get('logo')?.visible || blockMap.get('company')?.visible || blockMap.get('qr')?.visible);

  const renderLogo = (align: BlockAlign) => {
    if (template.logoMode === 'none') return null;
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
          {settings.city && ` · ${settings.city}`}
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
  const cell = 'border border-line-strong px-1.5 py-1';

  return (
    <div
      style={{
        width: `${template.widthMm}mm`,
        maxWidth: '100%',
        padding: `${template.marginMm}mm`,
        fontSize: `${template.fontSizePx}px`
      }}
      className="receipt-sheet bg-white text-ink mx-auto rounded-[10px] print:rounded-none space-y-3 leading-snug"
    >
      {useCompactRow && (
        <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-ink pb-3">
          <div className="space-y-1.5 max-w-md">
            {blockMap.get('logo')?.visible && renderLogo(blockMap.get('logo')!.align)}
            {blockMap.get('company')?.visible && renderCompany(blockMap.get('company')!.align)}
          </div>
          {blockMap.get('qr')?.visible && renderQr('center')}
        </div>
      )}

      {template.blocks.map((block) => {
        if (!block.visible) return null;
        if (useCompactRow && (block.id === 'logo' || block.id === 'company' || block.id === 'qr')) {
          return null;
        }

        switch (block.id) {
          case 'logo':
            return <div key={block.id}>{renderLogo(block.align)}</div>;

          case 'company':
            return (
              <div key={block.id} className={isThermal ? 'border-b border-dashed border-ink/40 pb-2' : ''}>
                {renderCompany(block.align)}
              </div>
            );

          case 'title':
            return (
              <div
                key={block.id}
                className={`flex flex-col ${alignCls(block.align)} ${
                  isThermal ? 'border-b border-dashed border-ink/40 pb-2' : ''
                }`}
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
              <div key={block.id} className={`flex flex-col ${alignCls(block.align)} gap-1`}>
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
                className={`flex ${flexJustify(block.align)} ${isThermal ? 'border-b border-dashed border-ink/40 pb-2' : ''}`}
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
                <div key={block.id} className="divide-y divide-dashed divide-ink/25 border-b border-dashed border-ink/40 pb-2">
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
                          {item.product_name}
                          {template.showShelfBadge && item.shelf && (
                            <span className="ml-1 px-1 py-0.2 rounded bg-ink text-white text-[9px] font-bold">
                              {item.shelf}
                            </span>
                          )}
                        </div>
                        <div className="flex items-baseline justify-between gap-2 tabular-nums">
                          <span className="text-muted" style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}>
                            {template.showSkuCol && item.sku ? `${item.sku} · ` : ''}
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
              <div key={block.id} className="overflow-x-auto">
                <table className="w-full border-collapse" style={{ fontSize: `${template.fontSizePx}px` }}>
                  <thead>
                    <tr className="bg-fill print:bg-[#f2f2f2]">
                      {template.showIndexCol && <th className={`${cell} text-center w-8`}>№</th>}
                      <th className={`${cell} text-left`}>Товар</th>
                      {template.showSkuCol && <th className={`${cell} text-left w-24`}>Артикул</th>}
                      {template.showUnitCol && <th className={`${cell} text-center w-14`}>Ед.</th>}
                      <th className={`${cell} text-right w-18`}>Кол-во</th>
                      <th className={`${cell} text-right w-24`}>Цена</th>
                      <th className={`${cell} text-right w-28`}>Сумма</th>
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
                              <span>{item.product_name}</span>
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
                          {template.showSkuCol && <td className={`${cell} tabular-nums text-[11px]`}>{item.sku}</td>}
                          {template.showUnitCol && <td className={`${cell} text-center`}>{item.unit}</td>}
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
              <div key={block.id} className={`flex flex-col ${alignCls(block.align)} space-y-0.5 tabular-nums`}>
                <div className="text-muted" style={{ fontSize: `${Math.max(9, template.fontSizePx - 1)}px` }}>
                  Позиций: <span className="font-semibold text-ink">{items.length}</span> · Единиц:{' '}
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
              <div key={block.id} className="pt-1">
                {renderQr(block.align)}
              </div>
            );

          case 'signatures':
            return (
              <div
                key={block.id}
                className={`pt-4 border-t border-line grid ${isThermal ? 'grid-cols-1 gap-4' : 'grid-cols-3 gap-6'}`}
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
                className={`border-t border-line pt-2 text-muted flex flex-col ${alignCls(block.align)}`}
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

export function InvoiceA4Modal({
  open,
  order,
  items,
  client,
  settings,
  initialEditMode = false,
  onSettingsSaved,
  onClose,
  onNotify
}: InvoiceA4ModalProps) {
  const [editing, setEditing] = useState(initialEditMode);
  const [storeLogo, setStoreLogo] = useState(settings.store_logo || '');
  const [template, setTemplate] = useState<ReceiptTemplate>(() =>
    parseReceiptTemplate(settings.receipt_template, Boolean(settings.store_logo))
  );
  const [savingTpl, setSavingTpl] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setEditing(initialEditMode);
      setStoreLogo(settings.store_logo || '');
      setTemplate(parseReceiptTemplate(settings.receipt_template, Boolean(settings.store_logo)));
    }
  }, [open, initialEditMode, settings.receipt_template, settings.store_logo]);

  useEffect(() => {
    const onAfterPrint = () => {
      document.body.classList.remove('print-mode-invoice');
      document.getElementById('receipt-page-size')?.remove();
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      onAfterPrint();
    };
  }, []);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (!open) return null;

  const link = passUrl(order.qr_token);

  const handlePrint = () => {
    document.getElementById('label-page-size')?.remove();
    let pageStyle = document.getElementById('receipt-page-size');
    if (!pageStyle) {
      pageStyle = document.createElement('style');
      pageStyle.id = 'receipt-page-size';
      document.head.appendChild(pageStyle);
    }
    const isThermal = template.widthMm <= 95;
    const sizeRule =
      template.paper === 'a4'
        ? 'A4 portrait'
        : template.paper === 'a5'
        ? 'A5 portrait'
        : isThermal
        ? `${template.widthMm}mm auto`
        : `${template.widthMm}mm auto`;
    pageStyle.textContent = `@page { size: ${sizeRule}; margin: ${isThermal ? 0 : template.marginMm}mm; }`;
    document.body.classList.remove('print-mode-labels');
    document.body.classList.add('print-mode-invoice');
    // В приложении Android печатает система: ей нужен размер бумаги
    const paper = template.paper === 'a4' ? 'A4' : template.paper === 'a5' ? 'A5' : `${template.widthMm}x0`;
    printPage(`Накладная ${order.order_number}`, paper);
  };

  const saveTemplateToServer = async (nextTpl = template) => {
    setSavingTpl(true);
    try {
      const res = await apiFetch<{ settings: Settings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ receipt_template: JSON.stringify(nextTpl) })
      });
      onSettingsSaved?.(res.settings);
      onNotify?.('Шаблон чека сохранён', `Формат ${nextTpl.widthMm} мм будет использоваться при каждой печати`);
    } catch (err) {
      onNotify?.('Не удалось сохранить шаблон', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingTpl(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    try {
      const dataUrl = await compressLogoFile(file);
      const res = await apiFetch<{ settings: Settings; store_logo: string }>('/api/settings/logo', {
        method: 'POST',
        body: JSON.stringify({ data: dataUrl })
      });
      setStoreLogo(res.store_logo);
      const nextTpl: ReceiptTemplate = { ...template, logoMode: 'custom' };
      setTemplate(nextTpl);
      await saveTemplateToServer(nextTpl);
      onSettingsSaved?.(res.settings);
    } catch (err) {
      onNotify?.('Логотип не загружен', err instanceof Error ? err.message : undefined);
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleLogoRemove = async () => {
    setUploadingLogo(true);
    try {
      const res = await apiFetch<{ settings: Settings }>('/api/settings/logo', { method: 'DELETE' });
      setStoreLogo('');
      setTemplate((t) => ({ ...t, logoMode: 'tarmaq' }));
      onSettingsSaved?.(res.settings);
      onNotify?.('Свой логотип удалён');
    } catch {
      /* ignore */
    } finally {
      setUploadingLogo(false);
    }
  };

  const moveBlock = (index: number, delta: number) => {
    setTemplate((t) => {
      const next = [...t.blocks];
      const target = index + delta;
      if (target < 0 || target >= next.length) return t;
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...t, blocks: next };
    });
  };

  const updateBlock = (id: ReceiptBlockId, patch: Partial<ReceiptBlockConfig>) => {
    setTemplate((t) => ({
      ...t,
      blocks: t.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b))
    }));
  };

  const handleCopyLink = async () => {
    if (await copyText(link)) {
      onNotify?.('Ссылка скопирована', 'Отправьте её клиенту — по ней откроется чек и QR для склада');
    } else {
      onNotify?.('Ссылка для клиента', link);
    }
  };

  const handleWhatsApp = () => {
    const text = `${settings.company_name}: заказ ${order.order_number} на ${formatTenge(
      order.total_amount
    )}. Покажите QR на складе: ${link}`;
    const digits = (client?.phone || '').replace(/\D/g, '');
    const phone = digits.length === 11 && digits.startsWith('8') ? `7${digits.slice(1)}` : digits;
    const url =
      phone.length >= 10
        ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
        : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex flex-col bg-black/55"
        role="dialog"
        aria-modal="true"
        aria-label={`Печать ${order.order_number}`}
      >
        {/* Верхняя панель */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 bg-white border-b border-line px-4 py-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="text-[15px] font-bold text-ink truncate">Печать · {order.order_number}</div>
            <div className="hidden md:block">
              <SegmentedControl
                label="Размер чека или накладной"
                size="sm"
                value={template.paper}
                onChange={(v) => setTemplate((t) => applyPaperPreset(t, v as PaperPreset))}
              >
                {PAPER_PRESETS.map((p) => (
                  <SegmentedControlItem key={p.id} value={p.id} label={p.label} />
                ))}
              </SegmentedControl>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className={editing ? 't-btn-dark t-btn-sm' : 't-btn-secondary t-btn-sm'}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span>{editing ? 'Скрыть конструктор' : 'Настроить чек'}</span>
            </button>
            <button type="button" onClick={handleCopyLink} className="t-btn-secondary t-btn-sm">
              <Link2 className="h-4 w-4 text-muted" />
              <span className="hidden sm:inline">Ссылка</span>
            </button>
            <button type="button" onClick={handleWhatsApp} className="t-btn-secondary t-btn-sm">
              <MessageCircle className="h-4 w-4 text-muted" />
              <span className="hidden sm:inline">WhatsApp</span>
            </button>
            <button type="button" onClick={handlePrint} className="t-btn-primary t-btn-sm">
              <Printer className="h-4 w-4" />
              Печать
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть"
              className="h-8 w-8 shrink-0 rounded-full bg-fill text-muted hover:bg-fill-2 flex items-center justify-center cursor-pointer"
            >
              <X className="h-4 w-4" strokeWidth={2.5} />
            </button>
          </div>
        </div>

        {/* Основная область: слева конструктор (если открыт), справа живой лист чека/накладной */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {editing && (
            <aside className="w-full lg:w-[400px] xl:w-[430px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-line overflow-y-auto p-4 space-y-4 max-h-[48vh] lg:max-h-none">
              {/* 1. Размер и формат */}
              <div className="space-y-2.5">
                <div className="text-[13px] font-bold text-ink">1. Формат и размер бумаги</div>
                <div className="md:hidden overflow-x-auto no-scrollbar">
                  <div className="w-max">
                    <SegmentedControl
                      label="Формат бумаги"
                      size="sm"
                      value={template.paper}
                      onChange={(v) => setTemplate((t) => applyPaperPreset(t, v as PaperPreset))}
                    >
                      {PAPER_PRESETS.map((p) => (
                        <SegmentedControlItem key={p.id} value={p.id} label={p.label} />
                      ))}
                    </SegmentedControl>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="t-label !text-[11px]">Ширина, мм</label>
                    <input
                      type="number"
                      min={42}
                      max={297}
                      value={template.widthMm}
                      onChange={(e) =>
                        setTemplate((t) => ({
                          ...t,
                          paper: 'custom',
                          widthMm: Math.max(42, Math.min(297, Number(e.target.value) || 80))
                        }))
                      }
                      className="t-input !h-9 w-full tabular-nums !text-[13px]"
                    />
                  </div>
                  <div>
                    <label className="t-label !text-[11px]">Отступ, мм</label>
                    <input
                      type="number"
                      min={0}
                      max={25}
                      value={template.marginMm}
                      onChange={(e) =>
                        setTemplate((t) => ({
                          ...t,
                          marginMm: Math.max(0, Math.min(25, Number(e.target.value) || 0))
                        }))
                      }
                      className="t-input !h-9 w-full tabular-nums !text-[13px]"
                    />
                  </div>
                  <div>
                    <label className="t-label !text-[11px]">Шрифт, px</label>
                    <input
                      type="number"
                      min={9}
                      max={18}
                      value={template.fontSizePx}
                      onChange={(e) =>
                        setTemplate((t) => ({
                          ...t,
                          fontSizePx: Math.max(9, Math.min(18, Number(e.target.value) || 12))
                        }))
                      }
                      className="t-input !h-9 w-full tabular-nums !text-[13px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="t-label !text-[11px]">Заголовок документа</label>
                  <input
                    value={template.docTitle}
                    onChange={(e) => setTemplate((t) => ({ ...t, docTitle: e.target.value }))}
                    placeholder={template.widthMm <= 95 ? 'Товарный чек' : 'Расходная накладная'}
                    className="t-input !h-9 w-full !text-[13px]"
                  />
                </div>
              </div>

              {/* 2. Логотип магазина */}
              <div className="space-y-2.5 pt-3 border-t border-line">
                <div className="text-[13px] font-bold text-ink">2. Логотип магазина</div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingLogo}
                    onClick={() => logoInputRef.current?.click()}
                    className="t-btn-secondary t-btn-sm"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    {uploadingLogo ? 'Загрузка…' : storeLogo ? 'Заменить лого' : 'Загрузить лого магазина'}
                  </button>
                  {storeLogo && (
                    <button
                      type="button"
                      disabled={uploadingLogo}
                      onClick={handleLogoRemove}
                      className="t-btn-danger t-btn-sm !px-2.5"
                      title="Удалить свой логотип"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <SegmentedControl
                    label="Режим логотипа"
                    size="sm"
                    value={template.logoMode}
                    onChange={(v) => setTemplate((t) => ({ ...t, logoMode: v as ReceiptTemplate['logoMode'] }))}
                  >
                    <SegmentedControlItem value="custom" label="Своё лого" isDisabled={!storeLogo} />
                    <SegmentedControlItem value="tarmaq" label="Tarmaq" />
                    <SegmentedControlItem value="none" label="Без лого" />
                  </SegmentedControl>
                  <div className="flex items-center gap-1.5 text-[12px] text-muted shrink-0">
                    <span>Выс.:</span>
                    <input
                      type="number"
                      min={18}
                      max={120}
                      value={template.logoHeightPx}
                      onChange={(e) =>
                        setTemplate((t) => ({
                          ...t,
                          logoHeightPx: Math.max(18, Math.min(120, Number(e.target.value) || 36))
                        }))
                      }
                      className="t-input !h-8 w-14 text-center tabular-nums !text-[12px]"
                    />
                  </div>
                </div>
              </div>

              {/* 3. Положение всех блоков и значков */}
              <div className="space-y-2 pt-3 border-t border-line">
                <div className="flex items-center justify-between">
                  <div className="text-[13px] font-bold text-ink">3. Порядок и положение блоков</div>
                  <span className="text-[11px] text-muted">перетаскивайте или ↑↓</span>
                </div>

                {template.widthMm > 95 && (
                  <div className="rounded-[10px] bg-fill/75 px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-[12px] text-ink">Шапка в одну строку (Лого + QR)</span>
                    <Switch
                      size="sm"
                      label="Компактная шапка"
                      isLabelHidden
                      value={template.compactHeaderRow}
                      onChange={(v) => setTemplate((t) => ({ ...t, compactHeaderRow: v }))}
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  {template.blocks.map((b, idx) => (
                    <div
                      key={b.id}
                      draggable
                      onDragStart={() => setDragIdx(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIdx === null || dragIdx === idx) return;
                        setTemplate((t) => {
                          const next = [...t.blocks];
                          const [moved] = next.splice(dragIdx, 1);
                          next.splice(idx, 0, moved);
                          return { ...t, blocks: next };
                        });
                        setDragIdx(null);
                      }}
                      className={`rounded-[10px] border px-2.5 py-1.5 flex items-center justify-between gap-1.5 ${
                        b.visible ? 'border-line bg-white' : 'border-line/60 bg-fill/50 opacity-65'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => updateBlock(b.id, { visible: !b.visible })}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                        title={b.visible ? 'Скрыть блок' : 'Показать блок'}
                      >
                        {b.visible ? (
                          <Eye className="h-3.5 w-3.5 text-accent shrink-0" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 text-muted shrink-0" />
                        )}
                        <span className="text-[12px] font-medium text-ink truncate">{BLOCK_LABELS[b.id]}</span>
                      </button>

                      {/* Выравнивание: Слева / Центр / Справа */}
                      <div className="inline-flex rounded-[7px] bg-fill p-0.5 shrink-0">
                        {(
                          [
                            { a: 'left', icon: AlignLeft, title: 'Слева' },
                            { a: 'center', icon: AlignCenter, title: 'По центру' },
                            { a: 'right', icon: AlignRight, title: 'Справа' }
                          ] as const
                        ).map(({ a, icon: Icon, title }) => (
                          <button
                            key={a}
                            type="button"
                            title={title}
                            onClick={() => updateBlock(b.id, { align: a })}
                            className={`h-6 w-6 rounded-[5px] flex items-center justify-center cursor-pointer ${
                              b.align === a ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'
                            }`}
                          >
                            <Icon className="h-3 w-3" />
                          </button>
                        ))}
                      </div>

                      {/* Вверх / Вниз */}
                      <div className="inline-flex items-center shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveBlock(idx, -1)}
                          className="h-6 w-6 rounded hover:bg-fill flex items-center justify-center text-muted disabled:opacity-30 cursor-pointer"
                          aria-label="Выше"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === template.blocks.length - 1}
                          onClick={() => moveBlock(idx, 1)}
                          className="h-6 w-6 rounded hover:bg-fill flex items-center justify-center text-muted disabled:opacity-30 cursor-pointer"
                          aria-label="Ниже"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 4. Значки и детали */}
              <div className="space-y-2 pt-3 border-t border-line">
                <div className="text-[13px] font-bold text-ink">4. Значки и поля на чеке</div>
                <div className="grid grid-cols-2 gap-2 text-[12px]">
                  <Switch
                    size="sm"
                    label="Значок оплаты (Kaspi…)"
                    value={template.showPayIcon}
                    onChange={(v) => setTemplate((t) => ({ ...t, showPayIcon: v }))}
                  />
                  <Switch
                    size="sm"
                    label="Значки адреса/тел."
                    value={template.showContactIcons}
                    onChange={(v) => setTemplate((t) => ({ ...t, showContactIcons: v }))}
                  />
                  <Switch
                    size="sm"
                    label="Артикул товара"
                    value={template.showSkuCol}
                    onChange={(v) => setTemplate((t) => ({ ...t, showSkuCol: v }))}
                  />
                  <Switch
                    size="sm"
                    label="Значок полки"
                    value={template.showShelfBadge}
                    onChange={(v) => setTemplate((t) => ({ ...t, showShelfBadge: v }))}
                  />
                  <Switch
                    size="sm"
                    label="Коробки (кратность)"
                    value={template.showBoxesHint}
                    onChange={(v) => setTemplate((t) => ({ ...t, showBoxesHint: v }))}
                  />
                  <Switch
                    size="sm"
                    label="Общий долг клиента"
                    value={template.showClientTotalDebt}
                    onChange={(v) => setTemplate((t) => ({ ...t, showClientTotalDebt: v }))}
                  />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-[12px] text-muted">Размер QR, px:</span>
                  <input
                    type="number"
                    min={56}
                    max={180}
                    value={template.qrSizePx}
                    onChange={(e) =>
                      setTemplate((t) => ({
                        ...t,
                        qrSizePx: Math.max(56, Math.min(180, Number(e.target.value) || 104))
                      }))
                    }
                    className="t-input !h-8 w-16 text-center tabular-nums !text-[12px]"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-line flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setTemplate({
                      ...DEFAULT_RECEIPT_TEMPLATE,
                      logoMode: storeLogo ? 'custom' : 'tarmaq'
                    })
                  }
                  className="t-btn-secondary t-btn-sm"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Сбросить
                </button>
                <button
                  type="button"
                  disabled={savingTpl}
                  onClick={() => void saveTemplateToServer(template)}
                  className="t-btn-primary t-btn-sm"
                >
                  {savingTpl ? 'Сохраняем…' : 'Сохранить шаблон'}
                </button>
              </div>
            </aside>
          )}

          {/* Живой предпросмотр */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-6 bg-black/25">
            <div className="mx-auto w-fit max-w-full shadow-[0_12px_40px_rgba(0,0,0,0.25)] rounded-[10px]">
              <ReceiptDocumentSheet
                order={order}
                items={items}
                client={client}
                settings={settings}
                template={template}
                storeLogo={storeLogo}
              />
            </div>
          </div>
        </div>
      </div>

      {createPortal(
        <div id="print-invoice-root">
          <ReceiptDocumentSheet
            order={order}
            items={items}
            client={client}
            settings={settings}
            template={template}
            storeLogo={storeLogo}
          />
        </div>,
        document.body
      )}
    </>
  );
}
