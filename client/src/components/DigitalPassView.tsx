import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, PackageCheck, RefreshCw, ShieldAlert } from 'lucide-react';
import { apiFetch, formatDateTime, formatTenge, paymentStatusMeta } from '../lib/api';
import { QrCodeImg } from './QrCodeImg';
import { TarmaqLogo } from './TarmaqLogo';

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

export function DigitalPassView({ token }: { token: string }) {
  const [data, setData] = useState<PassData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadPass = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<PassData>(`/api/public/pass/${encodeURIComponent(token)}`);
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Накладная не найдена');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPass();
    const timer = setInterval(loadPass, 10000);
    return () => clearInterval(timer);
  }, [token]);

  if (loading && !data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F2F2F7] p-4 text-sm text-[#6E6E73]">
        Загружаем электронную накладную Tarmaq…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F2F2F7] p-4">
        <div className="max-w-sm w-full t-panel p-6 text-center space-y-3">
          <ShieldAlert className="h-10 w-10 text-[#D70015] mx-auto" />
          <h1 className="text-lg font-bold text-[#1D1D1F]">Накладная не найдена</h1>
          <p className="text-sm text-[#6E6E73]">{error}</p>
        </div>
      </div>
    );
  }

  const { company, order, items } = data;
  const payMeta = paymentStatusMeta(order.payment_status);

  return (
    <div className="min-h-screen bg-[#F2F2F7]">
      {/* Unified #1D1D1F Header matching MainApp */}
      <header className="h-12 bg-[#1D1D1F] border-b border-[#3A3A3C] px-4 text-white flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <TarmaqLogo variant="dark" />
          <span className="text-xs text-slate-300 truncate hidden sm:inline">
            • {company.name}
          </span>
        </div>
        <button
          type="button"
          onClick={loadPass}
          className="t-btn-dark !h-8 !bg-[#2C2C2E] hover:!bg-[#3A3A3C]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Обновить
        </button>
      </header>

      <div className="mx-auto max-w-md p-3.5 space-y-3">
        {order.status === 'issued' ? (
          <div className="rounded-lg border p-3.5 badge-danger flex items-start gap-2.5">
            <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-sm">ТОВАР УЖЕ ВЫДАН</div>
              <div className="text-xs mt-0.5">
                Выдано: {formatDateTime(order.issued_at)} • {order.issued_by || 'Склад'}
              </div>
            </div>
          </div>
        ) : order.status === 'ready' ? (
          <div className="rounded-lg border p-3.5 badge-success flex items-start gap-2.5">
            <PackageCheck className="h-5 w-5 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-sm">ГОТОВ К ВЫДАЧЕ НА СКЛАДЕ</div>
              <div className="text-xs mt-0.5">Покажите QR-код кладовщику на воротах выдачи</div>
            </div>
          </div>
        ) : order.status === 'cancelled' ? (
          <div className="rounded-lg bg-[#1D1D1F] p-3.5 text-white font-bold text-sm">
            ЗАКАЗ ОТМЕНЁН
          </div>
        ) : (
          <div className="rounded-lg border p-3.5 badge-warning flex items-start gap-2.5">
            <Clock className="h-5 w-5 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-sm">ОЖИДАЕТ ОФОРМЛЕНИЯ В КАССЕ</div>
              <div className="text-xs mt-0.5">Подойдите в кассу для оплаты или оформления в долг</div>
            </div>
          </div>
        )}

        <div className="t-panel p-5 text-center space-y-2.5">
          <div className="text-[11px] uppercase tracking-wider text-[#6E6E73] font-semibold">
            Электронная накладная
          </div>
          <div className="text-2xl font-extrabold text-[#1D1D1F] font-mono">
            {order.order_number}
          </div>
          <div className="text-sm font-semibold text-[#1D1D1F]">{order.client_name}</div>

          <div className="flex justify-center py-2">
            <div className="rounded-md border border-[#E5E5EA] p-2.5 bg-white">
              <QrCodeImg value={order.qr_token} size={200} alt={order.order_number} />
            </div>
          </div>
          <div className="font-mono text-xs text-[#6E6E73]">{order.qr_token}</div>

          <div className="flex items-center justify-center pt-1">
            <span className={`t-badge ${payMeta.badgeClass}`}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              {payMeta.label}
            </span>
          </div>
        </div>

        <div className="t-panel overflow-hidden">
          <div className="h-10 px-3 border-b border-[#E5E5EA] bg-[#F5F5F7] flex items-center justify-between text-xs">
            <span className="font-bold uppercase tracking-wide text-[#1D1D1F]">
              Состав заказа ({items.length})
            </span>
            <span className="font-extrabold text-[#2F6BEA] tabular-nums">
              {formatTenge(order.total_amount)}
            </span>
          </div>
          <table className="t-table">
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="text-xs">
                    <div className="font-semibold text-[#1D1D1F]">{item.product_name}</div>
                    <div className="text-[#6E6E73] tabular-nums">
                      {item.qty} {item.unit} × {formatTenge(item.unit_price)}
                    </div>
                  </td>
                  <td className="text-right font-bold text-[#1D1D1F] tabular-nums whitespace-nowrap">
                    {formatTenge(item.line_total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="text-center text-[11px] text-[#6E6E73] px-4">
          {company.name} • {company.address} • {company.phone}
        </div>
      </div>
    </div>
  );
}
