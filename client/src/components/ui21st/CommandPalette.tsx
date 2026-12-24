import { useEffect } from 'react';
import { Command } from 'cmdk';
import { ChatBeta } from '../chat/ChatBeta';
import {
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
import { formatTenge } from '../../lib/api';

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

/**
 * 21st.dev (serafimcloud/21st) Command Menu (cmdk) styled in Tarmaq's Apple-clean aesthetic.
 */
export function CommandPalette({
  open,
  onOpenChange,
  products,
  orders,
  clients,
  onNavigate,
  allowed,
  onQuickAddProduct,
  onOpenProduct,
  onOpenOrder,
  onOpenClient
}: CommandPaletteProps) {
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

  if (!open) return null;

  const runAndClose = (fn: () => void) => {
    fn();
    onOpenChange(false);
  };

  const groupHeadingCls =
    '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted';
  const itemCls =
    'flex items-center justify-between gap-3 rounded-[10px] px-3 py-2.5 cursor-pointer text-ink data-[selected=true]:bg-accent-soft data-[selected=true]:text-accent';

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 pt-[8vh] px-3"
      onClick={() => onOpenChange(false)}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Быстрый поиск и команды"
        className="sheet-in w-full max-w-xl rounded-[22px] bg-white border border-line overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
        onClick={(e) => e.stopPropagation()}
      >
        <Command label="Быстрый поиск и команды Tarmaq" className="flex flex-col w-full">
          <div className="flex items-center gap-2.5 border-b border-line px-4 h-13">
            <Search className="h-4 w-4 text-accent shrink-0" />
            <Command.Input
              autoFocus
              placeholder="Товар, штрихкод, накладная, клиент или раздел…"
              className="min-w-0 flex-1 bg-transparent text-[15px] text-ink text-ellipsis placeholder:text-faint focus:outline-none"
            />
            <span className="kbd-chip-light hidden sm:inline-flex">Esc</span>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Закрыть поиск"
              className="h-11 w-11 -mr-2 shrink-0 rounded-full text-muted hover:bg-fill flex items-center justify-center cursor-pointer"
            >
              <span className="h-7 w-7 rounded-full bg-fill flex items-center justify-center">
                <X className="h-3.5 w-3.5" strokeWidth={2.5} />
              </span>
            </button>
          </div>

          <Command.List className="max-h-[390px] overflow-y-auto p-2 text-[14px]">
            <Command.Empty className="py-10 px-4 text-center space-y-1">
              <div className="text-[15px] font-semibold text-ink">По этому запросу ничего не найдено</div>
              <div className="text-[13px] text-muted">Введите название товара, штрихкод, номер накладной или имя клиента</div>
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
                .filter((nav) => !allowed || allowed.includes(nav.role))
                .map((nav) => {
                const Icon = nav.icon;
                return (
                  <Command.Item
                    key={nav.role}
                    value={`раздел ${nav.label} ${nav.hint}`}
                    onSelect={() => runAndClose(() => onNavigate(nav.role))}
                    className={itemCls}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="font-medium truncate">{nav.label}</span>
                      {nav.role === 'chats' && <ChatBeta />}
                    </div>
                    <span className="kbd-chip-light hidden sm:inline-flex shrink-0">{nav.hint}</span>
                  </Command.Item>
                );
              })}
            </Command.Group>

            <Command.Group heading="Накладные" className={`mt-1 ${groupHeadingCls}`}>
              {orders.slice(0, 8).map((o) => {
                const cancelled = o.status === 'cancelled';
                return (
                  <Command.Item
                    key={o.id}
                    value={`накладная заказ ${o.order_number} ${o.client_name} ${o.qr_token}`}
                    onSelect={() => runAndClose(() => onOpenOrder(o))}
                    className={itemCls}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <FileText className="h-4 w-4 shrink-0 text-muted" />
                      <span className={`font-semibold tabular-nums shrink-0 whitespace-nowrap ${cancelled ? 'text-muted' : ''}`}>
                        {o.order_number}
                      </span>
                      {cancelled && <span className="t-badge badge-neutral shrink-0">Отменён</span>}
                      <span className="min-w-0 truncate text-[13px] text-muted">{o.client_name}</span>
                    </div>
                    <span
                      className={`font-semibold tabular-nums text-[13px] shrink-0 whitespace-nowrap max-w-[130px] sm:max-w-[190px] truncate ${
                        cancelled ? 'text-muted' : ''
                      }`}
                      title={formatTenge(o.total_amount)}
                    >
                      {formatTenge(o.total_amount)}
                    </span>
                  </Command.Item>
                );
              })}
            </Command.Group>

            <Command.Group
              heading={onQuickAddProduct ? 'Товары (выберите, чтобы добавить в продажу)' : 'Товары'}
              className={`mt-1 ${groupHeadingCls}`}
            >
              {products.map((p) => (
                <Command.Item
                  key={p.id}
                  value={`товар ${p.name} ${p.sku || ''} ${p.barcode || ''} ${p.shelf || ''}`}
                  onSelect={() =>
                    runAndClose(() => {
                      if (onQuickAddProduct) onQuickAddProduct(p);
                      else onOpenProduct(p);
                    })
                  }
                  className={itemCls}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Package className="h-4 w-4 shrink-0 text-muted" />
                    <span className="font-medium truncate">{p.name}</span>
                    {p.shelf && <span className="t-shelf !h-[18px] !text-[11px]">{p.shelf}</span>}
                  </div>
                  <span className="font-semibold tabular-nums text-[13px] shrink-0">
                    {formatTenge(p.wholesale_price)}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>

            {(!allowed || allowed.includes('office')) && (
            <Command.Group heading="Клиенты" className={`mt-1 ${groupHeadingCls}`}>
              {clients.map((c) => (
                <Command.Item
                  key={c.id}
                  value={`клиент ${c.name} ${c.city} ${c.phone}`}
                  onSelect={() => runAndClose(() => onOpenClient(c))}
                  className={itemCls}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Users className="h-4 w-4 shrink-0 text-muted" />
                    <span className="font-medium truncate">{c.name}</span>
                  </div>
                  <span
                    className={`font-semibold tabular-nums text-[13px] shrink-0 ${
                      c.debt > 0 ? 'text-danger' : 'text-success'
                    }`}
                  >
                    {c.debt > 0 ? `Долг ${formatTenge(c.debt)}` : 'Без долга'}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
            )}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
