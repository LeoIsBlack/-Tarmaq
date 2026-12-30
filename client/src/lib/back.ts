import { activeScroll } from './keyboard';
/*
  «Назад»: кнопка в шапке, кнопка телефона или ТСД, жест от края экрана, кнопка браузера.
  Сначала закрывается верхнее окно, потом открытая страница раздела (приёмка, накладная на складе),
  потом раздел — на главный экран, и только когда закрывать нечего — сама программа.
*/
import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

/* ---------------- Страница внутри раздела ---------------- */

export interface ShellPage {
  title: string;
  onBack: () => void;
  preview: () => ReactNode;
  returnScroll: () => number;
}

// Страница может открыть следующую (отчёт → история одного товара): «Назад» снимает их по одной
let pages: ShellPage[] = [];
const topPage = () => (pages.length ? pages[pages.length - 1] : null);
const listeners = new Set<() => void>();

function setPages(next: ShellPage[]) {
  pages = next;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Что сейчас открыто внутри раздела: шапка показывает кнопку «Назад» и название */
export const useOpenPage = () => useSyncExternalStore(subscribe, topPage);

// Где остановились в списке: вернулись со страницы — список на том же месте
const scrollPositions = new WeakMap<Element, number>();
document.addEventListener(
  'scroll',
  (event) => {
    const el = event.target;
    if (el instanceof HTMLElement && (el.id === 'root' || el.hasAttribute('data-pane-idx'))) {
      scrollPositions.set(el, el.scrollTop);
    }
  },
  { capture: true, passive: true }
);

/**
 * Раздел открыл внутреннюю страницу: title — в шапке, onBack — вернуться к списку. null — открыт список.
 * При переключении между вкладками привязывается строго к контейнеру своей вкладки и не портит прокрутку соседней.
 */
export function useShellPage(title: string | null, onBack: () => void, preview: () => ReactNode) {
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const backRef = useRef(onBack);
  backRef.current = onBack;
  const open = title !== null;

  useLayoutEffect(() => {
    if (title === null) return;
    const own: ShellPage = {
      title,
      onBack: () => backRef.current(),
      preview: () => previewRef.current(),
      returnScroll: () => returnTo.current ?? 0
    };
    setPages([...pages, own]);
    return () => setPages(pages.filter((p) => p !== own));
  }, [title]);

  const ownBoxRef = useRef<HTMLElement | null>(null);
  const returnTo = useRef<number | null>(null);
  const pausedSubScroll = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (open) {
      const box = activeScroll();
      // Возврат на вкладку, где внутренняя страница уже была открыта: восстанавливаем её прокрутку
      if (returnTo.current !== null && ownBoxRef.current === box) {
        if (pausedSubScroll.current !== null) {
          box.scrollTop = pausedSubScroll.current;
          scrollPositions.set(box, box.scrollTop);
          pausedSubScroll.current = null;
        }
        return;
      }
      ownBoxRef.current = box;
      returnTo.current = scrollPositions.get(box) ?? box.scrollTop;
      pausedSubScroll.current = null;
      scrollPositions.set(box, 0);
      box.scrollTop = 0;
    } else if (returnTo.current !== null) {
      const ownBox = ownBoxRef.current;
      const currentActiveBox = activeScroll();
      // Если контейнер сменился — пользователь просто переключил вкладку; сохраняем обе прокрутки нетронутыми
      if (ownBox && ownBox !== currentActiveBox) {
        pausedSubScroll.current = scrollPositions.get(ownBox) ?? ownBox.scrollTop;
        return;
      }
      const targetBox = ownBox || currentActiveBox;
      targetBox.scrollTop = returnTo.current;
      scrollPositions.set(targetBox, targetBox.scrollTop);
      returnTo.current = null;
      pausedSubScroll.current = null;
      ownBoxRef.current = null;
    }
  }, [open]);
}

/* ---------------- Главный экран ---------------- */

let goHome: (() => void) | null = null;

/** Открыт раздел: «Назад» ведёт на главный экран. null — мы уже на нём */
export function setHomeBack(fn: (() => void) | null) {
  goHome = fn;
}

/* ---------------- Закрыть верхнее ---------------- */

const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

// При отмене или смене окна под пальцем нельзя закрывать уже другую страницу.
export function backTarget() {
  return openOverlays(OVERLAYS).pop() ?? topPage() ?? goHome;
}

export const pageDepth = () => pages.length;

/** Открытые окна и списки, верхнее — последнее. Закрытый календарь держит свои списки в странице невидимыми, их не считаем */
export const openOverlays = (selector: string): Element[] =>
  Array.from(document.querySelectorAll(selector)).filter((el) => el.getClientRects().length > 0);

let stubborn: Element | null = null;

/** true — «Назад» что-то закрыл; false — закрывать нечего */
export function closeTop(): boolean {
  const top = openOverlays(OVERLAYS).pop() ?? null;
  if (!top) {
    stubborn = null;
    const page = topPage();
    const leave = page ? page.onBack : goHome;
    if (!leave) return false;
    leave();
    return true;
  }
  // Окно не закрылось от прошлого «Назад» (не слушает Esc) — не держим человека внутри
  if (top === stubborn && top.isConnected) {
    stubborn = null;
    return false;
  }
  const active = document.activeElement;
  const target =
    active && active !== document.body && (top.contains(active) || top.getAttribute('role') === 'listbox')
      ? active
      : top;
  const ignored = target.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true })
  );
  // Окно ответило на Esc, но осталось (закрылся шаг внутри него) — это не «застряло»
  stubborn = ignored ? top : null;
  return true;
}

/**
 * Закрыть все окна перед сменой раздела. React убирает окно не в тот же миг, поэтому ждём каждое через flushSync:
 * иначе цикл бесконечно закрывал бы одно и то же окно и программа зависала. Предел — на случай окна, которое не слушает Esc.
 */
export function closeAllOverlays(): void {
  for (let i = 0; i < 12 && openOverlays(OVERLAYS).length > 0; i++) {
    if (!flushSync(closeTop)) return;
  }
}

/* ---------------- Кнопка «Назад» браузера ---------------- */

/**
 * В браузере «Назад» при открытом окне увела бы со страницы, и всё введённое пропало бы.
 * Пока что-то открыто, держим в истории одну свою запись: «Назад» снимает её, а мы закрываем верхнее окно.
 * В приложении для Android это не нужно: там «Назад» сразу приходит в closeTop.
 */
export function installBrowserBack(onBack = closeTop): void {
  const isOurs = () => Boolean((window.history.state as { tarmaqBack?: boolean } | null)?.tarmaqBack);
  const somethingOpen = () =>
    goHome !== null || pages.length > 0 || openOverlays('[role="dialog"], [role="alertdialog"]').length > 0;
  // Место в списке возвращаем сами (useShellPage): браузер запомнил бы прокрутку уже открытой страницы
  window.history.scrollRestoration = 'manual';
  let ours = isOurs();
  let removing = false;

  const sync = () => {
    if (somethingOpen()) {
      if (ours) return;
      window.history.pushState({ tarmaqBack: true }, '');
      ours = true;
    } else if (ours && !removing) {
      // Всё закрыли кнопками — снимаем и запись, иначе «Назад» один раз сработает впустую
      if (isOurs()) {
        removing = true;
        window.history.back();
      } else {
        ours = false;
      }
    }
  };

  let timer = 0;
  const schedule = () => {
    if (timer) return;
    timer = window.setTimeout(() => {
      timer = 0;
      sync();
    }, 120);
  };

  window.addEventListener('popstate', () => {
    ours = isOurs();
    if (removing) removing = false;
    else onBack();
    schedule();
  });
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
}
