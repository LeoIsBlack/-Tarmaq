import { defineTheme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral';

const ONEST_STACK =
  '"Onest Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export const tarmaqTheme = defineTheme({
  name: 'tarmaq',
  extends: neutralTheme,
  motion: {
    tempo: 0.8,
    character: 'crisp'
  },
  tokens: {
    '--font-family-body': ONEST_STACK,
    '--font-family-heading': ONEST_STACK,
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
    '--radius-element': '10px',
    '--radius-container': '14px',
    '--size-element-sm': '32px',
    '--size-element-md': '40px'
  }
});
