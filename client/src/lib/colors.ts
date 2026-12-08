/**
 * Палитра Tarmaq для мест, где нужен цвет в коде (SVG-логотип, QR, canvas).
 * Значения совпадают с @theme в index.css — меняйте в обоих местах.
 * В разметке используйте классы: text-ink, bg-accent, border-line…
 */
export const COLORS = {
  ink: '#1D1D1F',
  muted: '#6E6E73',
  accent: '#2F6BEA',
  success: '#0A7C86',
  warning: '#F57C00',
  danger: '#E53935',
  white: '#FFFFFF',
  black: '#000000'
} as const;
