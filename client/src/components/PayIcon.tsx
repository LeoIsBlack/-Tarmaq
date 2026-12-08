/** Цветные значки способов оплаты — в одном стиле со значком Excel: плоско, 2–3 цвета, без обводок */
export type PayIconMode = 'cash' | 'kaspi' | 'card' | 'debt' | 'partial' | 'later';

export function PayIcon({ mode, className = 'h-5 w-5' }: { mode: PayIconMode; className?: string }) {
  const common = { viewBox: '0 0 24 24', className, 'aria-hidden': true, focusable: false } as const;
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
      // оплата телефоном по QR
      return (
        <svg {...common}>
          <rect x="6" y="2" width="12" height="20" rx="2.6" fill="#D9362B" />
          <rect x="8.2" y="6" width="7.6" height="7.6" rx="1" fill="#FFFFFF" />
          <path d="M9.4 7.2h2v2h-2zM12.6 7.2h2v2h-2zM9.4 10.4h2v2h-2zM12.9 10.7h1.4v1.4h-1.4z" fill="#D9362B" />
          <rect x="10" y="17.6" width="4" height="1.4" rx="0.7" fill="#FFFFFF" fillOpacity="0.8" />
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
    case 'debt':
      // долговая тетрадь
      return (
        <svg {...common}>
          <rect x="5" y="3" width="14" height="18" rx="2" fill="#B25000" />
          <rect x="5" y="3" width="3" height="18" rx="1" fill="#7A3700" />
          <path d="M10.5 8h6M10.5 11.5h6M10.5 15h4" stroke="#FFFFFF" strokeOpacity="0.85" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'partial':
      // часть суммы: половина круга закрашена
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" fill="#E1EAFD" />
          <path d="M12 3a9 9 0 0 1 0 18z" fill="#2F6BEA" />
          <circle cx="12" cy="12" r="9" fill="none" stroke="#2F6BEA" strokeWidth="1.4" />
        </svg>
      );
    case 'later':
      // оплатит позже
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" fill="#66666B" />
          <path d="M12 7.2V12l3.2 2" fill="none" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}
