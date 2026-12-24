import type { Client, ClientPrice, Product } from '../types';
import { AUTH_REQUIRED_EVENT, getStaffToken } from './auth';
import { beginNetworkLoad } from './loadingProgress';

export class ApiError extends Error {
  status: number;
  code: string;
  payload: unknown;

  constructor(status: number, code: string, message: string, payload?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

/**
 * Запрос не дошёл: пропал Wi-Fi или выключен складской компьютер.
 * Это не ApiError: программа ничего не решала, и накладную можно сохранить на устройстве и отправить позже.
 */
export class OfflineError extends Error {
  constructor() {
    super('Нет связи с Tarmaq. Проверьте Wi-Fi и повторите');
  }
}

function fallbackApiMessage(status: number): string {
  if (status === 413) return 'Файл слишком большой. Выберите изображение или таблицу меньшего размера.';
  if (status === 403) return 'Для вашей роли это действие закрыто. Обратитесь к владельцу или администратору.';
  if (status === 404) return 'Запись не найдена — возможно, её уже изменили на другом устройстве. Обновите список.';
  if (status >= 500) {
    return `Складской сервер временно не смог выполнить запрос (код ${status}). Проверьте связь с компьютером и повторите попытку.`;
  }
  return `Запрос не выполнен (код ${status}). Проверьте заполненные поля и попробуйте снова.`;
}

export interface ApiFetchOptions extends RequestInit {
  /** Фоновое обновление без показа верхней полоски загрузки */
  silent?: boolean;
}

export async function apiFetch<T>(url: string, options?: ApiFetchOptions): Promise<T> {
  const token = getStaffToken();
  const { silent, ...init } = options || {};
  const endLoad = silent ? null : beginNetworkLoad();
  let res: Response;
  try {
    try {
      res = await fetch(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'X-Tarmaq-Token': token } : {}),
          ...(init.headers || {})
        }
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      throw new OfflineError();
    }

    const data = await res.json().catch(() => undefined);
    // Ответ оборвался на полпути или ответила не наша программа (страница входа в чужой Wi-Fi)
    if (res.ok && data === undefined) throw new OfflineError();
    if (!res.ok) {
      // Вход сбросили (сменили PIN, отключили сотрудника) — показываем экран входа
      if (res.status === 401 && data?.error === 'AUTH_REQUIRED' && !url.includes('/api/auth/')) {
        window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT));
      }
      throw new ApiError(res.status, data?.error || 'REQUEST_FAILED', data?.message || fallbackApiMessage(res.status), data);
    }
    return data as T;
  } finally {
    endLoad?.();
  }
}

/** «Масло 1 л (Копия)» — так видно, какой из товаров с одним штрихкодом */
export function productLabel(p: { name: string; variant?: string | null }): string {
  return p.variant ? `${p.name} (${p.variant})` : p.name;
}

/** Название для экрана: число и единица при переносе не расстаются («1.5 л», «450 мл») */
const NUMBER_AND_UNIT = /(\d)\s+(?=(?:мл|л|кг|гр|г|мг|мм|см|м|шт|пар|таб|кап|рул|вт|ml|cl|l|kg|g|pcs)(?![а-яёa-z]))/gi;
export const showName = (name: string): string => name.replace(NUMBER_AND_UNIT, '$1\u00A0');

/** Порог «заканчивается»: свой у товара, по умолчанию 10 */
export const lowStockLimit = (p: { min_stock?: number | null }) => p.min_stock ?? 10;

/** Наценка в процентах от закупа; null — закуп не указан */
export function markupPercent(price: number, cost: number): number | null {
  if (!(cost > 0) || !(price > 0)) return null;
  return Math.round(((price - cost) / cost) * 1000) / 10;
}

/** Наценка для списков: «+961,9%» — с запятой, как в карточке товара */
export const formatMarkup = (pct: number): string => `${pct > 0 ? '+' : ''}${pct.toLocaleString('ru-RU')}%`;

export function formatTenge(value: number | null | undefined): string {
  const num = Math.round(Number(value) || 0);
  // Настоящий минус, а не дефис: «−58 680 ₸»
  return `${num.toLocaleString('ru-RU').replace('-', '\u2212')}\u00A0₸`;
}

/** 1 товар, 2 товара, 5 товаров */
export function plural(n: number, one: string, few: string, many: string): string {
  const tens = Math.abs(n) % 100;
  const last = tens % 10;
  if (tens > 10 && tens < 20) return many;
  return last === 1 ? one : last >= 2 && last <= 4 ? few : many;
}

/** «1 товар», «3 товара»; gen — после «у»: «у 1 товара», «у 3 товаров» */
export const goodsCount = (n: number, form: 'nom' | 'gen' = 'nom'): string =>
  `${n.toLocaleString('ru-RU')} ${form === 'gen' ? plural(n, 'товара', 'товаров', 'товаров') : plural(n, 'товар', 'товара', 'товаров')}`;

/** Подсказка под названием, когда выбирают из похожих товаров */
export const stockHint = (p: { brand?: string | null; stock: number; unit: string }): string => {
  const stock = p.stock > 0 ? `остаток ${p.stock.toLocaleString('ru-RU')} ${p.unit}` : 'нет на складе';
  return p.brand ? `${p.brand}, ${stock}` : stock.charAt(0).toUpperCase() + stock.slice(1);
};

/** Коротко для списков: «Сегодня, 11:44», «Вчера, 09:24», «05.12, 18:10» */
export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const today = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(today) - startOf(d)) / 86400000);
  if (days === 0) return `Сегодня, ${time}`;
  if (days === 1) return `Вчера, ${time}`;
  const date = d.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    ...(d.getFullYear() !== today.getFullYear() ? { year: '2-digit' } : {})
  });
  return `${date}, ${time}`;
}

/** То же внутри строки: «Kaspi, сегодня, 14:11» */
export function whenInline(iso: string | null | undefined): string {
  const s = formatWhen(iso);
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** Дата без времени: «2027-01-31» → «31.01.2027» */
export function formatDay(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return d ? `${d}.${m}.${y}` : isoDate;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function getEffectivePrice(
  product: Product,
  client: Client | null | undefined,
  clientPrices: ClientPrice[]
): { price: number; source: 'custom' | 'bulk' | 'wholesale' } {
  if (client) {
    const custom = clientPrices.find(
      (cp) => cp.client_id === client.id && cp.product_id === product.id
    );
    if (custom) {
      return { price: custom.custom_price, source: 'custom' };
    }
    if (client.price_tier === 'bulk') {
      return { price: product.bulk_price, source: 'bulk' };
    }
  }
  return { price: product.wholesale_price, source: 'wholesale' };
}

export function paymentMethodLabel(method: string): string {
  switch (method) {
    case 'cash':
      return 'Наличные';
    case 'kaspi':
      return 'Kaspi';
    case 'card':
      return 'Карта';
    case 'debt':
      return 'В долг';
    case 'mixed':
      return 'Частично';
    default:
      return '—';
  }
}

/** Где накладная сейчас: ждёт оплаты → к выдаче → выдано. Оплату показывает paymentMeta. */
export function orderStatusMeta(status: string): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'new':
      return { label: 'Ждёт оплаты', badgeClass: 'badge-warning' };
    case 'ready':
      return { label: 'К выдаче', badgeClass: 'badge-info' };
    case 'issued':
      return { label: 'Выдано', badgeClass: 'badge-success' };
    case 'cancelled':
      return { label: 'Отменён', badgeClass: 'badge-neutral' };
    default:
      return { label: status, badgeClass: 'badge-neutral' };
  }
}

export function paymentStatusMeta(paymentStatus: string): {
  label: string;
  badgeClass: string;
} {
  switch (paymentStatus) {
    case 'paid':
      return { label: 'Оплачено', badgeClass: 'badge-success' };
    case 'debt':
      return { label: 'В долг', badgeClass: 'badge-danger' };
    case 'partial':
      return { label: 'Частично', badgeClass: 'badge-warning' };
    default:
      return { label: 'Не оплачен', badgeClass: 'badge-neutral' };
  }
}

/**
 * Оплата одной строкой: «Наличные», «Kaspi», «В долг», «Частично».
 * Для оплаченной накладной важнее способ, чем слово «Оплачено».
 */
export function paymentMeta(order: { payment_status: string; payment_method: string }): {
  label: string;
  badgeClass: string;
} {
  if (order.payment_status === 'paid') {
    const method = paymentMethodLabel(order.payment_method);
    return { label: method === '—' ? 'Оплачено' : method, badgeClass: 'badge-success' };
  }
  return paymentStatusMeta(order.payment_status);
}

/** Меняется, когда накладную оплатили, выдали или отменили — по нему открытые экраны понимают, что пора обновиться */
export function orderVersion(o: {
  status: string;
  payment_status: string;
  payment_method: string;
  paid_amount: number;
  debt_amount: number;
}): string {
  return `${o.status}|${o.payment_status}|${o.payment_method}|${o.paid_amount}|${o.debt_amount}`;
}

/** Сегодняшняя ли дата (по часам устройства) */
export function isToday(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  );
}

/** Автофокус в поле только там, где есть клавиатура: на телефоне он открывает экранную и закрывает пол-экрана */
export function hasPhysicalKeyboard(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;
}

let lanOrigin = '';

/** Адрес компьютера в Wi-Fi сети — его сообщает сервер при загрузке */
export function setLanOrigin(url: string | undefined): void {
  lanOrigin = url || '';
}

/**
 * Адрес, который откроется с телефона клиента или ТСД.
 * Если программа открыта на самом компьютере (localhost), в QR-код нужно ставить адрес в сети.
 */
export function publicOrigin(): string {
  const { hostname, origin } = window.location;
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
  return isLocal && lanOrigin ? lanOrigin : origin;
}

export function passUrl(qrToken: string): string {
  return `${publicOrigin()}/pass/${encodeURIComponent(qrToken)}`;
}

export function subscribeEvents(
  onEvent: (eventType: string, data: Record<string, unknown>) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  const token = getStaffToken();
  const source = new EventSource(token ? `/api/events?token=${encodeURIComponent(token)}` : '/api/events');

  const events = [
    'connected',
    'chat_changed',
    'order_created',
    'order_updated',
    'order_issued',
    'products_updated',
    'client_updated',
    'settings_updated',
    'receipts_updated',
    'suppliers_updated',
    'stocktakes_updated',
    'staff_online',
    'signed_out'
  ];

  const listeners = events.map((evName) => {
    const handler = (ev: MessageEvent) => {
      if (evName === 'connected') {
        onStatusChange?.(true);
      }
      try {
        const parsed = JSON.parse(ev.data || '{}');
        onEvent(evName, parsed);
      } catch {
        onEvent(evName, {});
      }
    };
    source.addEventListener(evName, handler);
    return { evName, handler };
  });

  source.onopen = () => onStatusChange?.(true);
  source.onerror = () => onStatusChange?.(false);

  return () => {
    for (const { evName, handler } of listeners) {
      source.removeEventListener(evName, handler);
    }
    source.close();
  };
}
