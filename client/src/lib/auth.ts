import { createContext, useContext } from 'react';
import type { Role } from '../types';

/** Уровень доступа сотрудника. Не путать с Role — это раздел приложения. */
export type AccessLevel = 'owner' | 'office' | 'warehouse';

export interface StaffMember {
  id: number;
  name: string;
  access: AccessLevel;
  access_label: string;
}

const TOKEN_KEY = 'tarmaq.staffToken';
const STAFF_KEY = 'tarmaq.staff';

export function getStaffToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function getCachedStaff(): StaffMember | null {
  try {
    const raw = localStorage.getItem(STAFF_KEY);
    return raw ? (JSON.parse(raw) as StaffMember) : null;
  } catch {
    return null;
  }
}

export function saveStaffSession(token: string, staff: StaffMember) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(STAFF_KEY, JSON.stringify(staff));
  } catch {
    /* ignore */
  }
}

export function clearStaffSession() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(STAFF_KEY);
  } catch {
    /* ignore */
  }
}

const ENABLED_KEY = 'tarmaq.accessEnabled';

/** Сервер сказал, что вход по PIN включён: запоминаем, чтобы без сети не открыть всё */
export function rememberAccessEnabled(enabled: boolean) {
  try {
    if (enabled) localStorage.setItem(ENABLED_KEY, '1');
    else localStorage.removeItem(ENABLED_KEY);
  } catch {
    /* ignore */
  }
}

export function wasAccessEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export const AUTH_REQUIRED_EVENT = 'tarmaq:auth-required';

/** Какие разделы видит каждый уровень доступа */
export const SECTIONS_BY_ACCESS: Record<AccessLevel, Role[]> = {
  owner: ['invoice', 'products', 'office', 'warehouse', 'receiving', 'labels', 'owner'],
  office: ['invoice', 'products', 'office', 'warehouse', 'receiving', 'labels'],
  warehouse: ['warehouse', 'receiving', 'labels', 'products']
};

export const ACCESS_LABELS: Record<AccessLevel, string> = {
  owner: 'Владелец',
  office: 'Офис и продажи',
  warehouse: 'Склад'
};

export const ACCESS_HINTS: Record<AccessLevel, string> = {
  owner: 'Всё: отчёты, прибыль, настройки и сотрудники',
  office: 'Продажи, заказы, долги, приёмка с ценами. Без отчётов и настроек',
  warehouse: 'Выдача, приёмка, этикетки, остатки. Без закупа, прибыли, долгов и отчётов'
};

export interface AccessInfo {
  /** true — вход по PIN включён владельцем */
  enabled: boolean;
  staff: StaffMember | null;
  access: AccessLevel;
  /** Видит закупочные цены, себестоимость и долги */
  seesCosts: boolean;
  /** Может проводить приёмку и менять цены */
  canPrice: boolean;
}

export const OPEN_ACCESS: AccessInfo = {
  enabled: false,
  staff: null,
  access: 'owner',
  seesCosts: true,
  canPrice: true
};

export function accessInfo(enabled: boolean, staff: StaffMember | null): AccessInfo {
  const access: AccessLevel = enabled && staff ? staff.access : 'owner';
  return { enabled, staff, access, seesCosts: access !== 'warehouse', canPrice: access !== 'warehouse' };
}

export const AccessContext = createContext<AccessInfo>(OPEN_ACCESS);
export const useAccess = () => useContext(AccessContext);

export interface AuthActions {
  /** Вошли (или владелец только что создал себя) — запомнить сессию и перезапустить приложение */
  login: (token: string, staff: StaffMember) => void;
  /** Выйти на этом устройстве: экран входа для следующего сотрудника */
  logout: () => void;
  /** Перечитать, включён ли вход по PIN (после изменения списка сотрудников) */
  recheck: () => void;
}

export const AuthActionsContext = createContext<AuthActions>({
  login: () => undefined,
  logout: () => undefined,
  recheck: () => undefined
});
export const useAuthActions = () => useContext(AuthActionsContext);
