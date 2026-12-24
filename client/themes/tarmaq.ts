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
    tempo: 0.8,
    character: 'crisp'
  },
  // Шрифт — здесь, а не токенами: блок Astryx для сенсорных экранов повторяет шрифт темы-родителя
  // и на телефонах и ТСД перебивал Onest
  typography: {
    body: ONEST,
    heading: ONEST
  },
  tokens: {
    '--color-accent': ['#2F6BEA', '#5B8DEF'],
    '--color-on-accent': ['#FFFFFF', '#FFFFFF'],
    '--color-text-accent': ['#2F6BEA', '#7AA4F4'],
    '--color-background-body': ['#EEF0F3', '#0F1E36'],
    '--color-background-surface': ['#FFFFFF', '#162642'],
    '--color-background-card': ['#FFFFFF', '#1B2D4C'],
    '--color-background-muted': ['#EEF0F3', '#1B2D4C'],
    '--color-border': ['#DCE0E6', '#293E63'],
    '--color-text-primary': ['#1D1D1F', '#FFFFFF'],
    '--color-text-secondary': ['#66666B', '#A3B1CC'],
    '--color-success': ['#08707A', '#14B8A6'],
    '--color-on-success': ['#FFFFFF', '#042F2E'],
    '--color-warning': ['#B25000', '#F59E0B'],
    '--color-on-warning': ['#FFFFFF', '#451A03'],
    '--color-error': ['#C62828', '#EF4444'],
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
    '--radius-element': '10px',
    '--radius-container': '14px',
    '--size-element-sm': '36px',
    '--size-element-md': '44px'
  },
  components: {
    // Дорожка переключателя — тот же серый, что у .t-tabs, а не нейтральный серый Astryx
    'segmented-control': { base: { backgroundColor: 'var(--color-fill-2)' } },
    // Дорожка полоски загрузки — спокойный бетон Tarmaq под синим заполнением
    'progress-bar-track': { base: { backgroundColor: 'var(--color-fill-2)' } },
    // Строка списка: те же отступы от краёв, что у таблиц и групп форм
    item: { base: { paddingInline: '16px', paddingBlock: '10px', gap: '12px' } },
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
