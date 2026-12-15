import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Ellipsis,
  FilePlus2,
  GraduationCap,
  Info,
  KeyRound,
  LogOut,
  Package,
  PackageCheck,
  RefreshCw,
  Search,
  Smartphone,
  Tag,
  Truck,
  WifiOff,
  X
} from 'lucide-react';
import type {
  AndroidAppInfo,
  BootstrapPayload,
  Client,
  ClientPrice,
  NetworkUrl,
  Order,
  Product,
  Receipt,
  Role,
  Settings,
  Supplier,
  ToastMessage
} from './types';
import { apiFetch, formatTenge, hasPhysicalKeyboard, setLanOrigin, subscribeEvents } from './lib/api';
import {
  tarmaqDb,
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
import { ReceivingView } from './views/ReceivingView';
import { OwnerView } from './views/OwnerView';
import { LabelPrintPanel } from './components/LabelPrintPanel';
import { FULL_PROCESS_TOUR, TOURS, Tour } from './components/Tour';
import { CommandPalette } from './components/ui21st/CommandPalette';
import { LoginScreen } from './components/LoginScreen';
import { CredentialsScreen, PasswordModal } from './components/CredentialsForm';
import { formatPhone } from './lib/auth';
import { isNativeApp, openAppSettings } from './lib/native';
import { TarmaqModal } from './components/ui';
import {
  ACCESS_LABELS,
  AUTH_REQUIRED_EVENT,
  AccessContext,
  AuthActionsContext,
  sectionsFor,
  accessInfo,
  clearStaffSession,
  getCachedStaff,
  getStaffToken,
  rememberAccessEnabled,
  saveStaffSession,
  wasAccessEnabled,
  useAccess,
  useAuthActions,
  type AuthActions,
  type StaffMember
} from './lib/auth';

const WELCOME_OFFER_KEY = 'tarmaq.welcomeOfferSeen';

// Нижнее меню телефона: столько колонок, сколько в нём кнопок (не больше пяти, как в iOS)
const MAX_TABS = 5;
const TAB_COLS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
  6: 'grid-cols-6',
  7: 'grid-cols-7'
};
// Подложка выбранной кнопки: ширина одной кнопки и сдвиг на её номер (полные имена классов — их ищет Tailwind)
const PILL_WIDTH: Record<number, string> = { 1: 'w-full', 2: 'w-1/2', 3: 'w-1/3', 4: 'w-1/4', 5: 'w-1/5' };
const PILL_SHIFT = ['translate-x-0', 'translate-x-full', 'translate-x-[200%]', 'translate-x-[300%]', 'translate-x-[400%]'];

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

  return <AuthGate />;
}

/**
 * Вход сотрудников. Пока владелец не задал PIN — приложение открыто, как раньше.
 * Без сети работаем по запомненному входу, чтобы продажа офлайн не вставала.
 */
function AuthGate() {
  const [auth, setAuth] = useState<{ checked: boolean; enabled: boolean; staff: StaffMember | null }>(() => {
    const cached = getStaffToken() ? getCachedStaff() : null;
    return { checked: false, enabled: Boolean(cached) || wasAccessEnabled(), staff: cached };
  });

  const recheck = useCallback(() => {
    apiFetch<{ enabled: boolean; staff: StaffMember | null }>('/api/auth/me')
      .then((r) => {
        rememberAccessEnabled(r.enabled);
        if (!r.staff) clearStaffSession();
        else saveStaffSession(getStaffToken(), r.staff);
        setAuth({ checked: true, enabled: r.enabled, staff: r.enabled ? r.staff : null });
      })
      // Нет сети: работаем по запомненному входу. Если вход по PIN был включён, а сотрудник не выбран —
      // экран входа (он сам покажет «Нет связи»), а не открытое приложение с правами владельца
      .catch(() => setAuth((a) => ({ ...a, checked: true, enabled: a.enabled || wasAccessEnabled() })));
  }, []);

  useEffect(() => {
    recheck();
    const onRequired = () => {
      rememberAccessEnabled(true);
      clearStaffSession();
      setAuth({ checked: true, enabled: true, staff: null });
    };
    window.addEventListener(AUTH_REQUIRED_EVENT, onRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onRequired);
  }, [recheck]);

  const actions = useMemo<AuthActions>(
    () => ({
      login: (token, staff) => {
        // Раз вошли под сотрудником — вход по PIN включён; запоминаем на случай работы без сети
        rememberAccessEnabled(true);
        saveStaffSession(token, staff);
        setAuth({ checked: true, enabled: true, staff });
      },
      logout: () => {
        apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
        clearStaffSession();
        // Следующий сотрудник на этом устройстве не должен получить чужой каталог из памяти
        void tarmaqDb.products.clear().catch(() => undefined);
        setAuth((a) => ({ checked: true, enabled: a.enabled, staff: null }));
      },
      recheck
    }),
    [recheck]
  );

  const access = useMemo(() => accessInfo(auth.enabled, auth.staff), [auth.enabled, auth.staff]);

  if (!auth.checked && !auth.staff) {
    return <div className="min-h-screen bg-fill flex items-center justify-center text-[15px] text-muted">Загрузка…</div>;
  }
  if (auth.enabled && !auth.staff) {
    return <LoginScreen onLoggedIn={actions.login} offlineHint={!auth.checked} />;
  }
  // Вошёл по старому PIN — сначала свой номер и пароль, потом работа
  if (auth.enabled && auth.staff?.needs_password) {
    return <CredentialsScreen staff={auth.staff} onDone={actions.login} onCancel={actions.logout} />;
  }
  return (
    <AuthActionsContext.Provider value={actions}>
      <AccessContext.Provider value={access}>
        {/* Другой сотрудник — другой набор данных и разделов: приложение начинается заново */}
        <MainApp key={auth.staff ? `staff-${auth.staff.id}` : 'open'} />
      </AccessContext.Provider>
    </AuthActionsContext.Provider>
  );
}

function MainApp() {
  const acc = useAccess();
  const authActions = useAuthActions();
  const allowedSections = useMemo(() => sectionsFor(acc.can), [acc]);
  const canOpen = useCallback((r: Role) => allowedSections.includes(r), [allowedSections]);
  const [role, setRoleRaw] = useState<Role>(() => (allowedSections.includes('invoice') ? 'invoice' : allowedSections[0]));
  // Все переходы идут через проверку: склад не откроет отчёты ни из меню, ни по Alt+7, ни из поиска
  const setRole = useCallback(
    (r: Role) => {
      if (allowedSections.includes(r)) setRoleRaw(r);
    },
    [allowedSections]
  );
  const [staffMenuOpen, setStaffMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [online, setOnline] = useState<boolean>(navigator.onLine);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [tourMode, setTourMode] = useState<'none' | 'full' | 'section'>('none');
  const [tourMenuOpen, setTourMenuOpen] = useState(false);
  const [welcomeOfferOpen, setWelcomeOfferOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(WELCOME_OFFER_KEY) !== '1';
    } catch {
      return false;
    }
  });
  const [commandOpen, setCommandOpen] = useState(false);
  const [quickAddSignal, setQuickAddSignal] = useState<{ product: Product; nonce: number } | null>(null);
  const [labelPreselect, setLabelPreselect] = useState<{ items: { productId: number; qty: number }[]; nonce: number } | null>(
    null
  );
  // Накладные, оформленные на этом устройстве (по offline_id): о них продавец уже знает, второе уведомление не нужно
  const ownOrderIds = useRef(new Set<string>());

  const dismissWelcomeOffer = useCallback(() => {
    setWelcomeOfferOpen(false);
    try {
      localStorage.setItem(WELCOME_OFFER_KEY, '1');
    } catch {
      /* ignore */
    }
  }, []);

  const closeTour = useCallback(() => {
    setTourMode('none');
  }, []);

  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [products, setProducts] = useState<Product[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [clientPrices, setClientPrices] = useState<ClientPrice[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [networkUrls, setNetworkUrls] = useState<NetworkUrl[]>([]);
  const [androidApp, setAndroidApp] = useState<AndroidAppInfo | null>(null);
  const [offlineCount, setOfflineCount] = useState<number>(0);
  const [toasts, setToasts] = useState<(ToastMessage & { leaving?: boolean })[]>([]);

  // Уведомление уходит вверх, как баннер iOS, и только потом исчезает из списка
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 240);
  }, []);

  const notify = useCallback(
    (type: ToastMessage['type'], title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, title, detail }]);
      setTimeout(() => dismissToast(id), 3800);
    },
    [dismissToast]
  );

  const loadBootstrap = useCallback(async () => {
    try {
      const [boot, ordRes, recRes, supRes] = await Promise.all([
        apiFetch<BootstrapPayload>('/api/bootstrap'),
        apiFetch<{ orders: Order[] }>('/api/orders'),
        apiFetch<{ receipts: Receipt[] }>('/api/receipts').catch(() => ({ receipts: [] })),
        apiFetch<{ suppliers: Supplier[] }>('/api/suppliers').catch(() => ({ suppliers: [] }))
      ]);
      setSettings(boot.settings);
      setProducts(boot.products);
      setClients(boot.clients);
      setClientPrices(boot.clientPrices);
      setNetworkUrls(boot.networkUrls);
      setAndroidApp(boot.androidApp ?? null);
      setLanOrigin(boot.networkUrls[0]?.url);
      setOrders(ordRes.orders);
      setReceipts(recRes.receipts);
      setSuppliers(supRes.suppliers);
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
          eventType === 'settings_updated' ||
          eventType === 'receipts_updated' ||
          eventType === 'suppliers_updated'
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
          '5': 'receiving',
          '6': 'labels',
          '7': 'owner'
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
  const activeReceiptsCount = useMemo(
    () => receipts.filter((r) => r.status === 'open' || r.status === 'review').length,
    [receipts]
  );

  type NavItem = {
    key: Role;
    label: string;
    shortLabel: string;
    icon: typeof FilePlus2;
    badge?: number;
    hotkey: string;
  };
  const allNavItems: NavItem[] = [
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
      key: 'receiving',
      label: 'Приёмка',
      shortLabel: 'Приёмка',
      icon: Truck,
      badge: activeReceiptsCount || undefined,
      hotkey: 'Alt+5'
    },
    {
      key: 'labels',
      label: 'Печать этикеток',
      shortLabel: 'Этикетки',
      icon: Tag,
      hotkey: 'Alt+6'
    },
    {
      key: 'owner',
      label: 'Отчёты и настройки',
      shortLabel: 'Отчёты',
      icon: BarChart3,
      hotkey: 'Alt+7'
    }
  ];
  const navItems = allNavItems.filter((n) => allowedSections.includes(n.key));

  const activeNav = navItems.find((n) => n.key === role) || navItems[0];

  // Телефон и ТСД: как в iOS, внизу не больше пяти кнопок — иначе подписи мельчают и обрезаются.
  // Разделов больше пяти — первые четыре (порядок как в боковом меню) и «Ещё» с остальными.
  const tabItems = navItems.length > MAX_TABS ? navItems.slice(0, MAX_TABS - 1) : navItems;
  const moreItems = navItems.length > MAX_TABS ? navItems.slice(MAX_TABS - 1) : [];
  const activeInMore = moreItems.some((n) => n.key === role);
  const moreBadge = moreItems.reduce((sum, n) => sum + (n.badge || 0), 0);
  const tabCount = tabItems.length + (moreItems.length > 0 ? 1 : 0);
  const activeTab = activeInMore ? tabItems.length : Math.max(0, tabItems.findIndex((n) => n.key === role));

  const statusText = !online ? 'Нет сети' : sseConnected ? 'На связи' : 'Подключение…';
  const statusVariant: 'error' | 'success' | 'warning' = !online
    ? 'error'
    : sseConnected
    ? 'success'
    : 'warning';

  const handleQuickAddFromPalette = useCallback((product: Product) => {
    setRole('invoice');
    setQuickAddSignal({ product, nonce: Date.now() });
  }, []);

  // В приложении для Android и ТСД значок связи открывает настройки приложения: сервер, сканер
  const inApp = isNativeApp();
  const statusPillClass =
    'lg:hidden inline-flex items-center gap-1.5 rounded-full bg-white/70 px-2.5 py-1 text-[13px] font-medium text-ink';
  const statusPillContent = (
    <>
      <StatusDot variant={statusVariant} label={statusText} isPulsing={online && sseConnected} />
      <span className="hidden sm:inline">{statusText}</span>
      {!online && <WifiOff className="h-3.5 w-3.5 sm:hidden" />}
    </>
  );

  return (
    <div id="app-shell" className="min-h-screen flex flex-col lg:flex-row bg-fill">
      <ConfirmHost />
      {tourMode === 'full' && (
        <Tour
          key="full-process"
          steps={FULL_PROCESS_TOUR.filter((st) => !st.role || allowedSections.includes(st.role))}
          currentRole={role}
          onNavigate={setRole}
          onClose={closeTour}
        />
      )}
      {tourMode === 'section' && TOURS[role] && (
        <Tour key={`sec-${role}`} steps={TOURS[role]} currentRole={role} onClose={closeTour} />
      )}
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
                  title={hasPhysicalKeyboard() ? `${item.label} (${item.hotkey})` : item.label}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setRole(item.key)}
                  className={`w-full h-10 rounded-[10px] px-3 flex items-center justify-between gap-3 text-[15px] font-medium cursor-pointer transition-colors ${
                    active ? 'bg-white/[0.14] text-white' : 'text-white/75 hover:bg-white/[0.06] hover:text-white'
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
              <StatusDot
                variant={statusVariant}
                label={statusText}
                isPulsing={online && sseConnected}
              />
              {statusText}
            </div>
            <div className="text-[12px] text-white/55 mt-0.5">
              {online
                ? `Товаров в каталоге: ${products.length}`
                : 'Накладные сохраняются и отправятся сами'}
            </div>
          </div>
          {inApp && (
            <button
              type="button"
              onClick={openAppSettings}
              className="w-full h-10 rounded-[10px] px-3 flex items-center gap-3 text-[15px] font-medium cursor-pointer transition-colors text-white/75 hover:bg-white/[0.06] hover:text-white"
            >
              <Smartphone className="h-[18px] w-[18px] shrink-0 text-white/55" strokeWidth={2} />
              <span className="truncate">Настройки приложения</span>
            </button>
          )}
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
              <Tooltip
                content={hasPhysicalKeyboard() ? 'Быстрый поиск и команды (Ctrl+K)' : 'Быстрый поиск'}
                hasHoverIndication={false}
              >
                <button
                  type="button"
                  onClick={() => setCommandOpen(true)}
                  aria-label="Быстрый поиск"
                  className="inline-flex items-center gap-1.5 h-8 rounded-full bg-fill hover:bg-fill-2 px-3 text-[13px] font-semibold text-ink cursor-pointer transition-colors"
                >
                  <Search className="h-3.5 w-3.5 text-muted" />
                  <span className="hidden md:inline">Поиск</span>
                  <span className="kbd-chip-light desktop-hotkey">Ctrl+K</span>
                </button>
              </Tooltip>

              <div className="relative">
                <button
                  type="button"
                  data-tour="help"
                  onClick={() => setTourMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 h-8 rounded-full bg-accent-soft px-3 text-[13px] font-semibold text-accent hover:bg-accent-soft-2 cursor-pointer transition-colors"
                >
                  <GraduationCap className="h-4 w-4" />
                  <span className="hidden sm:inline">Обучение</span>
                </button>
                {tourMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setTourMenuOpen(false)} />
                    <div className="select-pop absolute right-0 top-10 z-40 w-72 rounded-[14px] bg-white border border-line shadow-[0_12px_36px_rgba(0,0,0,0.14)] p-1.5 space-y-1">
                      {acc.can('sales') && (
                      <button
                        type="button"
                        onClick={() => {
                          setTourMenuOpen(false);
                          dismissWelcomeOffer();
                          setTourMode('full');
                        }}
                        className="w-full text-left rounded-[10px] px-3 py-2.5 hover:bg-accent-soft/70 cursor-pointer"
                      >
                        <div className="text-[14px] font-semibold text-ink">Весь процесс работы</div>
                        <div className="text-[12px] text-muted">
                          От приёмки товара до продажи, чека с QR и выдачи на складе
                        </div>
                      </button>
                      )}
                      {TOURS[role] && (
                        <button
                          type="button"
                          onClick={() => {
                            setTourMenuOpen(false);
                            setTourMode('section');
                          }}
                          className="w-full text-left rounded-[10px] px-3 py-2 hover:bg-fill cursor-pointer"
                        >
                          <div className="text-[14px] font-medium text-ink">Только этот экран</div>
                          <div className="text-[12px] text-muted">Подсказки по разделу «{activeNav.label}»</div>
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
              {acc.staff && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setStaffMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 h-8 rounded-full bg-fill hover:bg-fill-2 pl-1 pr-2.5 text-[13px] font-semibold text-ink cursor-pointer transition-colors"
                    aria-label={`Сотрудник: ${acc.staff.name}`}
                  >
                    <span className="h-6 w-6 rounded-full bg-accent text-white text-[12px] font-bold flex items-center justify-center">
                      {acc.staff.name.trim().charAt(0).toUpperCase()}
                    </span>
                    <span className="hidden md:inline max-w-[9rem] truncate">{acc.staff.name}</span>
                  </button>
                  {staffMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => setStaffMenuOpen(false)} />
                      <div className="select-pop absolute right-0 top-10 z-40 w-64 rounded-[14px] bg-white border border-line shadow-[0_12px_36px_rgba(0,0,0,0.14)] p-1.5">
                        <div className="px-3 py-2">
                          <div className="text-[14px] font-semibold text-ink truncate">{acc.staff.name}</div>
                          <div className="text-[12px] text-muted">
                            {ACCESS_LABELS[acc.access]}
                            {acc.staff.phone ? ` · ${formatPhone(acc.staff.phone)}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setStaffMenuOpen(false);
                            setPasswordOpen(true);
                          }}
                          className="w-full text-left rounded-[10px] px-3 py-2.5 hover:bg-fill cursor-pointer flex items-center gap-2.5 text-[14px] font-medium text-ink"
                        >
                          <KeyRound className="h-4 w-4 text-muted" />
                          Сменить пароль
                        </button>
                        {inApp && (
                          <button
                            type="button"
                            onClick={() => {
                              setStaffMenuOpen(false);
                              openAppSettings();
                            }}
                            className="w-full text-left rounded-[10px] px-3 py-2.5 hover:bg-fill cursor-pointer flex items-center gap-2.5 text-[14px] font-medium text-ink"
                          >
                            <Smartphone className="h-4 w-4 text-muted" />
                            Настройки приложения
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setStaffMenuOpen(false);
                            authActions.logout();
                          }}
                          className="w-full text-left rounded-[10px] px-3 py-2.5 hover:bg-fill cursor-pointer flex items-center gap-2.5 text-[14px] font-medium text-ink"
                        >
                          <LogOut className="h-4 w-4 text-muted" />
                          Сменить сотрудника
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
              {offlineCount > 0 && (
                <button type="button" onClick={syncOfflineOrders} className="t-badge badge-warning cursor-pointer !py-1.5">
                  <RefreshCw className="h-3.5 w-3.5" />
                  Не отправлено: {offlineCount}
                </button>
              )}
              {inApp ? (
                <button
                  type="button"
                  onClick={openAppSettings}
                  aria-label={`${statusText}. Настройки приложения`}
                  className={`${statusPillClass} cursor-pointer`}
                >
                  {statusPillContent}
                </button>
              ) : (
                <span className={statusPillClass}>{statusPillContent}</span>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 px-3 sm:px-6 pt-4 pb-40 lg:pb-8 max-w-[1600px] w-full mx-auto">
          {welcomeOfferOpen && !loading && acc.can('sales') && (
            <div className="mb-3 rounded-[14px] border border-accent/25 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-full bg-accent-soft text-accent flex items-center justify-center shrink-0">
                  <GraduationCap className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="text-[14px] font-bold text-ink">Показать краткое обучение по всему процессу?</div>
                  <div className="text-[13px] text-muted">
                    За 1 минуту пройдём путь товара: Приёмка → Каталог → Продажа → Касса → Выдача на складе по QR
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 ml-auto">
                <button type="button" onClick={dismissWelcomeOffer} className="t-btn-secondary t-btn-sm">
                  Не сейчас
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dismissWelcomeOffer();
                    setTourMode('full');
                  }}
                  className="t-btn-primary t-btn-sm"
                >
                  Показать процесс
                </button>
              </div>
            </div>
          )}
          {loading && products.length === 0 ? (
            <div className="t-panel py-20 text-center text-[15px] text-muted">Загрузка…</div>
          ) : (
            // Раздел сменился — новый экран мягко проявляется (ключ пересоздаёт обёртку)
            <div key={role} className="ios-section">
              {role === 'invoice' && (
                <SellerView
                  products={products}
                  clients={clients}
                  clientPrices={clientPrices}
                  settings={settings}
                  online={online}
                  quickAddSignal={quickAddSignal}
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
              {role === 'receiving' && (
                <ReceivingView
                  receipts={receipts}
                  suppliers={suppliers}
                  products={products}
                  onRefreshAll={loadBootstrap}
                  onPrintLabels={(items) => {
                    setLabelPreselect({ items, nonce: Date.now() });
                    setRole('labels');
                  }}
                  onNotify={notify}
                />
              )}
              {role === 'labels' && (
                <LabelPrintPanel
                  products={products}
                  settings={settings}
                  preselect={labelPreselect}
                  onNotify={notify}
                />
              )}
              {role === 'owner' && (
                <OwnerView
                  products={products}
                  orders={orders}
                  settings={settings}
                  networkUrls={networkUrls}
                  androidApp={androidApp}
                  onRefreshAll={loadBootstrap}
                  onNotify={notify}
                />
              )}
            </div>
          )}
        </main>
      </div>

      {/* Таб-бар как в iOS: подложка выбранного раздела переезжает с пружинкой */}
      <nav
        aria-label="Разделы"
        className={`glass safe-bottom lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-line grid ${TAB_COLS[tabCount] || 'grid-cols-5'}`}
      >
        <span aria-hidden="true" className={`tabbar-pill ${PILL_WIDTH[tabCount] || 'w-1/5'} ${PILL_SHIFT[activeTab] || 'translate-x-0'}`}>
          <span className="absolute inset-y-0 inset-x-1.5 rounded-[14px] bg-accent-soft" />
        </span>
        {tabItems.map((item) => (
          <TabButton
            key={item.key}
            icon={item.icon}
            label={item.shortLabel}
            badge={item.badge}
            active={role === item.key}
            onClick={() => setRole(item.key)}
          />
        ))}
        {moreItems.length > 0 && (
          <TabButton
            icon={Ellipsis}
            label="Ещё"
            badge={moreBadge || undefined}
            active={activeInMore}
            expanded={moreOpen}
            onClick={() => setMoreOpen(true)}
          />
        )}
      </nav>

      {/* «Ещё»: остальные разделы списком, как в iOS */}
      <TarmaqModal open={moreOpen} title="Ещё" onClose={() => setMoreOpen(false)}>
        <div className="space-y-1">
          {moreItems.map((item) => {
            const Icon = item.icon;
            const active = role === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setMoreOpen(false);
                  setRole(item.key);
                }}
                className="ios-row w-full h-14 rounded-[12px] px-2.5 flex items-center gap-3 text-left cursor-pointer hover:bg-fill"
              >
                <span
                  className={`h-9 w-9 shrink-0 rounded-[10px] flex items-center justify-center ${
                    active ? 'bg-accent text-white' : 'bg-accent-soft text-accent'
                  }`}
                >
                  <Icon className="h-5 w-5" strokeWidth={2} />
                </span>
                <span className="flex-1 min-w-0 truncate text-[16px] font-semibold text-ink">{item.label}</span>
                {item.badge !== undefined && (
                  <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-danger text-white text-[12px] font-semibold tabular-nums flex items-center justify-center">
                    {item.badge}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
              </button>
            );
          })}
        </div>
      </TarmaqModal>

      {/* 21st.dev Global Command Palette (Ctrl+K) */}
      {acc.staff && (
        <PasswordModal
          open={passwordOpen}
          staff={acc.staff}
          onClose={() => setPasswordOpen(false)}
          onDone={(token, staff) => {
            setPasswordOpen(false);
            authActions.login(token, staff);
            notify('success', 'Пароль изменён', 'На других устройствах нужно войти заново');
          }}
        />
      )}

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        products={products}
        orders={orders}
        clients={clients}
        onNavigate={setRole}
        allowed={allowedSections}
        onQuickAddProduct={canOpen('invoice') ? handleQuickAddFromPalette : undefined}
      />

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
              className={`${t.leaving ? 'toast-lift' : 'toast-drop'} pointer-events-auto glass rounded-[18px] px-4 py-3 flex items-start gap-3 shadow-[0_8px_30px_rgba(0,0,0,0.12)] ${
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
                onClick={() => dismissToast(t.id)}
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

/** Кнопка нижнего меню: значок «подпрыгивает», когда раздел выбирают, и чуть проседает под пальцем */
function TabButton({
  icon: Icon,
  label,
  badge,
  active,
  expanded,
  onClick
}: {
  icon: typeof Ellipsis;
  label: string;
  badge?: number;
  active: boolean;
  expanded?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      aria-expanded={expanded}
      onClick={onClick}
      className={`tab-press relative h-14 flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer min-w-0 ${
        active ? 'text-accent' : 'text-muted'
      }`}
    >
      {/* Ключ меняется при выборе — анимация «подпрыгивания» запускается заново */}
      <span key={active ? 'on' : 'off'} className={`relative ${active ? 'tab-pop' : ''}`}>
        <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.2 : 1.8} />
        {badge !== undefined && (
          <span
            key={badge}
            className="badge-pop absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[11px] font-semibold tabular-nums flex items-center justify-center"
          >
            {badge}
          </span>
        )}
      </span>
      <span className="truncate max-w-full px-0.5">{label}</span>
    </button>
  );
}

export default App;
