import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Printer, Share2, X } from 'lucide-react';
import type { Client, Order, OrderItem, Settings } from '../types';
import {
  formatDateTime,
  formatTenge,
  paymentMethodLabel,
  paymentStatusMeta
} from '../lib/api';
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
  const payMeta = paymentStatusMeta(order.payment_status);
  const totalQty = items.reduce((acc, it) => acc + it.qty, 0);

  return (
    <div className="bg-white text-[#1D1D1F] p-6 sm:p-8 border border-[#E5E5EA] rounded-lg print:border-0 print:rounded-none print:p-0">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-[#1D1D1F] pb-4">
        <div className="space-y-1.5 max-w-md">
          <div className="flex items-center gap-3 flex-wrap">
            <TarmaqLogo variant="light" />
            <span className="h-4 w-px bg-[#D1D1D6]" />
            <span className="text-base font-bold tracking-tight text-[#1D1D1F]">
              {settings.company_name}
            </span>
          </div>
          <div className="text-xs text-[#6E6E73]">
            БИН: <span className="font-mono font-semibold text-[#1D1D1F]">{settings.bin}</span> •{' '}
            {settings.city}
          </div>
          <div className="text-xs text-[#6E6E73]">{settings.address}</div>
          <div className="text-xs text-[#6E6E73]">Тел.: {settings.phone}</div>
        </div>

        <div className="flex flex-col items-center border border-[#D1D1D6] rounded-md p-2 bg-white">
          <QrCodeImg value={order.qr_token} size={114} alt={`QR ${order.order_number}`} />
          <div className="mt-1 text-[10px] font-mono font-semibold text-[#1D1D1F]">
            {order.qr_token}
          </div>
          <div className="text-[10px] font-medium text-[#6E6E73]">Предъявить на складе</div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-extrabold uppercase tracking-tight text-[#1D1D1F]">
          Расходная накладная № {order.order_number}
        </h2>
        <div className="text-xs text-[#6E6E73] tabular-nums">
          Дата: <span className="font-semibold text-[#1D1D1F]">{formatDateTime(order.created_at)}</span>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-md border border-[#D1D1D6] bg-[#F5F5F7] p-3 text-xs print:bg-white">
        <div className="space-y-1">
          <div>
            <span className="text-[#6E6E73]">Покупатель: </span>
            <span className="font-bold text-[#1D1D1F]">{order.client_name}</span>
          </div>
          {client?.phone && (
            <div>
              <span className="text-[#6E6E73]">Телефон: </span>
              <span className="font-medium text-[#1D1D1F]">{client.phone}</span>
            </div>
          )}
          {client?.city && (
            <div>
              <span className="text-[#6E6E73]">Город: </span>
              <span className="font-medium text-[#1D1D1F]">{client.city}</span>
            </div>
          )}
        </div>
        <div className="space-y-1">
          <div>
            <span className="text-[#6E6E73]">Менеджер: </span>
            <span className="font-medium text-[#1D1D1F]">{order.seller_name}</span>
          </div>
          <div>
            <span className="text-[#6E6E73]">Статус оплаты: </span>
            <span className="font-bold text-[#1D1D1F]">{payMeta.label}</span>
            {order.payment_method ? ` (${paymentMethodLabel(order.payment_method)})` : ''}
          </div>
          {order.payment_status === 'partial' && (
            <div className="tabular-nums">
              <span className="text-[#6E6E73]">Оплачено: </span>
              <span className="font-semibold text-[#1D1D1F]">{formatTenge(order.paid_amount)}</span>
              {' • '}
              <span className="text-[#6E6E73]">Долг: </span>
              <span className="font-bold text-[#D70015]">{formatTenge(order.debt_amount)}</span>
            </div>
          )}
          {order.payment_status === 'debt' && (
            <div className="tabular-nums">
              <span className="text-[#6E6E73]">К зачислению в долг: </span>
              <span className="font-bold text-[#D70015]">{formatTenge(order.debt_amount)}</span>
            </div>
          )}
        </div>
      </div>

      {order.comment && (
        <div className="mt-2 rounded border border-[#E5E5EA] px-3 py-1.5 text-xs text-[#1D1D1F]">
          <span className="font-semibold">Примечание:</span> {order.comment}
        </div>
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#F5F5F7] text-[#1D1D1F] print:bg-slate-100">
              <th className="border border-[#D1D1D6] px-2 py-1.5 text-center w-8">№</th>
              <th className="border border-[#D1D1D6] px-2 py-1.5 text-left">Наименование товара</th>
              <th className="border border-[#D1D1D6] px-2 py-1.5 text-left w-24">Арт. / Полка</th>
              <th className="border border-[#D1D1D6] px-2 py-1.5 text-center w-14">Ед.</th>
              <th className="border border-[#D1D1D6] px-2 py-1.5 text-right w-20">Кол-во</th>
              <th className="border border-[#D1D1D6] px-2 py-1.5 text-right w-24">Цена</th>
              <th className="border border-[#D1D1D6] px-2 py-1.5 text-right w-28">Сумма</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => {
              const boxes =
                item.pack_size > 1 && item.qty >= item.pack_size
                  ? Math.floor(item.qty / item.pack_size)
                  : 0;
              const rem = boxes > 0 ? item.qty % item.pack_size : 0;
              return (
                <tr key={item.id}>
                  <td className="border border-[#D1D1D6] px-2 py-1.5 text-center tabular-nums">
                    {idx + 1}
                  </td>
                  <td className="border border-[#D1D1D6] px-2 py-1.5 font-medium">
                    {item.product_name}
                    {boxes > 0 && (
                      <div className="text-[10px] text-[#6E6E73]">
                        ({boxes} кор.{rem > 0 ? ` + ${rem} ${item.unit}` : ''})
                      </div>
                    )}
                  </td>
                  <td className="border border-[#D1D1D6] px-2 py-1.5 font-mono text-[11px]">
                    {item.sku || '—'}
                    {item.shelf ? ` • ${item.shelf}` : ''}
                  </td>
                  <td className="border border-[#D1D1D6] px-2 py-1.5 text-center">{item.unit}</td>
                  <td className="border border-[#D1D1D6] px-2 py-1.5 text-right font-semibold tabular-nums">
                    {item.qty}
                  </td>
                  <td className="border border-[#D1D1D6] px-2 py-1.5 text-right tabular-nums">
                    {formatTenge(item.unit_price)}
                  </td>
                  <td className="border border-[#D1D1D6] px-2 py-1.5 text-right font-semibold tabular-nums">
                    {formatTenge(item.line_total)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="text-xs text-[#6E6E73] space-y-1 tabular-nums">
          <div>
            Всего позиций: <span className="font-semibold text-[#1D1D1F]">{items.length}</span>, всего единиц:{' '}
            <span className="font-semibold text-[#1D1D1F]">{totalQty}</span>
          </div>
          {client && client.debt > 0 && (
            <div>
              Текущий общий долг клиента:{' '}
              <span className="font-bold text-[#1D1D1F]">{formatTenge(client.debt)}</span>
            </div>
          )}
        </div>
        <div className="text-right space-y-1 tabular-nums">
          <div className="text-base font-extrabold text-[#1D1D1F]">
            Итого к отпуску: {formatTenge(order.total_amount)}
          </div>
          {order.paid_amount > 0 && (
            <div className="text-xs text-[#6E6E73]">Оплачено: {formatTenge(order.paid_amount)}</div>
          )}
          {order.debt_amount > 0 && (
            <div className="text-xs font-semibold text-[#1D1D1F]">
              В долг по накладной: {formatTenge(order.debt_amount)}
            </div>
          )}
        </div>
      </div>

      <div className="mt-8 grid grid-cols-3 gap-6 text-xs pt-4 border-t border-[#E5E5EA]">
        <div>
          <div className="text-[#6E6E73] mb-6">Отпустил (Касса / Офис)</div>
          <div className="border-b border-[#AEAEB2]" />
          <div className="mt-1 text-[10px] text-[#6E6E73]">подпись / ФИО</div>
        </div>
        <div>
          <div className="text-[#6E6E73] mb-6">Выдал (Кладовщик)</div>
          <div className="border-b border-[#AEAEB2]" />
          <div className="mt-1 text-[10px] text-[#6E6E73]">подпись / ФИО</div>
        </div>
        <div>
          <div className="text-[#6E6E73] mb-6">Товар получил (Клиент)</div>
          <div className="border-b border-[#AEAEB2]" />
          <div className="mt-1 text-[10px] text-[#6E6E73]">подпись / претензий нет</div>
        </div>
      </div>

      {settings.invoice_note && (
        <div className="mt-6 text-[11px] text-[#6E6E73] border-t border-[#E5E5EA] pt-2">
          {settings.invoice_note}
        </div>
      )}
    </div>
  );
}

export function InvoiceA4Modal({
  open,
  order,
  items,
  client,
  settings,
  onClose,
  onNotify
}: InvoiceA4ModalProps) {
  useEffect(() => {
    const onAfterPrint = () => {
      document.body.classList.remove('print-mode-invoice');
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      document.body.classList.remove('print-mode-invoice');
    };
  }, []);

  if (!open) return null;

  const passUrl = `${window.location.origin}/pass/${encodeURIComponent(order.qr_token)}`;

  const handlePrint = () => {
    document.body.classList.remove('print-mode-labels');
    document.body.classList.add('print-mode-invoice');
    window.print();
  };

  const handleCopyPass = async () => {
    try {
      await navigator.clipboard.writeText(passUrl);
      onNotify?.('Ссылка на электронную накладную скопирована', passUrl);
    } catch {
      onNotify?.('Ссылка для клиента', passUrl);
    }
  };

  const handleWhatsApp = () => {
    const text = `Накладная № ${order.order_number} (${settings.company_name}) на сумму ${formatTenge(
      order.total_amount
    )}. Покажите этот QR на складе: ${passUrl}`;
    const phoneDigits = (client?.phone || '').replace(/\D/g, '');
    const waPhone = phoneDigits.length >= 10 ? phoneDigits : '';
    const waUrl = waPhone
      ? `https://wa.me/${waPhone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex flex-col bg-slate-900/65">
        <div className="h-12 shrink-0 flex flex-wrap items-center justify-between gap-2 bg-[#1D1D1F] border-b border-[#3A3A3C] px-4 text-white">
          <div className="flex items-center gap-2.5">
            <TarmaqLogo variant="dark" compact />
            <span className="font-bold text-sm">Накладная A4 • {order.order_number}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyPass}
              className="t-btn-dark !h-8 !bg-[#2C2C2E] hover:!bg-[#3A3A3C]"
            >
              <Copy className="h-3.5 w-3.5" />
              Ссылка QR
            </button>
            <button
              type="button"
              onClick={handleWhatsApp}
              className="t-btn-success !h-8"
            >
              <Share2 className="h-3.5 w-3.5" />
              WhatsApp клиенту
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="t-btn-primary !h-8"
            >
              <Printer className="h-3.5 w-3.5" />
              Печать A4
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 text-slate-300 hover:bg-[#2C2C2E] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 sm:p-6 bg-[#F2F2F7]">
          <div className="mx-auto max-w-[210mm]">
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
