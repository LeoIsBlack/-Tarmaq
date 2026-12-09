import Dexie, { type Table } from 'dexie';
import type { Client, ClientPrice, OfflineOrderPayload, Product, Settings } from '../types';
import { apiFetch } from './api';

interface SettingEntry {
  key: string;
  value: string;
}

class TarmaqDatabase extends Dexie {
  products!: Table<Product, number>;
  clients!: Table<Client, number>;
  clientPrices!: Table<ClientPrice, [number, number]>;
  settings!: Table<SettingEntry, string>;
  offlineOrders!: Table<OfflineOrderPayload, string>;
  meta!: Table<SettingEntry, string>;

  constructor() {
    super('TarmaqDB');
    this.version(1).stores({
      products: 'id, sku, barcode, box_barcode, category, shelf, name',
      clients: 'id, name, price_tier',
      clientPrices: '[client_id+product_id], client_id, product_id',
      settings: 'key',
      offlineOrders: 'offline_id, created_at',
      meta: 'key'
    });
  }
}

export const tarmaqDb = new TarmaqDatabase();

// Быстрый поиск по штрихкоду в памяти (<1 мс на скан). Один код может быть у нескольких товаров:
// оригинал и копия продаются с одинаковым штрихкодом — тогда выбирает человек.
export interface CodeMatch {
  product: Product;
  matchType: 'box' | 'unit';
  suggestedQty: number;
}
const codeIndex = new Map<string, CodeMatch[]>();
const skuIndex = new Map<string, Product>();

export function rebuildProductIndexes(products: Product[]): void {
  codeIndex.clear();
  skuIndex.clear();
  const add = (code: string | null | undefined, m: CodeMatch) => {
    const c = code?.trim();
    if (!c) return;
    const list = codeIndex.get(c) || [];
    if (list.some((x) => x.product.id === m.product.id)) return;
    list.push(m);
    codeIndex.set(c, list);
  };
  for (const p of products) {
    add(p.box_barcode, { product: p, matchType: 'box', suggestedQty: Math.max(1, p.pack_size || 1) });
    add(p.barcode, { product: p, matchType: 'unit', suggestedQty: 1 });
    for (const e of p.extra_barcodes || []) {
      add(e.code, { product: p, matchType: e.qty > 1 ? 'box' : 'unit', suggestedQty: Math.max(1, e.qty || 1) });
    }
    if (p.sku) skuIndex.set(p.sku.trim().toLowerCase(), p);
  }
}

/** Все товары с этим кодом (обычно один) */
export function lookupAllFast(rawCode: string): CodeMatch[] {
  const code = rawCode.trim();
  if (!code) return [];
  const list = codeIndex.get(code);
  if (list && list.length > 0) return list;
  const bySku = skuIndex.get(code.toLowerCase());
  return bySku ? [{ product: bySku, matchType: 'unit', suggestedQty: 1 }] : [];
}

export async function hydrateCatalogFromIdb(): Promise<{
  products: Product[];
  clients: Client[];
  clientPrices: ClientPrice[];
  settings: Settings | null;
  offlineCount: number;
  lastSyncedAt: string | null;
} | null> {
  try {
    const [products, clients, clientPrices, settingRows, offlineCount, metaRow] = await Promise.all([
      tarmaqDb.products.orderBy('name').toArray(),
      tarmaqDb.clients.orderBy('name').toArray(),
      tarmaqDb.clientPrices.toArray(),
      tarmaqDb.settings.toArray(),
      tarmaqDb.offlineOrders.count(),
      tarmaqDb.meta.get('lastSyncedAt')
    ]);

    if (products.length === 0 && clients.length === 0) {
      return null;
    }

    rebuildProductIndexes(products);

    let settings: Settings | null = null;
    if (settingRows.length > 0) {
      const obj: Record<string, string> = {};
      for (const row of settingRows) {
        obj[row.key] = row.value;
      }
      settings = obj as unknown as Settings;
    }

    return {
      products,
      clients,
      clientPrices,
      settings,
      offlineCount,
      lastSyncedAt: metaRow?.value ?? null
    };
  } catch {
    return null;
  }
}

export async function saveCatalogToIdb(payload: {
  products: Product[];
  clients: Client[];
  clientPrices: ClientPrice[];
  settings: Settings;
}): Promise<string> {
  const syncedAt = new Date().toISOString();
  rebuildProductIndexes(payload.products);

  try {
    const settingEntries: SettingEntry[] = Object.entries(payload.settings).map(([key, value]) => ({
      key,
      value: String(value ?? '')
    }));

    await tarmaqDb.transaction(
      'rw',
      [tarmaqDb.products, tarmaqDb.clients, tarmaqDb.clientPrices, tarmaqDb.settings, tarmaqDb.meta],
      async () => {
        await tarmaqDb.products.clear();
        if (payload.products.length > 0) {
          await tarmaqDb.products.bulkPut(payload.products);
        }

        await tarmaqDb.clients.clear();
        if (payload.clients.length > 0) {
          await tarmaqDb.clients.bulkPut(payload.clients);
        }

        await tarmaqDb.clientPrices.clear();
        if (payload.clientPrices.length > 0) {
          await tarmaqDb.clientPrices.bulkPut(payload.clientPrices);
        }

        await tarmaqDb.settings.clear();
        if (settingEntries.length > 0) {
          await tarmaqDb.settings.bulkPut(settingEntries);
        }

        await tarmaqDb.meta.put({ key: 'lastSyncedAt', value: syncedAt });
      }
    );
  } catch {
    // ignore IndexedDB quota/private-mode errors; memory index still works
  }

  return syncedAt;
}

export function lookupProductFast(rawCode: string): CodeMatch | null {
  return lookupAllFast(rawCode)[0] || null;
}

export function searchProductsFast(
  products: Product[],
  query: string,
  category = 'Все',
  onlyLowStock = false
): { items: Product[]; elapsedMs: number } {
  const t0 = performance.now();
  const q = query.trim().toLowerCase();

  const items = products.filter((p) => {
    if (category !== 'Все' && p.category !== category) return false;
    if (onlyLowStock && p.stock > (p.min_stock ?? 10)) return false;
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      (p.brand && p.brand.toLowerCase().includes(q)) ||
      (p.variant && p.variant.toLowerCase().includes(q)) ||
      (p.extra_barcodes || []).some((e) => e.code.includes(q)) ||
      (p.sku && p.sku.toLowerCase().includes(q)) ||
      (p.barcode && p.barcode.includes(q)) ||
      (p.box_barcode && p.box_barcode.includes(q)) ||
      (p.shelf && p.shelf.toLowerCase().includes(q)) ||
      (p.category && p.category.toLowerCase().includes(q))
    );
  });

  const elapsedMs = Math.max(0.1, Math.round((performance.now() - t0) * 10) / 10);
  return { items, elapsedMs };
}

export async function enqueueOfflineOrderIdb(order: OfflineOrderPayload): Promise<number> {
  await tarmaqDb.offlineOrders.put(order);
  return tarmaqDb.offlineOrders.count();
}

export async function getOfflineQueueCountIdb(): Promise<number> {
  try {
    return await tarmaqDb.offlineOrders.count();
  } catch {
    return 0;
  }
}

export async function flushOfflineQueueIdb(): Promise<{ synced: number; remaining: number }> {
  try {
    const queue = await tarmaqDb.offlineOrders.orderBy('created_at').toArray();
    if (queue.length === 0) {
      return { synced: 0, remaining: 0 };
    }

    let synced = 0;
    for (const order of queue) {
      try {
        await apiFetch('/api/orders', {
          method: 'POST',
          body: JSON.stringify(order)
        });
        await tarmaqDb.offlineOrders.delete(order.offline_id);
        synced += 1;
      } catch {
        // leave in IndexedDB for next retry
      }
    }

    const remaining = await tarmaqDb.offlineOrders.count();
    return { synced, remaining };
  } catch {
    return { synced: 0, remaining: 0 };
  }
}

