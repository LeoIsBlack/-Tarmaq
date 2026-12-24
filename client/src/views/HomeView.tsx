import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { Order, Product, Role, SectionStart } from '../types';
import { HomeCharts } from '../components/HomeCharts';
import { ChatBeta } from '../components/chat/ChatBeta';
import { ServiceIcon, type ServiceIconName } from '../components/ServiceIcon';
import { useAccess } from '../lib/auth';
import { hasPhysicalKeyboard } from '../lib/api';
import { nativeAppInfo } from '../lib/native';

/** Дольше любого движения значка вместе с очередью */
const LIVE_MS = 1700;
/** Главную после запуска ещё не показывали. На ТСД обходимся без приветствия: там важнее быстрый старт */
let isFirstShow = !nativeAppInfo()?.tsd;
/** Значок, по которому ушли в раздел. Вернулись — он один раз отзывается, как приложение на экране телефона */
let leftBy: string | undefined;

interface Service {
  icon: ServiceIconName;
  label: string;
  onOpen: () => void;
  badge?: number;
  /** Что считает кружок — для чтения вслух */
  badgeLabel?: string;
}

interface HomeViewProps {
  isActive?: boolean;
  allowed: Role[];
  badges: { cart: number; orders: number; warehouse: number; receiving: number; stocktake: number; chats: number };
  /** Для круглых графиков */
  orders: Order[];
  ordersReady: boolean;
  products: Product[];
  online: boolean;
  onOpen: (role: Role, start?: SectionStart) => void;
  onScan: () => void;
  onSearch: () => void;
}

/** Главный экран: все разделы и частые дела значками. Видно только то, что открыто сотруднику */
export function HomeView({ isActive = true, allowed, badges, orders, ordersReady, products, online, onOpen, onScan, onSearch }: HomeViewProps) {
  const acc = useAccess();
  const has = (r: Role) => allowed.includes(r);
  const wasActiveRef = useRef(isActive);
  const [returned, setReturned] = useState<{ label: string; nonce: number } | null>(null);
  useEffect(() => {
    if (isActive) {
      if (leftBy) {
        const label = leftBy;
        leftBy = undefined;
        setReturned((prev) => ({ label, nonce: (prev?.nonce ?? 0) + 1 }));
      }
      isFirstShow = false;
    }
    wasActiveRef.current = isActive;
  }, [isActive]);

  const sections: (Service | false)[] = [
    has('invoice') && { icon: 'sale', label: 'Продажа', badge: badges.cart, badgeLabel: 'товаров в накладной', onOpen: () => onOpen('invoice') },
    has('office') && { icon: 'orders', label: 'Заказы', badge: badges.orders, badgeLabel: 'новых', onOpen: () => onOpen('office') },
    has('warehouse') && { icon: 'warehouse', label: 'Склад', badge: badges.warehouse, badgeLabel: 'к выдаче', onOpen: () => onOpen('warehouse') },
    has('receiving') && { icon: 'receiving', label: 'Приёмка', badge: badges.receiving, badgeLabel: 'не проведено', onOpen: () => onOpen('receiving') },
    has('products') && { icon: 'products', label: 'Товары', onOpen: () => onOpen('products') },
    has('labels') && { icon: 'labels', label: 'Этикетки', onOpen: () => onOpen('labels') },
    has('stocktake') && { icon: 'stocktake', label: 'Ревизия', badge: badges.stocktake, badgeLabel: 'не закончено', onOpen: () => onOpen('stocktake') },
    has('chats') && { icon: 'chats', label: 'Чаты', badge: badges.chats, badgeLabel: 'сообщений и заявок', onOpen: () => onOpen('chats') },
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
        onClick={onSearch}
        className="t-search-field flex h-12 w-full cursor-pointer items-center gap-2.5 rounded-[14px] bg-surface px-4 text-left text-[16px] text-muted lg:h-14"
      >
        <Search className="h-5 w-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{has('office') ? 'Товар, накладная, клиент' : 'Товар или накладная'}</span>
        {hasPhysicalKeyboard() && <span className="kbd-chip-light desktop-hotkey">Ctrl+K</span>}
      </button>

      <section aria-label="Разделы" className="t-panel px-1 py-3 sm:px-3 lg:py-5">
        <ServiceGrid items={sections} large hasGreeting returned={returned} />
      </section>

      <HomeCharts orders={orders} ordersReady={ordersReady} products={products} online={online} allowed={allowed} onOpen={onOpen} />

      <section aria-labelledby="home-popular" className="t-panel px-1 pt-4 pb-3 sm:px-3 lg:pt-5 lg:pb-5">
        <h2 id="home-popular" className="mb-2 text-center text-[17px] font-semibold text-ink lg:mb-3">
          Популярные сервисы
        </h2>
        <ServiceGrid items={popular} returned={returned} />
      </section>
    </div>
  );
}

/** Неполный ряд стоит по центру: у кладовщика три значка не жмутся к левому краю */
function ServiceGrid({
  items,
  large = false,
  hasGreeting = false,
  returned = null
}: {
  items: (Service | false)[];
  large?: boolean;
  /** Первый показ после запуска: значки оживают волной */
  hasGreeting?: boolean;
  returned?: { label: string; nonce: number } | null;
}) {
  const list = items.filter((s): s is Service => Boolean(s));
  const [isGreeting, setIsGreeting] = useState(hasGreeting && isFirstShow);
  useEffect(() => {
    if (!isGreeting) return;
    const t = window.setTimeout(() => setIsGreeting(false), LIVE_MS);
    return () => window.clearTimeout(t);
  }, [isGreeting]);
  // Пять, шесть и девять — по три в ряд, иначе внизу повисли бы один-два
  const width = list.length === 10 ? 'w-1/4 sm:w-1/5' : list.length === 9 ? 'w-1/3 sm:w-1/5' : list.length === 5 || list.length === 6 ? 'w-1/3' : 'w-1/4';
  return (
    <ul className={`mx-auto flex max-w-[1120px] flex-wrap justify-center gap-y-1 lg:gap-y-2 ${isGreeting ? 'mv-wave' : ''}`}>
      {list.map((s) => (
        <li key={s.label} className={`${width} ${large ? '' : 'lg:w-[12.5%]'}`}>
          <ServiceTile service={s} large={large} isGreeting={isGreeting} returned={returned} />
        </li>
      ))}
    </ul>
  );
}

/** Значок оживает, когда на него навели мышь, вернулись из его раздела или там появилось новое */
function ServiceTile({
  service: s,
  large,
  isGreeting,
  returned
}: {
  service: Service;
  large: boolean;
  isGreeting: boolean;
  returned: { label: string; nonce: number } | null;
}) {
  const [isLive, setIsLive] = useState(false);
  useEffect(() => {
    if (!returned || returned.label !== s.label) return;
    setIsLive(true);
  }, [returned, s.label]);
  useEffect(() => {
    if (!isLive) return;
    const t = window.setTimeout(() => setIsLive(false), LIVE_MS);
    return () => window.clearTimeout(t);
  }, [isLive]);

  const badge = s.badge ?? 0;
  const lastBadge = useRef(badge);
  useEffect(() => {
    if (badge > lastBadge.current) setIsLive(true);
    lastBadge.current = badge;
  }, [badge]);

  return (
    <button
      type="button"
      onClick={() => {
        // «Проверить цену» открывает камеру поверх главной: оттуда не возвращаются
        if (s.icon !== 'price') leftBy = s.label;
        s.onOpen();
      }}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setIsLive(true);
      }}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) setIsLive(true);
      }}
      aria-label={badge ? `${s.label}${s.icon === 'chats' ? ', Бета' : ''}, ${s.badgeLabel}: ${badge}` : undefined}
      className="service-tile flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-[14px] px-0.5 py-2 text-center"
    >
      <span
        className={`service-face relative flex h-[60px] w-[60px] items-center justify-center rounded-[18px] bg-fill ${
          large ? 'lg:h-[84px] lg:w-[84px] lg:rounded-[24px]' : ''
        }`}
      >
        {/* Грузовик въезжает из-за края плитки, поэтому рисунок обрезан по ней, а счётчик — нет */}
        <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-[inherit]">
          <ServiceIcon name={s.icon} isLive={isLive || isGreeting} className={large ? 'h-9 w-9 lg:h-[52px] lg:w-[52px]' : 'h-9 w-9'} />
        </span>
        {s.icon === 'chats' && <ChatBeta className="absolute -bottom-1 ring-2 ring-surface" />}
        {badge > 0 && (
          <span
            key={badge}
            className="badge-pop absolute -right-1.5 -top-1.5 flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-accent px-1.5 text-[12px] font-semibold tabular-nums text-white ring-2 ring-surface"
          >
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </span>
      <span className={`line-clamp-2 max-w-full text-[13px] font-medium leading-[16px] text-ink ${large ? 'lg:text-[15px] lg:leading-5' : ''}`}>
        {s.label}
      </span>
    </button>
  );
}
