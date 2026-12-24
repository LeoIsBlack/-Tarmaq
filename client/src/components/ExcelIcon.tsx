/** Значок таблицы Excel: зелёный лист с сеткой и плашка с «X» */
export function ExcelIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <rect x="7" y="3" width="14" height="18" rx="2" fill="#21A366" />
      <path d="M7 9h14M7 15h14M14 3v18" stroke="#FFFFFF" strokeOpacity="0.45" strokeWidth="1" />
      <g className="mv-pop">
        <rect x="2.5" y="6.5" width="11" height="11" rx="2" fill="#107C41" />
        <path d="M5.6 9.2l4.8 5.6M10.4 9.2l-4.8 5.6" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
      </g>
    </svg>
  );
}
