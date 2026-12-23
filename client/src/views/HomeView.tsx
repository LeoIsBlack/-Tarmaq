import { Search } from 'lucide-react';
import type { Role, SectionStart } from '../types';
import { ServiceIcon, type ServiceIconName } from '../components/ServiceIcon';
import { useAccess } from '../lib/auth';
import { hasPhysicalKeyboard } from '../lib/api';

interface Service {
  icon: ServiceIconName;
  label: string;
  onOpen: () => void;
  badge?: number;
  /** Что считает кружок — для чтения вслух */
  badgeLabel?: string;
}

interface HomeViewProps {
  allowed: Role[];
  badges: { cart: number; orders: number; warehouse: number; receiving: number };
  onOpen: (role: Role, start?: SectionStart) => void;
  onScan: () => void;
  onSearch: () => void;
}

/** Главный экран: все разделы и частые дела значками. Видно только то, что открыто сотруднику */
export function HomeView({ allowed, badges, onOpen, onScan, onSearch }: HomeViewProps) {
  const acc = useAccess();
  const has = (r: Role) => allowed.includes(r);

  const sections: (Service | false)[] = [
    has('invoice') && { icon: 'sale', label: 'Продажа', badge: badges.cart, badgeLabel: 'товаров в накладной', onOpen: () => onOpen('invoice') },
    has('office') && { icon: 'orders', label: 'Заказы', badge: badges.orders, badgeLabel: 'новых', onOpen: () => onOpen('office') },
    has('warehouse') && { icon: 'warehouse', label: 'Склад', badge: badges.warehouse, badgeLabel: 'к выдаче', onOpen: () => onOpen('warehouse') },
    has('receiving') && { icon: 'receiving', label: 'Приёмка', badge: badges.receiving, badgeLabel: 'не проведено', onOpen: () => onOpen('receiving') },
    has('products') && { icon: 'products', label: 'Товары', onOpen: () => onOpen('products') },
    has('labels') && { icon: 'labels', label: 'Этикетки', onOpen: () => onOpen('labels') },
    has('owner') && { icon: 'reports', label: 'Отчёты', onOpen: () => onOpen('owner') },
    has('cabinet') && { icon: 'cabinet', label: 'Кабинет', onOpen: () => onOpen('cabinet') }
  ];

  const popular: (Service | false)[] = [
    { icon: 'price', label: 'Проверить цену', onOpen: onScan },
    has('office') && { icon: 'debts', label: 'Долги клиентов', onOpen: () => onOpen('office', { view: 'debtors' }) },
    has('receiving') && { icon: 'newReceipt', label: 'Новая приёмка', onOpen: () => onOpen('receiving', { view: 'new-receipt' }) },
    { icon: 'low', label: 'Мало на складе', onOpen: () => onOpen('products', { view: 'low' }) },
    has('receiving') &&
      acc.seesCosts && { icon: 'suppliers', label: 'Поставщики', onOpen: () => onOpen('receiving', { view: 'suppliers' }) },
    has('owner') && { icon: 'today', label: 'Отчёт за день', onOpen: () => onOpen('owner', { period: 'day' }) },
    acc.can('staff') && { icon: 'staff', label: 'Сотрудники', onOpen: () => onOpen('cabinet', { view: 'staff' }) },
    acc.canPrice && { icon: 'excel', label: 'Товары из Excel', onOpen: () => onOpen('products', { view: 'excel' }) }
  ];

  return (
    <div className="space-y-3 lg:space-y-4">
      <button
        type="button"
        data-tour="home-search"
        onClick={onSearch}
        className="t-search-field flex h-12 w-full cursor-pointer items-center gap-2.5 rounded-[14px] bg-surface px-4 text-left text-[16px] text-muted lg:h-14"
      >
        <Search className="h-5 w-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{has('office') ? 'Товар, накладная или клиент' : 'Товар или накладная'}</span>
        {hasPhysicalKeyboard() && <span className="kbd-chip-light desktop-hotkey">Ctrl+K</span>}
      </button>

      <section aria-label="Разделы" data-tour="home-sections" className="t-panel px-1 py-3 sm:px-3 lg:py-5">
        <ServiceGrid items={sections} large />
      </section>

      <section aria-labelledby="home-popular" data-tour="home-popular" className="t-panel px-1 pt-4 pb-3 sm:px-3 lg:pt-5 lg:pb-5">
        <h2 id="home-popular" className="mb-2 text-center text-[17px] font-semibold text-ink lg:mb-3">
          Популярные сервисы
        </h2>
        <ServiceGrid items={popular} />
      </section>
    </div>
  );
}

/** Неполный ряд стоит по центру: у кладовщика три значка не жмутся к левому краю */
function ServiceGrid({ items, large = false }: { items: (Service | false)[]; large?: boolean }) {
  const list = items.filter((s): s is Service => Boolean(s));
  // Пять и шесть — по три в ряд, иначе внизу повисли бы один-два
  const width = list.length === 5 || list.length === 6 ? 'w-1/3' : 'w-1/4';
  return (
    <ul className="mx-auto flex max-w-[1120px] flex-wrap justify-center gap-y-1 lg:gap-y-2">
      {list.map((s) => (
        <li key={s.label} className={`${width} ${large ? '' : 'lg:w-[12.5%]'}`}>
          <button
            type="button"
            onClick={s.onOpen}
            aria-label={s.badge ? `${s.label}, ${s.badgeLabel}: ${s.badge}` : undefined}
            className="service-tile flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-[14px] px-0.5 py-2 text-center"
          >
            <span
              className={`service-face relative flex items-center justify-center bg-fill ${
                large ? 'h-[60px] w-[60px] rounded-[18px] lg:h-[84px] lg:w-[84px] lg:rounded-[24px]' : 'h-[60px] w-[60px] rounded-[18px]'
              }`}
            >
              <ServiceIcon name={s.icon} className={large ? 'h-9 w-9 lg:h-[52px] lg:w-[52px]' : 'h-9 w-9'} />
              {Boolean(s.badge) && (
                <span
                  key={s.badge}
                  className="badge-pop absolute -right-1.5 -top-1.5 flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-accent px-1.5 text-[12px] font-semibold tabular-nums text-white ring-2 ring-surface"
                >
                  {s.badge! > 99 ? '99+' : s.badge}
                </span>
              )}
            </span>
            <span className={`line-clamp-2 max-w-full text-[13px] font-medium leading-[16px] text-ink ${large ? 'lg:text-[15px] lg:leading-5' : ''}`}>
              {s.label}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
