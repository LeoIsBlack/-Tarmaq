import { useEffect, useMemo, useRef, useState } from 'react';
import { Command, defaultFilter } from 'cmdk';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { ChatBeta } from '../chat/ChatBeta';
import {
  ArrowLeft,
  BarChart3,
  ClipboardCheck,
  ClipboardList,
  FilePlus2,
  FileText,
  Package,
  PackageCheck,
  MessagesSquare,
  Search,
  Tag,
  Truck,
  Users,
  X,
  IdCard
} from 'lucide-react';
import type { Client, Order, Product, Role } from '../../types';
import { formatTenge, productLabel } from '../../lib/api';
import { matchesPhone, matchesProduct, normalizeSearch, searchTokens } from '../../lib/search';
import { useListPart } from '../ui';
import { RollingHintText, useSearchHintParts } from '../QuickSearch';
import { searchFeedback } from '../../lib/feedback';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  products: Product[];
  orders: Order[];
  clients: Client[];
  onNavigate: (role: Role) => void;
  /** Разделы, доступные сотруднику; без списка — все */
  allowed?: Role[];
  onQuickAddProduct?: (product: Product) => void;
  /** Показать товар: цена, остаток и что с ним сделать */
  onOpenProduct: (product: Product) => void;
  onOpenOrder: (order: Order) => void;
  onOpenClient: (client: Client) => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const { open, onOpenChange } = props;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'k' || e.code === 'KeyK')) {
        e.preventDefault();
        onOpenChange(!open);
      } else if (e.key === 'Escape' && open) {
        e.stopImmediatePropagation();
        e.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onOpenChange]);

  return open ? <SearchDialog {...props} /> : null;
}

// Показываем результаты порциями. Стрелки и Enter работают и на строке продолжения.
function MoreResults({ label, rest, onMore }: { label: string; rest: number; onMore: () => void }) {
  if (!rest) return null;
  return (
    <Command.Item value={`more-${label}`} onSelect={onMore}
      className="flex min-h-11 cursor-pointer items-center rounded-xl px-3 text-sm font-medium text-accent-hover data-[selected=true]:bg-accent-soft">
      {label} ({rest.toLocaleString('ru-RU')})
    </Command.Item>
  );
}

function SearchInput({ query, setQuery, showClients }: {
  query: string;
  setQuery: (query: string) => void;
  showClients: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { prefix, text } = useSearchHintParts(showClients, !query);
  return (
    <HStack gap={2} vAlign="center" className="group h-11 min-w-0 flex-1 rounded-xl bg-surface px-3 ring-1 ring-line transition duration-200 focus-within:ring-2 focus-within:ring-accent focus-within:shadow-md">
      <Search className="size-5 shrink-0 text-muted transition-colors group-focus-within:text-accent" aria-hidden />
      <HStack as="span" vAlign="center" className="relative h-full min-w-0 flex-1">
        {!query && (
          <HStack
            as="span"
            vAlign="center"
            gap={1}
            aria-hidden
            className="pointer-events-none absolute inset-0 text-base text-muted"
          >
            {prefix && <span className="shrink-0">{prefix}</span>}
            <RollingHintText text={text} className="flex-1" />
          </HStack>
        )}
        <Command.Input
          ref={input}
          data-quick-search=""
          aria-label={prefix ? `${prefix} ${text}` : text}
          value={query}
          onValueChange={setQuery}
          onFocus={e => {
            if (!e.currentTarget.parentElement?.contains(e.relatedTarget)) searchFeedback('focus');
          }}
          placeholder=""
          enterKeyHint="search"
          className="relative h-full min-w-0 flex-1 bg-transparent text-base text-ink text-ellipsis focus:outline-none"
        />
      </HStack>
      {query && (
        <button
          type="button"
          aria-label="Очистить поиск"
          className="-mr-3 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted hover:text-ink"
          onKeyDown={e => e.stopPropagation()}
          onMouseDown={e => e.preventDefault()}
          onClick={() => {
            setQuery('');
            input.current?.focus({ preventScroll: true });
            searchFeedback('clear');
          }}
        >
          <X className="size-5" aria-hidden />
        </button>
      )}
    </HStack>
  );
}

function SearchDialog({
  onOpenChange, products, orders, clients, onNavigate, allowed, onQuickAddProduct,
  onOpenProduct, onOpenOrder, onOpenClient
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const search = normalizeSearch(query);
  const showClients = !allowed || allowed.includes('office');
  const results = useMemo(() => {
    const tokens = searchTokens(search);
    const matches = (value: string) => {
      const text = normalizeSearch(value);
      return tokens.every(token => text.includes(token));
    };
    return {
      products: search ? products.filter(p => matchesProduct(p, tokens)) : products,
      orders: search ? orders.filter(o => matches(`накладная заказ ${o.order_number} ${o.client_name} ${o.qr_token}`)) : orders,
      clients: !showClients ? [] : search
        ? clients.filter(c => matches(`клиент ${c.name} ${c.city} ${c.phone}`) || matchesPhone(c.phone, search))
        : clients
    };
  }, [products, orders, clients, showClients, search]);
  const goods = useListPart(results.products, search, 30, 20);
  const invoices = useListPart(results.orders, search, 20, 8);
  const buyers = useListPart(results.clients, search, 30, 16);

  const runAndClose = (fn: () => void) => {
    searchFeedback('select');
    fn();
    onOpenChange(false);
  };

  const groupHeadingCls = 'search-group';
  const itemCls =
    'flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 py-2.5 cursor-pointer text-ink data-[selected=true]:bg-accent-soft data-[selected=true]:text-accent-hover';

  return (
    <section
      className="search-backdrop ios-backdrop fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-3"
      onClick={() => onOpenChange(false)}
      role="presentation"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Быстрый поиск и команды"
        className="search-panel w-full max-w-xl rounded-3xl bg-surface overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <Command label="Быстрый поиск и команды Tarmaq" shouldFilter={false} className="flex min-h-0 flex-col w-full">
          <HStack gap={2} vAlign="center" className="h-16 shrink-0 border-b border-line px-3">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              onKeyDown={e => e.stopPropagation()}
              aria-label="Закрыть поиск"
              className="-ml-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted hover:bg-fill sm:order-last sm:ml-0"
            >
              <ArrowLeft aria-hidden className="size-5 sm:hidden" />
              <kbd className="kbd-chip-light hidden sm:inline-flex">Esc</kbd>
            </button>
            <SearchInput query={query} setQuery={setQuery} showClients={showClients} />
          </HStack>

          <Command.List className="search-results min-h-0 overflow-y-auto overscroll-contain p-2 text-sm">
            <Command.Empty className="py-10 px-4">
              <VStack gap={1}>
                <Text justify="center" weight="semibold">Ничего не найдено</Text>
                <Text justify="center" size="sm" color="secondary">Проверьте название, штрихкод или номер накладной</Text>
              </VStack>
            </Command.Empty>

            <Command.Group heading="Разделы" className={groupHeadingCls}>
              {[
                { role: 'invoice' as Role, label: 'Новая продажа', hint: 'F2', icon: FilePlus2 },
                { role: 'products' as Role, label: 'Товары', hint: 'Alt+2', icon: Package },
                { role: 'office' as Role, label: 'Заказы и долги', hint: 'Alt+3', icon: ClipboardList },
                { role: 'warehouse' as Role, label: 'Выдача со склада', hint: 'Alt+4', icon: PackageCheck },
                { role: 'receiving' as Role, label: 'Приёмка и поставщики', hint: 'Alt+5', icon: Truck },
                { role: 'labels' as Role, label: 'Печать этикеток', hint: 'Alt+6', icon: Tag },
                { role: 'stocktake' as Role, label: 'Ревизия', hint: 'Alt+9', icon: ClipboardCheck },
                { role: 'chats' as Role, label: 'Чаты и партнёры', hint: 'Alt+C', icon: MessagesSquare },
                { role: 'owner' as Role, label: 'Отчёты', hint: 'Alt+7', icon: BarChart3 },
                { role: 'cabinet' as Role, label: 'Кабинет: сотрудники и настройки', hint: 'Alt+8', icon: IdCard }
              ]
                .filter((nav) => (!allowed || allowed.includes(nav.role)) &&
                  (!search || defaultFilter(`раздел ${nav.label} ${nav.hint}`, search) > 0))
                .map((nav) => {
                const Icon = nav.icon;
                return (
                  <Command.Item
                    key={nav.role}
                    value={`раздел ${nav.label} ${nav.hint}`}
                    onSelect={() => runAndClose(() => onNavigate(nav.role))}
                    className={itemCls}
                  >
                    <HStack vAlign="center" gap={2} className="min-w-0">
                      <Icon className="h-4 w-4 shrink-0" />
                      <Text color="inherit" weight="medium" maxLines={1}>{nav.label}</Text>
                      {nav.role === 'chats' && <ChatBeta />}
                    </HStack>
                    <kbd className="kbd-chip-light hidden sm:inline-flex shrink-0">{nav.hint}</kbd>
                  </Command.Item>
                );
              })}
            </Command.Group>

            <Command.Group heading="Накладные" className={`mt-1 ${groupHeadingCls}`}>
              {invoices.shown.map((o) => {
                const cancelled = o.status === 'cancelled';
                return (
                  <Command.Item
                    key={o.id}
                    value={`order-${o.id}`}
                    onSelect={() => runAndClose(() => onOpenOrder(o))}
                    className={itemCls}
                  >
                    <HStack vAlign="center" gap={2} className="min-w-0 flex-1">
                      <FileText className="h-4 w-4 shrink-0 text-muted" />
                      <Text weight="semibold" hasTabularNumbers color={cancelled ? 'secondary' : 'inherit'} className="shrink-0 whitespace-nowrap">
                        {o.order_number}
                      </Text>
                      {cancelled && <Text size="sm" color="secondary" className="shrink-0">Отменён</Text>}
                      <Text color="secondary" size="sm" maxLines={1} className="min-w-0">{o.client_name}</Text>
                    </HStack>
                    <Text color={cancelled ? 'secondary' : 'inherit'} weight="semibold" hasTabularNumbers maxLines={1} className="shrink-0 max-w-32 sm:max-w-48">
                      {formatTenge(o.total_amount)}
                    </Text>
                  </Command.Item>
                );
              })}
              <MoreResults label="Ещё накладные" rest={invoices.rest} onMore={invoices.more} />
            </Command.Group>

            <Command.Group
              heading={onQuickAddProduct ? 'Товары (выберите, чтобы добавить в продажу)' : 'Товары'}
              className={`mt-1 ${groupHeadingCls}`}
            >
              {goods.shown.map((p) => (
                <Command.Item
                  key={p.id}
                  value={`product-${p.id}`}
                  onSelect={() =>
                    runAndClose(() => {
                      if (onQuickAddProduct) onQuickAddProduct(p);
                      else onOpenProduct(p);
                    })
                  }
                  className={itemCls}
                >
                  <HStack vAlign="center" gap={2} className="min-w-0">
                    <Package className="h-4 w-4 shrink-0 text-muted" />
                    <Text color="inherit" weight="medium" maxLines={1} className="min-w-0">{productLabel(p)}</Text>
                    {p.shelf && <Text color="inherit" size="sm" className="t-shelf shrink-0">{p.shelf}</Text>}
                  </HStack>
                  <Text color="inherit" weight="semibold" hasTabularNumbers className="shrink-0">
                    {formatTenge(p.wholesale_price)}
                  </Text>
                </Command.Item>
              ))}
              <MoreResults label="Ещё товары" rest={goods.rest} onMore={goods.more} />
            </Command.Group>

            {showClients && (
            <Command.Group heading="Клиенты" className={`mt-1 ${groupHeadingCls}`}>
              {buyers.shown.map((c) => (
                <Command.Item
                  key={c.id}
                  value={`client-${c.id}`}
                  onSelect={() => runAndClose(() => onOpenClient(c))}
                  className={itemCls}
                >
                  <HStack vAlign="center" gap={2} className="min-w-0">
                    <Users className="h-4 w-4 shrink-0 text-muted" />
                    <Text weight="medium" color="inherit" maxLines={1}>{c.name}</Text>
                  </HStack>
                  <Text weight="semibold" hasTabularNumbers
                    className={`shrink-0 ${c.debt > 0 ? 'text-danger' : 'text-success'}`}
                  >
                    {c.debt > 0 ? `Долг ${formatTenge(c.debt)}` : 'Без долга'}
                  </Text>
                </Command.Item>
              ))}
              <MoreResults label="Ещё клиенты" rest={buyers.rest} onMore={buyers.more} />
            </Command.Group>
            )}
          </Command.List>
        </Command>
      </section>
    </section>
  );
}
