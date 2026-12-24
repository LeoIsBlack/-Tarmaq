import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { Role } from '../types';
import { backTarget, closeTop, pageDepth, type ShellPage } from './back';

function appleDevice() {
  return document.documentElement.dataset.app === 'ios' || /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const screen = () => document.querySelector<HTMLElement>('#app-shell > [data-ios-page]');
const dock = () => Array.from(document.querySelectorAll<HTMLElement>('#app-shell > [data-ios-dock]'));
const isMainTab = (role?: string) => role === 'invoice' || role === 'products' || role === 'office';
const tabTiming = { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' };

export function isHomeTabTransition(from: Role | undefined, to: Role) {
  return (from === 'home' && isMainTab(to)) || (to === 'home' && isMainTab(from));
}

// Сохраняем только страницы, к которым действительно можно вернуться. Копии вне DOM,
// без обработчиков React, запросов, окон и полей с паролями. 0 — главная, 1 — список.
type Preview = { content: HTMLElement; dock: Node[]; scroll: number; paneScroll: number };
const stack: Preview[] = [];
export const iosHomeScroll = () => stack[0]?.scroll ?? 0;

export function captureIosPage(role: Role) {
  if (!appleDevice() || reduceMotion()) return;
  const page = screen();
  if (!page || page.dataset.iosPage !== role) return;
  const activePane = page.querySelector<HTMLElement>('.tab-pager-pane[data-active="true"]');
  const content = page.cloneNode(true) as HTMLElement;
  delete content.dataset.iosPage;
  content.classList.remove('shadow-2xl');
  content.querySelectorAll('.ios-backdrop, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-closing], input[type="password"]')
    .forEach(el => el.remove());
  for (const el of content.querySelectorAll('[id], [autofocus]')) {
    el.removeAttribute('id');
    el.removeAttribute('autofocus');
  }
  stack[role === 'home' ? 0 : 1 + pageDepth()] = {
    content,
    dock: dock().map(el => el.cloneNode(true)),
    scroll: window.scrollY,
    paneScroll: activePane ? activePane.scrollTop : 0
  };
}

type Target = NonNullable<ReturnType<typeof backTarget>>;
type Slide = {
  front: HTMLElement;
  behind?: HTMLElement;
  tab: boolean;
  animations: Animation[];
  target: Target | null;
  progress: number;
  closing: boolean;
};

let slide: Slide | null = null;

function clearSlide() {
  if (!slide) return;
  slide.animations.forEach(a => a.cancel());
  slide.front.classList.remove('shadow-2xl');
  slide.behind?.remove();
  slide = null;
}

// Предыдущая страница сохраняет прокрутку списка, а нижнее меню привязано
// к её экрану и не прокручивается вместе со списком.
function layers(target: Target | null, preview: Preview | undefined) {
  const fullscreen = target instanceof HTMLElement;
  const front = fullscreen ? target : screen();
  if (!front || reduceMotion()) return null;
  const tab = typeof target === 'function' && isMainTab(front.dataset.iosPage) && !front.hasAttribute('data-home-flow');
  let behind: HTMLElement | undefined;
  if (fullscreen) {
    if (!front.hasAttribute('data-fullscreen-page')) return null;
  } else {
    if (!preview) return null;
    behind = document.createElement('section');
    behind.inert = true;
    behind.setAttribute('aria-hidden', 'true');
    behind.dataset.iosPreview = '';
    behind.className = 'fixed inset-0 overflow-hidden bg-navy pointer-events-none';
    const viewport = document.createElement('section');
    viewport.className = 'absolute inset-0 overflow-hidden';
    viewport.append(preview.content);
    behind.append(viewport, ...(tab ? [] : preview.dock));
    front.before(behind);
    viewport.scrollTop = preview.scroll;
    if (preview.paneScroll) {
      const clonedPane = behind.querySelector<HTMLElement>('.tab-pager-pane[data-active="true"]');
      if (clonedPane) clonedPane.scrollTop = preview.paneScroll;
    }
  }
  front.classList.add('shadow-2xl');
  slide = { front, behind, tab, animations: [], target, progress: 0, closing: false };
  return slide;
}

// У обеих страниц одна шкала. Верхняя всегда непрозрачна и проходит ровно
// столько же, сколько палец. Нижняя сдвигается медленнее и выходит из тени.
function frames(layer: Slide, from: number, to: number, timing: KeyframeAnimationOptions) {
  const range = [from, to];
  const animations = [layer.front.animate(
    range.map(p => ({ transform: `translate3d(${p * 100}%, 0, 0)` })), timing
  )];
  if (layer.behind && !layer.tab) {
    // Вкладки видны под сдвигаемой страницей. Её собственное меню уходит вниз,
    // освобождая место для основной кнопки. При отмене путь точно обратный.
    const hideAt = 0.22;
    const stops = Math.min(from, to) < hideAt && Math.max(from, to) > hideAt ? [from, hideAt, to] : range;
    const dockFrames = stops.map(p => ({
      offset: (p - from) / (to - from),
      hidden: Math.min(p / hideAt, 1),
      p
    }));
    for (const el of dock()) {
      animations.push(el.animate(dockFrames.map(({ p, offset, hidden }) => ({
        offset, opacity: 1 - hidden, transform: `translate3d(${p * 100}vw, ${hidden * 100}%, 0)`
      })), timing));
    }
    for (const bar of layer.front.querySelectorAll('.screen-bar, .pick-bar')) {
      animations.push(bar.animate(dockFrames.map(({ offset, hidden }) => ({
        offset, transform: `translateY(calc(var(--spacing) * ${16 * hidden}))`
      })), timing));
    }
  }
  if (layer.behind) {
    animations.push(layer.behind.animate(
      range.map(p => ({ transform: `translate3d(${(p - 1) * 28}%, 0, 0)` })), timing
    ));
    for (const el of layer.behind.children) {
      animations.push(el.animate(range.map(p => ({ opacity: 0.88 + p * 0.12 })), timing));
    }
  }
  return animations;
}

function settle(layer: Slide, back: boolean, velocity = 0, leave: () => void = closeTop) {
  layer.closing = back;
  const end = back ? 1 : 0;
  const distance = Math.abs(end - layer.progress);
  const finish = () => {
    if (slide !== layer) return;
    const shouldLeave = back && layer.target === backTarget();
    if (shouldLeave) flushSync(leave);
    if (slide === layer) clearSlide();
  };
  if (distance < 0.005 || reduceMotion()) return finish();
  // Учитываем оставшийся путь и скорость в ширинах экрана в секунду.
  const speed = Math.max(0, back ? velocity : -velocity);
  const quick = layer.tab || layer.front.dataset.iosPage === 'chats';
  const duration = Math.min(quick ? tabTiming.duration : 180 + distance * 230, Math.max(140, 1900 * distance / Math.max(1, speed)));
  const slope = Math.min(0.88, speed * duration * 0.28 / (distance * 1000));
  layer.animations.forEach(a => a.cancel());
  layer.animations = frames(layer, layer.progress, end, {
    duration, easing: quick ? tabTiming.easing : `cubic-bezier(.28,${slope},.26,1)`, fill: 'both'
  });
  layer.animations[0].onfinish = finish;
}

export function useIosNavigation(role: Role, page: ShellPage | null, inHomeFlow = false) {
  const previous = useRef({ role, depth: pageDepth(), inHomeFlow });
  useLayoutEffect(() => {
    if (!appleDevice()) return;
    const host = screen()?.parentElement;
    host?.setAttribute('data-ios-stack', '');
    return () => {
      gesture = null;
      clearSlide();
      stack.length = 0;
      host?.removeAttribute('data-ios-stack');
    };
  }, []);
  useLayoutEffect(() => {
    const from = previous.current;
    const depth = pageDepth();
    previous.current = { role, depth, inHomeFlow };
    if (role === from.role && depth === from.depth && inHomeFlow === from.inHomeFlow) return;
    const swiped = slide?.closing;
    clearSlide();
    const level = role === 'home' ? 0 : depth + 1;
    // При возврате React снова добавляет крупный заголовок, и WebKit смещает
    // прокрутку на его высоту. Сверяем позицию уже после появления заголовка.
    if (role === from.role && depth < from.depth && stack[level]) {
      window.scrollTo(0, stack[level].scroll);
    }
    if (stack.length > level) stack.length = level;
    // Вкладки переключаются сразу. Копия главной нужна только при движении пальцем.
    // После завершённого свайпа экран уже на месте — второй переход не запускаем.
    const isTabSwitch =
      !inHomeFlow &&
      !from.inHomeFlow &&
      (isHomeTabTransition(from.role, role) || (from.role === 'chats' && role === 'home') || (!appleDevice() && role === 'chats'));
    if (isTabSwitch) {
      if (swiped || reduceMotion()) return;
      const main = screen()?.querySelector('main');
      if (!main || main.querySelector('[role="dialog"]') || main.querySelector('.tab-pager:not([hidden])')) return;
      const animation = main.animate([
        { transform: `translate3d(${role === 'home' || depth < from.depth ? -4 : 4}%, 0, 0)`, opacity: 0.55 },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 }
      ], tabTiming);
      return () => animation.cancel();
    }
    if (!appleDevice()) return;
    if ((from.role === 'home' || (from.role === role && depth > from.depth)) && !(backTarget() instanceof Element)) {
      const layer = layers(null, stack[level - 1]);
      if (layer) {
        layer.progress = 1;
        settle(layer, false);
      }
    }
  }, [role, page, inHomeFlow]);
}

type Phase = 'start' | 'move' | 'finish' | 'cancel';

function begin(target: Target) {
  // Если потянули во время входа или возврата на место, подхватываем текущую позицию.
  const resume = slide && (slide.target === target || (slide.target === null && !(target instanceof Element)))
    ? slide.front.getBoundingClientRect().left / window.innerWidth
    : 0;
  clearSlide();
  const layer = layers(target, stack[pageDepth()]);
  if (layer) layer.progress = resume;
  return layer;
}

// Старое приложение может прислать «Назад» сразу после того же touchend.
// В этом случае сохраняем решение пользователя, включая отмену.
let lastTouchEnd = -Infinity;
export function legacyIosBack() {
  return performance.now() - lastTouchEnd < 350 || iosBack();
}

// Кнопка в шапке и системная история Safari.
export function iosBack(leave?: () => void) {
  if (gesture || slide?.closing) return true;
  const target = appleDevice() && backTarget();
  const tab = typeof target === 'function' && isMainTab(screen()?.dataset.iosPage) && !screen()?.hasAttribute('data-home-flow');
  const layer = target && !tab ? begin(target) : null;
  if (layer) settle(layer, true, 0, leave);
  else if (leave) leave();
  else return closeTop();
  return true;
}

type Source = 'touch' | 'native';
let gesture: { target: Target; start: number; source: Source } | null = null;

// UIKit забирает жест у WebKit, когда срабатывает системный распознаватель края.
// Поздний touchcancel не должен прервать уже начавшийся жест UIKit.
export function edgeBack(phase: Phase, progress: number, velocity = 0) {
  driveBack('native', phase, progress, velocity);
}

function driveBack(source: Source, phase: Phase, progress: number, velocity = 0) {
  if (phase === 'start') {
    if (gesture?.source === 'native' && source === 'touch') return;
    if (gesture?.source === 'touch' && source === 'native') clearSlide();
    gesture = null;
    const target = backTarget();
    if (target && !slide?.closing) {
      const layer = begin(target);
      gesture = { target, start: layer?.progress ?? 0, source };
      if (layer) {
        layer.animations = frames(layer, 0, 1, { duration: 1000, fill: 'both' });
        layer.animations.forEach(a => a.pause());
      }
    }
  }
  if (!gesture || gesture.source !== source) return;
  const layer = slide?.target === gesture.target && !slide.closing ? slide : null;
  if (layer && phase !== 'cancel') {
    layer.progress = Math.min(1, Math.max(0, gesture.start + progress));
    for (const a of layer.animations) a.currentTime = layer.progress * 1000;
  }
  if (phase === 'move' || phase === 'start') return;
  const commit = phase === 'finish' && gesture.target === backTarget();
  gesture = null;
  if (layer) settle(layer, commit, velocity);
  else if (commit) closeTop();
}

// Поля ввода, ползунки, свайп-пейджер вкладок и горизонтальные списки сохраняют свои жесты.
function handlesHorizontalDrag(target: EventTarget | null) {
  if (!(target instanceof Element)) return true;
  if (target.closest('input, textarea, select, [contenteditable], [role="slider"], .hold-btn, .tabbar, .ios-sheet-grab, .tab-pager')) return true;
  for (let el: Element | null = target; el && !el.hasAttribute('data-ios-page'); el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

// В том числе в старом приложении, где нативная команда приходит только после отпускания.
export function installIosSwipe() {
  if (!appleDevice()) return;
  let start: { x: number; y: number; target: Target } | null = null;
  let moving = false;
  let lastX = 0;
  let lastTime = 0;
  let speed = 0;
  const reset = () => {
    window.removeEventListener('touchmove', move);
    window.removeEventListener('touchend', end);
    moving = false;
    start = null;
  };
  const cancel = () => {
    if (moving) driveBack('touch', 'cancel', 0);
    reset();
  };
  window.addEventListener('touchstart', e => {
    cancel();
    lastTouchEnd = -Infinity;
    const touch = e.touches[0];
    if (e.touches.length !== 1 || touch.clientX > window.innerWidth / 2 || slide?.closing || gesture) return;
    const target = backTarget();
    if (!target || handlesHorizontalDrag(e.target)) return;
    if (target instanceof Element && !target.hasAttribute('data-fullscreen-page')) return;
    start = { x: touch.clientX, y: touch.clientY, target };
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end, { passive: false });
    lastX = touch.clientX;
    lastTime = e.timeStamp;
    speed = 0;
  }, { passive: true });
  function move(e: TouchEvent) {
    if (!start) return;
    if (gesture?.source === 'native') return reset();
    if (!e.cancelable || e.defaultPrevented || e.touches.length !== 1) return cancel();
    const touch = e.touches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (!moving) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
      if (dx <= Math.abs(dy) * 1.25 || start.target !== backTarget()) return cancel();
      moving = true;
      driveBack('touch', 'start', 0);
    }
    e.preventDefault();
    speed = (touch.clientX - lastX) / Math.max(1, e.timeStamp - lastTime);
    lastTime = e.timeStamp;
    lastX = touch.clientX;
    driveBack('touch', 'move', dx / window.innerWidth);
  }
  function end(e: TouchEvent) {
    if (moving && start && gesture?.source === 'touch') {
      if (e.cancelable) e.preventDefault();
      lastTouchEnd = performance.now();
      const progress = (lastX - start.x) / window.innerWidth;
      // Остановка пальца гасит инерцию. Решение принимается только при отпускании.
      const velocity = e.timeStamp - lastTime < 100 ? speed * 1000 / window.innerWidth : 0;
      const finish = velocity > -0.3 && (progress >= 0.5 || (progress >= 0.18 && velocity > 1.3));
      driveBack('touch', finish ? 'finish' : 'cancel', progress, velocity);
    }
    reset();
  }
  window.addEventListener('touchcancel', cancel);
  window.addEventListener('blur', cancel);
  window.addEventListener('popstate', cancel, true);
}
