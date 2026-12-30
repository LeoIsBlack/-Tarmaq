import { updateScrollHeader } from '../lib/scrollHeader';
import { appScroll } from '../lib/keyboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { apiFetch, formatDateTime, formatTenge, showName } from '../lib/api';
import { QrCodeImg } from './QrCodeImg';
import { BootSplash, TopLoadBar } from './StoreSkeleton';
import { TarmaqLogo } from './TarmaqLogo';
import { OrderPayBadge } from './PayIcon';

interface PassData {
  company: {
    name: string;
    bin: string;
    city: string;
    address: string;
    phone: string;
    invoice_note: string;
  };
  order: {
    id: number;
    order_number: string;
    qr_token: string;
    status: string;
    payment_status: string;
    payment_method: string;
    client_name: string;
    seller_name: string;
    total_amount: number;
    paid_amount: number;
    debt_amount: number;
    created_at: string;
    issued_at: string | null;
    issued_by: string;
  };
  items: {
    id: number;
    product_name: string;
    sku: string;
    shelf: string;
    unit: string;
    pack_size: number;
    qty: number;
    unit_price: number;
    line_total: number;
  }[];
}

/** Страница клиента: открывается по QR или ссылке из WhatsApp, обновляется сама */
export function DigitalPassView({ token }: { token: string }) {
  const [data, setData] = useState<PassData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadPass = useCallback(async (silent = false) => {
    setRefreshing(true);
    try {
      const res = await apiFetch<PassData>(`/api/public/pass/${encodeURIComponent(token)}`, { silent });
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Накладная не найдена');
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  useEffect(() => {
    void loadPass(false);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void loadPass(true);
    }, 10000);
    return () => clearInterval(timer);
  }, [loadPass]);

  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = appScroll();
    const update = () => updateScrollHeader(header.current, root.scrollTop);
    update();
    root.addEventListener('scroll', update, { passive: true });
    return () => root.removeEventListener('scroll', update);
  }, [data]);

  if (!data && !error) {
    return <BootSplash />;
  }

  if (!data) {
    return (
      <div className="min-h-full flex items-center justify-center bg-fill p-4">
        <div className="max-w-sm w-full t-panel p-6 text-center space-y-3">
          <h1 className="text-[19px] font-bold text-ink">Не удалось открыть накладную</h1>
          <p className="text-[14px] text-muted">
            {error || 'Проверьте ссылку из WhatsApp или попросите продавца отправить актуальный QR-код.'}
          </p>
          <button type="button" onClick={() => void loadPass(false)} className="t-btn-secondary w-full">
            <RefreshCw className="h-4 w-4" />
            Повторить загрузку
          </button>
        </div>
      </div>
    );
  }

  const { company, order, items } = data;
  const isIssued = order.status === 'issued';
  const isCancelled = order.status === 'cancelled';
  const isReady = order.status === 'ready';

  return (
    <div className="min-h-full bg-fill">
      <TopLoadBar />
      <header ref={header} className="glass sticky top-0 z-10 border-b border-line safe-top">
        <div className="mx-auto max-w-md min-h-13 px-4 py-1 flex items-center justify-between gap-3">
          <div className="pass-scroll-title flex items-center gap-2.5 min-w-0">
            <TarmaqLogo variant="light" compact />
            <span className="text-[14px] font-medium text-ink truncate">{company.name}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadPass(false)}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-muted hover:bg-fill hover:text-ink cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Обновить</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-md p-3.5 space-y-3">
        {isIssued ? (
          <div className="t-panel p-4 flex items-start gap-3">
            <CheckCircle2 className="h-6 w-6 shrink-0 text-success" />
            <div>
              <div className="text-[16px] font-semibold text-ink">Товар получен</div>
              <div className="text-[13px] text-muted mt-0.5 tabular-nums">
                {formatDateTime(order.issued_at)}
              </div>
              {order.issued_by && <div className="text-[13px] text-muted">Кто выдал: {order.issued_by}</div>}
            </div>
          </div>
        ) : isCancelled ? (
          <div className="t-panel p-4 !bg-danger-soft">
            <div className="text-[16px] font-semibold text-danger">Накладная отменена</div>
            <div className="text-[13px] text-ink mt-0.5">По ней товар не выдаётся. С вопросами обратитесь к продавцу.</div>
          </div>
        ) : isReady ? (
          <div className="t-panel p-4 !bg-success-soft">
            <div className="text-[16px] font-semibold text-success">Можно забирать</div>
            <div className="text-[13px] text-ink mt-0.5">Покажите этот QR-код на складе</div>
          </div>
        ) : (
          <div className="t-panel p-4 !bg-warning-soft">
            <div className="text-[16px] font-semibold text-warning">Ждёт оплаты</div>
            <div className="text-[13px] text-ink mt-0.5">Оплатите у продавца, после этого склад выдаст товар</div>
          </div>
        )}

        <section className="t-panel p-5 text-center space-y-1">
          <div className="text-[13px] text-muted">Накладная</div>
          <div className="text-[26px] font-bold tracking-tight text-ink tabular-nums">{order.order_number}</div>
          <div className="text-[15px] text-ink">{order.client_name}</div>

          {!isCancelled && (
            <div className="flex justify-center pt-3 pb-1">
              <div className={`rounded-[14px] border border-line p-3 bg-white ${isIssued ? 'opacity-30' : ''}`}>
                <QrCodeImg value={order.qr_token} size={208} alt={`QR накладной ${order.order_number}`} />
              </div>
            </div>
          )}
          {isIssued && <div className="text-[13px] text-muted">QR-код уже использован</div>}

          {order.payment_status !== 'unpaid' && !isCancelled && (
            <div className="pt-2 text-[14px] tabular-nums flex flex-col items-center gap-1">
              <OrderPayBadge order={order} />
              {order.payment_status === 'partial' && (
                <span className="text-ink text-[13px]">
                  Оплачено {formatTenge(order.paid_amount)}, <span className="text-danger">долг {formatTenge(order.debt_amount)}</span>
                </span>
              )}
            </div>
          )}
        </section>

        <section className="t-panel overflow-hidden">
          <div className="px-4 pt-3.5 pb-2 flex items-baseline justify-between">
            <h2 className="text-[15px] font-semibold text-ink">Товары ({items.length})</h2>
            <span className="text-[17px] font-bold text-ink tabular-nums">{formatTenge(order.total_amount)}</span>
          </div>
          <ul className="divide-y divide-line">
            {items.map((item) => (
              <li key={item.id} className="px-4 py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[14px] text-ink leading-snug">{showName(item.product_name)}</div>
                  <div className="text-[12px] text-muted tabular-nums">
                    {item.qty} {item.unit} × {formatTenge(item.unit_price)}
                  </div>
                </div>
                <div className="text-[14px] font-semibold text-ink tabular-nums whitespace-nowrap">
                  {formatTenge(item.line_total)}
                </div>
              </li>
            ))}
          </ul>
        </section>

        <footer className="text-center text-[12px] text-muted px-4 pb-4">
          {[company.name, company.address, company.phone].filter(Boolean).join(', ')}
        </footer>
      </main>
    </div>
  );
}
