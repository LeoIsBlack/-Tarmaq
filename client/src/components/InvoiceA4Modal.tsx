import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link2, MessageCircle, Printer, X } from 'lucide-react';
import type { Client, Order, OrderItem, Settings } from '../types';
import { formatDateTime, formatTenge, passUrl } from '../lib/api';
import { QrCodeImg } from './QrCodeImg';
import { TarmaqLogo } from './TarmaqLogo';

interface InvoiceA4ModalProps {
  open: boolean;
  order: Order;
  items: OrderItem[];
  client: Client | null;
  settings: Settings;
  onClose: () => void;
  onNotify?: (title: string, detail?: string) => void;
}

const PAID_WITH: Record<string, string> = {
  cash: 'оплачено наличными',
  kaspi: 'оплачено через Kaspi',
  card: 'оплачено картой'
};

/** Оплата одной фразой, без повторов вроде «В долг (В долг)» */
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

function InvoiceSheet({
  order,
  items,
  client,
  settings
}: {
  order: Order;
  items: OrderItem[];
  client: Client | null;
  settings: Settings;
}) {
  const totalQty = items.reduce((acc, it) => acc + it.qty, 0);
  const cell = 'border border-line-strong px-2 py-1.5';

  return (
    <div className="bg-white text-ink p-6 sm:p-8 rounded-[12px] print:rounded-none print:p-0">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-ink pb-4">
        <div className="space-y-1 max-w-md">
          <div className="flex items-center gap-3 flex-wrap">
            <TarmaqLogo variant="light" />
            <span className="h-4 w-px bg-line-strong" />
            <span className="text-base font-bold tracking-tight">{settings.company_name}</span>
          </div>
          <div className="text-xs text-muted">
            БИН <span className="font-semibold text-ink tabular-nums">{settings.bin}</span>
            {settings.city && ` · ${settings.city}`}
          </div>
          {settings.address && <div className="text-xs text-muted">{settings.address}</div>}
          {settings.phone && <div className="text-xs text-muted">Тел. {settings.phone}</div>}
        </div>

        <div className="flex flex-col items-center">
          <QrCodeImg value={order.qr_token} size={110} alt={`QR накладной ${order.order_number}`} />
          <div className="mt-1 text-[10px] font-medium text-muted">Предъявить на складе</div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-bold tracking-tight">Расходная накладная № {order.order_number}</h2>
        <div className="text-xs text-muted tabular-nums">{formatDateTime(order.created_at)}</div>
      </div>

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
        <div>
          <span className="text-muted">Покупатель: </span>
          <span className="font-bold">{order.client_name}</span>
        </div>
        <div>
          <span className="text-muted">Продавец: </span>
          {order.seller_name}
        </div>
        {(client?.phone || client?.city) && (
          <div>
            <span className="text-muted">Контакты: </span>
            {[client?.phone, client?.city].filter(Boolean).join(', ')}
          </div>
        )}
        <div>
          <span className="text-muted">Оплата: </span>
          <span className="font-semibold">{paymentLine(order)}</span>
        </div>
      </div>

      {order.comment && (
        <div className="mt-2 text-xs">
          <span className="text-muted">Комментарий: </span>
          {order.comment}
        </div>
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-fill print:bg-[#f2f2f2]">
              <th className={`${cell} text-center w-8`}>№</th>
              <th className={`${cell} text-left`}>Товар</th>
              <th className={`${cell} text-left w-24`}>Артикул</th>
              <th className={`${cell} text-center w-14`}>Ед.</th>
              <th className={`${cell} text-right w-20`}>Кол-во</th>
              <th className={`${cell} text-right w-24`}>Цена</th>
              <th className={`${cell} text-right w-28`}>Сумма</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => {
              const boxes = item.pack_size > 1 && item.qty >= item.pack_size ? Math.floor(item.qty / item.pack_size) : 0;
              const rem = boxes > 0 ? item.qty % item.pack_size : 0;
              return (
                <tr key={item.id}>
                  <td className={`${cell} text-center tabular-nums`}>{idx + 1}</td>
                  <td className={`${cell} font-medium`}>
                    {item.product_name}
                    {boxes > 0 && (
                      <div className="text-[10px] font-normal text-muted">
                        {boxes} кор.{rem > 0 ? ` + ${rem} ${item.unit}` : ''}
                      </div>
                    )}
                  </td>
                  <td className={`${cell} tabular-nums text-[11px]`}>{item.sku}</td>
                  <td className={`${cell} text-center`}>{item.unit}</td>
                  <td className={`${cell} text-right font-semibold tabular-nums`}>{item.qty}</td>
                  <td className={`${cell} text-right tabular-nums whitespace-nowrap`}>{formatTenge(item.unit_price)}</td>
                  <td className={`${cell} text-right font-semibold tabular-nums whitespace-nowrap`}>
                    {formatTenge(item.line_total)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="text-xs text-muted space-y-1 tabular-nums">
          <div>
            Позиций: <span className="font-semibold text-ink">{items.length}</span>, единиц:{' '}
            <span className="font-semibold text-ink">{totalQty}</span>
          </div>
          {client && client.debt > 0 && (
            <div>
              Общий долг клиента на сегодня: <span className="font-semibold text-ink">{formatTenge(client.debt)}</span>
            </div>
          )}
        </div>
        <div className="text-right space-y-0.5 tabular-nums">
          <div className="text-base font-bold">Итого: {formatTenge(order.total_amount)}</div>
          {order.payment_status === 'partial' && (
            <div className="text-xs">Оплачено: {formatTenge(order.paid_amount)}</div>
          )}
          {order.debt_amount > 0 && (
            <div className="text-xs font-semibold">В долг: {formatTenge(order.debt_amount)}</div>
          )}
        </div>
      </div>

      <div className="mt-8 grid grid-cols-3 gap-6 text-xs pt-4 border-t border-line">
        {[
          { who: 'Продавец', sign: 'подпись, ФИО' },
          { who: 'Выдал кладовщик', sign: 'подпись, ФИО' },
          { who: 'Получил клиент', sign: 'подпись, претензий нет' }
        ].map((s) => (
          <div key={s.who}>
            <div className="text-muted mb-6">{s.who}</div>
            <div className="border-b border-faint" />
            <div className="mt-1 text-[10px] text-muted">{s.sign}</div>
          </div>
        ))}
      </div>

      {settings.invoice_note && (
        <div className="mt-6 text-[11px] text-muted border-t border-line pt-2">{settings.invoice_note}</div>
      )}
    </div>
  );
}

export function InvoiceA4Modal({ open, order, items, client, settings, onClose, onNotify }: InvoiceA4ModalProps) {
  useEffect(() => {
    const onAfterPrint = () => document.body.classList.remove('print-mode-invoice');
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      document.body.classList.remove('print-mode-invoice');
    };
  }, []);

  // Esc закрывает предпросмотр, а не экран под ним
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
    // A4 с полями; размер этикетки от печати этикеток не должен остаться
    document.getElementById('label-page-size')?.remove();
    document.body.classList.remove('print-mode-labels');
    document.body.classList.add('print-mode-invoice');
    window.print();
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      onNotify?.('Ссылка скопирована', 'Отправьте её клиенту. По ссылке он откроет накладную и QR для склада');
    } catch {
      onNotify?.('Ссылка для клиента', link);
    }
  };

  const handleWhatsApp = () => {
    const text = `${settings.company_name}: накладная ${order.order_number} на ${formatTenge(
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
        className="fixed inset-0 z-50 flex flex-col bg-black/50 backdrop-blur-[2px]"
        role="dialog"
        aria-modal="true"
        aria-label={`Накладная ${order.order_number}`}
      >
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 bg-white border-b border-line px-4 py-2.5">
          <div className="text-[15px] font-semibold text-ink">Накладная {order.order_number}</div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleCopyLink} className="t-btn-secondary">
              <Link2 className="h-4 w-4 text-muted" />
              <span className="hidden sm:inline">Ссылка</span>
            </button>
            <button type="button" onClick={handleWhatsApp} className="t-btn-secondary">
              <MessageCircle className="h-4 w-4 text-muted" />
              <span className="hidden sm:inline">WhatsApp</span>
            </button>
            <button type="button" onClick={handlePrint} className="t-btn-primary">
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

        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-[210mm] shadow-[0_12px_40px_rgba(0,0,0,0.25)] rounded-[12px]">
            <InvoiceSheet order={order} items={items} client={client} settings={settings} />
          </div>
        </div>
      </div>

      {createPortal(
        <div id="print-invoice-root">
          <InvoiceSheet order={order} items={items} client={client} settings={settings} />
        </div>,
        document.body
      )}
    </>
  );
}
