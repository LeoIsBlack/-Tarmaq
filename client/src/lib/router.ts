import { useSyncExternalStore } from 'react';
import type { Role } from '../types';
import { closeTop, openOverlays } from './back';

/** Человекочитаемые URL для разделов приложения */
const ROLE_TO_PATH: Record<Role, string> = {
  home: '/',
  invoice: '/sales',
  products: '/products',
  office: '/orders',
  warehouse: '/warehouse',
  receiving: '/receiving',
  labels: '/labels',
  stocktake: '/stocktake',
  chats: '/chats',
  owner: '/reports',
  cabinet: '/settings'
};

const PATH_TO_ROLE: Record<string, Role> = Object.fromEntries(
  Object.entries(ROLE_TO_PATH).map(([role, path]) => [path, role as Role])
);

export interface RouteState {
  role: Role;
  /** Вложенные сегменты внутри раздела, например ['company'] для /settings/company */
  stack: string[];
  pathname: string;
}

interface HistoryTag {
  tarmaqSeq?: number;
}

export function isPassPathname(pathname: string): boolean {
  return /^\/pass\/.+$/.test(pathname);
}

export function parsePathname(pathname: string): RouteState {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/' || isPassPathname(clean)) {
    return { role: 'home', stack: [], pathname: clean };
  }
  const parts = clean.split('/').filter(Boolean);
  const base = `/${parts[0]}`;
  const role = PATH_TO_ROLE[base];
  if (!role) {
    return { role: 'home', stack: [], pathname: '/' };
  }
  return {
    role,
    stack: parts.slice(1).map((s) => decodeURIComponent(s)),
    pathname: clean
  };
}

export function buildPathname(role: Role, stack: readonly string[] = []): string {
  const base = ROLE_TO_PATH[role] || '/';
  if (stack.length === 0) return base;
  const tail = stack.map((s) => encodeURIComponent(s)).join('/');
  return base === '/' ? `/${tail}` : `${base}/${tail}`;
}

function readSeq(): number {
  const st = window.history.state as HistoryTag | null;
  return typeof st?.tarmaqSeq === 'number' ? st.tarmaqSeq : 0;
}

let currentRoute: RouteState =
  typeof window !== 'undefined' ? parsePathname(window.location.pathname) : { role: 'home', stack: [], pathname: '/' };
let currentSeq = typeof window !== 'undefined' ? readSeq() : 0;
let suppressPopCount = 0;
/** Что сделать, когда history.forward() действительно завершится: back() до этого его отменяет, и адрес застревает */
let afterForward: (() => void) | null = null;
let skipNextStackExitAnim = false;
/** Уходим из вложенных экранов в другой раздел: история ещё отматывается, адрес запишем, когда она остановится */
let leavingStack = false;

function setRoute(role: Role, stack: readonly string[]): void {
  currentRoute = { role, stack: [...stack], pathname: buildPathname(role, stack) };
  emitRoute();
}

/**
 * Снять из истории записи вложенных экранов (Сотрудники → карточка) перед уходом в другой раздел,
 * иначе «Назад» оттуда снова открыл бы карточку. Пока история отматывается, следующие переходы меняют
 * только currentRoute, а в адрес попадает последний из них.
 */
function leaveStack(depth: number): void {
  leavingStack = true;
  suppressPopCount += 1;
  afterForward = () => {
    leavingStack = false;
    const { role, stack } = currentRoute;
    const base = buildPathname(role);
    if (currentSeq === 0 && role !== 'home' && base !== window.location.pathname) {
      currentSeq = 1;
      window.history.pushState({ tarmaqSeq: 1 }, '', base);
    } else {
      window.history.replaceState({ tarmaqSeq: currentSeq }, '', base);
    }
    stack.forEach((_, i) => {
      currentSeq += 1;
      window.history.pushState({ tarmaqSeq: currentSeq }, '', buildPathname(role, stack.slice(0, i + 1)));
    });
  };
  window.history.go(-depth);
}

const routeListeners = new Set<() => void>();
function emitRoute() {
  for (const fn of routeListeners) fn();
}

export function useRoute(): RouteState {
  return useSyncExternalStore(
    (cb) => {
      routeListeners.add(cb);
      return () => routeListeners.delete(cb);
    },
    () => currentRoute
  );
}

export function getRoute(): RouteState {
  return currentRoute;
}

/** Стек экранов сообщает, нужно ли пропустить анимацию закрытия после уже завершённого свайпа */
export function consumeSkipStackExitAnim(): boolean {
  const val = skipNextStackExitAnim;
  skipNextStackExitAnim = false;
  return val;
}

export interface StackBackController {
  /** Количество экранов в активном стеке */
  depth: number;
  /** Запрос закрытия верхнего экрана. source='swipe' — экран уже доехал свайпом до правого края */
  requestPop: (source: 'ui' | 'swipe' | 'system') => Promise<boolean> | boolean;
  /** Проброс жеста от края из старой нативной iOS-оболочки (если она активна) */
  onNativeEdge?: (phase: 'start' | 'move' | 'finish' | 'cancel', progress: number, velocity: number) => boolean;
}

let activeStack: StackBackController | null = null;

export function registerStackController(ctrl: StackBackController | null): () => void {
  activeStack = ctrl;
  return () => {
    if (activeStack === ctrl) activeStack = null;
  };
}

export function getActiveStackController(): StackBackController | null {
  return activeStack;
}

/** Переход к разделу нижнего/бокового меню (без накопления бесконечной истории между вкладками) */
export function syncRoleUrl(role: Role, stack: readonly string[] = []): void {
  if (typeof window === 'undefined' || isPassPathname(window.location.pathname)) return;
  if (leavingStack) {
    setRoute(role, stack);
    return;
  }
  const extra = Math.min(currentRoute.stack.length, currentSeq);
  if (stack.length === 0 && extra > 0) {
    setRoute(role, stack);
    leaveStack(extra);
    return;
  }
  const nextPath = buildPathname(role, stack);
  if (nextPath === window.location.pathname && stack.length === currentRoute.stack.length) {
    currentRoute = { role, stack: [...stack], pathname: nextPath };
    return;
  }

  if (role === 'home' && stack.length === 0) {
    // Номер записи не сбрасываем: следующая вкладка заменит эту же запись,
    // иначе каждый заход на «Главную» добавлял бы в историю ещё один пустой шаг «Назад»
    window.history.replaceState({ tarmaqSeq: currentSeq }, '', '/');
  } else if (currentSeq === 0 && stack.length === 0) {
    // Первый уход с главной: создаём ровно одну запись, чтобы системный «Назад» вернул на главную
    currentSeq = 1;
    window.history.pushState({ tarmaqSeq: 1 }, '', nextPath);
  } else if (stack.length === 0) {
    // Переключение между корневыми вкладками не плодит историю вкладок
    window.history.replaceState({ tarmaqSeq: Math.max(1, currentSeq) }, '', nextPath);
  } else {
    currentSeq += 1;
    window.history.pushState({ tarmaqSeq: currentSeq }, '', nextPath);
  }

  currentRoute = { role, stack: [...stack], pathname: nextPath };
  emitRoute();
}

/** Открыть новый экран поверх текущего в стеке раздела (Кабинет → Реквизиты, Сотрудники → Карточка) */
export function pushStackPath(role: Role, nextStack: readonly string[]): void {
  if (typeof window === 'undefined' || nextStack.length === 0) return;
  if (leavingStack) {
    setRoute(role, nextStack);
    return;
  }
  const nextPath = buildPathname(role, nextStack);
  if (nextPath === window.location.pathname) return;
  currentSeq += 1;
  window.history.pushState({ tarmaqSeq: currentSeq }, '', nextPath);
  currentRoute = { role, stack: [...nextStack], pathname: nextPath };
  emitRoute();
}

/** Снять один верхний экран из URL и истории. afterSwipe=true отключает повторную анимацию закрытия */
export function popStackPath(opts?: { afterSwipe?: boolean }): void {
  if (typeof window === 'undefined') return;
  if (opts?.afterSwipe) skipNextStackExitAnim = true;

  if (currentRoute.stack.length === 0) return;
  const parentStack = currentRoute.stack.slice(0, -1);
  const parentPath = buildPathname(currentRoute.role, parentStack);
  if (leavingStack) {
    setRoute(currentRoute.role, parentStack);
    return;
  }

  if (currentSeq > 0) {
    suppressPopCount += 1;
    currentSeq = Math.max(0, currentSeq - 1);
    currentRoute = { role: currentRoute.role, stack: parentStack, pathname: parentPath };
    emitRoute();
    window.history.back();
  } else {
    // Страницу открыли сразу по прямой ссылке /settings/company — заменяем URL без выхода из вкладки браузера
    window.history.replaceState({ tarmaqSeq: 0 }, '', parentPath);
    currentRoute = { role: currentRoute.role, stack: parentStack, pathname: parentPath };
    emitRoute();
  }
}

/**
 * Закрыть экран после сохранения, только если он всё ещё сверху: пока сервер отвечал,
 * человек мог уйти сам, и второе «Назад» закрыло бы уже другой экран.
 */
export function popStackScreen(stackKey: string): void {
  if (currentRoute.stack.join('/') === stackKey) popStackPath();
}

/** Адрес ведёт на экран, которого нет или который закрыт доступом: оставляем только открывшуюся часть */
export function replaceStackPath(role: Role, stack: readonly string[]): void {
  if (typeof window === 'undefined') return;
  if (leavingStack) {
    setRoute(role, stack);
    return;
  }
  const nextPath = buildPathname(role, stack);
  window.history.replaceState({ tarmaqSeq: currentSeq }, '', nextPath);
  currentRoute = { role, stack: [...stack], pathname: nextPath };
  emitRoute();
}

const OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/**
 * Единая функция «Назад» для стрелки в шапке, свайпа от края, кнопки браузера и системного «Назад» Android.
 * Возвращает true, если что-то закрыли или обрабатываем; false — мы уже на главном экране, можно выходить.
 */
export function requestAppBack(source: 'ui' | 'swipe' | 'system' = 'ui'): boolean {
  // 1. Сначала закрываем верхнюю шторку, модальное окно или раскрытый список
  if (openOverlays(OVERLAY_SELECTOR).length > 0) {
    return closeTop();
  }

  // 2. Затем верхний экран полноэкранного стека (с проверкой несохранённых данных)
  if (activeStack && activeStack.depth > 0) {
    void activeStack.requestPop(source);
    return true;
  }

  // 3. Остальные внутренние страницы разделов (useShellPage) и возврат на «Главную»
  return closeTop();
}

let routerInstalled = false;

/** Инициализация роутера и перехвата системной кнопки «Назад» браузера (popstate) */
export function installRouter(): void {
  if (routerInstalled || typeof window === 'undefined') return;
  routerInstalled = true;

  window.history.scrollRestoration = 'manual';
  if (!isPassPathname(window.location.pathname)) {
    const initial = parsePathname(window.location.pathname);
    const st = window.history.state as HistoryTag | null;
    currentSeq = typeof st?.tarmaqSeq === 'number' ? st.tarmaqSeq : 0;
    window.history.replaceState({ tarmaqSeq: currentSeq }, '', initial.pathname);
    currentRoute = initial;
  }

  window.addEventListener('popstate', () => {
    if (suppressPopCount > 0) {
      suppressPopCount -= 1;
      currentSeq = readSeq();
      const next = afterForward;
      afterForward = null;
      next?.();
      return;
    }

    // Если поверх открыта шторка/диалог — возвращаем URL вперёд и закрываем только шторку
    if (openOverlays(OVERLAY_SELECTOR).length > 0) {
      suppressPopCount += 1;
      window.history.forward();
      closeTop();
      return;
    }

    // Если открыт экран в ScreenStack — проводим через его анимацию и проверку «Выйти без сохранения?»
    if (activeStack && activeStack.depth > 0) {
      const next = parsePathname(window.location.pathname);
      if (next.role === currentRoute.role && next.stack.length < currentRoute.stack.length) {
        // Откатываем запись истории вперёд, чтобы ScreenStack сам плавно закрыл экран (или оставил при отмене)
        suppressPopCount += 1;
        afterForward = () => void activeStack?.requestPop('system');
        window.history.forward();
        return;
      }
    }

    currentSeq = readSeq();
    currentRoute = parsePathname(window.location.pathname);
    emitRoute();
  });
}

