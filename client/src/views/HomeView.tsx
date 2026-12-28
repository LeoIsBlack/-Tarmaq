import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { Order, Product, Role, SectionStart } from '../types';
import { HomeCharts, countStock } from '../components/HomeCharts';
import { ChatBeta } from '../components/chat/ChatBeta';
import { ServiceIcon, type ServiceIconName } from '../components/ServiceIcon';
import { useAccess } from '../lib/auth';
import { QuickSearch } from '../components/QuickSearch';

/** Дольше любого движения значка вместе с очередью */
const LIVE_MS = 1700;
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
  const stock = useMemo(() => countStock(products), [products]);
  const [expanded, setExpanded] = useState(false);
  const has = (r: Role) => allowed.includes(r);
  const [returned, setReturned] = useState<ReturnedService>(null);
  useEffect(() => {
    if (!isActive || !leftBy) return;
    const label = leftBy;
    leftBy = undefined;
    setReturned((prev) => ({ label, nonce: (prev?.nonce ?? 0) + 1 }));
  }, [isActive]);

  const sections: (Service | false)[] = [
    has('invoice') && { icon: 'sale', label: 'Продажа', badge: badges.cart, badgeLabel: 'товаров в накладной', onOpen: () => onOpen('invoice') },
    has('office') && { icon: 'orders', label: 'Заказы', badge: badges.orders, badgeLabel: 'новых', onOpen: () => onOpen('office') },
    has('warehouse') && { icon: 'warehouse', label: 'Склад', badge: badges.warehouse, badgeLabel: 'к выдаче', onOpen: () => onOpen('warehouse') },
    has('receiving') && { icon: 'receiving', label: 'Приёмка', badge: badges.receiving, badgeLabel: 'не проведено', onOpen: () => onOpen('receiving') },
    has('labels') && { icon: 'labels', label: 'Этикетки', onOpen: () => onOpen('labels') },
    has('stocktake') && { icon: 'stocktake', label: 'Ревизия', badge: badges.stocktake, badgeLabel: 'не закончено', onOpen: () => onOpen('stocktake') },
    has('chats') && { icon: 'chats', label: 'Чаты', badge: badges.chats, badgeLabel: 'сообщений и заявок', onOpen: () => onOpen('chats') },
    has('owner') && { icon: 'reports', label: 'Отчёты', onOpen: () => onOpen('owner') },
    has('cabinet') && { icon: 'cabinet', label: 'Настройки', onOpen: () => onOpen('cabinet') }
  ];

  const popular: (Service | false)[] = [
    { icon: 'price', label: 'Проверить цену', onOpen: onScan },
    has('office') && { icon: 'debts', label: 'Долги клиентов', onOpen: () => onOpen('office', { view: 'debtors' }) },
    has('receiving') && { icon: 'newReceipt', label: 'Новая приёмка', onOpen: () => onOpen('receiving', { view: 'new-receipt' }) },
    acc.canPrice && { icon: 'products', label: 'Новый товар', onOpen: () => onOpen('products', { view: 'new-product' }) },
    has('receiving') &&
      acc.seesCosts && { icon: 'suppliers', label: 'Поставщики', onOpen: () => onOpen('receiving', { view: 'suppliers' }) },
    has('owner') && { icon: 'today', label: 'Отчёт за день', onOpen: () => onOpen('owner', { period: 'day' }) },
    acc.can('staff') && { icon: 'staff', label: 'Сотрудники', onOpen: () => onOpen('cabinet', { view: 'staff' }) },
    acc.canPrice && { icon: 'excel', label: 'Товары из Excel', onOpen: () => onOpen('products', { view: 'excel' }) }
  ];

  return (
    <VStack gap={4}>
      <QuickSearch active={isActive} showClients={has('office')} onSearch={onSearch} />

      <section className="home-overview" aria-label="Обзор">
        {has('products') && (
          <section aria-label="Каталог товаров" className="home-stock">
            <button type="button" className="stock-total" onClick={() => onOpen('products')}>
              <HStack as="span" vAlign="center" gap={1}>
                <Text weight="semibold" color="inherit" className="text-lg">Товары</Text>
                <ChevronRight className="size-5" aria-hidden />
              </HStack>
              <Text color="inherit" hasTabularNumbers weight="bold" className="stock-figure">
                {stock.total.toLocaleString('ru-RU')}
              </Text>
              <Text size="sm" color="inherit">в каталоге</Text>
            </button>
            <HStack className="stock-links">
              <button type="button" className="stock-link" onClick={() => onOpen('products', { view: 'low' })}>
                <Text color="inherit" weight="medium" size="sm">Мало на складе</Text>
                <Text color="inherit" weight="bold" hasTabularNumbers>{(stock.low + stock.none).toLocaleString('ru-RU')}</Text>
                <ChevronRight aria-hidden className="size-4" />
              </button>
              <button type="button" className="stock-link" onClick={() => onOpen('products', { view: 'zero' })}>
                <Text color="inherit" weight="medium" size="sm">Нет в наличии</Text>
                <Text color="inherit" weight="bold" hasTabularNumbers>{stock.none.toLocaleString('ru-RU')}</Text>
                <ChevronRight aria-hidden className="size-4" />
              </button>
            </HStack>
          </section>
        )}
        {sections.some(Boolean) && (
          <section aria-label="Разделы" className="t-panel p-1.5 sm:p-3 lg:hidden">
            <ServiceGrid items={sections} isSection returned={returned} />
          </section>
        )}
        <section aria-labelledby="home-popular" className="t-panel home-actions">
          <HStack hAlign="between" vAlign="center" className="home-actions-title">
            <h2 id="home-popular" className="section-title">Быстрые действия</h2>
            {popular.filter(Boolean).length > 4 && (
              <button type="button" className="min-h-11 cursor-pointer text-sm font-medium text-accent-hover lg:hidden"
                aria-expanded={expanded} aria-controls="home-shortcuts" onClick={() => setExpanded(!expanded)}>
                {expanded ? 'Свернуть' : 'Все'}
              </button>
            )}
          </HStack>
          <ServiceGrid items={popular} returned={returned} expanded={expanded} />
        </section>
      </section>

      <HomeCharts orders={orders} ordersReady={ordersReady} stock={stock} online={online} allowed={allowed} onOpen={onOpen} />
    </VStack>
  );
}

type ReturnedService = { label: string; nonce: number } | null;

function ServiceGrid({
  items,
  isSection = false,
  expanded,
  returned
}: {
  items: (Service | false)[];
  isSection?: boolean;
  expanded?: boolean;
  returned: ReturnedService;
}) {
  const list = items.filter((s): s is Service => Boolean(s));
  if (!isSection) {
    const shortcuts = (items: Service[]) => (
      <ul className="home-shortcuts">
        {items.map((s) => (
          <li key={s.icon} className="min-w-0">
            <ServiceTile service={s} isSection={false} returned={returned} />
          </li>
        ))}
      </ul>
    );
    return (
      <>
        {shortcuts(list.slice(0, 4))}
        {list.length > 4 && (
          <section id="home-shortcuts" className="more-shortcuts" data-expanded={expanded}>
            {shortcuts(list.slice(4))}
          </section>
        )}
      </>
    );
  }
  // На узком экране сетка разделов не оставляет один значок в последнем ряду.
  const width = [5, 9].includes(list.length)
    ? 'w-1/3 sm:w-1/5'
    : [3, 6].includes(list.length)
    ? 'w-1/3'
    : 'w-1/4';
  return (
    <ul className="flex flex-wrap justify-center">
      {list.map((s) => (
        <li key={s.icon} className={width}>
          <ServiceTile service={s} isSection returned={returned} />
        </li>
      ))}
    </ul>
  );
}

/** Значок оживает, когда на него навели мышь, вернулись из его раздела или там появилось новое */
function ServiceTile({
  service: s,
  isSection,
  returned
}: {
  service: Service;
  isSection: boolean;
  returned: ReturnedService;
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
      className={`service-tile flex h-full w-full cursor-pointer items-center rounded-xl ${
        isSection
          ? 'flex-col gap-1.5 px-1 py-1.5 text-center'
          : 'gap-2 p-2 text-left transition-colors hover:bg-row-hover sm:gap-3'
      }`}
    >
      <HStack
        as="span"
        hAlign="center"
        vAlign="center"
        className={`service-face relative shrink-0 ${isSection ? 'size-12 rounded-2xl bg-accent-soft' : 'size-8'}`}
      >
        <HStack as="span" hAlign="center" vAlign="center" className="size-full overflow-hidden rounded-xl">
          <ServiceIcon name={s.icon} isLive={isLive} className={isSection ? 'size-8' : 'size-7'} />
        </HStack>
        {s.icon === 'chats' && <ChatBeta className="absolute -bottom-1 ring-2 ring-surface" />}
        {badge > 0 && (
          <Text
            key={badge}
            weight="semibold"
            hasTabularNumbers
            className="badge-pop absolute -right-1.5 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-count px-1.5 text-xs text-white ring-2 ring-surface"
          >
            {badge > 99 ? '99+' : badge}
          </Text>
        )}
      </HStack>
      <Text weight="medium" className="service-caption min-w-0 max-w-full text-balance leading-tight text-ink">
        {s.label}
      </Text>
      {!isSection && <ChevronRight className="ml-auto hidden size-4 text-faint lg:block" aria-hidden />}
    </button>
  );
}
