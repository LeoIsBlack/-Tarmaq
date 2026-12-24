/*
  Подсчёт в ревизии. Скан сразу виден на экране и записан на устройстве, а на сервер уходит пачкой.
  В глубине склада связь пропадает, поэтому:
  — неотправленное лежит в localStorage и уйдёт, когда связь вернётся, даже если программу закрывали;
  — у каждой операции свой номер, и сервер узнаёт повтор: один скан дважды не посчитается;
  — отправка и чтение идут строго по очереди, иначе свежий ответ затёр бы только что посчитанное.
*/
import { useSyncExternalStore } from 'react';
import { ApiError, OfflineError, apiFetch, productLabel } from './api';
import { tarmaqDb } from './db';
import type { Product, Stocktake, StocktakeDetails, StocktakeItem } from '../types';

export interface CountOp {
  op_id: string;
  stocktake_id: number;
  product_id: number;
  /** Для сообщения, если ревизию закрыли раньше, чем скан дошёл */
  name: string;
  /** add — прибавить, set — посчитали заново, remove — вернуть в «Осталось» */
  mode: 'add' | 'set' | 'remove';
  qty: number;
  /** Уже отправляли: номер мог дойти до сервера, менять операцию больше нельзя */
  sent?: boolean;
}

export interface StocktakeState {
  details: StocktakeDetails | null;
  /** Сервер ещё не подтвердил */
  ops: CountOp[];
  /** Отправить не получилось: ждём связь */
  waiting: boolean;
  /** Что человек должен узнать: ревизию закрыли, товар не из неё */
  problems: string[];
}

const OPS_KEY = 'tarmaq.stocktakeOps';
const NAME_KEY = 'tarmaq.stocktakeStaff';
const CACHE_KEY = 'stocktake';
const SEND_AFTER_MS = 700;
const BATCH = 500;

function readOps(): CountOp[] {
  try {
    const list = JSON.parse(localStorage.getItem(OPS_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

let state: StocktakeState = { details: null, ops: readOps(), waiting: false, problems: [] };
const listeners = new Set<() => void>();

function put(patch: Partial<StocktakeState>) {
  const ops = patch.ops;
  state = { ...state, ...patch };
  if (ops) {
    try {
      if (ops.length) localStorage.setItem(OPS_KEY, JSON.stringify(ops));
      else localStorage.removeItem(OPS_KEY);
    } catch {
      // память переполнена: операции остаются в программе, пока она открыта
    }
  }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const useStocktake = () => useSyncExternalStore(subscribe, () => state);

/** Кто считает, если вход сотрудников не включён */
export function counterName(): string {
  try {
    return localStorage.getItem(NAME_KEY) || localStorage.getItem('tarmaq.warehouseStaff') || '';
  } catch {
    return '';
  }
}
export function saveCounterName(name: string) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // приватный режим браузера: имя просто не запомнится
  }
}

/* ---------------- Очередь к серверу ---------------- */

let chain: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job);
  chain = run.catch(() => undefined);
  return run;
}

/** Номер ревизии на сервере, до которого экран ещё не дочитали: считает кто-то ещё */
let behind = 0;

function putDetails(details: StocktakeDetails, patch: Partial<StocktakeState> = {}) {
  put({ ...patch, details });
  saveCache();
}

let cacheTimer = 0;
/** Последнее, что видели: без связи ревизию можно открыть и считать дальше */
function saveCache() {
  window.clearTimeout(cacheTimer);
  cacheTimer = window.setTimeout(() => {
    if (state.details) void tarmaqDb.meta.put({ key: CACHE_KEY, value: JSON.stringify(state.details) }).catch(() => undefined);
  }, 1000);
}
async function readCache(): Promise<StocktakeDetails | null> {
  try {
    const row = await tarmaqDb.meta.get(CACHE_KEY);
    return row ? (JSON.parse(row.value) as StocktakeDetails) : null;
  } catch {
    return null;
  }
}

const byNewest = (a: StocktakeItem, b: StocktakeItem) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : b.id - a.id);

/** Сервер принял пачку: её операции убираем и ставим его строки одним движением, число на экране не мигает */
function accept(id: number, done: Set<string>, res: { items: StocktakeItem[]; rejected: { message: string }[]; rev: number }) {
  const ops = state.ops.filter((o) => !done.has(o.op_id));
  const problems = res.rejected.length ? [...state.problems, ...new Set(res.rejected.map((r) => r.message))] : state.problems;
  const d = state.details;
  if (d?.stocktake.id !== id) {
    put({ ops, problems, waiting: false });
    return;
  }
  const touched = new Set(res.items.map((it) => it.product_id));
  // Номер вырос больше, чем на нашу пачку: кто-то посчитал ещё, дочитаем отдельно
  const alone = res.rev <= d.stocktake.rev + 1;
  if (!alone) behind = Math.max(behind, res.rev);
  putDetails(
    {
      ...d,
      stocktake: alone ? { ...d.stocktake, rev: res.rev } : d.stocktake,
      items: [...res.items.sort(byNewest), ...d.items.filter((it) => !touched.has(it.product_id))]
    },
    { ops, problems, waiting: false }
  );
}

/** Ревизию закрыли или удалили: сканам некуда прийти, и человек должен об этом узнать */
function drop(id: number, message: string) {
  const lost = [...new Set(state.ops.filter((o) => o.stocktake_id === id && o.mode !== 'remove').map((o) => o.name))];
  const names = lost.slice(0, 3).join(', ') + (lost.length > 3 ? ` и ещё ${lost.length - 3}` : '');
  put({
    ops: state.ops.filter((o) => o.stocktake_id !== id),
    problems: lost.length ? [...state.problems, `${message}. Не вошли последние сканы: ${names}`] : state.problems,
    waiting: false
  });
}

let sendTimer = 0;
let failures = 0;

/** Отправить всё накопленное. false — не получилось, попробуем позже */
async function sendOps(): Promise<boolean> {
  window.clearTimeout(sendTimer);
  sendTimer = 0;
  while (state.ops.length > 0) {
    const first = state.ops[0];
    const id = first.stocktake_id;
    const end = state.ops.findIndex((o) => o.stocktake_id !== id || o.mode === 'remove');
    const batch = first.mode === 'remove' ? [first] : state.ops.slice(0, Math.min(BATCH, end < 0 ? state.ops.length : end));
    const ids = new Set(batch.map((o) => o.op_id));
    put({ ops: state.ops.map((o) => (ids.has(o.op_id) && !o.sent ? { ...o, sent: true } : o)) });
    try {
      if (first.mode === 'remove') {
        const d = await apiFetch<StocktakeDetails>(`/api/stocktakes/${id}/items/${first.product_id}`, { method: 'DELETE', silent: true });
        const ops = state.ops.filter((o) => !ids.has(o.op_id));
        if (state.details?.stocktake.id === id) putDetails(d, { ops, waiting: false });
        else put({ ops, waiting: false });
      } else {
        accept(
          id,
          ids,
          await apiFetch(`/api/stocktakes/${id}/count`, {
            method: 'POST',
            silent: true,
            body: JSON.stringify({
              user_name: counterName(),
              ops: batch.map(({ op_id, product_id, mode, qty }) => ({ op_id, product_id, mode, qty }))
            })
          })
        );
      }
      failures = 0;
    } catch (err) {
      if (err instanceof ApiError && [400, 404, 409].includes(err.status)) {
        drop(id, err.message);
        behind = Math.max(behind, (state.details?.stocktake.rev ?? 0) + 1);
        continue;
      }
      // Нет связи, сервер занят или вход сбросили: ничего не теряем и повторяем всё реже, до раза в полминуты
      failures += 1;
      put({ waiting: true });
      planSend(Math.min(30_000, 1500 * 2 ** failures));
      return false;
    }
  }
  if (state.waiting) put({ waiting: false });
  return true;
}

async function readFresh(id: number) {
  const d = await apiFetch<StocktakeDetails>(`/api/stocktakes/${id}`, { silent: true });
  behind = 0;
  putDetails(d);
}

/** Отправить своё и, если считает кто-то ещё, дочитать его строки */
export function syncStocktake(): Promise<void> {
  return inTurn(async () => {
    const sent = await sendOps();
    const st = state.details?.stocktake;
    if (sent && st && behind > st.rev && listeners.size > 0) await readFresh(st.id).catch(() => undefined);
  });
}

function planSend(ms: number) {
  if (sendTimer) return;
  sendTimer = window.setTimeout(() => {
    sendTimer = 0;
    void syncStocktake();
  }, ms);
}

/** Связь вернулась или программу только что открыли: накопленное уходит сразу, открытый подсчёт перечитываем */
export function resumeStocktake() {
  failures = 0;
  window.clearTimeout(sendTimer);
  sendTimer = 0;
  if (state.details) behind = Math.max(behind, state.details.stocktake.rev + 1);
  if (state.ops.length > 0 || state.details) void syncStocktake();
}

let readTimer = 0;
/** На другом устройстве посчитали ещё. Чем длиннее ревизия, тем реже перечитываем: скан не должен ждать */
export function stocktakeChanged(id: number, rev: number) {
  const d = state.details;
  if (d?.stocktake.id !== id || rev <= d.stocktake.rev) return;
  behind = Math.max(behind, rev);
  if (readTimer || listeners.size === 0) return;
  readTimer = window.setTimeout(() => {
    readTimer = 0;
    void syncStocktake();
  }, Math.min(10_000, 1500 + d.items.length * 2));
}

let pickedTimer = 0;
/** Накладные собирают и выдают: «Собрано для клиентов» могло измениться. Каждый скан склада — событие, поэтому не сразу */
export function pickedChanged() {
  if (pickedTimer) return;
  pickedTimer = window.setTimeout(() => {
    pickedTimer = 0;
    if (!state.details) return;
    behind = Math.max(behind, state.details.stocktake.rev + 1);
    void syncStocktake();
  }, 10_000);
}

/* ---------------- Для экрана ---------------- */

/** Все ревизии, незаконченная первой. Без связи — та, что открывали на этом устройстве последней */
export async function fetchStocktakes(): Promise<Stocktake[]> {
  try {
    const res = await apiFetch<{ stocktakes: Stocktake[] }>('/api/stocktakes', { silent: true });
    return res.stocktakes;
  } catch (err) {
    const cached = err instanceof OfflineError ? await readCache() : null;
    if (cached) return [cached.stocktake];
    throw err;
  }
}

export async function openStocktake(id: number): Promise<void> {
  if (state.details && state.details.stocktake.id !== id) put({ details: null });
  await inTurn(async () => {
    await sendOps();
    try {
      await readFresh(id);
    } catch (err) {
      const cached = err instanceof OfflineError ? (state.details ?? (await readCache())) : null;
      if (cached?.stocktake.id !== id) throw err;
      put({ details: cached, waiting: true });
    }
  });
}

export function closeStocktake() {
  put({ details: null });
}

export const dismissProblems = () => put({ problems: [] });

/** Номер операции. randomUUID на телефонах нет: по http браузер его не даёт */
const opId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/** Записать подсчёт. Подряд идущие «+1» одного товара складываются, пока не отправлены */
export function countProduct(product: Product, mode: CountOp['mode'], qty = 0) {
  const st = state.details?.stocktake;
  if (!st) return;
  const own = (o: CountOp) => o.stocktake_id === st.id && o.product_id === product.id;
  const op: CountOp = { op_id: opId(), stocktake_id: st.id, product_id: product.id, name: productLabel(product), mode, qty };
  let ops = state.ops;
  if (mode === 'add') {
    const last = [...ops].reverse().find(own);
    if (last && !last.sent && last.mode !== 'remove') {
      const sum = last.qty + qty;
      // Отсканировали и сразу убрали: как будто ничего не было
      ops =
        last.mode === 'add' && sum === 0
          ? ops.filter((o) => o !== last)
          : ops.map((o) => (o === last ? { ...o, qty: last.mode === 'set' ? Math.max(0, sum) : sum } : o));
    } else {
      ops = [...ops, op];
    }
  } else {
    // Новый полный подсчёт отменяет то, что ещё не ушло
    ops = ops.filter((o) => o.sent || !own(o));
    const known = state.details?.items.some((it) => it.product_id === product.id) || ops.some(own);
    if (mode === 'set' || known) ops = [...ops, op];
  }
  put({ ops });
  planSend(SEND_AFTER_MS);
}

/** Завершить, вернуть, провести… Сначала отправляем всё посчитанное, иначе оно осталось бы за бортом */
export function changeStocktake(id: number, action: 'submit' | 'reopen' | 'cancel' | 'post' | 'unpost', body: object = {}): Promise<void> {
  return inTurn(async () => {
    if (action !== 'cancel' && !(await sendOps())) throw new OfflineError();
    const d = await apiFetch<StocktakeDetails>(`/api/stocktakes/${id}/${action}`, {
      method: 'POST',
      body: JSON.stringify({ ...body, user_name: counterName() })
    });
    behind = 0;
    putDetails(d, action === 'cancel' ? { ops: state.ops.filter((o) => o.stocktake_id !== id) } : {});
  });
}

export function startStocktake(scope: Stocktake['scope'], scopeValue: string): Promise<Stocktake> {
  return inTurn(async () => {
    const d = await apiFetch<StocktakeDetails>('/api/stocktakes', {
      method: 'POST',
      body: JSON.stringify({ scope, scope_value: scopeValue, user_name: counterName() })
    });
    behind = 0;
    putDetails(d);
    return d.stocktake;
  });
}

/* ---------------- Что входит и что получилось ---------------- */

/** Стеллаж — начало номера полки до дефиса: «Б-04» → «Б». Как на сервере */
export const rackOf = (shelf: string) => (shelf || '').split('-')[0].trim();
export const categoryOf = (p: Product) => (p.category || '').trim() || 'Общее';

export function inStocktake(st: Pick<Stocktake, 'scope' | 'scope_value'>, p: Product): boolean {
  if (st.scope === 'category') return categoryOf(p) === st.scope_value;
  if (st.scope === 'rack') return rackOf(p.shelf) === st.scope_value;
  return true;
}

export const scopeName = (st: Pick<Stocktake, 'scope' | 'scope_value'>) =>
  st.scope === 'category' ? st.scope_value : st.scope === 'rack' ? `Стеллаж ${st.scope_value}` : 'Весь склад';

/** Строка подсчёта: то, что подтвердил сервер, и сверху ещё не отправленное */
export type CountLine = Pick<StocktakeItem, 'product_id' | 'product_name' | 'unit' | 'shelf' | 'counted' | 'book' | 'stock_seen' | 'unit_cost' | 'auto_zero' | 'updated_by' | 'updated_at'>;

export function countLines(details: StocktakeDetails, ops: CountOp[], products: Map<number, Product>): CountLine[] {
  const own = ops.filter((o) => o.stocktake_id === details.stocktake.id);
  if (own.length === 0) return details.items;
  const lines = new Map<number | string, CountLine>(details.items.map((it) => [it.product_id ?? `x${it.id}`, it]));
  for (const op of own) {
    const line = lines.get(op.product_id);
    // Последнее посчитанное — первым в списке
    lines.delete(op.product_id);
    if (op.mode === 'remove') continue;
    const p = products.get(op.product_id);
    const stock = p?.stock ?? line?.book ?? 0;
    const updated_at = new Date().toISOString();
    if (line) {
      lines.set(op.product_id, {
        ...line,
        counted: Math.max(0, op.mode === 'set' ? op.qty : line.counted + op.qty),
        book: op.mode === 'set' ? stock : line.book,
        stock_seen: stock,
        updated_at
      });
    } else {
      lines.set(op.product_id, {
        product_id: op.product_id,
        product_name: op.name,
        unit: p?.unit || 'шт',
        shelf: p?.shelf || '',
        counted: Math.max(0, op.qty),
        book: stock,
        stock_seen: stock,
        unit_cost: p?.purchase_price || 0,
        auto_zero: 0,
        updated_by: '',
        updated_at
      });
    }
  }
  return [...lines.values()].sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
}
