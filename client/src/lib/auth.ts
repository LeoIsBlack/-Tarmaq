import { createContext, useContext } from 'react';
import type { Role } from '../types';

/** Роль сотрудника. Не путать с Role — это раздел приложения. */
export type AccessLevel = 'owner' | 'admin' | 'office' | 'warehouse';

/** Отдельный доступ. Сервер проверяет каждый сам — здесь только чтобы прятать лишнее */
export type Perm =
  | 'chat'
  | 'manage_partners'
  | 'sales'
  | 'warehouse'
  | 'receiving'
  | 'catalog'
  | 'labels'
  | 'costs'
  | 'prices'
  | 'reports'
  | 'settings'
  | 'staff';

export interface StaffMember {
  id: number;
  name: string;
  access: AccessLevel;
  access_label: string;
  phone?: string | null;
  photo?: string;
  perms?: Perm[];
  /** Вошёл по старому PIN: сначала задать номер и пароль */
  needs_password?: boolean;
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

/** Сервер сказал, что вход сотрудников включён: запоминаем, чтобы без сети не открыть всё */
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

export const ALL_PERMS: Perm[] = ['sales', 'warehouse', 'receiving', 'catalog', 'labels', 'costs', 'prices', 'reports', 'settings', 'staff', 'chat', 'manage_partners'];

export const PERM_INFO: Record<Perm, { label: string; hint: string }> = {
  chat: { label: 'Чаты', hint: 'Читать переписку, отправлять сообщения и фото' },
  manage_partners: { label: 'Партнёры', hint: 'Искать компании, принимать заявки и блокировать партнёров. Включает чаты' },
  sales: { label: 'Продажи и заказы', hint: 'Оформлять продажи и заказы, видеть покупателей и их долги' },
  warehouse: { label: 'Выдача со склада', hint: 'Собирать и выдавать заказы по QR-коду' },
  receiving: { label: 'Приёмка товара', hint: 'Вносить поступления от поставщиков' },
  catalog: { label: 'Товары и остатки', hint: 'Редактировать товары, фото и штрихкоды, менять остатки и пересчитывать товар' },
  labels: { label: 'Печать этикеток', hint: 'Печатать ценники и этикетки со штрихкодом' },
  costs: { label: 'Закупки и прибыль', hint: 'Видеть закупочные цены, себестоимость, прибыль и долги поставщикам' },
  prices: { label: 'Цены и учёт', hint: 'Менять цены, добавлять и удалять товары, проводить приёмки и ревизии. Включает право «Закупки и прибыль»' },
  reports: { label: 'Отчёты', hint: 'Смотреть все отчёты и аналитику' },
  settings: { label: 'Настройки магазина', hint: 'Менять реквизиты, вид чека и логотип' },
  staff: { label: 'Сотрудники и права', hint: 'Добавлять сотрудников и назначать им права в пределах своих' }
};

export const ROLE_PRESETS: Record<AccessLevel, Perm[]> = {
  owner: [...ALL_PERMS],
  admin: ['sales', 'warehouse', 'receiving', 'catalog', 'labels', 'costs', 'prices', 'settings', 'staff', 'chat', 'manage_partners'],
  office: ['sales', 'warehouse', 'receiving', 'catalog', 'labels', 'costs', 'prices', 'chat'],
  warehouse: ['warehouse', 'receiving', 'catalog', 'labels']
};

/** Какой доступ открывает раздел. «Товары» видят все — менять можно по доступам */
export function sectionsFor(can: (p: Perm) => boolean, signedIn = false): Role[] {
  const out: Role[] = [];
  if (can('sales')) out.push('invoice');
  out.push('products');
  if (can('sales')) out.push('office');
  if (can('warehouse')) out.push('warehouse');
  if (can('receiving')) out.push('receiving');
  if (can('labels')) out.push('labels');
  if (can('catalog')) out.push('stocktake');
  if (signedIn && can('chat')) out.push('chats');
  if (can('reports')) out.push('owner');
  out.push('cabinet');
  return out;
}

export const ACCESS_LABELS: Record<AccessLevel, string> = {
  owner: 'Владелец',
  admin: 'Администратор',
  office: 'Офис и продажи',
  warehouse: 'Склад'
};

export const ACCESS_HINTS: Record<AccessLevel, string> = {
  owner: 'Полный доступ. Может назначать администраторов и других владельцев.',
  admin: 'Управление магазином и сотрудниками офиса и склада',
  office: 'Продажи, заказы, долги и приёмка с ценами',
  warehouse: 'Выдача, приёмка, остатки и этикетки'
};

/** Казахстанский и российский номер в привычном виде: +7 707 123 45 67. Чужие коды (Китай +86) не трогаем */
export function formatPhone(d: string | null | undefined): string {
  if (!d) return '';
  let x = d.replace(/\D/g, '');
  if (x.length === 10 && !d.trim().startsWith('+')) x = `7${x}`;
  if (x.length !== 11 || (x[0] !== '7' && x[0] !== '8')) return d;
  return `+7 ${x.slice(1, 4)} ${x.slice(4, 7)} ${x.slice(7, 9)} ${x.slice(9)}`;
}

/** Набор номера: всегда «+7», дальше 10 цифр. «8 707…» и «+7 707…» из буфера тоже понимаем */
export function phoneDigits(input: string): string {
  let d = input.replace(/\D/g, '');
  if (d.length === 11 && (d[0] === '8' || d[0] === '7')) d = d.slice(1);
  else if (d.length > 10 && d[0] === '7') d = d.slice(1);
  return d.slice(0, 10);
}

/** Маска поля ввода: «707 123 45 67» (без +7 — он стоит отдельной приставкой) */
export function maskPhone10(d: string): string {
  const parts = [d.slice(0, 3), d.slice(3, 6), d.slice(6, 8), d.slice(8, 10)].filter(Boolean);
  return parts.join(' ');
}

export interface AccessInfo {
  /** true — вход сотрудников включён владельцем */
  enabled: boolean;
  staff: StaffMember | null;
  access: AccessLevel;
  perms: Perm[];
  can: (p: Perm) => boolean;
  /** Видит закупочные цены, себестоимость и прибыль */
  seesCosts: boolean;
  /** Может менять цены и проводить приёмку */
  canPrice: boolean;
}

function makeInfo(enabled: boolean, staff: StaffMember | null, access: AccessLevel, perms: Perm[]): AccessInfo {
  const set = new Set(perms);
  const can = (p: Perm) => set.has(p);
  return { enabled, staff, access, perms, can, seesCosts: can('costs'), canPrice: can('prices') };
}

export const OPEN_ACCESS: AccessInfo = makeInfo(false, null, 'owner', ALL_PERMS);

export function accessInfo(enabled: boolean, staff: StaffMember | null): AccessInfo {
  if (!enabled || !staff) return OPEN_ACCESS;
  const perms = staff.access === 'owner' ? ALL_PERMS : staff.perms ?? ROLE_PRESETS[staff.access] ?? [];
  return makeInfo(enabled, staff, staff.access, perms);
}

export const AccessContext = createContext<AccessInfo>(OPEN_ACCESS);
export const useAccess = () => useContext(AccessContext);

export interface AuthActions {
  /** Вошли (или владелец только что создал себя) — запомнить сессию и перезапустить приложение */
  login: (token: string, staff: StaffMember) => void;
  /** Выйти на этом устройстве: экран входа для следующего сотрудника */
  logout: () => void;
  /** Перечитать, включён ли вход сотрудников (после изменения списка сотрудников) */
  recheck: () => void;
}

export const AuthActionsContext = createContext<AuthActions>({
  login: () => undefined,
  logout: () => undefined,
  recheck: () => undefined
});
export const useAuthActions = () => useContext(AuthActionsContext);
