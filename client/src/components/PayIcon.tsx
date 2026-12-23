import type { Order } from '../types';
import { paymentMeta } from '../lib/api';

/** Цветные значки способов оплаты — единые во всём приложении (продажа, заказы, склад, приёмка, отчёты, чек) */
export type PayIconMode = 'cash' | 'kaspi' | 'card' | 'transfer' | 'debt' | 'partial' | 'later';

const KASPI_MARK =
  'M125.188 187.483C115.985 190.416 106.179 192 96.0026 192C93.0057 192 90.0409 191.863 87.1141 191.594C86.9032 191.328 86.7116 191.052 86.5402 190.766C82.5104 184.049 82.4152 168.756 82.3425 151.072L82.3096 146.023C82.1798 128.183 82.0742 112.802 88.401 107.286C90.8521 105.159 94.3366 104.458 99.0639 105.219C116.992 108.059 118.564 119.363 119.955 129.368L119.964 129.432L120.116 130.544L120.944 136.187L120.991 136.5C122.627 147.386 125.939 169.432 125.939 180.989C125.939 183.905 125.692 186.146 125.233 187.374C125.219 187.41 125.203 187.446 125.188 187.483Z M141.322 180.649C146.521 177.86 151.433 174.606 156.003 170.942C155.899 164.844 145.587 141.241 139.713 144.045C135.123 146.294 136.736 171.516 141.322 180.649Z M167.86 159.66C167.388 159.092 166.807 158.299 166.091 157.194C164.34 154.582 149.247 130.71 149.247 103.347C149.247 97.9755 156.779 89.5874 163.441 82.2218L163.533 82.1197C168.484 76.6167 173.151 71.4303 174.878 67.3479C177.094 62.0485 175.548 58.3463 173.093 57.0928C170.878 55.9769 167.551 56.7914 165.216 61.0542C161.383 67.9561 160.152 69.2448 154.563 73.8637C149.06 78.4756 140.317 83.1192 140.317 77.1093C140.317 74.9112 142.549 70.828 144.739 66.8212C145.783 64.9119 146.817 63.0199 147.596 61.3574C150.05 56.1426 147.4 52.3699 142.332 52.3699C132.363 52.3699 125.744 65.4175 125.744 69.9359C125.744 72.1094 126.238 73.3863 126.75 74.7116C127.303 76.1414 127.878 77.6275 127.878 80.3566C127.878 85.6543 116.943 92.5262 106.646 92.5262C96.2788 92.5262 90.4644 90.2749 88.292 83.842L87.6082 81.7458L87.4298 81.2113C85.071 74.1447 83.3359 68.9467 80.3571 63.5205C78.7736 60.648 76.3537 58.6375 74.2329 56.8754C74.1813 56.8325 74.13 56.7899 74.0788 56.7473C71.2486 54.489 69.7859 52.414 69.4795 50.8626C69.1974 49.3288 69.0433 46.4341 73.8728 39.7561C78.6971 33.1168 79.3722 28.103 76.9591 25.515C76.0833 24.5983 74.5963 24.0077 72.6801 24.0077C69.2926 24.0077 64.5929 25.85 59.7444 30.9149C53.8594 37.1109 55.1786 43.0629 56.0395 46.947C56.2812 48.0372 56.4867 48.9644 56.4867 49.6885C56.4867 52.9975 55.1036 54.8698 50.5805 59.3635C46.0298 63.8819 44.4563 67.7569 43.9335 83.3201C43.7327 91.3415 42.3583 95.9569 41.1293 100.052C40.0613 103.64 39.0798 107.012 39.0279 111.885C38.9431 117.287 39.8172 120.767 40.842 124.783C41.8373 128.497 42.9053 132.748 43.5839 139.863C44.7609 151.795 44.2209 161.716 41.794 172.07L41.6746 172.752L41.642 172.887C41.4917 173.509 41.331 174.174 41.155 174.801C16.2776 157.455 0 128.633 0 96.0199C0 42.9939 42.9823 0 96.0026 0C148.884 0 191.775 42.7654 192 95.5992V96.4337C191.897 120.682 182.795 142.814 167.86 159.66Z M58.3502 184.335C61.1104 185.513 63.9369 186.565 66.8228 187.485C67.5038 185.048 67.8297 181.084 67.617 174.78C67.134 160.431 64.7228 141.51 60.97 141.725C56.9212 141.979 55.3858 163.569 57.1566 177.976C57.4629 180.409 57.8635 182.539 58.3502 184.335Z';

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
      // Знак Kaspi с их сайта (kaspi.kz): рисунок и цвет не менять
      return (
        <svg {...common} viewBox="0 0 192 192">
          <circle cx="96" cy="96" r="96" fill="#FFFFFF" />
          <path fill="#F14635" d={KASPI_MARK} />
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
