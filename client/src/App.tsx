import { updateScrollHeader } from './lib/scrollHeader';
import { createPortal, flushSync } from 'react-dom';
import { appScroll, toggleKeyboardDebug } from './lib/keyboard';
import { getActiveStackController, getRoute, pushStackPath, requestAppBack, syncRoleUrl, useRoute } from './lib/router';
import { Fragment, lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { prefersReducedMotion } from './components/ui';
import {
  ArrowUp,
  BarChart3,
  ChevronLeft,
  ClipboardCheck,
  ClipboardList,
  Ellipsis,
  FilePlus2,
  House,
  KeyRound,
  LogOut,
  MessagesSquare,
  Package,
  PackageCheck,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  Settings as SettingsIcon,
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
  ReportPeriod,
  Role,
  SectionStart,
  Settings,
  Stocktake,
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
import { chatRefresh, useChatStatus, type ChatStatus } from './lib/chat';
import { ChatBeta } from './components/chat/ChatBeta';
import { NavIcon } from './components/NavIcon';
import { ToastIcon } from './components/ToastIcon';
import { BootSplash, ScreenSkeleton, TopLoadBar } from './components/StoreSkeleton';
import { StaffAvatar } from './components/StaffAvatar';
import { TarmaqLogo, TarmaqMark } from './components/TarmaqLogo';
import { ConfirmHost, chooseDialog } from './components/ConfirmDialog';
import { BarcodeScannerModal } from './components/BarcodeScannerModal';
import { ProductPeek } from './components/ProductPeek';
import { passScan, useBarcodeWedge } from './hooks/useBarcodeWedge';
import { useTabPager } from './hooks/useTabSwipe';
import { useScrubbedTab, useTabbarScrub } from './hooks/useTabbarScrub';
import { haptic } from './lib/haptics';
import { feedbackError, feedbackOk } from './lib/feedback';
import { barcodeError, normalizeBarcode } from './lib/limits';
import { looksLikeOrderCode } from './lib/scan';
import { fetchStocktakes, resumeStocktake, stocktakeChanged } from './lib/stocktake';
import { HomeView } from './views/HomeView';
import { SellerView, type SaleDraft } from './views/SellerView';
import { ProductsView } from './views/ProductsView';
import { OfficeView } from './views/OfficeView';
import { WarehouseView } from './views/WarehouseView';
import { ReceivingView } from './views/ReceivingView';
import { StocktakeView } from './views/StocktakeView';
import { CabinetView } from './views/CabinetView';
import { ReportsPanel } from './components/ReportsPanel';
import { LabelPrintPanel } from './components/LabelPrintPanel';
import { CommandPalette } from './components/ui21st/CommandPalette';
import { QuickSearch } from './components/QuickSearch';
import { LoginScreen } from './components/LoginScreen';
import { CredentialsScreen, PasswordModal } from './components/CredentialsForm';
import { formatPhone } from './lib/auth';

/** Сколько висит уведомление, которое можно отменить; столько же идёт отсчёт на его значке */
const UNDO_MS = 6000;
type Toast = ToastMessage & {
  leaving?: boolean;
  action?: { label: string; run: () => void };
  /** Новый показ — новое число: значок рисуется заново, даже если карточка та же */
  turn: number;
};
import { isNativeApp, nativeAppInfo, openAppSettings } from './lib/native';
import { closeAllOverlays, closeTop, openOverlays, setHomeBack, useOpenPage, useShellPage } from './lib/back';
import { ShellSwipe } from './components/ShellSwipe';
import { iosBack } from './lib/iosNavigation';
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


const ChatsView = lazy(() => import('./views/ChatsView').then(m => ({ default: m.ChatsView })));

// Нижнее меню: по одной колонке на вкладку и отдельная колонка для сканера.
const TAB_COLS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
  6: 'grid-cols-6'
};
// Подложка выбранной кнопки: ширина одной кнопки (сдвиг задаётся GPU transform в useTabPager)
const PILL_WIDTH: Record<number, string> = { 1: 'w-full', 2: 'w-1/2', 3: 'w-1/3', 4: 'w-1/4', 5: 'w-1/5', 6: 'w-1/6' };

const MOBILE_SHELL_QUERY = '(max-width: 1023.98px)';
function useIsMobileShell(): boolean {
  const [mobile, setMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(MOBILE_SHELL_QUERY).matches : false
  );
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_SHELL_QUERY);
    const onChange = () => setMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return mobile;
}

interface PagerPaneContentProps {
  sectionRole: Role;
  isActive: boolean;
  start: SectionStart | null;
  allowedSections: Role[];
  homeBadges: { cart: number; orders: number; warehouse: number; receiving: number; stocktake: number; chats: number };
  orders: Order[];
  ordersReady: boolean;
  waitingForLists: boolean;
  products: Product[];
  clients: Client[];
  clientPrices: ClientPrice[];
  settings: Settings;
  receipts: Receipt[];
  suppliers: Supplier[];
  online: boolean;
  homeOnline: boolean;
  quickAddSignal: { product: Product; nonce: number } | null;
  saleDraft: MutableRefObject<SaleDraft | null>;
  onClientsChanged: () => Promise<void>;
  onProductsChanged: () => Promise<void>;
  onOrdersChanged: () => Promise<void>;
  onOfflineQueued: () => void;
  onOrderSubmitting: (offlineId: string) => void;
  onPrintLabels: (items: { productId: number; qty: number }[]) => void;
  onOpenRole: (r: Role, start?: SectionStart) => void;
  onScan: () => void;
  onSearch: () => void;
  networkUrls: NetworkUrl[];
  androidApp: AndroidAppInfo | null;
  staffKey: number;
  chat: ChatStatus;
  onPasswordDone: (token: string, staff: StaffMember) => void;
  onOpenChats: () => void;
  onOpenReport?: (period: ReportPeriod) => void;
  onOpenOrder?: (order: Order) => void;
  onNotify: (type: ToastMessage['type'], title: string, detail?: string, action?: { label: string; run: () => void }) => void;
}

const PagerPaneContent = memo(
  function PagerPaneContent(p: PagerPaneContentProps) {
    // В кэше есть каталог, но нет накладных и приёмок. Пока загружаем их, не показываем пустой список.
    if (p.waitingForLists && ['office', 'warehouse', 'receiving'].includes(p.sectionRole)) {
      return p.isActive ? <ScreenSkeleton label="Загружаем документы…" /> : null;
    }
    switch (p.sectionRole) {
      case 'home':
        return (
          <HomeView
            isActive={p.isActive}
            allowed={p.allowedSections}
            badges={p.homeBadges}
            orders={p.orders}
            ordersReady={p.ordersReady}
            products={p.products}
            online={p.homeOnline}
            onOpen={p.onOpenRole}
            onScan={p.onScan}
            onSearch={p.onSearch}
          />
        );
      case 'invoice':
        return (
          <SellerView
            isActive={p.isActive}
            products={p.products}
            clients={p.clients}
            clientPrices={p.clientPrices}
            settings={p.settings}
            online={p.online}
            quickAddSignal={p.quickAddSignal}
            draft={p.saleDraft}
            onClientsChanged={p.onClientsChanged}
            onProductsChanged={p.onProductsChanged}
            onOrdersChanged={p.onOrdersChanged}
            onOfflineQueued={p.onOfflineQueued}
            onOrderSubmitting={p.onOrderSubmitting}
            onNotify={p.onNotify}
          />
        );
      case 'products':
        return (
          <ProductsView
            isActive={p.isActive}
            start={p.start}
            products={p.products}
            onRefreshAll={p.onProductsChanged}
            onNotify={p.onNotify}
          />
        );
      case 'office':
        return (
          <OfficeView
            isActive={p.isActive}
            start={p.start}
            orders={p.orders}
            clients={p.clients}
            products={p.products}
            clientPrices={p.clientPrices}
            settings={p.settings}
            onRefreshAll={p.onProductsChanged}
            onNotify={p.onNotify}
          />
        );
      case 'warehouse':
        return (
          <WarehouseView
            isActive={p.isActive}
            start={p.start}
            products={p.products}
            openStocktakes={p.homeBadges.stocktake}
            onOpen={p.onOpenRole}
            orders={p.orders}
            settings={p.settings}
            onRefreshAll={p.onProductsChanged}
            onNotify={p.onNotify}
          />
        );
      case 'receiving':
        return (
          <ReceivingView
            isActive={p.isActive}
            start={p.start}
            receipts={p.receipts}
            suppliers={p.suppliers}
            products={p.products}
            onRefreshAll={p.onProductsChanged}
            onPrintLabels={p.onPrintLabels}
            onNotify={p.onNotify}
          />
        );
      case 'cabinet':
        return (
          <CabinetView
            isActive={p.isActive}
            products={p.products}
            orders={p.orders}
            settings={p.settings}
            networkUrls={p.networkUrls}
            androidApp={p.androidApp}
            staffKey={p.staffKey}
            chat={p.chat}
            onPasswordDone={p.onPasswordDone}
            onOpenChats={p.onOpenChats}
            onOpenReport={p.onOpenReport}
            onOpenOrder={p.onOpenOrder}
            onRefreshAll={p.onProductsChanged}
            onNotify={p.onNotify}
          />
        );
      default:
        return null;
    }
  },
  // Скрытая вкладка не перерисовывается от фоновых обновлений и не шлёт повторных запросов,
  // а при активации сразу получает актуальные данные
  (prev, next) => !prev.isActive && !next.isActive && prev.sectionRole === next.sectionRole
);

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
  const [auth, setAuth] = useState<{ checked: boolean; enabled: boolean; staff: StaffMember | null; needsConnection?: boolean }>(() => {
    const cached = getStaffToken() ? getCachedStaff() : null;
    return { checked: false, enabled: Boolean(cached) || wasAccessEnabled(), staff: cached };
  });

  const recheck = useCallback(() => {
    const token = getStaffToken();
    setAuth(a => a.needsConnection ? { ...a, checked: false, needsConnection: false } : a);
    apiFetch<{ enabled: boolean; staff: StaffMember | null }>('/api/auth/me', { signal: AbortSignal.timeout?.(10000) })
      .then((r) => {
        if (token !== getStaffToken()) return;
        rememberAccessEnabled(r.enabled);
        if (!r.staff) clearStaffSession();
        else saveStaffSession(getStaffToken(), r.staff);
        setAuth({ checked: true, enabled: r.enabled, staff: r.enabled ? r.staff : null });
      })
      .catch(async () => {
        // Офлайн можно продолжить работу по сохранённому входу или каталогу.
        // На новом устройстве сначала нужно дождаться ответа своего сервера.
        const synced = await tarmaqDb.meta.get('lastSyncedAt').catch(() => undefined);
        if (token !== getStaffToken()) return;
        setAuth(a => ({
          ...a, checked: true, enabled: a.enabled || wasAccessEnabled(),
          needsConnection: !a.checked && !a.staff && !synced
        }));
      });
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
    return <BootSplash />;
  }
  if ((auth.enabled || auth.needsConnection) && !auth.staff) {
    return <LoginScreen onLoggedIn={actions.login} retryConnection={auth.needsConnection ? recheck : undefined} />;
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
  const allowedSections = useMemo(() => sectionsFor(acc.can, Boolean(acc.staff)), [acc]);
  const chat = useChatStatus(allowedSections.includes('chats'));
  const canOpen = useCallback((r: Role) => r === 'home' || allowedSections.includes(r), [allowedSections]);
  const isMobileShell = useIsMobileShell();
  const route = useRoute();
  // Где мы: раздел и что в нём сразу открыть. visit растёт только при целевом переходе с параметром start
  const [place, setPlace] = useState<{ role: Role; from?: Role; start: SectionStart | null; visit: number }>(() => {
    const initialRole = getRoute().role;
    return { role: canOpen(initialRole) ? initialRole : 'home', start: null, visit: 0 };
  });
  const role = place.role;
  const pageRef = useRef<HTMLDivElement>(null);
  const pagerRef = useRef<HTMLDivElement>(null);
  const paneRefs = useRef<(HTMLDivElement | null)[]>([]);
  const paneScrollsRef = useRef<Partial<Record<Role, number>>>({});
  const pillRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [tabStartNonce, setTabStartNonce] = useState<Partial<Record<Role, number>>>({});
  const [tabStarts, setTabStarts] = useState<Partial<Record<Role, SectionStart | null>>>({});
  const [quickAddSignal, setQuickAddSignal] = useState<{ product: Product; nonce: number } | null>(null);
  /** Начатая накладная: живёт, пока приложение открыто, даже если из «Продажи» вышли */
  const saleDraft = useRef<SaleDraft | null>(null);
  // Все переходы идут через проверку: склад не откроет отчёты ни из меню, ни по Alt+7, ни из поиска
  const setRole = useCallback(
    (r: Role, start: SectionStart | null = null) => {
      if (!canOpen(r)) return;
      setQuickAddSignal(null);
      setAccountMenuOpen(false);
      setScanOpen(false);
      // При смене раздела закрываем всплывающие модалки и отпускаем камеру скрываемых вкладок
      window.dispatchEvent(new CustomEvent('tarmaq:tab-change'));
      closeAllOverlays();
      if (start) {
        paneScrollsRef.current[r] = 0;
        setTabStarts((prev) => ({ ...prev, [r]: start }));
        setTabStartNonce((prev) => ({ ...prev, [r]: (prev[r] ?? 0) + 1 }));
      }
      syncRoleUrl(r);
      // «Сотрудники» с главной — тот же экран, что и в настройках; «Назад» с него ведёт в настройки
      if (r === 'cabinet' && start?.view === 'staff' && acc.can('staff')) pushStackPath('cabinet', ['staff']);
      setPlace((p) => ({ role: r, from: p.role, start, visit: start ? p.visit + 1 : p.visit }));
    },
    [canOpen, acc]
  );

  // Реакция на системную кнопку «Назад» / смену URL в истории браузера
  useEffect(() => {
    if (route.role !== place.role && canOpen(route.role)) {
      window.dispatchEvent(new CustomEvent('tarmaq:tab-change'));
      setPlace((p) => ({ role: route.role, from: p.role, start: null, visit: p.visit }));
    }
  }, [route.role, place.role, canOpen]);
  const [scanOpen, setScanOpen] = useState(false);
  const [peek, setPeek] = useState<Product | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [online, setOnline] = useState<boolean>(navigator.onLine);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  /** Меняем число, чтобы подключиться заново прямо сейчас, а не когда браузер решит сам */
  const [liveKey, setLiveKey] = useState(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [commandOpen, setCommandOpen] = useState(false);
  const [labelPreselect, setLabelPreselect] = useState<{ items: { productId: number; qty: number }[]; nonce: number } | null>(
    null
  );
  // Накладные, оформленные на этом устройстве (по offline_id): о них продавец уже знает, второе уведомление не нужно
  const ownOrderIds = useRef(new Set<string>());

  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [products, setProducts] = useState<Product[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [clientPrices, setClientPrices] = useState<ClientPrice[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  // Заказы без связи не хранятся: пока сервер не ответил, пустой список не значит «заказов нет»
  const [ordersReady, setOrdersReady] = useState(false);
  const [initialSync, setInitialSync] = useState(true);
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
      putToasts([...keep, { id, type, title, detail, action, turn: Date.now() }]);
      window.clearTimeout(toastTimers.current.get(id));
      toastTimers.current.set(
        id,
        window.setTimeout(() => dismissToast(id), action ? UNDO_MS : quiet(type) ? 3200 : 5000)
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
      setOrdersReady(true);
      setReceipts(recRes.receipts);
      setSuppliers(supRes.suppliers);
      setLoading(false);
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
      setOrdersReady(true);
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
      if (active) setInitialSync(false);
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
      resumeStocktake();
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

  // Список ревизий — для раздела и кружка на значке
  const [stocktakes, setStocktakes] = useState<Stocktake[] | null>(null);
  const seesStocktakes = allowedSections.includes('stocktake');
  /** false — связи нет, остаётся прежний список */
  const refreshStocktakes = useCallback(async () => {
    if (!seesStocktakes) return false;
    try {
      setStocktakes(await fetchStocktakes());
      return true;
    } catch {
      return false;
    }
  }, [seesStocktakes]);
  useEffect(() => {
    void refreshStocktakes();
    // Сканы, которые не успели уйти, пока программу не закрыли
    if (seesStocktakes) resumeStocktake();
  }, [refreshStocktakes, seesStocktakes]);
  // Каждый скан в ревизии — тоже событие, а список считается по всем ревизиям: не чаще раза в 4 с
  const stocktakesTimer = useRef(0);
  const scheduleStocktakes = useCallback(() => {
    if (stocktakesTimer.current) return;
    stocktakesTimer.current = window.setTimeout(() => {
      stocktakesTimer.current = 0;
      void refreshStocktakes();
    }, 4000);
  }, [refreshStocktakes]);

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
        if (eventType === 'chat_changed' || eventType === 'connected') {
          chatRefresh();
        } else if (eventType === 'order_created') {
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
        } else if (eventType === 'stocktakes_updated') {
          stocktakeChanged(Number(data.stocktakeId), Number(data.rev));
          scheduleStocktakes();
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
          resumeStocktake();
          scheduleStocktakes();
        }
        lost = !connected;
      }
    );
    return unsubscribe;
  }, [scheduleReload, scheduleStocktakes, syncOfflineOrders, notify, liveKey, recheckAccess]);

  // Телефон или ТСД полежал в кармане с погасшим экраном: сразу показываем свежие остатки
  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 30_000 && navigator.onLine) {
        setLiveKey((k) => k + 1);
        scheduleReload();
        resumeStocktake();
        scheduleStocktakes();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [scheduleReload, scheduleStocktakes]);

  // Global cross-module shortcuts: F2 from any module opens New Invoice; Alt+1..9 switches modules, Alt+0 — home
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      // Открыт экран настроек: меню под ним закрыто, а смена раздела потеряла бы недописанную форму без вопроса
      if ((getActiveStackController()?.depth ?? 0) > 0) return;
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
          '8': 'cabinet',
          '9': 'stocktake',
          c: 'chats'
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
  const activeStocktakesCount = (stocktakes ?? []).filter((s) => s.status === 'open' || s.status === 'review').length;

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
      label: acc.access === 'owner' ? 'Склад' : 'Выдача со склада',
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
      key: 'stocktake',
      label: 'Ревизия',
      shortLabel: 'Ревизия',
      icon: ClipboardCheck,
      badge: activeStocktakesCount || undefined,
      hotkey: 'Alt+9'
    },
    {
      key: 'chats', label: 'Чаты', shortLabel: 'Чаты', icon: MessagesSquare, badge: chat.unread || undefined, hotkey: 'Alt+C'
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
      label: 'Настройки',
      shortLabel: 'Настройки',
      icon: SettingsIcon,
      hotkey: 'Alt+8'
    }
  ];
  const navItems = allNavItems.filter((n) => allowedSections.includes(n.key));

  const activeNav = navItems.find((n) => n.key === role) || homeItem;

  // При ограниченных правах показываем доступные рабочие разделы.
  const scanTab = !nativeAppInfo()?.tsd;
  const byKey = (key: Role) => navItems.find((item) => item.key === key);
  const orderTab = byKey('office') ?? byKey('warehouse');
  const tabItems = [
    homeItem,
    orderTab ?? byKey('products'),
    byKey('chats') ?? (orderTab ? byKey('products') : undefined),
    byKey('cabinet')
  ].filter((item): item is NavItem => !!item);
  const tabCount = tabItems.length + (scanTab ? 1 : 0);
  const scanAt = 2;
  const inTabs = tabItems.some((n) => n.key === role);
  // Не-вкладочный раздел (Склад, Приёмка, Отчёты…) открыт с главной — внизу подсвечена «Главная»
  const activeIdx = Math.max(0, tabItems.findIndex((n) => n.key === role));
  // Считаем от всей панели: WebKit округляет ширину одной кнопки и накапливает ошибку к правому краю.
  const pillAt = (idx: number) => {
    const slot = scanTab && idx >= scanAt ? idx + 1 : idx;
    return `translate3d(${slot * 100 / tabCount}cqw, 0, 0)`;
  };
  const pillTransform = pillAt(activeIdx);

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

  // Нажали на раздел, который уже открыт: возврат к списку, а из списка — наверх, как в iOS
  const fromWarehouse = acc.access === 'owner' && place.from === 'warehouse' && ['products', 'stocktake', 'labels'].includes(role);
  useShellPage(fromWarehouse ? activeNav.label : null, () => setRole('warehouse'), () => (
    <WarehouseView isActive={false} products={products} orders={orders} settings={settings}
      openStocktakes={activeStocktakesCount} onOpen={setRole} onRefreshAll={loadBootstrap} onNotify={notify} />
  ));
  const openPage = useOpenPage();
  const settingsRoot = role === 'cabinet' && !openPage;
  const mobileTitle = openPage?.title ?? activeNav.label;
  const chatOpen = role === 'chats' && Boolean(openPage);
  const booting = loading && products.length === 0;
  const pagerMounted = isMobileShell && !booting;
  const showPager = pagerMounted && inTabs && role !== 'chats';
  const pullEnabled = showPager && !openPage && !scanOpen && !commandOpen && !peek;

  // Не меняем высоту прокрутки во время анимации. Небольшой запас при
  // смене направления предотвращает дрожание, в том числе на границах iOS.
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!pagerMounted || !nav) return;
    const root = appScroll();
    const main = showPager ? paneRefs.current[activeIdx] : root;
    let anchor = main?.scrollTop ?? 0;
    const expand = () => nav.removeAttribute('data-compact');
    expand();
    const onScroll = (event: Event) => {
      const el = event.target;
      if (!(el instanceof HTMLElement)) return;
      if (role === 'chats' ? !el.hasAttribute('data-chat-scroll') : el !== main) return;
      const y = Math.max(0, Math.min(el.scrollTop, el.scrollHeight - el.clientHeight));
      if (nav.hasAttribute('data-scrubbing')) {
        anchor = y;
        return;
      }
      if (nav.hasAttribute('data-compact')) {
        anchor = Math.max(anchor, y);
        if (y > 4 && y > anchor - 8) return;
        expand();
      } else {
        anchor = Math.min(anchor, y);
        if (y < anchor + 16) return;
        nav.setAttribute('data-compact', '');
      }
      anchor = y;
    };
    root.addEventListener('scroll', onScroll, { capture: true, passive: true });
    nav.addEventListener('click', expand, true);
    return () => {
      root.removeEventListener('scroll', onScroll, true);
      nav.removeEventListener('click', expand, true);
    };
  }, [pagerMounted, activeIdx, showPager, role, openPage, chatOpen]);

  const headerRef = useRef<HTMLElement>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const currentScroller = () => {
    if (role === 'chats' && isMobileShell) {
      return pageRef.current?.querySelector<HTMLElement>('[data-section-body] [data-chat-scroll]') ?? appScroll();
    }
    return (showPager && paneRefs.current[activeIdx]) || appScroll();
  };
  useLayoutEffect(() => {
    if (booting) return;
    const root = appScroll();
    const measure = (scroller: HTMLElement) => {
      const y = scroller.scrollTop;
      updateScrollHeader(headerRef.current, y);
      setShowScrollTop(y > 480);
    };
    const onScroll = (event: Event) => {
      const el = event.target;
      if (el instanceof HTMLElement && el === currentScroller()) measure(el);
    };
    measure(currentScroller());
    // Список чатов монтируется асинхронно и заменяется перепиской.
    root.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => root.removeEventListener('scroll', onScroll, true);
  }, [showPager, activeIdx, role, openPage, booting, isMobileShell]);

  // Синхронизируем положение pill-индикатора после смены вкладки
  useLayoutEffect(() => {
    const pill = pillRef.current;
    if (!pill) return;
    pill.style.transform = pillTransform;
  }, [pillTransform, tabCount, booting, chatOpen]);

  // У каждой вкладки сохраняется своё место прокрутки даже после выхода в не-вкладочные разделы.
  const firstRole = useRef(true);
  const prevShowPagerRef = useRef(showPager);
  useLayoutEffect(() => {
    setAccountMenuOpen(false);
    if (showPager) {
      if (!prevShowPagerRef.current) {
        tabItems.forEach((item, idx) => {
          const el = paneRefs.current[idx];
          const saved = paneScrollsRef.current[item.key];
          if (el && typeof saved === 'number') el.scrollTop = saved;
        });
      } else {
        const el = paneRefs.current[activeIdx];
        const saved = paneScrollsRef.current[role];
        if (el && typeof saved === 'number' && el.scrollTop !== saved) {
          el.scrollTop = saved;
        }
      }
    }
    prevShowPagerRef.current = showPager;
    if (firstRole.current) {
      firstRole.current = false;
      return;
    }
    if (!showPager) {
      appScroll().scrollTo(0, 0);
    }
  }, [role, showPager, activeIdx]);

  const tabPager = useTabPager({
    pagerRef,
    paneRefs,
    activeIndex: inTabs ? activeIdx : -1,
    mounted: pagerMounted,
    enabled: pullEnabled,
    onRefresh: async () => {
      await Promise.all([loadBootstrap(), syncOfflineOrders()]);
    }
  });

  const scrollCurrentToTop = () => {
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
    if (showPager) paneScrollsRef.current[role] = 0;
    currentScroller().scrollTo({ top: 0, behavior });
  };

  const goSection = (key: typeof role) => {
    if (key !== role) {
      haptic('tick');
      setRole(key);
      return;
    }
    // Повторное нажатие на активную вкладку: закрываем вложенные экраны/шторки, иначе прокручиваем наверх.
    // Новый экран и запись в истории не создаются.
    if (openOverlays('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]').length > 0) {
      haptic('tick');
      closeTop();
    } else if ((getActiveStackController()?.depth ?? 0) > 0) {
      haptic('tick');
      requestAppBack('ui');
    } else if (openPage) {
      haptic('tick');
      openPage.onBack();
    } else {
      scrollCurrentToTop();
    }
  };

  useTabbarScrub({
    enabled: pagerMounted && !chatOpen,
    nested: !!openPage || !inTabs,
    navRef,
    pillRef,
    activeIndex: activeIdx,
    restTransform: pillAt,
    onPick: (idx) => {
      if (!inTabs || idx !== activeIdx) setRole(tabItems[idx].key);
    }
  });

  const handleOpenRole = useCallback(
    (r: Role, start?: SectionStart) => {
      haptic('tick');
      setRole(r, start ?? null);
    },
    [setRole]
  );
  const handleOpenScan = useCallback(() => setScanOpen(true), []);
  const changeSearch = useCallback((open: boolean) => {
    if (!open) return setCommandOpen(false);
    flushSync(() => setCommandOpen(true));
    document.querySelector<HTMLInputElement>('[data-quick-search]')?.focus({ preventScroll: true });
  }, []);
  const handleOpenSearch = useCallback(() => changeSearch(true), [changeSearch]);
  const toggleAccount = () => {
    if (toggleKeyboardDebug()) setAccountMenuOpen(false);
    else setAccountMenuOpen(v => !v);
  };
  const handleOfflineQueued = useCallback(async () => {
    setOfflineCount(await getOfflineQueueCountIdb());
  }, []);
  const handleOrderSubmitting = useCallback((offlineId: string) => {
    ownOrderIds.current.add(offlineId);
  }, []);
  const handlePrintLabels = useCallback(
    (items: { productId: number; qty: number }[]) => {
      setLabelPreselect({ items, nonce: Date.now() });
      setRole('labels');
    },
    [setRole]
  );
  const handlePasswordDone = useCallback(
    (token: string, staff: StaffMember) => {
      setPasswordOpen(false);
      authActions.login(token, staff);
      // Старый вход сервер уже закрыл: «живое» обновление подключаем заново, под новым
      setLiveKey((k) => k + 1);
      notify('success', 'Пароль изменён', 'На других устройствах нужно войти заново');
    },
    [authActions, notify]
  );
  const handleOpenChats = useCallback(() => setRole('chats'), [setRole]);
  const handleOpenReport = useMemo(
    () => (canOpen('owner') ? (period: ReportPeriod) => setRole('owner', { period }) : undefined),
    [canOpen, setRole]
  );
  const handleOpenOrder = useMemo(
    () => (canOpen('office') ? (o: Order) => setRole('office', { orderId: o.id }) : undefined),
    [canOpen, setRole]
  );
  const homeBadges = useMemo(
    () => ({
      cart: cartLines,
      orders: newOrdersCount,
      warehouse: readyOrdersCount,
      receiving: activeReceiptsCount,
      stocktake: activeStocktakesCount,
      chats: chat.unread
    }),
    [cartLines, newOrdersCount, readyOrdersCount, activeReceiptsCount, activeStocktakesCount, chat.unread]
  );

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
  useBarcodeWedge(lookUp, !booting && role === 'home');

  if (booting) return <BootSplash />;

  // Кнопка «Скан» внизу: код получает открытый раздел (в «Продаже» — накладная), как от ручного сканера
  const onScanned = (code: string) => {
    setScanOpen(false);
    if (!passScan(code.trim())) lookUp(code);
  };
  const scanButton = (
    <button
      key="scan"
      type="button"
      onClick={() => {
        haptic('tap');
        setScanOpen(true);
      }}
      aria-label="Скан штрихкода или QR"
      className="tab-press relative z-10 h-16 min-w-0 cursor-pointer"
    >
      <HStack as="span" vAlign="center" hAlign="center" className="scan-tab-orb absolute inset-y-1.5 inset-x-1 rounded-full text-white">
        <ScanLine aria-hidden="true" className="size-7" strokeWidth={2.8} />
      </HStack>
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

  const menuRow =
    'w-full text-left rounded-[10px] px-3 min-h-11 py-2 hover:bg-fill cursor-pointer flex items-center gap-3 text-[15px] font-medium text-ink';
  // Меню профиля: кто вошёл, связь, пароль, смена сотрудника
  const accountMenu = () => (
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
              <SettingsIcon className="h-[18px] w-[18px] text-accent" />
              <span className="min-w-0">
                <span className="block">Настройки</span>
                <span className="block text-[12px] font-normal text-muted">Профиль, сотрудники и магазин</span>
              </span>
            </button>
          </>
        )}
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

  return (
    <div id="app-shell" className="h-full bg-fill lg:pl-[88px] xl:pl-64">
      <TopLoadBar active={loading} />
      <ConfirmHost />

      {/* На небольшом ноутбуке боковое меню сворачивается до значков с подписями. */}
      <aside className="app-sidebar hidden lg:flex fixed inset-y-0 left-0 z-20 w-[88px] xl:w-64 flex-col justify-between">
        <div className="min-h-0 flex flex-col">
          <div className="h-16 flex items-center justify-center xl:justify-start xl:px-5 shrink-0">
            <span className="xl:hidden">
              <TarmaqMark variant="light" size={32} />
            </span>
            <span className="hidden xl:block">
              <TarmaqLogo variant="light" height={28} />
            </span>
          </div>
          <div className="hidden xl:block px-5 mb-5 text-sm text-muted truncate">{settings.company_name}</div>

          {/* На невысоком экране строки сжимаются (до 44 px — ещё удобно пальцу), чтобы все разделы были на виду */}
          <nav className="px-2 xl:px-3 flex flex-col gap-1 overflow-y-auto no-scrollbar" aria-label="Разделы">
            {[homeItem, ...navItems].map((item) => {
              const active = role === item.key;
              const tip = hasPhysicalKeyboard() ? `${item.label} (${item.hotkey})` : item.label;
              return (
                <button
                  key={item.key}
                  type="button"
                  title={tip}
                  aria-label={`${item.label}${item.key === 'chats' ? ', Бета' : ''}${item.badge ? ': ' + item.badge : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => goSection(item.key)}
                  className="side-item flex-col xl:flex-row justify-center xl:justify-start gap-1 xl:gap-3 h-[62px] min-h-11 xl:h-11 xl:min-h-9 px-1 xl:pl-3 xl:pr-2.5"
                >
                  <span className="relative">
                    <NavIcon section={item.key} outline={item.icon} isActive={active} className="h-[22px] w-[22px] xl:h-5 xl:w-5" />
                    {item.badge !== undefined && (
                      <span
                        key={item.badge}
                        className="xl:hidden badge-pop absolute -top-2 left-4 min-w-5 h-5 px-1 rounded-full text-xs font-semibold tabular-nums flex items-center justify-center bg-count text-white"
                      >
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    )}
                  </span>
                  <span className="xl:hidden max-w-full truncate text-[11px] font-semibold leading-none">{item.shortLabel}</span>
                  <span className="hidden xl:block flex-1 min-w-0 truncate text-left text-[15px] font-medium">{item.label}</span>
                  {item.key === 'chats' && <ChatBeta className="max-xl:hidden" />}
                  {item.badge !== undefined && (
                    <span
                      key={`x${item.badge}`}
                      className="hidden xl:flex badge-pop min-w-6 h-6 px-1.5 rounded-full text-xs font-semibold tabular-nums items-center justify-center bg-count text-white"
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-2 xl:p-3 space-y-1 shrink-0 border-t border-line">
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

      <div
        ref={pageRef}
        data-ios-page={role}
        data-is-tab={inTabs ? '' : undefined}
        className={
          role === 'chats' || showPager
            ? 'flex flex-col h-full min-w-0 overflow-hidden bg-fill'
            : 'flex flex-col min-h-full min-w-0 bg-fill'
        }
      >
        <header
          ref={headerRef}
          onClick={(e) => {
            const y = currentScroller().scrollTop;
            if (y <= 40) return;
            const target = e.target instanceof Element ? e.target : null;
            if (target?.closest('button, a, input, [role="menu"], [role="button"]')) return;
            haptic('tick');
            scrollCurrentToTop();
          }}
          className="shell-bar safe-top sticky top-0 z-20 shrink-0"
        >
          <div className="lg:hidden relative h-13 px-3 sm:px-6 flex items-center justify-between gap-2">
            {openPage ? (
              <button type="button" onClick={() => iosBack(openPage.onBack)} aria-label="Назад" className="bar-btn shrink-0">
                <ChevronLeft className="h-6 w-6 -translate-x-px" />
              </button>
            ) : !inTabs ? (
              <button type="button" onClick={() => iosBack(() => setRole('home'))} aria-label="На главный экран" className="bar-btn shrink-0">
                <ChevronLeft className="h-6 w-6 -translate-x-px" />
              </button>
            ) : null}
            <h1
              className="shell-bar-title min-w-0 flex-1 font-bold text-ink"
              data-long={openPage || !inTabs ? 'detail' : mobileTitle.length > 12 ? 'section' : undefined}
            >
              {role === 'home' && !openPage ? (
                <TarmaqLogo variant="light" height={28} />
              ) : (
                <>
                  {mobileTitle}
                  {!openPage && role === 'chats' && <ChatBeta className="ml-2 align-middle" />}
                </>
              )}
            </h1>
            {!settingsRoot && (
              <HStack vAlign="center" gap={2} className="shrink-0">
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
                    onClick={handleOpenSearch}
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
                    onClick={toggleAccount}
                    aria-expanded={accountMenuOpen}
                    aria-label={acc.staff ? `Сотрудник: ${acc.staff.name}. Меню` : 'Меню'}
                    className="bar-btn relative z-40"
                  >
                    {acc.staff ? (
                      <StaffAvatar name={acc.staff.name} photo={acc.staff.photo} role={acc.access} size="sm" />
                    ) : (
                      <Ellipsis className="h-5 w-5" />
                    )}
                  </button>
                  {accountMenuOpen && <div className="lg:hidden">{accountMenu()}</div>}
                </div>
              </HStack>
            )}
          </div>

          {/* Компьютер: заголовок раздела, поиск-поле, сотрудник */}
          <HStack hAlign="between" vAlign="center" gap={4} className="shell-desktop hidden lg:flex h-20 px-8 mx-auto">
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
                className={`min-w-0 font-bold tracking-tight text-ink tabular-nums ${
                  openPage && openPage.title.length > 24 ? 'line-clamp-2 text-lg leading-tight' : 'truncate text-2xl xl:text-3xl'
                }`}
              >
                {openPage ? openPage.title : activeNav.label}
                {!openPage && role === 'chats' && <ChatBeta className="ml-2 align-middle" />}
              </h1>
            </div>
            {!settingsRoot && (
              <HStack vAlign="center" gap={2} className="shrink-0">
                {offlineCount > 0 && (
                  <button type="button" onClick={syncOfflineOrders} className="t-badge badge-warning cursor-pointer !py-2">
                    <RefreshCw className="h-3.5 w-3.5" />
                    Не отправлено: {offlineCount}
                  </button>
                )}
                <QuickSearch desktop showClients={canOpen('office')} onSearch={handleOpenSearch} />
                {role === 'home' && canOpen('invoice') && (
                  <button type="button" onClick={() => goSection('invoice')} className="t-btn-primary">
                    <Plus className="size-5" />
                    Новая продажа
                  </button>
                )}
                {(acc.staff || inApp) && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={toggleAccount}
                      aria-expanded={accountMenuOpen}
                      aria-label={acc.staff ? `Сотрудник: ${acc.staff.name}` : 'Меню'}
                      className="bar-btn relative z-40 px-1 xl:pr-3 text-sm font-semibold"
                    >
                      {acc.staff ? (
                        <>
                          <StaffAvatar name={acc.staff.name} photo={acc.staff.photo} role={acc.access} size="sm" />
                          <span className="hidden xl:block max-w-36 truncate">{acc.staff.name}</span>
                        </>
                      ) : (
                        <Ellipsis className="h-5 w-5 ml-2" />
                      )}
                    </button>
                    {accountMenuOpen && <div className="hidden lg:block">{accountMenu()}</div>}
                  </div>
                )}
              </HStack>
            )}
          </HStack>
        </header>

        <main className={showPager ? 'shell-pager-main flex flex-col flex-1 min-h-0 overflow-hidden' : 'contents'}>
          {pagerMounted && <ShellSwipe role={role} page={openPage} />}
          {pagerMounted && (
            <div
              ref={pagerRef}
              className="tab-pager"
              hidden={!showPager}
              inert={!showPager || undefined}
            >
              {tabItems.map((item, i) => {
                // Чаты используют собственный полноэкранный список и область прокрутки.
                if (item.key === 'chats') return null;
                const isPaneActive = showPager && role === item.key;
                const nonce = tabStartNonce[item.key] ?? 0;
                return (
                  <div
                    key={item.key}
                    ref={(el) => {
                      paneRefs.current[i] = el;
                    }}
                    onScroll={(e) => {
                      paneScrollsRef.current[item.key] = e.currentTarget.scrollTop;
                    }}
                    data-pane-idx={i}
                    data-active={isPaneActive ? 'true' : 'false'}
                    data-nested={isPaneActive && openPage ? '' : undefined}
                    aria-hidden={!isPaneActive || undefined}
                    inert={!isPaneActive || undefined}
                    className="tab-pager-pane"
                  >
                    <VStack className="screen-fill w-full mx-auto px-3 sm:px-6 pt-1">
                      <PagerPaneContent
                        key={`${item.key}-${nonce}`}
                        sectionRole={item.key}
                        isActive={isPaneActive}
                        start={tabStarts[item.key] ?? null}
                        allowedSections={allowedSections}
                        homeBadges={homeBadges}
                        orders={orders}
                        ordersReady={ordersReady}
                        waitingForLists={initialSync && !ordersReady}
                        products={products}
                        clients={clients}
                        clientPrices={clientPrices}
                        settings={settings}
                        receipts={receipts}
                        suppliers={suppliers}
                        online={online}
                        homeOnline={online && !connectSlow}
                        quickAddSignal={item.key === 'invoice' ? quickAddSignal : null}
                        saleDraft={saleDraft}
                        onClientsChanged={loadBootstrap}
                        onProductsChanged={loadBootstrap}
                        onOrdersChanged={refreshOrders}
                        onOfflineQueued={handleOfflineQueued}
                        onOrderSubmitting={handleOrderSubmitting}
                        onPrintLabels={handlePrintLabels}
                        onOpenRole={handleOpenRole}
                        onScan={handleOpenScan}
                        onSearch={handleOpenSearch}
                        networkUrls={networkUrls}
                        androidApp={androidApp}
                        staffKey={staffKey}
                        chat={chat}
                        onPasswordDone={handlePasswordDone}
                        onOpenChats={handleOpenChats}
                        onOpenReport={handleOpenReport}
                        onOpenOrder={handleOpenOrder}
                        onNotify={notify}
                      />
                    </VStack>
                  </div>
                );
              })}
            </div>
          )}

          {/* Чаты, разделы вне панели и версия для компьютера */}
          {!showPager && (
            <section
              data-section-body=""
              className={role === 'chats'
                ? `flex flex-col flex-1 min-h-0 lg:px-8 lg:pb-6 ${chatOpen ? 'safe-bottom' : 'max-lg:pb-(--tabbar-clear)'}`
                : 'screen-fill flex-1 w-full max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-8 pt-1 lg:pt-2 pb-(--screen-bottom) lg:pb-10'}
            >
              <div
                key={`${role}-${place.visit}`}
                className={
                  role === 'chats'
                    ? 'ios-section min-h-0 flex-1'
                    : !inTabs
                    ? 'ios-section ios-section-push screen-fill'
                    : 'ios-section screen-fill'
                }
              >
                {role === 'chats' && (
                  <Suspense fallback={<ScreenSkeleton label="Загружаем чаты…" className="px-3 pt-1" />}>
                    <ChatsView status={chat} settings={settings} />
                  </Suspense>
                )}
                {(!pagerMounted || !inTabs) &&
                  (role === 'home' || role === 'invoice' || role === 'products' || role === 'office' || role === 'warehouse' || role === 'receiving' || role === 'cabinet') && (
                  <PagerPaneContent
                    sectionRole={role}
                    isActive
                    start={place.start}
                    allowedSections={allowedSections}
                    homeBadges={homeBadges}
                    orders={orders}
                    ordersReady={ordersReady}
                    waitingForLists={initialSync && !ordersReady}
                    products={products}
                    clients={clients}
                    clientPrices={clientPrices}
                    settings={settings}
                    receipts={receipts}
                    suppliers={suppliers}
                    online={online}
                    homeOnline={online && !connectSlow}
                    quickAddSignal={role === 'invoice' ? quickAddSignal : null}
                    saleDraft={saleDraft}
                    onClientsChanged={loadBootstrap}
                    onProductsChanged={loadBootstrap}
                    onOrdersChanged={refreshOrders}
                    onOfflineQueued={handleOfflineQueued}
                    onOrderSubmitting={handleOrderSubmitting}
                    onPrintLabels={handlePrintLabels}
                    onOpenRole={handleOpenRole}
                    onScan={handleOpenScan}
                    onSearch={handleOpenSearch}
                    networkUrls={networkUrls}
                    androidApp={androidApp}
                    staffKey={staffKey}
                    chat={chat}
                    onPasswordDone={handlePasswordDone}
                    onOpenChats={handleOpenChats}
                    onOpenReport={handleOpenReport}
                    onOpenOrder={handleOpenOrder}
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
                {role === 'stocktake' && (
                  <StocktakeView
                    stocktakes={stocktakes}
                    products={products}
                    onRefresh={refreshStocktakes}
                    onRefreshAll={loadBootstrap}
                    onNotify={notify}
                  />
                )}
                {role === 'owner' && (
                  <ReportsPanel startPeriod={place.start?.period} products={products} orders={orders} settings={settings} onNotify={notify} />
                )}
              </div>
            </section>
          )}
        </main>
      </div>

      {!chatOpen && (
        <nav
          ref={navRef}
          aria-label="Разделы"
          data-ios-dock=""
          className={`tabbar lg:hidden fixed z-30 inset-x-0 bottom-0 grid ${TAB_COLS[tabCount] || 'grid-cols-5'}`}
        >
          <i ref={pillRef} aria-hidden="true" className={`tabbar-pill ${PILL_WIDTH[tabCount] || 'w-1/5'}`}>
            <HStack as="span" className="tabbar-pill-inner absolute inset-y-0 inset-x-1 rounded-full" />
          </i>
          {tabItems.map((item, i) => (
            <Fragment key={item.key}>
              {scanTab && i === scanAt && scanButton}
              <TabButton
                tabIdx={i}
                section={item.key}
                icon={item.icon}
                label={item.key === 'chats' ? 'Чат' : item.shortLabel}
                badge={item.key === 'chats' ? item.badge : undefined}
                beta={item.key === 'chats'}
                active={i === activeIdx}
                current={inTabs ? role === item.key : item.key === 'home'}
                onClick={() => goSection(item.key)}
              />
            </Fragment>
          ))}
          {scanTab && tabItems.length <= scanAt && scanButton}
        </nav>
      )}
      {/* 21st.dev Global Command Palette (Ctrl+K) */}
      {acc.staff && (
        <PasswordModal
          open={passwordOpen}
          staff={acc.staff}
          onClose={() => setPasswordOpen(false)}
          onDone={handlePasswordDone}
        />
      )}

      <CommandPalette
        open={commandOpen}
        onOpenChange={changeSearch}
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

      {/* Индикатор pull-to-refresh (как в Telegram) */}
      {(tabPager.pullPx > 8 || tabPager.refreshing) && (
        <div
          aria-live="polite"
          className="pull-refresh-pill"
          style={{
            transform: `translate(-50%, ${Math.round(tabPager.refreshing ? 18 : Math.min(36, (tabPager.pullPx - 8) * 0.6))}px)`,
            opacity: tabPager.refreshing ? 1 : Math.min(1, tabPager.pullPx / 32)
          }}
        >
          <RefreshCw
            className={`h-4 w-4 text-accent ${tabPager.refreshing ? 'animate-spin' : ''}`}
            style={!tabPager.refreshing ? { transform: `rotate(${Math.round(tabPager.pullPx * 4)}deg)` } : undefined}
          />
          <span>{tabPager.refreshing ? 'Обновляем…' : tabPager.pullReady ? 'Отпустите' : 'Обновить'}</span>
        </div>
      )}

      {showScrollTop && !chatOpen && !openPage && (
        <button
          type="button"
          aria-label="Наверх"
          onClick={() => {
            haptic('tick');
            scrollCurrentToTop();
          }}
          className="scroll-top-fab"
        >
          <ArrowUp className="h-5 w-5" />
        </button>
      )}

      {/* Уведомления-баннеры через портал в body, чтобы быть поверх полноэкранного ScreenStack */}
      {createPortal(
        <div
          aria-live="polite"
          className={`fixed left-1/2 -translate-x-1/2 sm:left-auto sm:right-4 sm:translate-x-0 z-[70] space-y-2 w-[min(92vw,380px)] lg:w-[420px] pointer-events-none sm:top-[calc(0.5rem+env(safe-area-inset-top,0px))] ${
            openPage ? 'max-sm:top-[calc(56px+env(safe-area-inset-top,0px))]' : 'max-sm:top-[calc(0.5rem+env(safe-area-inset-top,0px))]'
          }`}
        >
          {toasts.map((t) => {
            return (
              <div
                key={t.id}
                onClick={() => dismissToast(t.id)}
                className={`${t.leaving ? 'toast-lift pointer-events-none' : 'toast-drop pointer-events-auto'} cursor-pointer toast-card rounded-[18px] px-4 py-3 flex items-start gap-3 shadow-[0_8px_30px_rgba(0,0,0,0.12)] ${
                  t.type === 'error' ? 'ring-1 ring-danger-line' : ''
                }`}
              >
                <ToastIcon key={t.turn} type={t.type} undoMs={t.action && UNDO_MS} />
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
        </div>,
        document.body
      )}
    </div>
  );
}

/** Кнопка нижнего меню: иконка мягко оживает при выборе вкладки */
function DockIcon({ section, fallback: Fallback, isActive }: { section: Role; fallback: typeof House; isActive: boolean }) {
  const prevActive = useRef(isActive);
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    if (isActive && !prevActive.current) {
      setPulse((n) => n + 1);
    }
    prevActive.current = isActive;
  }, [isActive]);

  const animClass =
    pulse === 0
      ? ''
      : section === 'home'
      ? 'dock-anim-home'
      : section === 'office'
      ? 'dock-anim-box'
      : section === 'chats'
      ? 'dock-anim-chat'
      : section === 'cabinet'
      ? 'dock-anim-gear'
      : 'dock-anim-home';

  if (section === 'home') {
    return (
      <svg key={pulse} aria-hidden="true" viewBox="0 0 24 24" className={`size-6 ${animClass}`} fill="currentColor">
        <path fillRule="evenodd" d="M9.35 2.3a4.6 4.6 0 0 1 5.3 0l6 4.2A4.4 4.4 0 0 1 22.5 10v7.7a4.8 4.8 0 0 1-4.8 4.8H6.3a4.8 4.8 0 0 1-4.8-4.8V10a4.4 4.4 0 0 1 1.85-3.5ZM8 18.5a.8.8 0 0 0 .8.8h6.4a.8.8 0 1 0 0-1.6H8.8a.8.8 0 0 0-.8.8Z" />
      </svg>
    );
  }
  if (section === 'office') {
    return (
      <svg key={pulse} aria-hidden="true" viewBox="0 0 24 24" className={`size-6 ${animClass}`} fill="currentColor">
        <path d="M10.1 1.7a4 4 0 0 1 3.8 0l7.4 4L12 10.8 2.7 5.7ZM1.7 7.2l9.4 5.1v10.5l-7.6-4.2a3.6 3.6 0 0 1-1.8-3.1Zm20.6 0v8.3a3.6 3.6 0 0 1-1.8 3.1l-7.6 4.2V12.3Z" />
      </svg>
    );
  }
  if (section === 'chats') {
    return (
      <svg key={pulse} aria-hidden="true" viewBox="0 0 24 24" className={`size-6 ${animClass}`} fill="currentColor">
        <path d="M7 2h10a5.5 5.5 0 0 1 5.5 5.5V14a5.5 5.5 0 0 1-5.5 5.5h-1.6l-2.5 3a1.2 1.2 0 0 1-1.8 0l-2.5-3H7A5.5 5.5 0 0 1 1.5 14V7.5A5.5 5.5 0 0 1 7 2Z" />
        <circle cx="7.4" cy="10.75" r="1.25" className="dock-chat-dot dock-dot-1" />
        <circle cx="12" cy="10.75" r="1.25" className="dock-chat-dot dock-dot-2" />
        <circle cx="16.6" cy="10.75" r="1.25" className="dock-chat-dot dock-dot-3" />
      </svg>
    );
  }
  return (
    <span key={pulse} className={`inline-flex ${animClass}`}>
      <NavIcon section={section} outline={Fallback} isActive className="size-6" />
    </span>
  );
}

function TabButton({
  tabIdx,
  section,
  icon,
  label,
  badge,
  beta = false,
  active,
  current,
  onClick
}: {
  tabIdx: number;
  section: Role;
  icon: typeof House;
  label: string;
  badge?: number;
  beta?: boolean;
  active: boolean;
  /** Открыт именно этот раздел, а не тот, что лежит внутри «Главной» */
  current: boolean;
  onClick: () => void;
}) {
  const scrubbed = useScrubbedTab();
  const lit = scrubbed === null ? active : scrubbed === tabIdx;
  return (
    <button
      type="button"
      data-tab-idx={tabIdx}
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
      data-lit={lit}
      className="tab-press relative z-10 h-16 flex flex-col items-center justify-center gap-0.5 font-medium cursor-pointer min-w-0"
    >
      <HStack as="span" hAlign="center" vAlign="center" className="relative size-6">
        <DockIcon section={section} fallback={icon} isActive={lit} />
        {beta && (
          <span className="tab-beta absolute -top-1.5 left-3.5 ring-2 ring-surface">
            БЕТА
          </span>
        )}
        {!!badge && (
          <HStack as="span" key={badge} hAlign="center" vAlign="center"
            className={`badge-pop tab-count absolute ${beta ? '-bottom-1 left-4' : '-top-1 left-4'} min-w-4 h-4 px-1 rounded-full leading-none font-bold tabular-nums bg-count text-white ring-2 ring-surface`}>
            {badge > 99 ? '99+' : badge}
          </HStack>
        )}
      </HStack>
      <small className="tab-caption text-inherit leading-tight">{label}</small>
    </button>
  );
}

export default App;
