import { useEffect, useMemo, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import type { Client, Order, OrderItem, Settings } from '../types';
import { formatTenge, passUrl } from '../lib/api';
import { useAccess } from '../lib/auth';
import { copyText } from '../lib/native';
import {
  PAPER_PRESETS,
  applyPaperPreset,
  devicePaper,
  parseReceiptTemplate,
  setDevicePaper,
  type PaperPreset
} from '../lib/receiptTemplate';
import { ReceiptDesigner } from './ReceiptDesigner';
import { ReceiptDocumentSheet, ReceiptPrintRoot, SheetOnScreen, printReceipt, useSheetFit } from './ReceiptDocument';
import { Select } from './Select';
import { FormGroup, FormRow, LinkRow, TarmaqModal } from './ui';

/** Окно печати накладной: лист как на бумаге, выбор бумаги и отправка клиенту */
export function InvoiceA4Modal({
  open,
  order,
  items,
  client,
  settings,
  onClose,
  onNotify
}: {
  open: boolean;
  order: Order;
  items: OrderItem[];
  client: Client | null;
  settings: Settings;
  onClose: () => void;
  onNotify?: (title: string, detail?: string) => void;
}) {
  const acc = useAccess();
  const [designing, setDesigning] = useState(false);
  const [paper, setPaper] = useState(devicePaper);
  const [actualSize, setActualSize] = useState(false);
  useEffect(() => {
    if (!open) return;
    setPaper(devicePaper());
    setActualSize(false);
  }, [open]);

  const saved = useMemo(
    () => parseReceiptTemplate(settings.receipt_template, Boolean(settings.store_logo)),
    [settings.receipt_template, settings.store_logo]
  );
  const template = useMemo(() => (paper && paper !== saved.paper ? applyPaperPreset(saved, paper) : saved), [saved, paper]);
  const { setBox, sheetPx, fit } = useSheetFit(template);

  const choosePaper = (next: PaperPreset) => {
    const own = next === saved.paper ? null : next;
    setDevicePaper(own);
    setPaper(own);
  };

  const print = () => printReceipt(order, template);
  const printRef = useRef(print);
  printRef.current = print;
  // F9 открывает это окно и второй раз печатает; Ctrl+P печатает накладную, а не экран программы
  const listening = open && !designing;
  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F9' && !((e.ctrlKey || e.metaKey) && e.code === 'KeyP')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) printRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening]);

  const link = passUrl(order.qr_token);

  const copyLink = async () => {
    if (await copyText(link)) onNotify?.('Ссылка скопирована', 'По ней клиент откроет чек и QR для склада');
    else onNotify?.('Ссылка для клиента', link);
  };

  const sendToWhatsApp = () => {
    const text = `${settings.company_name}: заказ ${order.order_number} на ${formatTenge(order.total_amount)}. Покажите QR на складе: ${link}`;
    const digits = (client?.phone || '').replace(/\D/g, '');
    const phone = digits.length === 11 && digits.startsWith('8') ? `7${digits.slice(1)}` : digits;
    window.open(`https://wa.me/${phone.length >= 10 ? phone : ''}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <>
      <TarmaqModal
        open={open}
        onClose={onClose}
        title={`Накладная ${order.order_number}`}
        subtitle={`${order.client_name}, ${formatTenge(order.total_amount)}`}
        grouped
        maxWidthClass="max-w-5xl"
        footer={
          <button type="button" onClick={print} className="t-btn-primary">
            <Printer className="h-4 w-4" />
            Напечатать
          </button>
        }
      >
        <div className="max-md:space-y-5 md:grid md:grid-cols-[minmax(0,1fr)_300px] md:gap-5">
          <div className="form-stack min-w-0 self-start md:sticky md:top-0 md:order-2">
            <FormGroup>
              <FormRow label="Бумага">
                <Select<PaperPreset>
                  ariaLabel="Бумага"
                  value={template.paper}
                  onChange={choosePaper}
                  className="w-full"
                  options={PAPER_PRESETS.filter((p) => p.id !== 'custom' || saved.paper === 'custom').map((p) => ({
                    value: p.id,
                    label: p.id === 'custom' ? `Своя, ${saved.widthMm} мм` : p.label
                  }))}
                />
              </FormRow>
              {acc.can('settings') && <LinkRow label="Вид чека и логотип" onClick={() => setDesigning(true)} />}
            </FormGroup>
            <FormGroup title="Отправить клиенту">
              <button type="button" onClick={sendToWhatsApp} className="form-more font-medium text-accent">
                WhatsApp
              </button>
              <button type="button" onClick={() => void copyLink()} className="form-more font-medium text-accent">
                Скопировать ссылку
              </button>
            </FormGroup>
          </div>

          <section className="min-w-0 md:order-1">
            {fit < 0.7 && (
              <div className="flex items-baseline justify-between gap-3 pr-4">
                <h4 className="form-group-title">Так напечатается</h4>
                <button
                  type="button"
                  onClick={() => setActualSize((v) => !v)}
                  className="relative after:absolute after:-inset-3 text-[15px] font-medium text-accent cursor-pointer"
                >
                  {actualSize ? 'Уменьшить' : 'Увеличить'}
                </button>
              </div>
            )}
            <div className="overflow-x-auto rounded-[14px] bg-fill-2 p-3 md:p-5">
              <div ref={setBox}>
                <SheetOnScreen sheetPx={sheetPx} zoom={actualSize ? 1 : fit}>
                  <ReceiptDocumentSheet order={order} items={items} client={client} settings={settings} template={template} />
                </SheetOnScreen>
              </div>
            </div>
          </section>
        </div>
      </TarmaqModal>

      {open && <ReceiptPrintRoot order={order} items={items} client={client} settings={settings} template={template} />}

      {acc.can('settings') && (
        <ReceiptDesigner
          open={open && designing}
          order={order}
          items={items}
          client={client}
          settings={settings}
          onClose={() => {
            setDesigning(false);
            setPaper(devicePaper());
          }}
          onNotify={onNotify}
        />
      )}
    </>
  );
}
