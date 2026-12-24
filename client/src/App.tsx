import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ClipboardList,
  Ellipsis,
  FilePlus2,
  GraduationCap,
  House,
  IdCard,
  Info,
  KeyRound,
  LogOut,
  Package,
  PackageCheck,
  RefreshCw,
  ScanBarcode,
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
  SectionStart,
  Settings,
  Supplier,
  ToastMessage
} from './types';
import {
  apiFetch,
  formatTenge,
  goodsCount,
  hasPhysicalKeyboard,
  productLabel,
  setLanOrigin,
  stockHint,
  subscribeEvents
} from './lib/api';
import {
  tarmaqDb,
  flushOfflineQueueIdb,
  getOfflineQueueCountIdb,
  hydrateCatalogFromIdb,
  lookupAllFast,
  saveCatalogToIdb
} from './lib/db';
import { DigitalPassView } from './components/DigitalPassView';
import { AppBootSkeleton, StoreSectionSkeleton, TopLoadBar } from './components/StoreSkeleton';
import { TarmaqLogo, TarmaqMark } from './components/TarmaqLogo';
import { ConfirmHost, chooseDialog } from './components/ConfirmDialog';
import { BarcodeScannerModal } from './components/BarcodeScannerModal';
import { ProductPeek } from './components/ProductPeek';
import { passScan, useBarcodeWedge } from './hooks/useBarcodeWedge';
import { feedbackError, feedbackOk } from './lib/feedback';
import { barcodeError, normalizeBarcode } from './lib/limits';
import { looksLikeOrderCode } from './lib/scan';
import { HomeView } from './views/HomeView';
import { SellerView, type SaleDraft } from './views/SellerView';
import { ProductsView } from './views/ProductsView';
import { OfficeView } from './views/OfficeView';
import { WarehouseView } from './views/WarehouseView';
import { ReceivingView } from './views/ReceivingView';
import { CabinetView } from './views/CabinetView';
import { ReportsPanel } from './components/ReportsPanel';
import { LabelPrintPanel } from './components/LabelPrintPanel';
import { FULL_PROCESS_TOUR, TOURS, Tour, hasHints } from './components/Tour';
import { CommandPalette } from './components/ui21st/CommandPalette';
import { LoginScreen } from './components/LoginScreen';
import { CredentialsScreen, PasswordModal } from './components/CredentialsForm';
import { formatPhone } from './lib/auth';

type Toast = ToastMessage & { leaving?: boolean; action?: { label: string; run: () => void } };
import { isNativeApp, nativeAppInfo, openAppSettings } from './lib/native';
import { setHomeBack, useOpenPage } from './lib/back';
import { captureIosPage, iosBack, iosHomeScroll, useIosNavigation } from './lib/iosNavigation';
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
  5: 'grid-cols-5'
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
    return <AppBootSkeleton label="Подключаемся к магазину…" />;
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
  const canOpen = useCallback((r: Role) => r === 'home' || allowedSections.includes(r), [allowedSections]);
  // Где мы: раздел и что в нём сразу открыть. visit растёт, когда нужно открыть раздел заново на новом месте
  const [place, setPlace] = useState<{ role: Role; start: SectionStart | null; visit: number }>({ role: 'home', start: null, visit: 0 });
  const role = place.role;
  const [quickAddSignal, setQuickAddSignal] = useState<{ product: Product; nonce: number } | null>(null);
  /** Начатая накладная: живёт, пока приложение открыто, даже если из «Продажи» вышли */
  const saleDraft = useRef<SaleDraft | null>(null);
  // Все переходы идут через проверку: склад не откроет отчёты ни из меню, ни по Alt+7, ни из поиска
  const setRole = useCallback(
    (r: Role, start: SectionStart | null = null) => {
      if (!canOpen(r)) return;
      if (r !== 'home') captureIosPage('home');
      setQuickAddSignal(null);
      setPlace((p) => ({ role: r, start, visit: start ? p.visit + 1 : p.visit }));
    },
    [canOpen]
  );
  const [scanOpen, setScanOpen] = useState(false);
  const [peek, setPeek] = useState<Product | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [online, setOnline] = useState<boolean>(navigator.onLine);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  /** Меняем число, чтобы подключиться заново прямо сейчас, а не когда браузер решит сам */
  const [liveKey, setLiveKey] = useState(0);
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
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastsRef = useRef<Toast[]>([]);
  const toastTimers = useRef(new Map<string, number>());
  const putToasts = useCallback((next: Toast[]) => {
    toastsRef.current = next;
    setToasts(next);
  }, []);

  // Уведомление уходит вверх, как баннер iOS, и только потом исчезает из списка
  const dismissToast = useCallback(
    (id: string) => {
      window.clearTimeout(toastTimers.current.get(id));
      toastTimers.current.delete(id);
      putToasts(toastsRef.current.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
      window.setTimeout(() => putToasts(toastsRef.current.filter((t) => t.id !== id || !t.leaving)), 240);
    },
    [putToasts]
  );

  // Новое «готово» встаёт на место прежнего, а не стопкой поверх экрана.
  // Ошибка держится дольше и остаётся видна рядом со следующим сообщением
  const notify = useCallback(
    (type: ToastMessage['type'], title: string, detail?: string, action?: Toast['action']) => {
      const quiet = (t: ToastMessage['type']) => t === 'success' || t === 'info';
      const live = toastsRef.current.filter((t) => !t.leaving);
      const last = live[live.length - 1];
      const id = last && quiet(last.type) && quiet(type) ? last.id : `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const keep = live.filter((t) => t.id !== id && !quiet(t.type) && (t.title !== title || t.detail !== detail)).slice(-1);
      putToasts([...keep, { id, type, title, detail, action }]);
      window.clearTimeout(toastTimers.current.get(id));
      toastTimers.current.set(
        id,
        window.setTimeout(() => dismissToast(id), action ? 6000 : quiet(type) ? 3200 : 5000)
      );
    },
    [dismissToast, putToasts]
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

  const syncing = useRef(false);
  const syncOfflineOrders = useCallback(async () => {
    // О том, что связь вернулась, узнаём сразу с двух сторон — отправляем один раз
    if (syncing.current) return;
    syncing.current = true;
    try {
      const count = await getOfflineQueueCountIdb();
      if (count === 0) {
        setOfflineCount(0);
        return;
      }
      const res = await flushOfflineQueueIdb();
      setOfflineCount(res.remaining);
      if (res.synced > 0) {
        notify('success', res.synced === 1 ? 'Сохранённая накладная отправлена' : `Отправлено сохранённых накладных: ${res.synced}`);
        await loadBootstrap();
      }
    } finally {
      syncing.current = false;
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
      setLiveKey((k) => k + 1);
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

  const [staffKey, setStaffKey] = useState(0);
  const recheckAccess = authActions.recheck;

  const roleRef = useRef(role);
  roleRef.current = role;

  useEffect(() => {
    let lost = false;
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
              [String(data.clientName || ''), formatTenge(Number(data.totalAmount || 0)), pay].filter(Boolean).join(', ')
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
        } else if (eventType === 'staff_online') {
          setStaffKey((k) => k + 1);
        } else if (eventType === 'signed_out') {
          // Доступ сменили или закрыли: сразу спрашиваем сервер, кто мы теперь
          recheckAccess();
        }
      },
      (connected) => {
        setSseConnected(connected);
        if (connected && lost) {
          // Пока связи не было, могли что-то продать и принять: отправляем своё и перечитываем
          void syncOfflineOrders();
          scheduleReload();
        }
        lost = !connected;
      }
    );
    return unsubscribe;
  }, [scheduleReload, syncOfflineOrders, notify, liveKey, recheckAccess]);

  // Телефон или ТСД полежал в кармане с погасшим экраном: сразу показываем свежие остатки
  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 30_000 && navigator.onLine) {
        setLiveKey((k) => k + 1);
        scheduleReload();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [scheduleReload]);

  // Global cross-module shortcuts: F2 from any module opens New Invoice; Alt+1..8 switches modules, Alt+0 — home
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.key === 'F2' && role !== 'invoice') {
        e.preventDefault();
        setRole('invoice');
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const map: Record<string, Role> = {
          '0': 'home',
          '1': 'invoice',
          '2': 'products',
          '3': 'office',
          '4': 'warehouse',
          '5': 'receiving',
          '6': 'labels',
          '7': 'owner',
          '8': 'cabinet'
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
  const homeItem: NavItem = { key: 'home', label: 'Главная', shortLabel: 'Главная', icon: House, hotkey: 'Alt+0' };
  // Накладную начали и вышли: напоминаем, сколько в ней товаров
  const cartLines = role === 'invoice' ? 0 : Object.keys(saleDraft.current?.cart ?? {}).length;
  const allNavItems: NavItem[] = [
    {
      key: 'invoice',
      label: 'Новая продажа',
      shortLabel: 'Продажа',
      icon: FilePlus2,
      badge: cartLines || undefined,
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
      label: 'Отчёты',
      shortLabel: 'Отчёты',
      icon: BarChart3,
      hotkey: 'Alt+7'
    },
    {
      key: 'cabinet',
      label: 'Кабинет',
      shortLabel: 'Кабинет',
      icon: IdCard,
      hotkey: 'Alt+8'
    }
  ];
  const navItems = allNavItems.filter((n) => allowedSections.includes(n.key));

  const activeNav = navItems.find((n) => n.key === role) || homeItem;

  // Телефон и ТСД: «Главная», первые разделы и «Скан» посередине. Остальные разделы — на главном экране.
  // У ТСД сканер свой, на кнопке: место отдаём ещё одному разделу
  const scanTab = !nativeAppInfo()?.tsd;
  const tabItems = [homeItem, ...navItems.slice(0, MAX_TABS - (scanTab ? 2 : 1))];
  const tabCount = tabItems.length + (scanTab ? 1 : 0);
  const scanAt = 2;
  const inTabs = tabItems.some((n) => n.key === role);
  // Раздел открыт с главного экрана — внизу подсвечена «Главная»
  const activeIdx = Math.max(0, tabItems.findIndex((n) => n.key === role));
  const activeTab = scanTab && activeIdx >= scanAt ? activeIdx + 1 : activeIdx;
  const hiddenBadge = navItems.filter((n) => !tabItems.includes(n)).reduce((sum, n) => sum + (n.badge || 0), 0);

  const statusText = !online ? 'Нет сети' : sseConnected ? 'На связи' : 'Подключение…';
  const statusVariant: 'error' | 'success' | 'warning' = !online
    ? 'error'
    : sseConnected
    ? 'success'
    : 'warning';

  // Связь показываем в шапке телефона, только когда с ней беда: «На связи» — обычное состояние, о нём не напоминаем.
  // «Подключение…» на старте длится секунду — не мигаем им, ждём 4 с
  const [connectSlow, setConnectSlow] = useState(false);
  useEffect(() => {
    if (sseConnected || !online) {
      setConnectSlow(false);
      return;
    }
    const t = window.setTimeout(() => setConnectSlow(true), 4000);
    return () => window.clearTimeout(t);
  }, [sseConnected, online]);
  const statusIssue = !online || connectSlow;

  // Шапка: пока страница наверху — её не видно; начали листать — матовая полоса,
  // а на телефоне крупный заголовок, уйдя под неё, появляется в ней коротким
  const headerRef = useRef<HTMLElement>(null);
  const largeTitleRef = useRef<HTMLHeadingElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [titleUnder, setTitleUnder] = useState(false);
  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      setScrolled(window.scrollY > 2);
      const t = largeTitleRef.current;
      const h = headerRef.current;
      setTitleUnder(
        Boolean(t && h && t.offsetParent !== null && t.getBoundingClientRect().bottom <= h.getBoundingClientRect().bottom + 2)
      );
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);
  // При возврате главная должна совпадать с тем, что было видно под сдвигаемой страницей.
  const firstRole = useRef(true);
  useLayoutEffect(() => {
    setAccountMenuOpen(false);
    setTourMenuOpen(false);
    if (firstRole.current) {
      firstRole.current = false;
      return;
    }
    window.scrollTo(0, role === 'home' ? iosHomeScroll() : 0);
  }, [role]);

  // Нажали на раздел, который уже открыт: возврат к списку, а из списка — наверх, как в iOS
  const openPage = useOpenPage();
  useIosNavigation(role, openPage);
  const goSection = (key: typeof role) => {
    if (key !== role) setRole(key);
    else if (openPage) openPage.onBack();
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleQuickAddFromPalette = useCallback(
    (product: Product) => {
      setRole('invoice');
      setQuickAddSignal({ product, nonce: Date.now() });
    },
    [setRole]
  );

  // «Назад» из раздела ведёт на главный экран, а с него — из приложения
  useEffect(() => {
    // «Вернуть» относится к экрану, с которого ушли
    toastsRef.current.filter((t) => t.action && !t.leaving).forEach((t) => dismissToast(t.id));
    setHomeBack(role === 'home' ? null : () => setRole('home'));
    return () => setHomeBack(null);
  }, [role, setRole, dismissToast]);

  /** Код, который открытый раздел сам не разбирает: накладная — открыть, товар — показать цену и остаток */
  const lookUp = (raw: string) => {
    const code = raw.trim();
    if (!code) return;
    setScanOpen(false);
    const matches = looksLikeOrderCode(code) ? [] : lookupAllFast(normalizeBarcode(code));
    if (matches.length === 1) {
      feedbackOk();
      setPeek(matches[0].product);
      return;
    }
    if (matches.length > 1) {
      feedbackOk();
      void chooseDialog<Product>({
        title: 'Какой это товар?',
        message: `Штрихкод ${code} у ${goodsCount(matches.length, 'gen')}`,
        options: matches.map((m) => ({
          value: m.product,
          label: productLabel(m.product),
          hint: stockHint(m.product),
          side: formatTenge(m.product.wholesale_price),
          image: m.product.photo || ''
        }))
      }).then((p) => {
        if (p) setPeek(p);
      });
      return;
    }
    setPeek(null);
    const short = /^\d{1,6}$/.test(code);
    if (looksLikeOrderCode(code) || short) {
      const order = orders.find(
        (o) =>
          (o.qr_token && code.includes(o.qr_token)) ||
          o.order_number.toLowerCase() === code.toLowerCase() ||
          (short && o.order_number.replace(/\D/g, '') === code)
      );
      if (canOpen('warehouse') && (order || !short)) return setRole('warehouse', { code });
      if (order && canOpen('office')) return setRole('office', { orderId: order.id });
      feedbackError();
      notify('error', 'Накладная не найдена', canOpen('warehouse') || canOpen('office') ? short || /^(tm|qo)-/i.test(code) ? `Номер ${code}` : undefined : 'Выдача со склада вам не открыта');
      return;
    }
    feedbackError();
    const clean = normalizeBarcode(code);
    if (barcodeError(clean)) notify('error', 'Это не штрихкод товара', `«${code.slice(0, 60)}»: нужно от 8 до 14 цифр`);
    else if (acc.canPrice) setRole('products', { code: clean });
    else notify('info', 'Такого товара нет в каталоге', `Штрихкод ${clean}. Новый товар заводится через «Приёмку»`);
  };
  useBarcodeWedge(lookUp, role === 'home' && tourMode === 'none');

  // Кнопка «Скан» внизу: код получает открытый раздел (в «Продаже» — накладная), как от ручного сканера
  const onScanned = (code: string) => {
    setScanOpen(false);
    if (!passScan(code.trim())) lookUp(code);
  };
  const scanButton = (
    <button
      key="scan"
      type="button"
      data-tour="scan"
      onClick={() => setScanOpen(true)}
      aria-label="Скан"
      className="tab-press flex h-16 min-w-0 cursor-pointer items-center justify-center"
    >
      <span className="flex h-[52px] w-[52px] items-center justify-center rounded-full bg-accent text-white">
        <ScanBarcode className="h-[26px] w-[26px]" strokeWidth={2} />
      </span>
    </button>
  );

  // В приложении для Android и ТСД значок связи открывает настройки приложения: сервер, сканер
  const inApp = isNativeApp();
  const statusChip = (
    <>
      <StatusDot variant={statusVariant} label={statusText} isPulsing={online && sseConnected} />
      <span className="max-sm:hidden">{!online ? 'Нет сети' : 'Связь…'}</span>
      {!online && <WifiOff className="h-3.5 w-3.5" />}
    </>
  );
  const statusChipClass =
    'inline-flex items-center gap-1.5 min-h-11 rounded-full bg-surface px-3 text-[13px] font-semibold text-ink t-ring';

  const canTourAll = acc.can('sales');
  // Смотрим, есть ли о чём подсказать, только когда открыто меню
  const canTourHere = (tourMenuOpen || accountMenuOpen) && hasHints(role);
  const startTour = (mode: 'full' | 'section') => {
    setTourMenuOpen(false);
    setAccountMenuOpen(false);
    if (mode === 'full') {
      dismissWelcomeOffer();
      // Путь товара идёт по спискам разделов: открытую накладную или приёмку закрываем
      openPage?.onBack();
    }
    setTourMode(mode);
  };
  const menuRow =
    'w-full text-left rounded-[10px] px-3 min-h-11 py-2 hover:bg-fill cursor-pointer flex items-center gap-3 text-[15px] font-medium text-ink';
  const tourRows = (
    <>
      {canTourAll && (
        <button type="button" onClick={() => startTour('full')} className={menuRow}>
          <GraduationCap className="h-[18px] w-[18px] text-accent" />
          <span className="min-w-0">
            <span className="block">Обучение: весь процесс</span>
            <span className="block text-[12px] font-normal text-muted">От приёмки до выдачи по QR, за минуту</span>
          </span>
        </button>
      )}
      {canTourHere && (
        <button type="button" onClick={() => startTour('section')} className={menuRow}>
          <Info className="h-[18px] w-[18px] text-muted" />
          <span className="min-w-0">
            <span className="block">Подсказки по этому экрану</span>
            <span className="block text-[12px] font-normal text-muted truncate">«{activeNav.label}»</span>
          </span>
        </button>
      )}
      {!canTourAll && !canTourHere && (
        <div className="px-3 py-2.5 text-[14px] leading-snug text-muted">Подсказки есть в начале раздела. Нажмите «Назад» и откройте их там.</div>
      )}
    </>
  );
  // Меню профиля: кто вошёл, связь, обучение (на телефоне), пароль, смена сотрудника
  const accountMenu = (withTour: boolean) => (
    <>
      <div className="fixed inset-0 z-30" onClick={() => setAccountMenuOpen(false)} />
      <div className="select-pop absolute right-0 top-[calc(100%+8px)] z-40 w-[min(18rem,calc(100vw-24px))] t-popover p-1.5">
        <div className="px-3 pt-2 pb-2.5">
          <div className="text-[15px] font-semibold text-ink truncate">{acc.staff ? acc.staff.name : settings.company_name}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
            <StatusDot variant={statusVariant} label={statusText} isPulsing={online && sseConnected} />
            <span className="truncate">
              {acc.staff
                ? [ACCESS_LABELS[acc.access], acc.staff.phone && formatPhone(acc.staff.phone)].filter(Boolean).join(', ')
                : online
                ? statusText
                : 'Нет сети: накладные сохранятся и отправятся сами'}
            </span>
          </div>
        </div>
        {canOpen('cabinet') && role !== 'cabinet' && (
          <>
            <div className="border-t border-line my-1" />
            <button type="button" onClick={() => setRole('cabinet')} className={menuRow}>
              <IdCard className="h-[18px] w-[18px] text-accent" />
              <span className="min-w-0">
                <span className="block">Кабинет</span>
                <span className="block text-[12px] font-normal text-muted">Сотрудники и настройки</span>
              </span>
            </button>
          </>
        )}
        {withTour && (canTourAll || canTourHere) && <div className="border-t border-line my-1" />}
        {withTour && tourRows}
        {(acc.staff || inApp) && <div className="border-t border-line my-1" />}
        {acc.staff && (
          <button
            type="button"
            onClick={() => {
              setAccountMenuOpen(false);
              setPasswordOpen(true);
            }}
            className={menuRow}
          >
            <KeyRound className="h-[18px] w-[18px] text-muted" />
            Сменить пароль
          </button>
        )}
        {inApp && (
          <button
            type="button"
            onClick={() => {
              setAccountMenuOpen(false);
              openAppSettings();
            }}
            className={menuRow}
          >
            <Smartphone className="h-[18px] w-[18px] text-muted" />
            Настройки приложения
          </button>
        )}
        {acc.staff && (
          <button
            type="button"
            onClick={() => {
              setAccountMenuOpen(false);
              authActions.logout();
            }}
            className={menuRow}
          >
            <LogOut className="h-[18px] w-[18px] text-muted" />
            Сменить сотрудника
          </button>
        )}
      </div>
    </>
  );
  const staffInitial = acc.staff ? acc.staff.name.trim().charAt(0).toUpperCase() : '';

  return (
    <div id="app-shell" className="min-h-screen bg-fill lg:pl-[88px] xl:pl-64">
      <TopLoadBar active={loading} />
      <ConfirmHost />
      {tourMode === 'full' && (
        <Tour
          key="full-process"
          steps={FULL_PROCESS_TOUR.filter((st) => !st.role || allowedSections.includes(st.role))}
          currentRole={role}
          onNavigate={(r) => setRole(r)}
          onClose={closeTour}
        />
      )}
      {tourMode === 'section' && TOURS[role] && (
        <Tour key={`sec-${role}`} steps={TOURS[role]} currentRole={role} onClose={closeTour} />
      )}

      {/* Боковое меню лежит на бетоне, без своей подложки: на виду только работа.
          1024–1279 px — узкая колонка «значок над подписью», шире — полные названия */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 z-20 w-[88px] xl:w-64 flex-col justify-between">
        <div className="min-h-0 flex flex-col">
          <div className="h-16 flex items-center justify-center xl:justify-start xl:px-5 shrink-0">
            <span className="xl:hidden">
              <TarmaqMark variant="light" size={32} />
            </span>
            <span className="hidden xl:block">
              <TarmaqLogo variant="light" height={28} />
            </span>
          </div>
          <div className="hidden xl:block px-5 -mt-1 mb-4 text-[13px] text-muted truncate">{settings.company_name}</div>

          <nav className="px-2 xl:px-3 space-y-1 overflow-y-auto no-scrollbar" aria-label="Разделы">
            {[homeItem, ...navItems].map((item) => {
              const Icon = item.icon;
              const active = role === item.key;
              const tip = hasPhysicalKeyboard() ? `${item.label} (${item.hotkey})` : item.label;
              return (
                <button
                  key={item.key}
                  type="button"
                  title={tip}
                  aria-label={item.badge ? `${item.label}: ${item.badge}` : item.label}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => goSection(item.key)}
                  className="side-item flex-col xl:flex-row justify-center xl:justify-start gap-1 xl:gap-3 h-[62px] xl:h-11 px-1 xl:pl-3 xl:pr-2.5"
                >
                  <span className="relative">
                    <Icon className="h-[22px] w-[22px] xl:h-5 xl:w-5" strokeWidth={active ? 2.2 : 1.9} />
                    {item.badge !== undefined && (
                      <span
                        key={item.badge}
                        className={`xl:hidden badge-pop absolute -top-2 left-[calc(100%-5px)] min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-semibold tabular-nums flex items-center justify-center ${
                          active ? 'bg-white text-navy' : 'bg-accent text-white'
                        }`}
                      >
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    )}
                  </span>
                  <span className="xl:hidden max-w-full truncate text-[11px] font-semibold leading-none">{item.shortLabel}</span>
                  <span className="hidden xl:block flex-1 min-w-0 truncate text-left text-[15px] font-medium">{item.label}</span>
                  {item.badge !== undefined && (
                    <span
                      key={`x${item.badge}`}
                      className={`hidden xl:flex badge-pop min-w-[22px] h-[22px] px-1.5 rounded-full text-[12px] font-semibold tabular-nums items-center justify-center ${
                        active ? 'bg-white text-navy' : 'bg-accent text-white'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-2 xl:p-3 space-y-1 shrink-0">
          {offlineCount > 0 && (
            <button
              type="button"
              onClick={syncOfflineOrders}
              title={`Отправить сохранённые накладные (${offlineCount})`}
              className="side-item flex-col xl:flex-row justify-center xl:justify-start gap-1 xl:gap-3 h-[62px] xl:h-11 px-1 xl:px-3 !text-warning"
            >
              <RefreshCw className="h-5 w-5" />
              <span className="xl:hidden text-[11px] font-semibold tabular-nums">{offlineCount}</span>
              <span className="hidden xl:block text-[14px] font-semibold">Не отправлено: {offlineCount}</span>
            </button>
          )}
          {inApp && (
            <button
              type="button"
              onClick={openAppSettings}
              title="Настройки приложения"
              className="side-item flex-col xl:flex-row justify-center xl:justify-start gap-1 xl:gap-3 h-[62px] xl:h-11 px-1 xl:px-3"
            >
              <Smartphone className="h-5 w-5" />
              <span className="xl:hidden text-[11px] font-semibold">Прилож.</span>
              <span className="hidden xl:block text-[15px] font-medium">Настройки приложения</span>
            </button>
          )}
          <div
            className="flex items-center justify-center xl:justify-start gap-2 h-11 px-3 text-[13px] text-muted"
            title={online ? `${statusText}. Товаров в каталоге: ${products.length}` : 'Нет сети. Накладные сохраняются и отправятся сами'}
          >
            <StatusDot variant={statusVariant} label={statusText} isPulsing={online && sseConnected} />
            <span className="hidden xl:inline truncate">
              {statusText}
            </span>
          </div>
        </div>
      </aside>

      <div data-ios-page={role} className="flex flex-col min-h-screen min-w-0 bg-fill">
        <header
          ref={headerRef}
          className={`shell-bar safe-top sticky top-0 z-20 ${scrolled ? 'is-scrolled' : ''} ${titleUnder || openPage ? 'has-title' : ''}`}
        >
          {/* Телефон и ТСД: знак, короткий заголовок (когда крупный ушёл под полосу), поиск и меню */}
          <div className="lg:hidden relative h-[52px] px-3 sm:px-6 flex items-center justify-between gap-2">
            {/* Открыта приёмка или накладная: на месте знака — «Назад», всегда под рукой */}
            {openPage ? (
              <button type="button" onClick={() => iosBack(openPage.onBack)} aria-label="Назад" className="bar-btn shrink-0">
                <ChevronLeft className="h-6 w-6 -translate-x-px" />
              </button>
            ) : !inTabs ? (
              <button type="button" onClick={() => iosBack(() => setRole('home'))} aria-label="На главный экран" className="bar-btn shrink-0">
                <ChevronLeft className="h-6 w-6 -translate-x-px" />
              </button>
            ) : role === 'home' ? (
              <TarmaqLogo variant="light" height={28} />
            ) : (
              <TarmaqMark variant="light" size={28} />
            )}
            <span
              {...(openPage ? { role: 'heading', 'aria-level': 1 } : { 'aria-hidden': true })}
              className={`shell-bar-title pointer-events-none font-semibold text-ink ${
                openPage && openPage.title.length > 20 ? 'line-clamp-2 text-center text-[14px] leading-[17px]' : 'truncate text-[17px]'
              } min-w-0 flex-1 text-center`}
            >
              {openPage ? openPage.title : role === 'home' ? '' : activeNav.shortLabel}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {offlineCount > 0 ? (
                <button
                  type="button"
                  onClick={syncOfflineOrders}
                  aria-label={`Не отправлено накладных: ${offlineCount}. Отправить`}
                  className={`${statusChipClass} !text-warning cursor-pointer`}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span className="tabular-nums">{offlineCount}</span>
                </button>
              ) : (
                statusIssue &&
                (inApp ? (
                  <button
                    type="button"
                    onClick={openAppSettings}
                    aria-label={`${statusText}. Настройки приложения`}
                    className={`${statusChipClass} cursor-pointer`}
                  >
                    {statusChip}
                  </button>
                ) : (
                  <span className={statusChipClass} role="status">
                    {statusChip}
                  </span>
                ))
              )}
              {role !== 'home' && (
                <button
                  type="button"
                  onClick={() => setCommandOpen(true)}
                  aria-label="Поиск"
                  className="bar-btn px-3 text-[14px] font-semibold"
                >
                  <Search className="h-4 w-4" />
                  <span className="max-sm:hidden">Поиск</span>
                </button>
              )}
              <div className="relative">
                <button
                  type="button"
                  data-tour="help"
                  onClick={() => setAccountMenuOpen((v) => !v)}
                  aria-expanded={accountMenuOpen}
                  aria-label={acc.staff ? `Сотрудник: ${acc.staff.name}. Меню` : 'Меню: обучение и настройки'}
                  className="bar-btn"
                >
                  {acc.staff ? (
                    <span className="h-8 w-8 rounded-full bg-navy text-white text-[14px] font-bold flex items-center justify-center">
                      {staffInitial}
                    </span>
                  ) : (
                    <Ellipsis className="h-5 w-5" />
                  )}
                </button>
                {accountMenuOpen && <div className="lg:hidden">{accountMenu(true)}</div>}
              </div>
            </div>
          </div>

          {/* Компьютер: заголовок раздела, поиск-поле, обучение, сотрудник */}
          <div className="hidden lg:flex h-16 px-8 max-w-[1600px] mx-auto items-center justify-between gap-4">
            <div className="min-w-0 flex items-center gap-3">
              {openPage && (
                <button
                  type="button"
                  onClick={openPage.onBack}
                  aria-label="Назад"
                  title={`Назад в раздел «${activeNav.label}»`}
                  className="bar-btn shrink-0"
                >
                  <ChevronLeft className="h-6 w-6 -translate-x-px" />
                </button>
              )}
              <h1
                className={`min-w-0 font-bold tracking-[-0.02em] text-ink tabular-nums ${
                  openPage && openPage.title.length > 24 ? 'line-clamp-2 text-[18px] leading-[22px]' : 'truncate text-[24px]'
                }`}
              >
                {openPage ? openPage.title : activeNav.label}
              </h1>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {offlineCount > 0 && (
                <button type="button" onClick={syncOfflineOrders} className="t-badge badge-warning cursor-pointer !py-2">
                  <RefreshCw className="h-3.5 w-3.5" />
                  Не отправлено: {offlineCount}
                </button>
              )}
              {role !== 'home' && (
                <button
                  type="button"
                  onClick={() => setCommandOpen(true)}
                  aria-label="Быстрый поиск"
                  title={hasPhysicalKeyboard() ? 'Быстрый поиск и команды (Ctrl+K)' : 'Быстрый поиск'}
                  className="h-10 w-[240px] xl:w-[300px] rounded-[12px] bg-surface px-3 flex items-center gap-2 text-[14px] text-faint cursor-pointer t-search-field"
                >
                  <Search className="h-4 w-4 text-muted" />
                  <span className="flex-1 text-left truncate">Товар или накладная</span>
                  <span className="kbd-chip-light desktop-hotkey">Ctrl+K</span>
                </button>
              )}
              {TOURS[role] && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setTourMenuOpen((v) => !v)}
                    aria-expanded={tourMenuOpen}
                    className="bar-btn px-3.5 text-[14px] font-semibold !text-accent"
                  >
                    <GraduationCap className="h-[18px] w-[18px]" />
                    Обучение
                  </button>
                  {tourMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => setTourMenuOpen(false)} />
                      <div className="select-pop absolute right-0 top-[calc(100%+8px)] z-40 w-80 t-popover p-1.5">
                        {tourRows}
                      </div>
                    </>
                  )}
                </div>
              )}
              {(acc.staff || inApp) && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen((v) => !v)}
                    aria-expanded={accountMenuOpen}
                    aria-label={acc.staff ? `Сотрудник: ${acc.staff.name}` : 'Меню'}
                    className="bar-btn pl-1 pr-3 text-[14px] font-semibold"
                  >
                    {acc.staff ? (
                      <>
                        <span className="h-8 w-8 rounded-full bg-navy text-white text-[13px] font-bold flex items-center justify-center">
                          {staffInitial}
                        </span>
                        <span className="max-w-[9rem] truncate">{acc.staff.name}</span>
                      </>
                    ) : (
                      <Ellipsis className="h-5 w-5 ml-2" />
                    )}
                  </button>
                  {accountMenuOpen && <div className="hidden lg:block">{accountMenu(false)}</div>}
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="screen-fill flex-1 w-full max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-8 pt-1 lg:pt-2 pb-[calc(var(--tabbar-clear)+20px)] lg:pb-10">
          {/* Крупный заголовок раздела — только на телефоне; на компьютере он в шапке */}
          {!openPage && (
            <h1 ref={largeTitleRef} className={role === 'home' ? 'sr-only lg:hidden' : 'large-title lg:hidden px-1 mb-3 truncate'}>
              {activeNav.label}
            </h1>
          )}
          {welcomeOfferOpen && role === 'home' && !loading && acc.can('sales') && (
            <div className="mb-3 rounded-[14px] bg-surface pl-3.5 pr-1.5 py-1.5 flex items-center gap-3 t-ring">
              <span className="hidden sm:flex h-9 w-9 shrink-0 rounded-full bg-accent-soft text-accent items-center justify-center">
                <GraduationCap className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1 py-1">
                <div className="text-[15px] font-semibold text-ink leading-snug">Как начать?</div>
                <div className="text-[13px] text-muted leading-snug">
                  Обзор за минуту<span className="hidden md:inline"> — приёмка, продажа, касса, выдача по QR</span>
                </div>
              </div>
              <button type="button" onClick={() => startTour('full')} className="t-btn-primary t-btn-sm shrink-0">
                Показать
              </button>
              <button
                type="button"
                onClick={dismissWelcomeOffer}
                aria-label="Не показывать"
                className="h-11 w-11 shrink-0 rounded-full text-muted hover:bg-fill flex items-center justify-center cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          )}
          {loading && products.length === 0 ? (
            <StoreSectionSkeleton role={role} />
          ) : (
            // Раздел сменился — новый экран мягко проявляется (ключ пересоздаёт обёртку)
            <div key={`${role}-${place.visit}`} className="ios-section screen-fill">
              {role === 'home' && (
                <HomeView
                  allowed={allowedSections}
                  badges={{ cart: cartLines, orders: newOrdersCount, warehouse: readyOrdersCount, receiving: activeReceiptsCount }}
                  onOpen={(r, start) => setRole(r, start)}
                  onScan={() => setScanOpen(true)}
                  onSearch={() => setCommandOpen(true)}
                />
              )}
              {role === 'invoice' && (
                <SellerView
                  products={products}
                  clients={clients}
                  clientPrices={clientPrices}
                  settings={settings}
                  online={online}
                  quickAddSignal={quickAddSignal}
                  draft={saleDraft}
                  onClientsChanged={loadBootstrap}
                  onProductsChanged={loadBootstrap}
                  onOrdersChanged={refreshOrders}
                  onOfflineQueued={async () => setOfflineCount(await getOfflineQueueCountIdb())}
                  onOrderSubmitting={(offlineId) => ownOrderIds.current.add(offlineId)}
                  onNotify={notify}
                />
              )}
              {role === 'products' && (
                <ProductsView start={place.start} products={products} onRefreshAll={loadBootstrap} onNotify={notify} />
              )}
              {role === 'office' && (
                <OfficeView
                  start={place.start}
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
                  start={place.start}
                  orders={orders}
                  settings={settings}
                  onRefreshAll={loadBootstrap}
                  onNotify={notify}
                />
              )}
              {role === 'receiving' && (
                <ReceivingView
                  start={place.start}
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
                <ReportsPanel startPeriod={place.start?.period} products={products} orders={orders} settings={settings} onNotify={notify} />
              )}
              {role === 'cabinet' && (
                <CabinetView
                  start={place.start}
                  products={products}
                  orders={orders}
                  settings={settings}
                  networkUrls={networkUrls}
                  androidApp={androidApp}
                  staffKey={staffKey}
                  onChangePassword={() => setPasswordOpen(true)}
                  onOpenReport={canOpen('owner') ? (period) => setRole('owner', { period }) : undefined}
                  onOpenOrder={canOpen('office') ? (o) => setRole('office', { orderId: o.id }) : undefined}
                  onRefreshAll={loadBootstrap}
                  onNotify={notify}
                />
              )}
            </div>
          )}
        </main>
      </div>

      {/* Под капсулой список мягко растворяется в фоне, как в iOS: края строк и кнопок не торчат из-под меню */}
      <div
        aria-hidden="true"
        data-ios-dock=""
        className="lg:hidden fixed inset-x-0 bottom-0 z-[15] h-[calc(var(--tabbar-clear)+8px)] pointer-events-none bg-gradient-to-t from-fill from-80% to-transparent"
      />
      {/* Нижнее меню — плавающая капсула над контентом. Выбранный раздел — ночная подложка, она переезжает с пружинкой */}
      <nav
        aria-label="Разделы"
        data-ios-dock=""
        className={`tabbar lg:hidden fixed z-30 left-3 right-3 sm:left-0 sm:right-0 sm:mx-auto sm:max-w-[520px] bottom-[calc(8px+env(safe-area-inset-bottom,0px))] h-16 rounded-[24px] grid ${TAB_COLS[tabCount] || 'grid-cols-5'}`}
      >
        <span aria-hidden="true" className={`tabbar-pill ${PILL_WIDTH[tabCount] || 'w-1/5'} ${PILL_SHIFT[activeTab] || 'translate-x-0'}`}>
          <span className="absolute inset-y-0 inset-x-1 rounded-[18px] bg-navy" />
        </span>
        {tabItems.map((item, i) => (
          <Fragment key={item.key}>
            {scanTab && i === scanAt && scanButton}
            <TabButton
              icon={item.icon}
              label={item.shortLabel}
              badge={item.key === 'home' ? (role === 'home' ? undefined : hiddenBadge || undefined) : item.badge}
              active={i === activeIdx}
              current={role === item.key}
              onClick={() => goSection(item.key)}
            />
          </Fragment>
        ))}
        {scanTab && tabItems.length <= scanAt && scanButton}
      </nav>

      {/* 21st.dev Global Command Palette (Ctrl+K) */}
      {acc.staff && (
        <PasswordModal
          open={passwordOpen}
          staff={acc.staff}
          onClose={() => setPasswordOpen(false)}
          onDone={(token, staff) => {
            setPasswordOpen(false);
            authActions.login(token, staff);
            // Старый вход сервер уже закрыл: «живое» обновление подключаем заново, под новым
            setLiveKey((k) => k + 1);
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
        onNavigate={(r) => setRole(r)}
        allowed={allowedSections}
        // Прямо из «Продажи» найденный товар сразу идёт в накладную, из остальных мест — сначала показываем его
        onQuickAddProduct={role === 'invoice' ? handleQuickAddFromPalette : undefined}
        onOpenProduct={setPeek}
        onOpenOrder={(o) => setRole(canOpen('warehouse') && (o.status === 'ready' || !canOpen('office')) ? 'warehouse' : 'office', { orderId: o.id })}
        onOpenClient={(c) => setRole('office', { clientId: c.id })}
      />

      <BarcodeScannerModal
        open={scanOpen}
        title={role === 'home' ? 'Скан товара или накладной' : 'Скан'}
        onClose={() => setScanOpen(false)}
        onDetected={onScanned}
      />
      <ProductPeek
        product={peek}
        onClose={() => setPeek(null)}
        onSell={
          canOpen('invoice')
            ? (p) => {
                setPeek(null);
                handleQuickAddFromPalette(p);
              }
            : undefined
        }
        onOpenCard={(p) => {
          setPeek(null);
          setRole('products', { productId: p.id });
        }}
        onPrintLabel={
          canOpen('labels')
            ? (p) => {
                setPeek(null);
                setLabelPreselect({ items: [{ productId: p.id, qty: 1 }], nonce: Date.now() });
                setRole('labels');
              }
            : undefined
        }
      />

      {/* Уведомления-баннеры, как в iOS */}
      <div
        aria-live="polite"
        // На телефоне при открытой приёмке или накладной — под шапкой: «Назад» должна оставаться под рукой
        className={`fixed left-1/2 -translate-x-1/2 sm:left-auto sm:right-4 sm:translate-x-0 z-50 space-y-2 w-[min(92vw,380px)] lg:w-[420px] pointer-events-none sm:top-[calc(0.5rem+env(safe-area-inset-top,0px))] ${
          openPage ? 'max-sm:top-[calc(56px+env(safe-area-inset-top,0px))]' : 'max-sm:top-[calc(0.5rem+env(safe-area-inset-top,0px))]'
        }`}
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
              onClick={() => dismissToast(t.id)}
              className={`${t.leaving ? 'toast-lift pointer-events-none' : 'toast-drop pointer-events-auto'} cursor-pointer toast-card rounded-[18px] px-4 py-3 flex items-start gap-3 shadow-[0_8px_30px_rgba(0,0,0,0.12)] ${
                t.type === 'error' ? 'ring-1 ring-danger-line' : ''
              }`}
            >
              <ToastIcon className={`h-5 w-5 shrink-0 mt-0.5 ${iconColor}`} />
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold text-ink">{t.title}</div>
                {t.detail && <div className="text-[13px] text-muted mt-0.5 break-words">{t.detail}</div>}
              </div>
              {t.action && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    t.action?.run();
                    dismissToast(t.id);
                  }}
                  className="-my-1.5 min-h-11 shrink-0 cursor-pointer rounded-full bg-accent-soft px-3.5 text-[14px] font-semibold text-accent active:bg-accent-soft-2"
                >
                  {t.action.label}
                </button>
              )}
              <button
                type="button"
                aria-label="Скрыть уведомление"
                onClick={() => dismissToast(t.id)}
                className="h-11 w-11 -mr-2.5 -my-2 shrink-0 rounded-full text-muted hover:bg-black/5 flex items-center justify-center cursor-pointer"
              >
                <X className="h-4 w-4" />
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
  current,
  onClick
}: {
  icon: typeof House;
  label: string;
  badge?: number;
  active: boolean;
  /** Открыт именно этот раздел, а не тот, что лежит внутри «Главной» */
  current: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
      className={`tab-press relative h-16 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer min-w-0 transition-colors duration-200 ${
        active ? 'text-white' : 'text-muted'
      }`}
    >
      {/* Ключ меняется при выборе — анимация «подпрыгивания» запускается заново */}
      <span key={active ? 'on' : 'off'} className={`inline-flex items-center ${active ? 'tab-pop' : ''}`}>
        <Icon className="size-5" strokeWidth={active ? 2.2 : 1.8} />
        {badge !== undefined && (
          <span
            key={badge}
            className={`badge-pop self-start -mt-1 min-w-4 h-4 px-0.5 rounded-full text-xs font-semibold tabular-nums flex items-center justify-center ${
              active ? 'bg-white text-navy' : 'bg-accent text-white'
            }`}
          >
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </span>
      <span className="truncate max-w-full px-0.5">{label}</span>
    </button>
  );
}

export default App;
