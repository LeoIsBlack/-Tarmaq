import type { Order } from '../types';
import { paymentMeta } from '../lib/api';

/** Цветные значки способов оплаты — единые во всём приложении (продажа, заказы, склад, приёмка, отчёты, чек) */
export type PayIconMode = 'cash' | 'kaspi' | 'card' | 'transfer' | 'debt' | 'partial' | 'later';

export function payIconModeOfMethod(method?: string | null): PayIconMode {
  switch (method) {
    case 'kaspi':
      return 'kaspi';
    case 'card':
      return 'card';
    case 'transfer':
      return 'transfer';
    case 'debt':
      return 'debt';
    case 'partial':
    case 'mixed':
      return 'partial';
    case 'later':
    case 'unpaid':
      return 'later';
    default:
      return 'cash';
  }
}

export function payIconModeOfOrder(order: {
  payment_status: string;
  payment_method: string;
}): PayIconMode {
  if (order.payment_status === 'debt') return 'debt';
  if (order.payment_status === 'partial') return 'partial';
  if (order.payment_status === 'unpaid') return 'later';
  return payIconModeOfMethod(order.payment_method);
}

export function PayIcon({ mode, className = 'h-5 w-5' }: { mode: PayIconMode; className?: string }) {
  const common = { viewBox: '0 0 24 24', className: `shrink-0 ${className}`, 'aria-hidden': true, focusable: false } as const;
  switch (mode) {
    case 'cash':
      // купюра
      return (
        <svg {...common}>
          <rect x="2" y="6" width="20" height="12" rx="2" fill="#1E8E4E" />
          <rect x="4" y="8" width="16" height="8" rx="1.2" fill="none" stroke="#FFFFFF" strokeOpacity="0.35" strokeWidth="1" />
          <circle cx="12" cy="12" r="2.6" fill="#FFFFFF" fillOpacity="0.9" />
        </svg>
      );
    case 'kaspi':
      // Kaspi QR / смартфон
      return (
        <svg {...common}>
          <rect x="5" y="2" width="14" height="20" rx="3" fill="#E13226" />
          <rect x="7.6" y="5.6" width="8.8" height="8.8" rx="1.2" fill="#FFFFFF" />
          <path d="M9 7h2.2v2.2H9zM12.8 7H15v2.2h-2.2zM9 10.8h2.2V13H9zM13 11h1.8v1.8H13z" fill="#E13226" />
          <rect x="9.8" y="17.6" width="4.4" height="1.5" rx="0.75" fill="#FFFFFF" fillOpacity="0.85" />
        </svg>
      );
    case 'card':
      // банковская карта с чипом
      return (
        <svg {...common}>
          <rect x="2" y="5" width="20" height="14" rx="2.4" fill="#2F6BEA" />
          <rect x="2" y="8" width="20" height="2.4" fill="#0F1E36" fillOpacity="0.55" />
          <rect x="4.5" y="12.6" width="4.4" height="3.4" rx="0.8" fill="#F5C542" />
          <rect x="13" y="14.4" width="6" height="1.4" rx="0.7" fill="#FFFFFF" fillOpacity="0.7" />
        </svg>
      );
    case 'transfer':
      // безналичный перевод / счёт в банке
      return (
        <svg {...common}>
          <path d="M12 3L3 8v2h18V8l-9-5z" fill="#0F1E36" />
          <rect x="5" y="11" width="2.6" height="6.5" rx="0.8" fill="#2F6BEA" />
          <rect x="10.7" y="11" width="2.6" height="6.5" rx="0.8" fill="#2F6BEA" />
          <rect x="16.4" y="11" width="2.6" height="6.5" rx="0.8" fill="#2F6BEA" />
          <rect x="3" y="18.5" width="18" height="2.2" rx="1" fill="#0F1E36" />
        </svg>
      );
    case 'debt':
      // долговая книга
      return (
        <svg {...common}>
          <rect x="5" y="3" width="14" height="18" rx="2" fill="#B25000" />
          <rect x="5" y="3" width="3" height="18" rx="1" fill="#7A3700" />
          <path d="M10.5 8h6M10.5 11.5h6M10.5 15h4" stroke="#FFFFFF" strokeOpacity="0.85" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'partial':
      // частичная оплата
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" fill="#E1EAFD" />
          <path d="M12 3a9 9 0 0 1 0 18z" fill="#2F6BEA" />
          <circle cx="12" cy="12" r="9" fill="none" stroke="#2F6BEA" strokeWidth="1.4" />
        </svg>
      );
    case 'later':
      // ждёт оплаты
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" fill="#66666B" />
          <path d="M12 7.2V12l3.2 2" fill="none" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}

/** Готовый бейдж способа оплаты со значком Kaspi / Наличные / Карта / В долг / Частично */
export function OrderPayBadge({
  order,
  showUnpaid = false
}: {
  order: { payment_status: string; payment_method: string; paid_amount: number };
  showUnpaid?: boolean;
}) {
  if (!showUnpaid && order.payment_status === 'unpaid') return null;
  const meta = paymentMeta(order as Order);
  const mode = payIconModeOfOrder(order);
  return (
    <span className={`t-badge ${meta.badgeClass}`}>
      <PayIcon mode={mode} className="h-3.5 w-3.5" />
      <span>{meta.label}</span>
    </span>
  );
}
