import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { backTarget, type ShellPage } from '../lib/back';
import { bindEdgeSwipe } from '../lib/edgeSwipe';
import { registerShellEdge } from '../lib/iosNavigation';
import { activeScroll } from '../lib/keyboard';
import { requestAppBack } from '../lib/router';
import type { Role } from '../types';

/** Показываем под пальцем живую главную вкладку или список, из которого открыли запись.
 * Шапка и нижнее меню общие для разделов и остаются на своих местах. */
export function ShellSwipe({ role, page }: { role: Role; page: ShellPage | null }) {
  const [preview, setPreview] = useState<ReactNode>(null);
  const previewRef = useRef<HTMLElement>(null);
  const dimRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const shell = document.getElementById('app-shell');
    const pager = shell?.querySelector<HTMLElement>('.tab-pager');
    const home = pager?.querySelector<HTMLElement>('[data-pane-idx="0"]');
    const dim = dimRef.current;
    if (!shell || !pager || !home || !dim) return;

    const swipe = bindEdgeSwipe(shell, () => {
      const target = backTarget();
      if (!target || document.querySelector('[data-screen-stack], [data-closing]')) return null;
      const valid = () => target === backTarget() && !document.querySelector('[data-screen-stack]');
      const commit = () => flushSync(() => requestAppBack('swipe'));
      if (target instanceof Element) {
        if (!(target instanceof HTMLElement) || !target.hasAttribute('data-fullscreen-page')) return null;
        return { top: target, valid, commit };
      }
      const top = shell.querySelector<HTMLElement>('[data-section-body], [data-pane-idx][data-active="true"]');
      if (!top || (!page && role === 'home')) return null;
      const header = shell.querySelector<HTMLElement>('.shell-bar');
      const headerHeight = (header?.offsetHeight ?? 0) + 'px';
      const wasHidden = pager.hidden;
      const scroll = activeScroll();
      let under: HTMLElement;
      if (page) {
        if (target !== page) return null;
        flushSync(() => setPreview(page.preview()));
        if (!previewRef.current) return null;
        under = previewRef.current;
        under.style.top = headerHeight;
        under.scrollTop = page.returnScroll();
      } else {
        if (wasHidden) {
          pager.classList.add('swipe-home');
          pager.style.top = headerHeight;
          pager.hidden = false;
        }
        home.style.visibility = 'visible';
        under = home;
      }
      dim.style.top = headerHeight;
      dim.hidden = false;
      top.classList.add('swipe-front');
      return {
        top, under, dim, scroll, valid, commit,
        cleanup() {
          top.classList.remove('swipe-front');
          dim.hidden = true;
          if (page) {
            under.hidden = true;
            setPreview(null);
          } else {
            home.style.visibility = '';
            if (wasHidden) {
              pager.hidden = pager.hasAttribute('inert');
              pager.style.top = '';
              pager.classList.remove('swipe-home');
            }
          }
        }
      };
    });
    const unregister = registerShellEdge(swipe.onNativeEdge);
    return () => {
      unregister();
      swipe.dispose();
    };
  }, [role, page]);

  return (
    <>
      {preview && (
        <section ref={previewRef} inert aria-hidden="true" className="fixed inset-x-0 bottom-0 overflow-y-auto bg-fill">
          <section className={role === 'chats' ? 'h-full pb-(--tabbar-clear)' : 'screen-fill min-h-full px-3 pt-1 pb-(--screen-bottom) sm:px-6'}>
            {preview}
          </section>
        </section>
      )}
      <section ref={dimRef} aria-hidden="true" hidden className="fixed inset-x-0 bottom-0 z-1 bg-navy pointer-events-none" />
    </>
  );
}
