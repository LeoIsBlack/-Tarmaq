import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeEan13 } from './ean13.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// TARMAQ_DATA_DIR — другая папка с базой (например, копия для проверок), по умолчанию ../data
const dataDir = process.env.TARMAQ_DATA_DIR ? path.resolve(process.env.TARMAQ_DATA_DIR) : path.resolve(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, 'qazopt.sqlite');
export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sku TEXT UNIQUE,
    barcode TEXT UNIQUE,
    box_barcode TEXT UNIQUE,
    pack_size INTEGER NOT NULL DEFAULT 1,
    unit TEXT NOT NULL DEFAULT 'шт',
    category TEXT NOT NULL DEFAULT 'Общее',
    shelf TEXT NOT NULL DEFAULT '',
    wholesale_price REAL NOT NULL,
    bulk_price REAL NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    emoji TEXT NOT NULL DEFAULT '📦',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    price_tier TEXT NOT NULL DEFAULT 'wholesale',
    debt REAL NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS client_prices (
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    custom_price REAL NOT NULL,
    PRIMARY KEY (client_id, product_id)
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT UNIQUE NOT NULL,
    qr_token TEXT UNIQUE NOT NULL,
    offline_id TEXT UNIQUE,
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    client_name TEXT NOT NULL,
    price_tier TEXT NOT NULL DEFAULT 'wholesale',
    seller_name TEXT NOT NULL DEFAULT 'Асхат (Продавец)',
    status TEXT NOT NULL DEFAULT 'new',
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    payment_method TEXT NOT NULL DEFAULT '',
    total_amount REAL NOT NULL DEFAULT 0,
    paid_amount REAL NOT NULL DEFAULT 0,
    debt_amount REAL NOT NULL DEFAULT 0,
    comment TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    processed_at TEXT,
    issued_at TEXT,
    issued_by TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    sku TEXT NOT NULL DEFAULT '',
    barcode TEXT NOT NULL DEFAULT '',
    shelf TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT 'шт',
    pack_size INTEGER NOT NULL DEFAULT 1,
    qty INTEGER NOT NULL,
    picked_qty INTEGER NOT NULL DEFAULT 0,
    unit_price REAL NOT NULL,
    line_total REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS debt_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    payment_method TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

/**
 * Execute a callback inside an explicit SQLite transaction.
 */
export function runInTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure if already rolled back
    }
    throw err;
  }
}

export function getAllSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = {};
  for (const row of rows) {
    obj[row.key] = row.value;
  }
  return obj;
}

const DEFAULT_SETTINGS = {
  company_name: 'ТОО «Tarmaq ОптБаза»',
  bin: '240540012345',
  city: 'г. Алматы',
  address: 'пр. Рыскулова 103, оптовый склад №4',
  phone: '+7 (707) 555-01-42',
  invoice_note: 'Претензии по количеству и качеству принимаются при получении товара на складе.',
  next_order_num: '1004'
};

export function seedIfNeeded() {
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(k, String(v));
  }

  // Upgrade legacy prototype brand strings (QazOpt → Tarmaq) in existing DB seamlessly
  db.prepare(
    "UPDATE settings SET value = 'ТОО «Tarmaq ОптБаза»' WHERE key = 'company_name' AND value IN ('ТОО «QazOpt База»', 'ТОО «Ваша компания»')"
  ).run();
  db.prepare(
    "UPDATE orders SET order_number = REPLACE(order_number, 'QO-', 'TM-'), qr_token = REPLACE(REPLACE(qr_token, 'QAZOPT:', 'TARMAQ:'), 'QO-', 'TM-') WHERE order_number LIKE 'QO-%'"
  ).run();
  db.prepare(
    "UPDATE debt_transactions SET note = REPLACE(note, 'QO-', 'TM-') WHERE note LIKE '%QO-%'"
  ).run();

  const productCount = db.prepare('SELECT COUNT(*) AS cnt FROM products').get().cnt;
  if (productCount > 0) {
    return;
  }

  runInTransaction(() => {
    const productsData = [
      {
        name: 'Напиток Maxi Чай Персик 1 л',
        sku: 'NAP-001',
        barcode: makeEan13('487020001001'),
        box_barcode: makeEan13('487920001001'),
        pack_size: 12,
        unit: 'шт',
        category: 'Напитки',
        shelf: 'А-01',
        wholesale_price: 390,
        bulk_price: 360,
        stock: 360,
        emoji: '🧃'
      },
      {
        name: 'Вода ASU Негазированная 1.5 л',
        sku: 'NAP-002',
        barcode: makeEan13('487020001002'),
        box_barcode: makeEan13('487920001002'),
        pack_size: 6,
        unit: 'шт',
        category: 'Напитки',
        shelf: 'А-02',
        wholesale_price: 185,
        bulk_price: 165,
        stock: 480,
        emoji: '💧'
      },
      {
        name: 'Энергетик Gorilla Original 450 мл',
        sku: 'NAP-003',
        barcode: makeEan13('487020001003'),
        box_barcode: makeEan13('487920001003'),
        pack_size: 24,
        unit: 'шт',
        category: 'Напитки',
        shelf: 'А-03',
        wholesale_price: 420,
        bulk_price: 385,
        stock: 288,
        emoji: '⚡'
      },
      {
        name: 'Чай Пиала Gold Гранулированный 250 г',
        sku: 'BAK-001',
        barcode: makeEan13('487020002001'),
        box_barcode: makeEan13('487920002001'),
        pack_size: 20,
        unit: 'шт',
        category: 'Бакалея',
        shelf: 'Б-01',
        wholesale_price: 1180,
        bulk_price: 1090,
        stock: 160,
        emoji: '🍵'
      },
      {
        name: 'Масло подсолнечное Шедевр 1 л',
        sku: 'BAK-002',
        barcode: makeEan13('487020002002'),
        box_barcode: makeEan13('487920002002'),
        pack_size: 12,
        unit: 'шт',
        category: 'Бакалея',
        shelf: 'Б-02',
        wholesale_price: 780,
        bulk_price: 730,
        stock: 240,
        emoji: '🌻'
      },
      {
        name: 'Макароны Султан Рожки 400 г',
        sku: 'BAK-003',
        barcode: makeEan13('487020002003'),
        box_barcode: makeEan13('487920002003'),
        pack_size: 20,
        unit: 'шт',
        category: 'Бакалея',
        shelf: 'Б-03',
        wholesale_price: 295,
        bulk_price: 270,
        stock: 300,
        emoji: '🍝'
      },
      {
        name: 'Кофе Nescafe Gold 95 г стекло',
        sku: 'BAK-004',
        barcode: makeEan13('487020002004'),
        box_barcode: makeEan13('487920002004'),
        pack_size: 12,
        unit: 'шт',
        category: 'Бакалея',
        shelf: 'Б-04',
        wholesale_price: 1850,
        bulk_price: 1720,
        stock: 8,
        emoji: '☕'
      },
      {
        name: 'Стиральный порошок Ariel 3 кг',
        sku: 'HIM-001',
        barcode: makeEan13('487020003001'),
        box_barcode: makeEan13('487920003001'),
        pack_size: 4,
        unit: 'шт',
        category: 'Бытовая химия',
        shelf: 'В-01',
        wholesale_price: 3650,
        bulk_price: 3400,
        stock: 72,
        emoji: '🧺'
      },
      {
        name: 'Средство для посуды Fairy Лимон 450 мл',
        sku: 'HIM-002',
        barcode: makeEan13('487020003002'),
        box_barcode: makeEan13('487920003002'),
        pack_size: 18,
        unit: 'шт',
        category: 'Бытовая химия',
        shelf: 'В-02',
        wholesale_price: 690,
        bulk_price: 635,
        stock: 198,
        emoji: '🍋'
      },
      {
        name: 'Мыло хозяйственное 72% 200 г',
        sku: 'HIM-003',
        barcode: makeEan13('487020003003'),
        box_barcode: makeEan13('487920003003'),
        pack_size: 24,
        unit: 'шт',
        category: 'Бытовая химия',
        shelf: 'В-03',
        wholesale_price: 160,
        bulk_price: 145,
        stock: 6,
        emoji: '🧼'
      },
      {
        name: 'Пакеты-майка 30×50 (рулон 100 шт)',
        sku: 'HOZ-001',
        barcode: makeEan13('487020004001'),
        box_barcode: makeEan13('487920004001'),
        pack_size: 20,
        unit: 'рул',
        category: 'Хозтовары',
        shelf: 'Г-01',
        wholesale_price: 340,
        bulk_price: 300,
        stock: 220,
        emoji: '🛍️'
      },
      {
        name: 'Перчатки нитриловые чёрные L (50 пар)',
        sku: 'HOZ-002',
        barcode: makeEan13('487020004002'),
        box_barcode: makeEan13('487920004002'),
        pack_size: 10,
        unit: 'уп',
        category: 'Хозтовары',
        shelf: 'Г-02',
        wholesale_price: 1950,
        bulk_price: 1800,
        stock: 90,
        emoji: '🧤'
      }
    ];

    const insertProduct = db.prepare(`
      INSERT INTO products (name, sku, barcode, box_barcode, pack_size, unit, category, shelf, wholesale_price, bulk_price, stock, emoji)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const productIds = [];
    for (const p of productsData) {
      const info = insertProduct.run(
        p.name,
        p.sku,
        p.barcode,
        p.box_barcode,
        p.pack_size,
        p.unit,
        p.category,
        p.shelf,
        p.wholesale_price,
        p.bulk_price,
        p.stock,
        p.emoji
      );
      productIds.push(Number(info.lastInsertRowid));
    }

    const clientsData = [
      {
        name: 'ИП «Береке Маркет»',
        phone: '+7 (701) 345-88-12',
        city: 'Алматы',
        price_tier: 'wholesale',
        debt: 145000,
        notes: 'Постоянный клиент, отсрочка до 14 дней'
      },
      {
        name: 'ТОО «Шымкент ОптТорг»',
        phone: '+7 (702) 812-40-90',
        city: 'Шымкент',
        price_tier: 'bulk',
        debt: 0,
        notes: 'Крупный опт, самовывоз фурой по вторникам'
      },
      {
        name: 'Магазин «Алатау» (ИП Сериков)',
        phone: '+7 (747) 210-19-33',
        city: 'Талгар',
        price_tier: 'wholesale',
        debt: 62400,
        notes: 'Берёт напитки и бакалею каждую неделю'
      },
      {
        name: 'ТД «Сарыарка»',
        phone: '+7 (777) 901-77-05',
        city: 'Астана',
        price_tier: 'bulk',
        debt: 320000,
        notes: 'Региональный дистрибьютор, спеццены на чай и масло'
      },
      {
        name: 'Разовый оптовый клиент',
        phone: '',
        city: 'Алматы',
        price_tier: 'wholesale',
        debt: 0,
        notes: 'Для быстрых заказов без привязки к контрагенту'
      }
    ];

    const insertClient = db.prepare(`
      INSERT INTO clients (name, phone, city, price_tier, debt, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const clientIds = [];
    for (const c of clientsData) {
      const info = insertClient.run(c.name, c.phone, c.city, c.price_tier, c.debt, c.notes);
      clientIds.push(Number(info.lastInsertRowid));
    }

    // Спеццены для ТД «Сарыарка» (clientIds[3])
    const insertCustomPrice = db.prepare(`
      INSERT INTO client_prices (client_id, product_id, custom_price) VALUES (?, ?, ?)
    `);
    insertCustomPrice.run(clientIds[3], productIds[3], 1030); // Чай Пиала
    insertCustomPrice.run(clientIds[3], productIds[4], 695);  // Масло Шедевр

    const now = Date.now();
    const hoursAgo = (h) => new Date(now - h * 3600 * 1000).toISOString();

    const insertOrder = db.prepare(`
      INSERT INTO orders (order_number, qr_token, offline_id, client_id, client_name, price_tier, seller_name, status, payment_status, payment_method, total_amount, paid_amount, debt_amount, comment, created_at, processed_at, issued_at, issued_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertOrderItem = db.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, sku, barcode, shelf, unit, pack_size, qty, picked_qty, unit_price, line_total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertDebtTx = db.prepare(`
      INSERT INTO debt_transactions (client_id, order_id, type, amount, payment_method, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    // Начальное сальдо долга клиентов (история)
    insertDebtTx.run(clientIds[0], null, 'order_debt', 145000, 'debt', 'Переходящий долг по предыдущим накладным', hoursAgo(96));
    insertDebtTx.run(clientIds[3], null, 'order_debt', 320000, 'debt', 'Отгрузка по договору №18-ОПТ', hoursAgo(72));

    // Заказ TM-1001: Выдан и оплачен
    const o1Total = 360 * 48 + 165 * 30; // 17280 + 4950 = 22230
    const o1Id = Number(
      insertOrder.run(
        'TM-1001',
        'TARMAQ:TM-1001:A1B2C3',
        null,
        clientIds[1],
        clientsData[1].name,
        'bulk',
        'Асхат (Продавец)',
        'issued',
        'paid',
        'kaspi',
        o1Total,
        o1Total,
        0,
        'Погрузить ближе к выходу',
        hoursAgo(6),
        hoursAgo(5.5),
        hoursAgo(5),
        'Ерлан (Кладовщик)'
      ).lastInsertRowid
    );
    insertOrderItem.run(o1Id, productIds[0], productsData[0].name, productsData[0].sku, productsData[0].barcode, productsData[0].shelf, 'шт', 12, 48, 48, 360, 360 * 48);
    insertOrderItem.run(o1Id, productIds[1], productsData[1].name, productsData[1].sku, productsData[1].barcode, productsData[1].shelf, 'шт', 6, 30, 30, 165, 165 * 30);

    // Заказ TM-1002: Оформлен в долг, готов к выдаче на складе!
    const o2Total = 420 * 48 + 1180 * 20 + 690 * 27; // 20160 + 23600 + 18630 = 62390 -> let's round or keep exact 62400? 420*48=20160, 1180*20=23600, 690*18=12420 -> let's make 62400 match!
    // Wait: let's compute cleanly: 1180*20=23600, 780*24=18720, 420*48=20160 -> 62480. Let's sync client[2] debt to match o2Total or make o2Total exact:
    // 240*0 + 1180*30=35400 + 450*60=27000. Using seeded products:
    // productsData[2] Gorilla: 420 * 48 = 20160
    // productsData[3] Piala: 1180 * 20 = 23600
    // productsData[8] Fairy: 690 * 27? No, 18640? 690*27=18630 -> total 62390. Let's update client[2] debt to 62400 or make Fairy 18*690=12420 + 340*18=6120 + ... simpler: update clients[2] debt to o2Total!
    const o2Exact = 420 * 48 + 1180 * 20 + 690 * 27;
    db.prepare('UPDATE clients SET debt = ? WHERE id = ?').run(o2Exact, clientIds[2]);
    const o2Id = Number(
      insertOrder.run(
        'TM-1002',
        'TARMAQ:TM-1002:D4E5F6',
        null,
        clientIds[2],
        clientsData[2].name,
        'wholesale',
        'Асхат (Продавец)',
        'ready',
        'debt',
        'debt',
        o2Exact,
        0,
        o2Exact,
        'Клиент идёт на склад с накладной',
        hoursAgo(2),
        hoursAgo(1.5),
        null,
        ''
      ).lastInsertRowid
    );
    insertOrderItem.run(o2Id, productIds[2], productsData[2].name, productsData[2].sku, productsData[2].barcode, productsData[2].shelf, 'шт', 24, 48, 0, 420, 420 * 48);
    insertOrderItem.run(o2Id, productIds[3], productsData[3].name, productsData[3].sku, productsData[3].barcode, productsData[3].shelf, 'шт', 20, 20, 0, 1180, 1180 * 20);
    insertOrderItem.run(o2Id, productIds[8], productsData[8].name, productsData[8].sku, productsData[8].barcode, productsData[8].shelf, 'шт', 18, 27, 0, 690, 690 * 27);
    insertDebtTx.run(clientIds[2], o2Id, 'order_debt', o2Exact, 'debt', 'Заказ TM-1002 оформлен в долг', hoursAgo(1.5));

    // Заказ TM-1003: Новый заказ из зала, ждёт кассу/офис
    const o3Total = 780 * 24 + 3650 * 8; // 18720 + 29200 = 47920
    const o3Id = Number(
      insertOrder.run(
        'TM-1003',
        'TARMAQ:TM-1003:G7H8J9',
        null,
        clientIds[0],
        clientsData[0].name,
        'wholesale',
        'Мадина (Продавец)',
        'new',
        'unpaid',
        '',
        o3Total,
        0,
        0,
        'Уточнить оплату на кассе: наличные или в долг',
        hoursAgo(0.4),
        null,
        null,
        ''
      ).lastInsertRowid
    );
    insertOrderItem.run(o3Id, productIds[4], productsData[4].name, productsData[4].sku, productsData[4].barcode, productsData[4].shelf, 'шт', 12, 24, 0, 780, 780 * 24);
    insertOrderItem.run(o3Id, productIds[7], productsData[7].name, productsData[7].sku, productsData[7].barcode, productsData[7].shelf, 'шт', 4, 8, 0, 3650, 3650 * 8);
  });
}

