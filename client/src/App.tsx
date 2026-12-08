import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  FilePlus2,
  GraduationCap,
  Info,
  Package,
  PackageCheck,
  RefreshCw,
  Tag,
  WifiOff,
  X
} from 'lucide-react';
import type {
  BootstrapPayload,
  Client,
  ClientPrice,
  NetworkUrl,
  Order,
  Product,
  Role,
  Settings,
  ToastMessage
} from './types';
import { apiFetch, formatTenge, setLanOrigin, subscribeEvents } from './lib/api';
import {
  flushOfflineQueueIdb,
  getOfflineQueueCountIdb,
  hydrateCatalogFromIdb,
  saveCatalogToIdb
} from './lib/db';
import { DigitalPassView } from './components/DigitalPassView';
import { TarmaqLogo, TarmaqMark } from './components/TarmaqLogo';
import { ConfirmHost } from './components/ConfirmDialog';
import { SellerView } from './views/SellerView';
import { ProductsView } from './views/ProductsView';
import { OfficeView } from './views/OfficeView';
import { WarehouseView } from './views/WarehouseView';
import { OwnerView } from './views/OwnerView';
import { LabelPrintPanel } from './components/LabelPrintPanel';
import { TOURS, Tour } from './components/Tour';

const TOUR_SEEN_KEY = (role: string) => `tarmaq.tourSeen.${role}`;

const DEFAULT_SETTINGS: Settings = {
  company_name: 'ТОО «Tarmaq ОптБаза»',
  bin: '240540012345',
  city: 'г. Алматы',
  address: 'пр. Рыскулова 103, оптовый склад №4',
  phone: '+7 (707) 555-01-42',
  invoice_note: 'Претензии по количеству и качеству принимаются при получении товара на складе.'
};

export function App() {
  const passToken = useMemo(() => {
    const match = window.location.pathname.match(/^\/pass\/(.+)$/);
    return match ? decodeURIComponent(match[1]) : null;
  }, []);

  if (passToken) {
    return <DigitalPassView token={passToken} />;
  }

  return <MainApp />;
}

function MainApp() {
  const [role, setRole] = useState<Role>('invoice');
  const [online, setOnline] = useState<boolean>(navigator.onLine);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [tourOpen, setTourOpen] = useState(false);
  // Накладные, оформленные на этом устройстве (по offline_id): о них продавец уже знает, второе уведомление не нужно
  const ownOrderIds = useRef(new Set<string>());

  const closeTour = useCallback(() => {
    setTourOpen(false);
    try {
      localStorage.setItem(TOUR_SEEN_KEY(role), '1');
    } catch {
      /* приватный режим — не страшно */
    }
  }, [role]);

  // Первый заход в раздел — обучение показывается само, дальше только по кнопке
  useEffect(() => {
    setTourOpen(false);
    if (loading || !TOURS[role]) return;
    let seen = false;
    try {
      seen = localStorage.getItem(TOUR_SEEN_KEY(role)) === '1';
    } catch {
      seen = true;
    }
    if (seen) return;
    const t = setTimeout(() => setTourOpen(true), 700);
    return () => clearTimeout(t);
  }, [role, loading]);

  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [products, setProducts] = useState<Product[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [clientPrices, setClientPrices] = useState<ClientPrice[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [networkUrls, setNetworkUrls] = useState<NetworkUrl[]>([]);
  const [offlineCount, setOfflineCount] = useState<number>(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback(
    (type: ToastMessage['type'], title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, title, detail }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3800);
    },
    []
  );

  const loadBootstrap = useCallback(async () => {
    try {
      const [boot, ordRes] = await Promise.all([
        apiFetch<BootstrapPayload>('/api/bootstrap'),
        apiFetch<{ orders: Order[] }>('/api/orders')
      ]);
      setSettings(boot.settings);
      setProducts(boot.products);
      setClients(boot.clients);
      setClientPrices(boot.clientPrices);
      setNetworkUrls(boot.networkUrls);
      setLanOrigin(boot.networkUrls[0]?.url);
      setOrders(ordRes.orders);
      await saveCatalogToIdb({
        settings: boot.settings,
        products: boot.products,
        clients: boot.clients,
        clientPrices: boot.clientPrices
      });
    } catch {
      // Offline: hydrated from IndexedDB
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshOrders = useCallback(async () => {
    try {
      const ordRes = await apiFetch<{ orders: Order[] }>('/api/orders');
      setOrders(ordRes.orders);
    } catch {
      // ignore offline
    }
  }, []);

  const syncOfflineOrders = useCallback(async () => {
    const count = await getOfflineQueueCountIdb();
    if (count === 0) {
      setOfflineCount(0);
      return;
    }
    const res = await flushOfflineQueueIdb();
    setOfflineCount(res.remaining);
    if (res.synced > 0) {
      notify('success', `Отправлено офлайн-накладных: ${res.synced}`);
      await loadBootstrap();
    }
  }, [loadBootstrap, notify]);

  useEffect(() => {
    let active = true;
    hydrateCatalogFromIdb().then((cached) => {
      if (!active) return;
      if (cached) {
        if (cached.settings) setSettings(cached.settings);
        setProducts(cached.products);
        setClients(cached.clients);
        setClientPrices(cached.clientPrices);
        setOfflineCount(cached.offlineCount);
        setLoading(false);
      }
    });

    loadBootstrap().then(() => {
      if (navigator.onLine) {
        syncOfflineOrders();
      }
    });

    return () => {
      active = false;
    };
  }, [loadBootstrap, syncOfflineOrders]);

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      syncOfflineOrders();
      loadBootstrap();
    };
    const handleOffline = () => {
      setOnline(false);
      setSseConnected(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [loadBootstrap, syncOfflineOrders]);

  // На складе каждый скан — событие. Перечитываем данные не чаще раза в 400 мс, а не на каждый скан.
  const reloadTimer = useRef<number | null>(null);
  const scheduleReload = useCallback(() => {
    if (reloadTimer.current) window.clearTimeout(reloadTimer.current);
    reloadTimer.current = window.setTimeout(() => {
      reloadTimer.current = null;
      loadBootstrap();
    }, 400);
  }, [loadBootstrap]);

  const roleRef = useRef(role);
  roleRef.current = role;

  useEffect(() => {
    const unsubscribe = subscribeEvents(
      (eventType, data) => {
        if (eventType === 'order_created') {
          const num = String(data.orderNumber || '');
          if (num && !ownOrderIds.current.has(String(data.offlineId || ''))) {
            const payLabel: Record<string, string> = { paid: 'оплачена', debt: 'в долг', partial: 'частично оплачена', unpaid: 'ждёт оплаты' };
            const pay = payLabel[String(data.paymentStatus || '')];
            notify(
              'info',
              `Новая накладная ${num}`,
              `${String(data.clientName || '')} · ${formatTenge(Number(data.totalAmount || 0))}${pay ? ` · ${pay}` : ''}`
            );
          }
          scheduleReload();
        } else if (eventType === 'order_issued') {
          const num = String(data.orderNumber || '');
          if (num && roleRef.current !== 'warehouse') {
            notify('success', `Накладная ${num} выдана со склада`);
          }
          scheduleReload();
        } else if (
          eventType === 'order_updated' ||
          eventType === 'products_updated' ||
          eventType === 'client_updated' ||
          eventType === 'settings_updated'
        ) {
          scheduleReload();
        }
      },
      (connected) => setSseConnected(connected)
    );
    return unsubscribe;
  }, [scheduleReload, notify]);

  // Global cross-module shortcuts: F2 from any module opens New Invoice; Alt+1..6 switches modules
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.key === 'F2' && role !== 'invoice') {
        e.preventDefault();
        setRole('invoice');
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const map: Record<string, Role> = {
          '1': 'invoice',
          '2': 'products',
          '3': 'office',
          '4': 'warehouse',
          '5': 'labels',
          '6': 'owner'
        };
        if (map[e.key]) {
          e.preventDefault();
          setRole(map[e.key]);
        }
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [role]);

  const newOrdersCount = useMemo(
    () => orders.filter((o) => o.status === 'new').length,
    [orders]
  );
  const readyOrdersCount = useMemo(
    () => orders.filter((o) => o.status === 'ready').length,
    [orders]
  );

  const navItems: {
    key: Role;
    label: string;
    shortLabel: string;
    icon: typeof FilePlus2;
    badge?: number;
    hotkey: string;
  }[] = [
    {
      key: 'invoice',
      label: 'Новая продажа',
      shortLabel: 'Продажа',
      icon: FilePlus2,
      hotkey: 'F2'
    },
    {
      key: 'products',
      label: 'Товары',
      shortLabel: 'Товары',
      icon: Package,
      hotkey: 'Alt+2'
    },
    {
      key: 'office',
      label: 'Заказы и долги',
      shortLabel: 'Заказы',
      icon: ClipboardList,
      badge: newOrdersCount || undefined,
      hotkey: 'Alt+3'
    },
    {
      key: 'warehouse',
      label: 'Выдача со склада',
      shortLabel: 'Склад',
      icon: PackageCheck,
      badge: readyOrdersCount || undefined,
      hotkey: 'Alt+4'
    },
    {
      key: 'labels',
      label: 'Печать этикеток',
      shortLabel: 'Этикетки',
      icon: Tag,
      hotkey: 'Alt+5'
    },
    {
      key: 'owner',
      label: 'Отчёты и настройки',
      shortLabel: 'Отчёты',
      icon: BarChart3,
      hotkey: 'Alt+6'
    }
  ];

  const activeNav = navItems.find((n) => n.key === role) || navItems[0];

  const statusText = !online ? 'Нет сети' : sseConnected ? 'На связи' : 'Подключение…';
  const statusDot = !online ? 'bg-danger' : sseConnected ? 'bg-success' : 'bg-warning';

  return (
    <div id="app-shell" className="min-h-screen flex flex-col lg:flex-row bg-fill">
      <ConfirmHost />
      {tourOpen && TOURS[role] && <Tour key={role} steps={TOURS[role]} onClose={closeTour} />}
      {/* Ночное боковое меню: каркас приложения в цвете бренда, рабочая область — светлая */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-navy text-white justify-between">
        <div className="p-4 space-y-6">
          <div className="px-2 pt-2">
            <TarmaqLogo variant="dark" />
            <div className="mt-2.5 text-[13px] text-white/55 truncate">{settings.company_name}</div>
          </div>

          <nav className="space-y-0.5" aria-label="Разделы">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = role === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  title={`${item.label} (${item.hotkey})`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setRole(item.key)}
                  className={`w-full h-10 rounded-[10px] px-3 flex items-center justify-between gap-3 text-[15px] cursor-pointer transition-colors ${
                    active ? 'bg-white/[0.12] text-white font-semibold' : 'text-white/75 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-white' : 'text-white/55'}`} strokeWidth={2} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      key={item.badge}
                      className="badge-pop min-w-5 h-5 px-1.5 rounded-full bg-accent text-white text-[12px] font-semibold tabular-nums flex items-center justify-center"
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 space-y-2">
          <div className="rounded-[10px] bg-white/[0.06] px-3.5 py-3">
            <div className="flex items-center gap-2 text-[14px] font-semibold">
              <span className={`h-2 w-2 rounded-full ${statusDot}`} />
              {statusText}
            </div>
            <div className="text-[12px] text-white/55 mt-0.5">
              {online
                ? `Товаров в каталоге: ${products.length}`
                : 'Накладные сохраняются и отправятся сами'}
            </div>
          </div>
          {offlineCount > 0 && (
            <button type="button" onClick={syncOfflineOrders} className="w-full t-btn-primary">
              <RefreshCw className="h-4 w-4" />
              Отправить сохранённые ({offlineCount})
            </button>
          )}
        </div>
      </aside>

      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen min-w-0">
        {/* Полупрозрачная шапка с крупным заголовком */}
        <header className="glass safe-top sticky top-0 z-20 border-b border-line">
          <div className="h-14 px-4 sm:px-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="lg:hidden">
                <TarmaqMark variant="light" size={30} />
              </span>
              <h1 className="text-[20px] sm:text-[22px] font-bold tracking-tight text-ink truncate">
                {activeNav.label}
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {TOURS[role] && (
                <button
                  type="button"
                  data-tour="help"
                  onClick={() => setTourOpen(true)}
                  title="Короткое обучение по этому экрану"
                  className="inline-flex items-center gap-1.5 h-8 rounded-full bg-accent-soft px-3 text-[13px] font-semibold text-accent hover:bg-accent-soft-2 cursor-pointer transition-colors"
                >
                  <GraduationCap className="h-4 w-4" />
                  <span className="hidden sm:inline">Обучение</span>
                </button>
              )}
              {offlineCount > 0 && (
                <button type="button" onClick={syncOfflineOrders} className="t-badge badge-warning cursor-pointer !py-1.5">
                  <RefreshCw className="h-3.5 w-3.5" />
                  Не отправлено: {offlineCount}
                </button>
              )}
              <span className="lg:hidden inline-flex items-center gap-1.5 rounded-full bg-white/70 px-2.5 py-1 text-[13px] font-medium text-ink">
                <span className={`h-2 w-2 rounded-full ${statusDot}`} />
                <span className="hidden sm:inline">{statusText}</span>
                {!online && <WifiOff className="h-3.5 w-3.5 sm:hidden" />}
              </span>
            </div>
          </div>
        </header>

        <main className="flex-1 px-3 sm:px-6 pt-4 pb-40 lg:pb-8 max-w-[1600px] w-full mx-auto">
          {loading && products.length === 0 ? (
            <div className="t-panel py-20 text-center text-[15px] text-muted">Загрузка…</div>
          ) : (
            <>
              {role === 'invoice' && (
                <SellerView
                  products={products}
                  clients={clients}
                  clientPrices={clientPrices}
                  settings={settings}
                  online={online}
                  onClientsChanged={loadBootstrap}
                  onOrdersChanged={refreshOrders}
                  onOfflineQueued={async () => setOfflineCount(await getOfflineQueueCountIdb())}
                  onOrderSubmitting={(offlineId) => ownOrderIds.current.add(offlineId)}
                  onNotify={notify}
                />
              )}
              {role === 'products' && (
                <ProductsView products={products} onRefreshAll={loadBootstrap} onNotify={notify} />
              )}
              {role === 'office' && (
                <OfficeView
                  orders={orders}
                  clients={clients}
                  products={products}
                  clientPrices={clientPrices}
                  settings={settings}
                  onRefreshAll={loadBootstrap}
                  onNotify={notify}
                />
              )}
              {role === 'warehouse' && (
                <WarehouseView
                  orders={orders}
                  products={products}
                  settings={settings}
                  onRefreshAll={loadBootstrap}
                  onNotify={notify}
                />
              )}
              {role === 'labels' && <LabelPrintPanel products={products} onNotify={notify} />}
              {role === 'owner' && (
                <OwnerView
                  products={products}
                  orders={orders}
                  settings={settings}
                  networkUrls={networkUrls}
                  onRefreshAll={loadBootstrap}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Таб-бар как в iOS */}
      <nav
        aria-label="Разделы"
        className="glass safe-bottom lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-line grid grid-cols-6"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = role === item.key;
          return (
            <button
              key={item.key}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setRole(item.key)}
              className={`relative h-14 flex flex-col items-center justify-center gap-1 text-[11px] font-medium cursor-pointer ${
                active ? 'text-accent' : 'text-muted'
              }`}
            >
              <span className="relative">
                <Icon className="h-6 w-6" strokeWidth={active ? 2.2 : 1.8} />
                {item.badge !== undefined && (
                  <span
                    key={item.badge}
                    className="badge-pop absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[11px] font-semibold tabular-nums flex items-center justify-center"
                  >
                    {item.badge}
                  </span>
                )}
              </span>
              <span className="truncate max-w-full px-0.5">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Уведомления-баннеры, как в iOS */}
      <div
        aria-live="polite"
        className="fixed top-[calc(4rem+env(safe-area-inset-top,0px))] left-1/2 -translate-x-1/2 sm:left-auto sm:right-4 sm:translate-x-0 z-50 space-y-2 w-[min(92vw,380px)] pointer-events-none"
      >
        {toasts.map((t) => {
          const ToastIcon =
            t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertCircle : t.type === 'warning' ? AlertTriangle : Info;
          const iconColor =
            t.type === 'success'
              ? 'text-success'
              : t.type === 'error'
              ? 'text-danger'
              : t.type === 'warning'
              ? 'text-warning'
              : 'text-accent';
          return (
            <div
              key={t.id}
              className={`sheet-in pointer-events-auto glass rounded-[18px] px-4 py-3 flex items-start gap-3 shadow-[0_8px_30px_rgba(0,0,0,0.12)] ${
                t.type === 'error' ? 'ring-1 ring-danger-line' : ''
              }`}
            >
              <ToastIcon className={`h-5 w-5 shrink-0 mt-0.5 ${iconColor}`} />
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold text-ink">{t.title}</div>
                {t.detail && <div className="text-[13px] text-muted mt-0.5 break-words">{t.detail}</div>}
              </div>
              <button
                type="button"
                aria-label="Скрыть"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="h-6 w-6 rounded-full text-muted hover:bg-black/5 flex items-center justify-center cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default App;
