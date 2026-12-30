import type { UIEvent } from 'react';

/** Масштаб меняется вместе с прокруткой, без изменения высоты строки и области нажатия кнопок. */
export function updateScrollHeader(header: HTMLElement | null, scrollTop: number) {
  if (!header) return;
  const progress = Math.min(1, Math.max(0, scrollTop / 112)).toFixed(3);
  if (header.style.getPropertyValue('--header-progress') !== progress) {
    header.style.setProperty('--header-progress', progress);
  }
  header.toggleAttribute('data-scrolled', scrollTop > 2);
}

/** У полноэкранных карточек шапка и прокручиваемая область соседствуют. */
export function onScreenScroll(event: UIEvent<HTMLElement>) {
  const body = event.currentTarget;
  const header = body.previousElementSibling;
  if (header instanceof HTMLElement) updateScrollHeader(header, body.scrollTop);
}
