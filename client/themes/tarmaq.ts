import { defineTheme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral';

const ONEST = {
  family: 'Onest Variable',
  fallbacks: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
};

export const tarmaqTheme = defineTheme({
  name: 'tarmaq',
  extends: neutralTheme,
  motion: {
    tempo: 0.95,
    character: 'crisp'
  },
  // Единая гарнитура для обычных и сенсорных экранов.
  typography: {
    body: ONEST,
    heading: ONEST
  },
  // Общие размеры и оформление экранов, навигации и сводок.
  localTokens: {
    '--tarmaq-switch-on': 'rgb(48 209 88)',
    '--tarmaq-switch-off': 'light-dark(rgb(209 209 214), rgb(72 72 74))',
    '--tarmaq-press-shade': 'light-dark(rgb(20 46 84 / 12%), rgb(255 255 255 / 15%))',
    '--tarmaq-press-release': '280ms',
    '--tarmaq-response': 'cubic-bezier(.22, .78, .24, 1)',
    '--tarmaq-success': 'var(--color-success)',
    '--tarmaq-warning': 'var(--color-warning)',
    '--tarmaq-warm-button': 'rgb(178 80 0)',
    '--tarmaq-action': 'rgb(47 107 234)',
    '--tarmaq-link': 'light-dark(rgb(47 107 234), rgb(104 177 255))',
    '--tarmaq-ink-secondary': 'light-dark(rgb(55 62 80), rgb(222 222 230))',
    '--tarmaq-faint': 'light-dark(rgb(107 117 136), rgb(158 158 170))',
    '--tarmaq-fill-2': 'light-dark(rgb(231 233 240), rgb(48 48 52))',
    '--tarmaq-row-hover': 'light-dark(rgb(247 248 251), rgb(44 44 48))',
    '--tarmaq-line-strong': 'light-dark(rgb(197 203 212), rgb(84 84 88))',
    '--tarmaq-accent-soft': 'light-dark(rgb(238 243 254), rgb(26 47 76))',
    '--tarmaq-accent-soft-2': 'light-dark(rgb(225 234 253), rgb(31 59 96))',
    '--tarmaq-accent-hover': 'light-dark(rgb(31 87 204), rgb(145 196 255))',
    '--tarmaq-success-soft': 'light-dark(rgb(229 244 245), rgb(15 51 48))',
    '--tarmaq-warning-soft': 'light-dark(rgb(255 243 224), rgb(62 42 17))',
    '--tarmaq-danger-soft': 'light-dark(rgb(253 236 236), rgb(71 29 34))',
    '--tarmaq-danger-soft-2': 'light-dark(rgb(250 217 221), rgb(90 34 40))',
    '--tarmaq-danger-line': 'light-dark(rgb(249 201 207), rgb(111 55 62))',
    '--tarmaq-screen-bottom': '7.25rem',
    '--tarmaq-dock-font': '"Onest Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    '--tarmaq-title-size': 'clamp(1.5rem, 7.4vw, 1.75rem)',
    '--tarmaq-title-spacing': '-0.035em',
    '--tarmaq-label-spacing': '-0.015em',
    '--tarmaq-dock-green': 'light-dark(rgb(22 166 87), rgb(48 209 88))',
    '--tarmaq-dock-icon': 'rgb(151 151 151)',
    '--tarmaq-dock-caption': 'light-dark(rgb(84 84 84), rgb(189 189 198))',
    '--tarmaq-hero': 'light-dark(rgb(203 226 253), rgb(24 48 78))',
    '--tarmaq-hero-footer': 'color-mix(in srgb, var(--color-background-surface) 60%, var(--tarmaq-hero))',
    '--tarmaq-hero-ink': 'light-dark(rgb(15 30 54), rgb(245 248 255))',
    '--tarmaq-icon-surface': 'light-dark(rgb(239 243 255), rgb(32 50 78))',
    '--tarmaq-illustration-blue': '#1C58EA',
    '--tarmaq-counter': '#E02D1A'
  },
  tokens: {
    '--color-accent': ['#2F6BEA', 'rgb(47 107 234)'],
    '--color-on-accent': ['#FFFFFF', '#FFFFFF'],
    '--color-text-accent': ['rgb(31 87 204)', '#7AA4F4'],
    '--color-background-body': ['rgb(244 245 249)', 'rgb(0 0 0)'],
    '--color-background-surface': ['#FFFFFF', 'rgb(28 28 30)'],
    '--color-background-card': ['#FFFFFF', 'rgb(28 28 30)'],
    '--color-background-muted': ['rgb(244 245 249)', 'rgb(44 44 46)'],
    '--color-border': ['rgb(228 231 238)', 'rgb(58 58 60)'],
    '--color-text-primary': ['rgb(22 26 37)', '#FFFFFF'],
    '--color-text-secondary': ['rgb(92 101 120)', 'rgb(175 175 187)'],
    '--color-success': ['#08707A', 'rgb(67 213 176)'],
    '--color-on-success': ['#FFFFFF', '#042F2E'],
    '--color-warning': ['#B25000', 'rgb(255 186 78)'],
    '--color-on-warning': ['#FFFFFF', '#451A03'],
    '--color-error': ['#C62828', 'rgb(255 111 111)'],
    '--color-on-error': ['#FFFFFF', '#FFFFFF'],
    '--color-info': ['#2F6BEA', '#5B8DEF'],
    '--color-on-info': ['#FFFFFF', '#FFFFFF'],
    // Графики: цвета тех же вещей, что и везде (Kaspi красный, наличные зелёные, карта синяя, долг оранжевый).
    // Оттенки подобраны так, чтобы любые два сегмента отличал и человек, который путает красный с зелёным
    '--color-data-categorical-red': ['#E02D1A', '#E02D1A'],
    '--color-data-categorical-blue': ['#2F6BEA', '#5B8DEF'],
    '--color-data-categorical-green': ['#14874E', '#14874E'],
    '--color-data-categorical-purple': ['#5B39A9', '#8F6FE0'],
    '--color-data-categorical-orange': ['#F5A420', '#F5A420'],
    '--color-data-categorical-teal': ['#048673', '#14B8A6'],
    '--color-data-neutral': ['#8E95A1', '#8E95A1'],
    // Плитки значков в «Кабинете»: одна светлота, белый рисунок виден на каждой (контраст от 3,5)
    '--color-icon-blue': ['#2F6BEA', '#5B8DEF'],
    '--color-icon-purple': ['#7C56D7', '#9A7BE6'],
    '--color-icon-cyan': ['#1A91C6', '#3FA9DB'],
    '--color-icon-gray': ['#606C81', '#8490A6'],
    '--radius-element': '1rem',
    '--radius-container': '1.5rem',
    '--size-element-sm': '36px',
    '--size-element-md': '44px',
    '--font-weight-normal': '380',
    '--font-weight-medium': '430',
    '--font-weight-semibold': '455',
    '--font-weight-bold': '520'
  },
  components: {
    switch: {
      base: { backgroundColor: 'var(--tarmaq-switch-off)', width: '3.25rem', height: '1.75rem' },
      'checked:checked': { backgroundColor: 'var(--tarmaq-switch-on)' }
    },
    'switch-thumb': { base: { width: '1.5rem', height: '1.5rem', backgroundColor: 'var(--color-white)' } },
    // Дорожка переключателя — плавная капсула в едином стиле Tarmaq
    'segmented-control': { base: { backgroundColor: 'var(--color-fill-2)', borderRadius: '9999px' } },
    'segmented-control-item': {
      base: { borderRadius: '9999px' },
      'selected:selected': { boxShadow: '0 1px 3px color-mix(in srgb, var(--color-navy) 10%, transparent)' }
    },
    // Дорожка полоски загрузки — фон Tarmaq под синим заполнением
    'progress-bar-track': { base: { backgroundColor: 'var(--color-fill-2)' } },
    // Строка списка: те же отступы от краёв, что у таблиц и групп форм
    item: { base: { paddingInline: '16px', paddingBlock: '10px', gap: '12px' } },
    // Кнопки под строкой, которую сдвинули пальцем, как в Telegram: цветная капсула (.swipe-pill), подпись под ней.
    // Втроём занимают 204px: на экране 320px остаток товара ещё виден
    'item-swipe-panel': { base: { backgroundColor: 'transparent', backgroundImage: 'none' } },
    'item-swipe-action': {
      base: { width: '68px', minWidth: '68px', paddingInline: '0px', gap: '4px', fontSize: '11px', fontWeight: '400' },
      'variant:neutral': { backgroundColor: 'transparent', color: 'var(--color-text-secondary)' }
    },
    // Поле даты — серая заливка без тёмной рамки, как у остальных полей (.t-input); рамка только у ошибки
    'date-input': {
      base: { backgroundColor: 'var(--color-fill)', borderColor: 'transparent' },
      'status:error': { borderColor: 'var(--color-error)' },
      'status:warning': { borderColor: 'var(--color-warning)' }
    }
  },
  adaptations: {
    rules: [
      // Телефон и ТСД: переключатели и поля той же высоты, что и кнопки рядом, — под палец
      { when: { pointer: 'coarse' }, value: { tokens: { '--size-element-sm': '44px', '--size-element-md': '48px' } } }
    ]
  }
});
