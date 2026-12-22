import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, getAllSettings, photosDir, recordStockMove, runInTransaction } from './db.js';
import { broadcast } from './sse.js';
import { generateKazakhEan13 } from './ean13.js';
import { getLanUrls } from './network.js';
import { apkInfo } from './apk.js';
import {
  HttpError,
  MAX_LINE_QTY,
  MAX_ORDER_TOTAL,
  MAX_PACK,
  MAX_PRICE,
  MAX_STOCK,
  attachExtras,
  barcodeError,
  checkProductCodes,
  cleanStr,
  codeInUse,
  fmtLimit,
  getProduct,
  lookupCode,
  nextAutoSku,
  normalizeScan,
  nullableStr,
  parseExtras,
  phoneError,
  productLabel,
  sameCodes,
  saveExtras,
  toInt,
  toNum
} from './catalog.js';
import { createInventoryRoutes } from './inventory.js';
import { createBarcodeLookupRoutes } from './barcodeLookup.js';

export { HttpError };

// Нарушение уникальности в SQLite → понятная фраза вместо «UNIQUE constraint failed»
function dbErrorMessage(err) {
  const m = String(err?.message || '');
  if (m.includes('products.sku')) return 'Такой артикул уже есть у другого товара';
  return 'Не удалось сохранить товар';
}

const STOCK_REASONS = {
  inventory: 'Инвентаризация',
  defect: 'Брак',
  expired: 'Просрочка',
  lost: 'Недостача',
  found: 'Излишек',
  other: 'Другое'
};

export function createApiRouter(port) {
  const router = express.Router();

  /** Проверка цен, коробки и остатка товара; возвращает текст ошибки или null */
  const productLimitError = ({ wholesale, bulk, pack, stock, purchase = 0 }) => {
    if (wholesale > MAX_PRICE || bulk > MAX_PRICE || purchase > MAX_PRICE) return `Цена не больше ${fmtLimit(MAX_PRICE)} ₸`;
    if (purchase < 0) return 'Закупочная цена не может быть отрицательной';
    if (pack > MAX_PACK) return `В коробке не больше ${fmtLimit(MAX_PACK)} шт`;
    if (stock < 0 || stock > MAX_STOCK) return `Остаток от 0 до ${fmtLimit(MAX_STOCK)}`;
    return null;
  };

  function getOrderWithDetails(orderId) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) return null;
    const items = db
      .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY shelf ASC, id ASC')
      .all(orderId);
    const client = order.client_id
      ? db.prepare('SELECT * FROM clients WHERE id = ?').get(order.client_id)
      : null;
    return { order, items, client };
  }

  const allProducts = () => attachExtras(db.prepare('SELECT * FROM products ORDER BY category ASC, name ASC').all());

  // ---------------- BOOTSTRAP ----------------
  router.get('/bootstrap', (req, res) => {
    const settings = getAllSettings();
    const products = allProducts();
    const clients = db
      .prepare(`
        SELECT c.*,
          (SELECT COUNT(*) FROM orders o WHERE o.client_id = c.id) AS order_count,
          (SELECT COUNT(*) FROM client_prices cp WHERE cp.client_id = c.id) AS custom_prices_count
        FROM clients c
        ORDER BY c.name ASC
      `)
      .all();
    const clientPrices = db.prepare('SELECT * FROM client_prices').all();
    res.json({
      settings,
      products,
      clients,
      clientPrices,
      networkUrls: getLanUrls(port),
      androidApp: apkInfo(),
      serverTime: new Date().toISOString()
    });
  });

  // ---------------- PRODUCTS ----------------
  router.get('/products', (req, res) => {
    const q = cleanStr(req.query.q).toLowerCase();
    const category = cleanStr(req.query.category);
    let rows = allProducts();
    if (category && category !== 'Все') {
      rows = rows.filter((p) => p.category === category);
    }
    if (q) {
      rows = rows.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.brand && p.brand.toLowerCase().includes(q)) ||
          (p.sku && p.sku.toLowerCase().includes(q)) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)) ||
          (p.box_barcode && p.box_barcode.toLowerCase().includes(q)) ||
          (p.shelf && p.shelf.toLowerCase().includes(q))
      );
    }
    res.json({ products: rows });
  });

  // Один код может быть у оригинала и копии — тогда matches > 1 и выбирает человек
  router.get('/products/lookup', (req, res) => {
    const code = normalizeScan(req.query.code);
    if (!code) {
      return res.status(400).json({ error: 'MISSING_CODE', message: 'Не указан штрихкод' });
    }
    const matches = lookupCode(code).map((m) => ({
      product: getProduct(m.product.id),
      matchType: m.matchType,
      suggestedQty: m.qty
    }));
    if (matches.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: `Товар со штрихкодом «${code}» не найден` });
    }
    res.json({ ...matches[0], matches });
  });

  // Новый код не должен совпасть ни с каталогом, ни с новыми товарами в непроведённых приёмках
  const codeInOpenReceipts = db.prepare(`
    SELECT 1 FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
    WHERE ri.product_id IS NULL AND r.status IN ('open', 'review') AND (ri.barcode = ? OR ri.box_barcode = ?) LIMIT 1
  `);
  router.post('/products/generate-barcode', (req, res) => {
    const barcode = generateKazakhEan13((c) => codeInUse(c) || Boolean(codeInOpenReceipts.get(c, c)));
    res.json({ barcode });
  });

  /** Поля карточки, общие для создания и правки. existing — текущий товар при правке. */
  function readProductBody(body, existing = null) {
    const pick = (key, fallback) => (body[key] !== undefined ? body[key] : existing ? existing[key] : fallback);
    const name = cleanStr(pick('name', ''));
    if (!name) throw new HttpError(400, 'VALIDATION', 'Введите название товара');
    const wholesale = Math.max(0, toNum(pick('wholesale_price', 0), 0));
    if (wholesale <= 0) throw new HttpError(400, 'VALIDATION', 'Укажите оптовую цену');
    // Пустая или нулевая цена крупного опта = цена опта, иначе товар уйдёт крупному клиенту за 0 ₸
    const bulkRaw = toNum(pick('bulk_price', 0), 0);
    const bulk = bulkRaw > 0 ? bulkRaw : wholesale;
    const pricesChanged = !existing || wholesale !== existing.wholesale_price || bulk !== existing.bulk_price;
    if (pricesChanged && bulk > wholesale) {
      throw new HttpError(400, 'VALIDATION', 'Крупный опт не может быть дороже опта');
    }
    const purchase = Math.max(0, toNum(pick('purchase_price', 0), 0));
    const pack = Math.max(1, toInt(pick('pack_size', 1), 1));
    const limitErr = productLimitError({ wholesale, bulk, pack, stock: 0, purchase });
    if (limitErr) throw new HttpError(400, 'VALIDATION', limitErr);
    const minStock = Math.max(0, Math.min(MAX_STOCK, toInt(pick('min_stock', 10), 10)));
    return {
      name,
      sku: nullableStr(pick('sku', null)),
      barcode: nullableStr(normalizeScan(pick('barcode', ''))),
      box_barcode: nullableStr(normalizeScan(pick('box_barcode', ''))),
      pack_size: pack,
      unit: cleanStr(pick('unit', 'шт'), 'шт') || 'шт',
      category: cleanStr(pick('category', 'Общее'), 'Общее') || 'Общее',
      shelf: cleanStr(pick('shelf', ''), ''),
      wholesale_price: wholesale,
      bulk_price: bulk,
      purchase_price: purchase,
      min_stock: minStock,
      brand: cleanStr(pick('brand', ''), '').slice(0, 80),
      variant: cleanStr(pick('variant', ''), '').slice(0, 40),
      track_expiry: pick('track_expiry', 0) ? 1 : 0,
      note: cleanStr(pick('note', ''), '').slice(0, 500),
      emoji: cleanStr(pick('emoji', '📦'), '📦') || '📦'
    };
  }

  router.post('/products', (req, res) => {
    const body = req.body || {};
    const f = readProductBody(body);
    const extras = parseExtras(body.extra_barcodes);
    const stock = toInt(body.stock, 0);
    if (stock < 0 || stock > MAX_STOCK) {
      throw new HttpError(400, 'VALIDATION', `Остаток от 0 до ${fmtLimit(MAX_STOCK)}`);
    }
    checkProductCodes({
      barcode: f.barcode,
      boxBarcode: f.box_barcode,
      extras,
      excludeId: null,
      allowShared: Boolean(body.allow_shared_barcode),
      variant: f.variant
    });
    // Без своего штрихкода товару создаётся казахстанский EAN-13
    const barcode = f.barcode || generateKazakhEan13((c) => codeInUse(c));
    const sku = f.sku || nextAutoSku();

    let productId;
    try {
      productId = runInTransaction(() => {
        const info = db
          .prepare(`
            INSERT INTO products (name, sku, barcode, box_barcode, pack_size, unit, category, shelf, wholesale_price, bulk_price, stock, emoji,
              purchase_price, min_stock, brand, variant, track_expiry, note)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            f.name, sku, barcode, f.box_barcode, f.pack_size, f.unit, f.category, f.shelf, f.wholesale_price, f.bulk_price,
            stock, f.emoji, f.purchase_price, f.min_stock, f.brand, f.variant, f.track_expiry, f.note
          );
        const id = Number(info.lastInsertRowid);
        saveExtras(id, extras);
        if (stock > 0) {
          recordStockMove({ productId: id, type: 'initial', qty: stock, note: 'Начальный остаток', userName: cleanStr(body.user_name) });
        }
        return id;
      });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, 'DUPLICATE_OR_INVALID', dbErrorMessage(err));
    }
    const product = getProduct(productId);
    broadcast('products_updated', { productId });
    res.status(201).json({ product });
  });

  // Привязать ещё один штрихкод к товару (приёмка: «это он же, в новой упаковке»)
  router.post('/products/:id/barcodes', (req, res) => {
    const id = Number(req.params.id);
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'Товар не найден');
    const code = normalizeScan(req.body?.code);
    const qty = Math.max(1, Math.min(MAX_PACK, toInt(req.body?.qty, 1)));
    if (!code) throw new HttpError(400, 'VALIDATION', 'Пустой штрихкод');
    const own = db.prepare('SELECT 1 FROM product_barcodes WHERE product_id = ? AND code = ?').get(id, code);
    if (p.barcode === code || p.box_barcode === code || own) return res.json({ product: getProduct(id), already: true });
    checkProductCodes({ barcode: null, boxBarcode: null, extras: [{ code, qty }], excludeId: id, allowShared: false, variant: p.variant });
    db.prepare('INSERT OR IGNORE INTO product_barcodes (product_id, code, qty) VALUES (?, ?, ?)').run(id, code, qty);
    broadcast('products_updated', { productId: id });
    res.json({ product: getProduct(id) });
  });

  router.put('/products/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Товар не найден' });
    }
    const body = req.body || {};
    const f = readProductBody(body, existing);
    const extras =
      body.extra_barcodes !== undefined
        ? parseExtras(body.extra_barcodes)
        : db.prepare('SELECT code, qty FROM product_barcodes WHERE product_id = ?').all(id);
    // Старый код у товара мог быть неправильной длины — проверяем только изменённые и новые
    const oldExtras = new Set(db.prepare('SELECT code FROM product_barcodes WHERE product_id = ?').all(id).map((r) => r.code));
    checkProductCodes({
      barcode: f.barcode !== existing.barcode ? f.barcode : null,
      boxBarcode: f.box_barcode !== existing.box_barcode ? f.box_barcode : null,
      extras: extras.filter((e) => !oldExtras.has(e.code)),
      excludeId: id,
      allowShared: Boolean(body.allow_shared_barcode),
      variant: f.variant
    });
    const allOwn = [f.barcode, f.box_barcode, ...extras.map((e) => e.code)].filter(Boolean);
    if (new Set(allOwn).size !== allOwn.length) {
      throw new HttpError(400, 'VALIDATION', 'Штрихкоды штуки, коробки и дополнительные должны быть разными');
    }
    // Остаток меняется только с причиной (POST /products/:id/stock). Старые клиенты присылают stock — учитываем как инвентаризацию.
    const stockGiven = body.stock !== undefined && body.stock !== null && toInt(body.stock, existing.stock) !== existing.stock;
    const nextStock = stockGiven ? toInt(body.stock, 0) : existing.stock;
    if (stockGiven && (nextStock < 0 || nextStock > MAX_STOCK)) {
      throw new HttpError(400, 'VALIDATION', `Остаток от 0 до ${fmtLimit(MAX_STOCK)}`);
    }
    try {
      runInTransaction(() => {
        db.prepare(`
          UPDATE products
          SET name = ?, sku = ?, barcode = ?, box_barcode = ?, pack_size = ?, unit = ?, category = ?, shelf = ?, wholesale_price = ?, bulk_price = ?,
              stock = ?, emoji = ?, purchase_price = ?, min_stock = ?, brand = ?, variant = ?, track_expiry = ?, note = ?
          WHERE id = ?
        `).run(
          f.name, f.sku, f.barcode, f.box_barcode, f.pack_size, f.unit, f.category, f.shelf, f.wholesale_price, f.bulk_price,
          nextStock, f.emoji, f.purchase_price, f.min_stock, f.brand, f.variant, f.track_expiry, f.note, id
        );
        saveExtras(id, extras);
        if (stockGiven) {
          recordStockMove({
            productId: id,
            type: 'adjust',
            qty: nextStock - existing.stock,
            note: 'Правка остатка в карточке',
            userName: cleanStr(body.user_name)
          });
        }
      });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, 'UPDATE_FAILED', dbErrorMessage(err));
    }
    const product = getProduct(id);
    broadcast('products_updated', { productId: id });
    res.json({ product });
  });

  // Изменение остатка с причиной: инвентаризация (поставить точное число) или списание
  router.post('/products/:id/stock', (req, res) => {
    const id = Number(req.params.id);
    const body = req.body || {};
    const mode = body.mode === 'writeoff' ? 'writeoff' : 'set';
    const reasonKey = STOCK_REASONS[body.reason] ? body.reason : mode === 'writeoff' ? 'defect' : 'inventory';
    const comment = cleanStr(body.comment).slice(0, 200);
    const qty = toInt(body.qty, -1);
    if (qty < 0 || qty > MAX_STOCK) {
      throw new HttpError(400, 'VALIDATION', `Количество от 0 до ${fmtLimit(MAX_STOCK)}`);
    }
    const product = runInTransaction(() => {
      const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!p) throw new HttpError(404, 'NOT_FOUND', 'Товар не найден');
      let delta;
      if (mode === 'writeoff') {
        if (qty === 0) throw new HttpError(400, 'VALIDATION', 'Сколько списать?');
        if (qty > Math.max(0, p.stock)) {
          throw new HttpError(400, 'VALIDATION', `На складе только ${Math.max(0, p.stock)} ${p.unit}, больше списать нельзя`);
        }
        delta = -qty;
      } else {
        delta = qty - p.stock;
        if (delta === 0) throw new HttpError(400, 'NO_CHANGE', 'Остаток и так такой');
      }
      db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(delta, id);
      recordStockMove({
        productId: id,
        type: mode === 'writeoff' ? 'writeoff' : 'adjust',
        qty: delta,
        note: [STOCK_REASONS[reasonKey], comment].filter(Boolean).join(': '),
        userName: cleanStr(body.user_name)
      });
      return getProduct(id);
    });
    broadcast('products_updated', { productId: id });
    res.json({ product });
  });

  // История движения и партии товара
  router.get('/products/:id/history', (req, res) => {
    const id = Number(req.params.id);
    const product = getProduct(id);
    if (!product) throw new HttpError(404, 'NOT_FOUND', 'Товар не найден');
    const moves = db
      .prepare('SELECT * FROM stock_moves WHERE product_id = ? ORDER BY id DESC LIMIT 300')
      .all(id);
    const batches = db
      .prepare(`SELECT * FROM product_batches WHERE product_id = ? ORDER BY CASE WHEN expiry_date = '' THEN 1 ELSE 0 END, expiry_date ASC, id DESC LIMIT 100`)
      .all(id);
    const lastReceipt = db
      .prepare(`
        SELECT r.receipt_number, r.supplier_name, r.posted_at, ri.cost_price, ri.qty
        FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
        WHERE ri.product_id = ? AND r.status = 'posted'
        ORDER BY r.posted_at DESC LIMIT 5
      `)
      .all(id);
    res.json({ product, moves, batches, receipts: lastReceipt });
  });

  // Фото товара: приходит уже уменьшенным (JPEG/WebP data URL), хранится файлом в data/photos
  router.post('/products/:id/photo', (req, res) => {
    const id = Number(req.params.id);
    const p = db.prepare('SELECT id, photo FROM products WHERE id = ?').get(id);
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'Товар не найден');
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.data || ''));
    if (!m) throw new HttpError(400, 'VALIDATION', 'Нужна картинка JPEG, PNG или WebP');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 3 * 1024 * 1024) throw new HttpError(400, 'VALIDATION', 'Фото больше 3 МБ. Выберите поменьше');
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const file = `p${id}-${Date.now().toString(36)}.${ext}`;
    fs.writeFileSync(path.join(photosDir, file), buf);
    removePhotoFile(p.photo);
    db.prepare('UPDATE products SET photo = ? WHERE id = ?').run(`/photos/${file}`, id);
    broadcast('products_updated', { productId: id });
    res.json({ product: getProduct(id) });
  });

  router.delete('/products/:id/photo', (req, res) => {
    const id = Number(req.params.id);
    const p = db.prepare('SELECT id, photo FROM products WHERE id = ?').get(id);
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'Товар не найден');
    removePhotoFile(p.photo);
    db.prepare("UPDATE products SET photo = '' WHERE id = ?").run(id);
    broadcast('products_updated', { productId: id });
    res.json({ product: getProduct(id) });
  });

  function removePhotoFile(photo) {
    const name = String(photo || '').replace(/^\/photos\//, '');
    if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return;
    try {
      fs.unlinkSync(path.join(photosDir, name));
    } catch {
      // файла уже нет
    }
  }

  router.delete('/products/:id', (req, res) => {
    const id = Number(req.params.id);
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!p) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Товар не найден' });
    }
    // В непроведённой приёмке товар ещё ждёт оприходования — удалять нельзя, иначе строка потеряется
    const openReceipt = db
      .prepare(`
        SELECT r.receipt_number FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
        WHERE ri.product_id = ? AND r.status IN ('open', 'review') LIMIT 1
      `)
      .get(id);
    if (openReceipt) {
      throw new HttpError(409, 'IN_RECEIPT', `Товар есть в непроведённой приёмке ${openReceipt.receipt_number}`);
    }
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    removePhotoFile(p.photo);
    broadcast('products_updated', { deletedId: id });
    res.json({ ok: true });
  });

  router.post('/products/import', (req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) {
      return res.status(400).json({ error: 'EMPTY_IMPORT', message: 'Нет строк для импорта' });
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;
    let noPrice = 0;
    let noName = 0;
    // Пустая ячейка (или нет такой колонки) — «не менять», а не ноль:
    // файл только с ценами не должен обнулить остатки и категории
    const given = (v) => v !== undefined && v !== null && String(v).trim() !== '';

    runInTransaction(() => {
      const byBarcode = db.prepare('SELECT * FROM products WHERE barcode = ? ORDER BY id LIMIT 1');
      // Доп. штрихкод той же штуки — тот же товар, а не новый
      const byExtra = db.prepare(
        'SELECT p.* FROM product_barcodes pb JOIN products p ON p.id = pb.product_id WHERE pb.code = ? AND pb.qty <= 1 ORDER BY p.id LIMIT 1'
      );
      const findByBarcode = (code) => {
        const forms = sameCodes(code);
        for (const c of forms) {
          const p = byBarcode.get(c);
          if (p) return p;
        }
        for (const c of forms) {
          const p = byExtra.get(c);
          if (p) return p;
        }
        return null;
      };
      const findBySku = db.prepare('SELECT * FROM products WHERE sku = ?');
      const findByName = db.prepare("SELECT * FROM products WHERE name = ? AND IFNULL(variant, '') = ? ORDER BY id LIMIT 1");
      const insertStmt = db.prepare(`
        INSERT INTO products (name, sku, barcode, box_barcode, pack_size, unit, category, shelf, wholesale_price, bulk_price, stock, emoji,
          purchase_price, min_stock, brand, variant)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const updateStmt = db.prepare(`
        UPDATE products
        SET name = ?, box_barcode = ?, pack_size = ?, unit = ?, category = ?, shelf = ?, wholesale_price = ?, bulk_price = ?, stock = ?,
            purchase_price = ?, min_stock = ?, brand = ?, variant = ?
        WHERE id = ?
      `);

      for (const raw of rows) {
        // Без названия можно обновить свой товар; новый без названия не создаём
        const name = cleanStr(raw.name);
        const sku = nullableStr(raw.sku);
        let barcode = nullableStr(normalizeScan(raw.barcode));
        if (barcodeError(barcode)) barcode = null;
        let boxBarcode = nullableStr(normalizeScan(raw.box_barcode));
        if (barcodeError(boxBarcode)) boxBarcode = null;
        const packIn = given(raw.pack_size) ? Math.max(1, toInt(raw.pack_size, 1)) : null;
        const unitIn = nullableStr(raw.unit);
        const categoryIn = nullableStr(raw.category);
        const shelf = cleanStr(raw.shelf, '');
        const wholesaleIn = Math.max(0, toNum(raw.wholesale_price, 0));
        const bulkIn = Math.max(0, toNum(raw.bulk_price, 0));
        const purchaseIn = given(raw.purchase_price) ? Math.max(0, toNum(raw.purchase_price, 0)) : null;
        const minIn = given(raw.min_stock) ? Math.max(0, Math.min(MAX_STOCK, toInt(raw.min_stock, 0))) : null;
        const brandIn = given(raw.brand) ? cleanStr(raw.brand).slice(0, 80) : null;
        const variantIn = given(raw.variant) ? cleanStr(raw.variant).slice(0, 40) : null;
        const stockIn = given(raw.stock) ? Math.max(0, toInt(raw.stock, 0)) : null;
        const emoji = cleanStr(raw.emoji, '📦') || '📦';
        if (productLimitError({ wholesale: wholesaleIn, bulk: bulkIn, pack: packIn ?? 1, stock: stockIn ?? 0, purchase: purchaseIn ?? 0 })) {
          skipped += 1;
          continue;
        }

        let existing = sku ? findBySku.get(sku) : null;
        if (!existing && barcode) {
          existing = findByBarcode(barcode);
        }
        // В прайсе только названия и цены: повторная загрузка обновляет товар, а не создаёт второй такой же
        if (!existing && !sku && !barcode && name) {
          existing = findByName.get(name, variantIn ?? '');
        }

        if (existing) {
          const wholesale = wholesaleIn > 0 ? wholesaleIn : existing.wholesale_price;
          // Крупный опт «как опт» следует за новой ценой опта; свой крупный опт сохраняется
          const bulk = Math.min(
            wholesale,
            bulkIn > 0 ? bulkIn : existing.bulk_price === existing.wholesale_price ? wholesale : existing.bulk_price
          );
          const nextStock = stockIn ?? existing.stock;
          updateStmt.run(
            name || existing.name,
            boxBarcode ?? existing.box_barcode,
            packIn ?? existing.pack_size,
            unitIn ?? existing.unit,
            categoryIn ?? existing.category,
            shelf || existing.shelf,
            wholesale,
            bulk,
            nextStock,
            purchaseIn ?? existing.purchase_price,
            minIn ?? existing.min_stock,
            brandIn ?? existing.brand,
            variantIn ?? existing.variant,
            existing.id
          );
          if (nextStock !== existing.stock) {
            recordStockMove({ productId: existing.id, type: 'adjust', qty: nextStock - existing.stock, note: 'Загрузка из Excel' });
          }
          updated += 1;
        } else if (wholesaleIn <= 0) {
          // Как и при ручном добавлении: товар без цены не создаём, иначе его продадут за 0 ₸
          noPrice += 1;
        } else if (!name) {
          noName += 1;
        } else {
          const wholesale = wholesaleIn;
          const bulk = bulkIn > 0 ? Math.min(bulkIn, wholesale) : wholesale;
          const stock = stockIn ?? 0;
          if (!barcode || codeInUse(barcode)) {
            barcode = generateKazakhEan13((c) => codeInUse(c));
          }
          const finalSku = sku && !findBySku.get(sku) ? sku : nextAutoSku();
          const info = insertStmt.run(
            name,
            finalSku,
            barcode,
            boxBarcode && !codeInUse(boxBarcode) ? boxBarcode : null,
            packIn ?? 1,
            unitIn ?? 'шт',
            categoryIn ?? 'Общее',
            shelf,
            wholesale,
            bulk,
            stock,
            emoji,
            purchaseIn ?? 0,
            minIn ?? 10,
            brandIn ?? '',
            variantIn ?? ''
          );
          if (stock > 0) {
            recordStockMove({ productId: Number(info.lastInsertRowid), type: 'initial', qty: stock, note: 'Загрузка из Excel' });
          }
          created += 1;
        }
      }
    });

    if (created + updated > 0) broadcast('products_updated', { imported: created + updated });
    res.json({ created, updated, skipped, no_price: noPrice, no_name: noName });
  });

  createInventoryRoutes(router);
  createBarcodeLookupRoutes(router);

  // ---------------- CLIENTS & DEBTS ----------------
  router.get('/clients', (req, res) => {
    const clients = db
      .prepare(`
        SELECT c.*,
          (SELECT COUNT(*) FROM orders o WHERE o.client_id = c.id) AS order_count,
          (SELECT COUNT(*) FROM client_prices cp WHERE cp.client_id = c.id) AS custom_prices_count
        FROM clients c
        ORDER BY c.name ASC
      `)
      .all();
    res.json({ clients });
  });

  router.post('/clients', (req, res) => {
    const body = req.body || {};
    const name = cleanStr(body.name);
    if (!name) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Введите название или имя клиента' });
    }
    const phoneErr = phoneError(body.phone);
    if (phoneErr) {
      return res.status(400).json({ error: 'VALIDATION', message: phoneErr });
    }
    const tier = body.price_tier === 'bulk' ? 'bulk' : 'wholesale';
    const info = db
      .prepare(`
        INSERT INTO clients (name, phone, city, price_tier, debt, notes)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        name,
        cleanStr(body.phone, ''),
        cleanStr(body.city, ''),
        tier,
        Math.max(0, toNum(body.debt, 0)),
        cleanStr(body.notes, '')
      );
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(info.lastInsertRowid));
    broadcast('client_updated', { clientId: client.id });
    res.status(201).json({ client });
  });

  router.put('/clients/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Клиент не найден' });
    }
    const body = req.body || {};
    const name = cleanStr(body.name, existing.name);
    const phoneErr = body.phone !== undefined ? phoneError(body.phone) : null;
    if (phoneErr) {
      return res.status(400).json({ error: 'VALIDATION', message: phoneErr });
    }
    const tier =
      body.price_tier === 'bulk'
        ? 'bulk'
        : body.price_tier === 'wholesale'
        ? 'wholesale'
        : existing.price_tier;
    db.prepare(`
      UPDATE clients SET name = ?, phone = ?, city = ?, price_tier = ?, notes = ? WHERE id = ?
    `).run(
      name,
      cleanStr(body.phone ?? existing.phone, ''),
      cleanStr(body.city ?? existing.city, ''),
      tier,
      cleanStr(body.notes ?? existing.notes, ''),
      id
    );
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    broadcast('client_updated', { clientId: id });
    res.json({ client });
  });

  router.get('/clients/:id/prices', (req, res) => {
    const clientId = Number(req.params.id);
    const prices = db
      .prepare('SELECT * FROM client_prices WHERE client_id = ?')
      .all(clientId);
    res.json({ prices });
  });

  router.put('/clients/:id/prices', (req, res) => {
    const clientId = Number(req.params.id);
    const productId = Number(req.body?.product_id);
    const customPriceRaw = req.body?.custom_price;

    if (!Number.isFinite(clientId) || !Number.isFinite(productId)) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Некорректные ID' });
    }
    if (Number(customPriceRaw) > MAX_PRICE) {
      return res.status(400).json({ error: 'VALIDATION', message: `Цена не больше ${fmtLimit(MAX_PRICE)} ₸` });
    }

    if (customPriceRaw === null || customPriceRaw === '' || customPriceRaw === undefined || Number(customPriceRaw) <= 0) {
      db.prepare('DELETE FROM client_prices WHERE client_id = ? AND product_id = ?').run(clientId, productId);
    } else {
      db.prepare(`
        INSERT INTO client_prices (client_id, product_id, custom_price)
        VALUES (?, ?, ?)
        ON CONFLICT(client_id, product_id) DO UPDATE SET custom_price = excluded.custom_price
      `).run(clientId, productId, toNum(customPriceRaw, 0));
    }
    const allPrices = db.prepare('SELECT * FROM client_prices').all();
    broadcast('client_updated', { clientId });
    res.json({ clientPrices: allPrices });
  });

  router.get('/clients/:id/ledger', (req, res) => {
    const clientId = Number(req.params.id);
    const transactions = db
      .prepare(`
        SELECT dt.*, o.order_number
        FROM debt_transactions dt
        LEFT JOIN orders o ON o.id = dt.order_id
        WHERE dt.client_id = ?
        ORDER BY dt.created_at DESC, dt.id DESC
      `)
      .all(clientId);
    res.json({ transactions });
  });

  router.post('/clients/:id/repay', (req, res) => {
    const clientId = Number(req.params.id);
    const amount = toNum(req.body?.amount, 0);
    const paymentMethod = cleanStr(req.body?.payment_method, 'cash') || 'cash';
    const note = cleanStr(req.body?.note, 'Погашение долга в кассе');

    if (amount <= 0) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Сумма погашения должна быть больше 0' });
    }

    const result = runInTransaction(() => {
      const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
      if (!client) {
        return { errorStatus: 404, error: 'NOT_FOUND', message: 'Клиент не найден' };
      }
      if (client.debt <= 0) {
        return { errorStatus: 400, error: 'NO_DEBT', message: 'У клиента нет долга' };
      }
      // Больше долга зачесть нельзя: в истории должна остаться реально принятая сумма
      if (amount > client.debt + 0.009) {
        return {
          errorStatus: 400,
          error: 'OVERPAY',
          message: `Сумма больше долга: клиент должен ${Math.round(client.debt).toLocaleString('ru-RU')} ₸`
        };
      }
      const applied = Math.round(amount * 100) / 100;
      const nextDebt = Math.max(0, Math.round((client.debt - applied) * 100) / 100);
      db.prepare('UPDATE clients SET debt = ? WHERE id = ?').run(nextDebt, clientId);
      db.prepare(`
        INSERT INTO debt_transactions (client_id, order_id, type, amount, payment_method, note, created_at)
        VALUES (?, NULL, 'repayment', ?, ?, ?, ?)
      `).run(clientId, applied, paymentMethod, note, new Date().toISOString());

      const updatedClient = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
      return { client: updatedClient };
    });

    if (result.errorStatus) {
      return res.status(result.errorStatus).json({ error: result.error, message: result.message });
    }

    broadcast('client_updated', { clientId });
    res.json({ client: result.client });
  });

  // ---------------- ORDERS ----------------
  router.get('/orders', (req, res) => {
    const status = cleanStr(req.query.status);
    const paymentStatus = cleanStr(req.query.payment_status);
    const q = cleanStr(req.query.q).toLowerCase();

    let rows = db
      .prepare(`
        SELECT o.*,
          (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS items_count,
          (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi WHERE oi.order_id = o.id) AS total_qty
        FROM orders o
        ORDER BY o.created_at DESC, o.id DESC
      `)
      .all();

    if (status && status !== 'all') {
      rows = rows.filter((o) => o.status === status);
    }
    if (paymentStatus && paymentStatus !== 'all') {
      rows = rows.filter((o) => o.payment_status === paymentStatus);
    }
    if (q) {
      rows = rows.filter(
        (o) =>
          o.order_number.toLowerCase().includes(q) ||
          o.client_name.toLowerCase().includes(q) ||
          o.qr_token.toLowerCase().includes(q)
      );
    }
    res.json({ orders: rows });
  });

  // MUST stay before /orders/:id
  router.get('/orders/by-qr', (req, res) => {
    const raw = cleanStr(req.query.code);
    if (!raw) {
      return res.status(400).json({ error: 'MISSING_CODE', message: 'Укажите QR-код или номер заказа' });
    }

    // Normalize: full URL ".../pass/TARMAQ:TM-1002:D4E5F6", raw token, "TM-1002", legacy "QO-1002", or "1002"
    let normalized = raw;
    const passMatch = raw.match(/\/pass\/([^/?#]+)/i);
    if (passMatch) {
      normalized = decodeURIComponent(passMatch[1]);
    }
    const upper = normalized.toUpperCase();
    const numericTm = /^\d+$/.test(upper) ? `TM-${upper}` : upper;
    const numericQo = /^\d+$/.test(upper) ? `QO-${upper}` : upper;

    const order = db
      .prepare(`
        SELECT * FROM orders
        WHERE UPPER(qr_token) = ?
           OR UPPER(order_number) = ?
           OR UPPER(order_number) = ?
           OR UPPER(order_number) = ?
        LIMIT 1
      `)
      .get(upper, upper, numericTm, numericQo);

    if (!order) {
      return res.status(404).json({
        error: 'ORDER_NOT_FOUND',
        message: `Накладная «${raw}» не найдена`
      });
    }

    const details = getOrderWithDetails(order.id);
    res.json({
      ...details,
      alreadyIssued: order.status === 'issued'
    });
  });

  router.get('/orders/:id', (req, res) => {
    const id = Number(req.params.id);
    const details = getOrderWithDetails(id);
    if (!details) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Заказ не найден' });
    }
    res.json(details);
  });

  router.post('/orders', (req, res) => {
    const body = req.body || {};
    const offlineId = nullableStr(body.offline_id);

    // Idempotent offline sync
    if (offlineId) {
      const existing = db.prepare('SELECT id FROM orders WHERE offline_id = ?').get(offlineId);
      if (existing) {
        const details = getOrderWithDetails(existing.id);
        return res.json({ ...details, deduplicated: true });
      }
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      return res.status(400).json({ error: 'EMPTY_CART', message: 'В заказе нет товаров' });
    }

    const badLine = rawItems.find(
      (it) => toInt(it?.qty, 1) > MAX_LINE_QTY || toNum(it?.unit_price, 0) > MAX_PRICE
    );
    if (badLine) {
      return res.status(400).json({
        error: 'VALIDATION',
        message: `В строке накладной не больше ${fmtLimit(MAX_LINE_QTY)} шт и цена не больше ${fmtLimit(MAX_PRICE)} ₸`
      });
    }

    const clientId = body.client_id ? Number(body.client_id) : null;
    const client = clientId ? db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId) : null;
    const clientName = cleanStr(body.client_name, client?.name || 'Разовый покупатель');
    const priceTier = client?.price_tier || (body.price_tier === 'bulk' ? 'bulk' : 'wholesale');
    const sellerName = cleanStr(body.seller_name, 'Продавец');
    const comment = cleanStr(body.comment, '');
    const payment = body.payment && typeof body.payment === 'object' ? body.payment : null;
    if (payment && payment.payment_status !== 'paid' && !client) {
      return res.status(400).json({
        error: 'DEBT_NEEDS_CLIENT',
        message: 'В долг можно оформить только на клиента из базы'
      });
    }

    const details = runInTransaction(() => {
      const nextNumRow = db.prepare("SELECT value FROM settings WHERE key = 'next_order_num'").get();
      const seqNum = Math.max(1001, toInt(nextNumRow?.value, 1004));
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('next_order_num', ?)").run(
        String(seqNum + 1)
      );

      const orderNumber = `TM-${seqNum}`;
      const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
      const qrToken = `TARMAQ:${orderNumber}:${suffix}`;
      const createdAt = cleanStr(body.created_at) || new Date().toISOString();

      const customPriceRows = clientId
        ? db.prepare('SELECT product_id, custom_price FROM client_prices WHERE client_id = ?').all(clientId)
        : [];
      const customMap = new Map(customPriceRows.map((r) => [r.product_id, r.custom_price]));

      const preparedItems = [];
      let totalAmount = 0;

      for (const item of rawItems) {
        const qty = Math.max(1, toInt(item.qty, 1));
        const productId = item.product_id ? Number(item.product_id) : null;
        const product = productId
          ? db.prepare('SELECT * FROM products WHERE id = ?').get(productId)
          : null;

        let unitPrice = toNum(item.unit_price, -1);
        if (product) {
          if (unitPrice < 0) {
            if (customMap.has(product.id)) {
              unitPrice = customMap.get(product.id);
            } else if (priceTier === 'bulk') {
              unitPrice = product.bulk_price;
            } else {
              unitPrice = product.wholesale_price;
            }
          }
        } else if (unitPrice < 0) {
          unitPrice = 0;
        }

        const lineTotal = Math.round(unitPrice * qty * 100) / 100;
        totalAmount += lineTotal;

        preparedItems.push({
          product_id: product ? product.id : null,
          product_name: product ? productLabel(product) : cleanStr(item.product_name, 'Товар'),
          sku: cleanStr(item.sku, product?.sku || ''),
          barcode: cleanStr(item.barcode, product?.barcode || ''),
          shelf: cleanStr(item.shelf, product?.shelf || ''),
          unit: cleanStr(item.unit, product?.unit || 'шт'),
          pack_size: Math.max(1, toInt(item.pack_size ?? product?.pack_size, 1)),
          qty,
          unit_price: unitPrice,
          line_total: lineTotal
        });
      }

      totalAmount = Math.round(totalAmount * 100) / 100;
      if (totalAmount > MAX_ORDER_TOTAL) {
        throw new HttpError(400, 'VALIDATION', `Сумма накладной не больше ${fmtLimit(MAX_ORDER_TOTAL)} ₸`);
      }

      const info = db
        .prepare(`
          INSERT INTO orders (
            order_number, qr_token, offline_id, client_id, client_name, price_tier,
            seller_name, status, payment_status, payment_method,
            total_amount, paid_amount, debt_amount, comment, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'new', 'unpaid', '', ?, 0, 0, ?, ?)
        `)
        .run(
          orderNumber,
          qrToken,
          offlineId,
          client ? client.id : null,
          clientName,
          priceTier,
          sellerName,
          totalAmount,
          comment,
          createdAt
        );

      const orderId = Number(info.lastInsertRowid);
      const insertItem = db.prepare(`
        INSERT INTO order_items (
          order_id, product_id, product_name, sku, barcode, shelf, unit, pack_size, qty, picked_qty, unit_price, line_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `);

      for (const it of preparedItems) {
        insertItem.run(
          orderId,
          it.product_id,
          it.product_name,
          it.sku,
          it.barcode,
          it.shelf,
          it.unit,
          it.pack_size,
          it.qty,
          it.unit_price,
          it.line_total
        );
      }

      if (payment) {
        const paid = applyPayment(orderId, payment);
        if (paid.errorStatus) throw new HttpError(paid.errorStatus, paid.error, paid.message);
        return paid;
      }
      return getOrderWithDetails(orderId);
    });

    broadcast('order_created', {
      orderId: details.order.id,
      orderNumber: details.order.order_number,
      offlineId: details.order.offline_id,
      clientName: details.order.client_name,
      totalAmount: details.order.total_amount,
      paymentStatus: details.order.payment_status
    });
    if (payment) broadcast('client_updated', { clientId: details.order.client_id });
    res.status(201).json(details);
  });

  // Shared payment logic. Must be called inside a transaction.
  function applyPayment(orderId, body) {
    const paymentStatus = ['paid', 'debt', 'partial'].includes(body.payment_status)
      ? body.payment_status
      : 'paid';
    const paymentMethod = cleanStr(body.payment_method, paymentStatus === 'debt' ? 'debt' : 'cash');

    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) return { errorStatus: 404, error: 'NOT_FOUND', message: 'Заказ не найден' };
    if (order.status === 'cancelled') {
      return { errorStatus: 400, error: 'CANCELLED', message: 'Отменённый заказ нельзя оплатить' };
    }
    if (paymentStatus !== 'paid' && !order.client_id) {
      return {
        errorStatus: 400,
        error: 'DEBT_NEEDS_CLIENT',
        message: 'В долг можно оформить только на клиента из базы'
      };
    }

    let paidAmount = 0;
    let debtAmount = 0;

    if (paymentStatus === 'paid') {
      paidAmount = order.total_amount;
    } else if (paymentStatus === 'debt') {
      debtAmount = order.total_amount;
    } else {
      const rawPaid = Math.max(0, Math.min(order.total_amount, toNum(body.paid_amount, 0)));
      paidAmount = Math.round(rawPaid * 100) / 100;
      debtAmount = Math.round((order.total_amount - paidAmount) * 100) / 100;
    }

    const finalPaymentStatus = debtAmount <= 0 ? 'paid' : paidAmount <= 0 ? 'debt' : 'partial';
    const debtDelta = Math.round((debtAmount - order.debt_amount) * 100) / 100;

    // После выдачи долг по накладной гасится только через «Погасить» у клиента,
    // иначе одни и те же деньги можно списать дважды
    if (order.status === 'issued' && debtDelta !== 0) {
      return {
        errorStatus: 409,
        error: 'ISSUED_DEBT_LOCKED',
        message: 'Товар уже выдан. Долг погашайте в разделе «Клиенты и долги»'
      };
    }

    if (debtDelta !== 0 && order.client_id) {
      const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(order.client_id);
      if (client) {
        const nextDebt = Math.max(0, Math.round((client.debt + debtDelta) * 100) / 100);
        db.prepare('UPDATE clients SET debt = ? WHERE id = ?').run(nextDebt, client.id);
        db.prepare(`
          INSERT INTO debt_transactions (client_id, order_id, type, amount, payment_method, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          client.id,
          order.id,
          debtDelta > 0 ? 'order_debt' : 'adjustment',
          Math.abs(debtDelta),
          paymentMethod,
          debtDelta > 0
            ? `Заказ ${order.order_number}: оформлено в долг`
            : `Корректировка долга по заказу ${order.order_number}`,
          new Date().toISOString()
        );
      }
    }

    const nextStatus = order.status === 'new' ? 'ready' : order.status;
    db.prepare(`
      UPDATE orders
      SET status = ?, payment_status = ?, payment_method = ?, paid_amount = ?, debt_amount = ?, processed_at = COALESCE(processed_at, ?)
      WHERE id = ?
    `).run(
      nextStatus,
      finalPaymentStatus,
      paymentMethod,
      paidAmount,
      debtAmount,
      new Date().toISOString(),
      orderId
    );

    return getOrderWithDetails(orderId);
  }

  router.post('/orders/:id/payment', (req, res) => {
    const orderId = Number(req.params.id);
    const result = runInTransaction(() => applyPayment(orderId, req.body || {}));

    if (result.errorStatus) {
      return res.status(result.errorStatus).json({ error: result.error, message: result.message });
    }

    broadcast('order_updated', { orderId, status: result.order.status });
    broadcast('client_updated', { clientId: result.order.client_id });
    res.json(result);
  });

  // Manual pick: lowering (undo) is always allowed; raising only for items without a barcode.
  router.post('/orders/:id/pick', (req, res) => {
    const orderId = Number(req.params.id);
    const body = req.body || {};

    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Заказ не найден' });
    }
    if (order.status === 'issued' || order.status === 'cancelled') {
      return res.status(400).json({ error: 'LOCKED', message: 'Заказ уже закрыт' });
    }

    const itemId = Number(body.item_id);
    const item = db.prepare('SELECT * FROM order_items WHERE id = ? AND order_id = ?').get(itemId, orderId);
    if (!item) {
      return res.status(404).json({ error: 'ITEM_NOT_FOUND', message: 'Позиция не найдена' });
    }
    const nextPicked = Math.max(0, Math.min(item.qty, toInt(body.picked_qty, 0)));
    if (nextPicked > item.picked_qty && item.barcode) {
      return res.status(400).json({
        error: 'SCAN_REQUIRED',
        message: 'У товара есть штрихкод, отсканируйте его'
      });
    }
    db.prepare('UPDATE order_items SET picked_qty = ? WHERE id = ?').run(nextPicked, itemId);

    const details = getOrderWithDetails(orderId);
    broadcast('order_updated', { orderId });
    res.json(details);
  });

  // Per-unit scan check at the warehouse. A box barcode counts as pack_size units.
  router.post('/orders/:id/scan', (req, res) => {
    const orderId = Number(req.params.id);
    const code = normalizeScan(req.body?.code);
    if (!code) {
      return res.status(400).json({ error: 'MISSING_CODE', message: 'Пустой код' });
    }

    const result = runInTransaction(() => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) return { errorStatus: 404, error: 'NOT_FOUND', message: 'Заказ не найден' };
      if (order.status === 'issued') {
        return { errorStatus: 409, error: 'ALREADY_ISSUED', message: `Заказ ${order.order_number} уже выдан` };
      }
      if (order.status === 'cancelled') {
        return { errorStatus: 400, error: 'CANCELLED', message: 'Заказ отменён' };
      }

      const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(orderId);
      let units = 1;
      let matches = items.filter((it) => it.barcode && it.barcode === code);
      if (matches.length === 0) {
        // Код коробки, доп. штрихкод или общий код оригинала и копии — берём тот товар, что есть в накладной
        const found = lookupCode(code);
        if (found.length > 0) {
          const inOrder = found.filter((m) => items.some((it) => it.product_id === m.product.id));
          if (inOrder.length === 0) {
            return {
              errorStatus: 422,
              error: 'NOT_IN_ORDER',
              message: `«${productLabel(found[0].product)}» нет в этой накладной`
            };
          }
          const ids = new Set(inOrder.map((m) => m.product.id));
          matches = items.filter((it) => ids.has(it.product_id));
          const firstOpen = matches.find((it) => it.picked_qty < it.qty) || matches[0];
          units = inOrder.find((m) => m.product.id === firstOpen.product_id)?.qty || 1;
        }
      }
      if (matches.length === 0) {
        return { errorStatus: 422, error: 'UNKNOWN_CODE', message: `Код ${code} не найден в накладной` };
      }

      const target = matches.find((it) => it.picked_qty < it.qty);
      if (!target) {
        const it = matches[0];
        return {
          errorStatus: 422,
          error: 'OVER_PICK',
          message: `Лишний товар: «${it.product_name}» уже собран ${it.qty} из ${it.qty}`
        };
      }
      if (target.picked_qty + units > target.qty) {
        return {
          errorStatus: 422,
          error: 'OVER_PICK',
          message: `В коробке ${units} шт, а осталось ${target.qty - target.picked_qty}. Сканируйте поштучно`
        };
      }

      db.prepare('UPDATE order_items SET picked_qty = picked_qty + ? WHERE id = ?').run(units, target.id);
      const details = getOrderWithDetails(orderId);
      return { ...details, scanned_item_id: target.id, scanned_units: units };
    });

    if (result.errorStatus) {
      return res.status(result.errorStatus).json({ error: result.error, message: result.message });
    }
    broadcast('order_updated', { orderId });
    res.json(result);
  });

  router.post('/orders/:id/issue', (req, res) => {
    const orderId = Number(req.params.id);
    const issuedBy = cleanStr(req.body?.issued_by, 'Кладовщик');

    const result = runInTransaction(() => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) {
        return { errorStatus: 404, error: 'NOT_FOUND', message: 'Заказ не найден' };
      }
      if (order.status === 'issued') {
        return {
          errorStatus: 409,
          error: 'ALREADY_ISSUED',
          message: `Заказ ${order.order_number} уже был выдан! Повторная выдача запрещена.`,
          order
        };
      }
      if (order.status === 'cancelled') {
        return {
          errorStatus: 400,
          error: 'CANCELLED',
          message: `Заказ ${order.order_number} отменён и не может быть выдан`
        };
      }
      if (order.payment_status === 'unpaid') {
        return {
          errorStatus: 400,
          error: 'NOT_PAID',
          message: `Заказ ${order.order_number} не оплачен. Отправьте клиента к продавцу`
        };
      }

      const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
      const missing = items.filter((it) => it.picked_qty < it.qty);
      if (missing.length > 0) {
        const left = missing.reduce((sum, it) => sum + (it.qty - it.picked_qty), 0);
        return {
          errorStatus: 400,
          error: 'NOT_PICKED',
          message: `Не всё проверено: осталось ${left} шт`
        };
      }
      const deductStmt = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
      for (const item of items) {
        if (item.product_id) {
          deductStmt.run(item.qty, item.product_id);
          recordStockMove({
            productId: item.product_id,
            type: 'issue',
            qty: -item.qty,
            refType: 'order',
            refId: order.id,
            refNumber: order.order_number,
            note: order.client_name,
            userName: issuedBy
          });
        }
      }

      const issuedAt = new Date().toISOString();
      db.prepare(`
        UPDATE orders
        SET status = 'issued', issued_at = ?, issued_by = ?, processed_at = COALESCE(processed_at, ?)
        WHERE id = ?
      `).run(issuedAt, issuedBy, issuedAt, orderId);

      return getOrderWithDetails(orderId);
    });

    if (result.errorStatus) {
      return res.status(result.errorStatus).json({
        error: result.error,
        message: result.message,
        order: result.order || null
      });
    }

    broadcast('order_issued', {
      orderId,
      orderNumber: result.order.order_number,
      issuedBy
    });
    broadcast('products_updated', { reason: 'order_issued', orderId });
    res.json(result);
  });

  router.post('/orders/:id/cancel', (req, res) => {
    const orderId = Number(req.params.id);

    const result = runInTransaction(() => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) return { errorStatus: 404, error: 'NOT_FOUND', message: 'Заказ не найден' };
      if (order.status === 'issued') {
        return {
          errorStatus: 400,
          error: 'ALREADY_ISSUED',
          message: 'Выданный заказ нельзя отменить'
        };
      }

      if (order.debt_amount > 0 && order.client_id) {
        const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(order.client_id);
        if (client) {
          const nextDebt = Math.max(0, Math.round((client.debt - order.debt_amount) * 100) / 100);
          db.prepare('UPDATE clients SET debt = ? WHERE id = ?').run(nextDebt, client.id);
          db.prepare(`
            INSERT INTO debt_transactions (client_id, order_id, type, amount, payment_method, note, created_at)
            VALUES (?, ?, 'adjustment', ?, '', ?, ?)
          `).run(
            client.id,
            order.id,
            order.debt_amount,
            `Списание долга при отмене заказа ${order.order_number}`,
            new Date().toISOString()
          );
        }
      }

      db.prepare("UPDATE orders SET status = 'cancelled', debt_amount = 0 WHERE id = ?").run(orderId);
      return getOrderWithDetails(orderId);
    });

    if (result.errorStatus) {
      return res.status(result.errorStatus).json({ error: result.error, message: result.message });
    }

    broadcast('order_updated', { orderId, status: 'cancelled' });
    broadcast('client_updated', { clientId: result.order.client_id });
    res.json(result);
  });

  // ---------------- ПРИЛОЖЕНИЕ ДЛЯ ТСД: ПОИСК ПРОГРАММЫ В СЕТИ ----------------
  // Приложение опрашивает адреса Wi‑Fi сети и по этому ответу узнаёт компьютер с Tarmaq.
  // Без входа: отдаём только название компании (оно и так на экране входа) и версию приложения.
  router.get('/public/hello', (req, res) => {
    const app = apkInfo();
    res.json({
      app: 'tarmaq',
      company: getAllSettings().company_name || '',
      apk: app ? { versionCode: app.versionCode, versionName: app.versionName } : null
    });
  });

  // ---------------- PUBLIC DIGITAL PASS ----------------
  router.get('/public/pass/:token', (req, res) => {
    const token = cleanStr(req.params.token);
    const order = db
      .prepare('SELECT * FROM orders WHERE UPPER(qr_token) = ? OR UPPER(order_number) = ? LIMIT 1')
      .get(token.toUpperCase(), token.toUpperCase());

    if (!order) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Накладная не найдена' });
    }

    const items = db
      .prepare('SELECT id, product_name, sku, shelf, unit, pack_size, qty, picked_qty, unit_price, line_total FROM order_items WHERE order_id = ? ORDER BY shelf ASC, id ASC')
      .all(order.id);
    const settings = getAllSettings();

    res.json({
      company: {
        name: settings.company_name,
        bin: settings.bin,
        city: settings.city,
        address: settings.address,
        phone: settings.phone,
        invoice_note: settings.invoice_note
      },
      order: {
        id: order.id,
        order_number: order.order_number,
        qr_token: order.qr_token,
        status: order.status,
        payment_status: order.payment_status,
        payment_method: order.payment_method,
        client_name: order.client_name,
        seller_name: order.seller_name,
        total_amount: order.total_amount,
        paid_amount: order.paid_amount,
        debt_amount: order.debt_amount,
        created_at: order.created_at,
        issued_at: order.issued_at,
        issued_by: order.issued_by
      },
      items
    });
  });

  // ---------------- REPORTS ----------------
  // Один разбор периода для сводки и полного отчёта: иначе KPI и таблицы считались бы за разное время
  function reportRange(query) {
    const period = cleanStr(query.period, 'month');
    const fromQ = cleanStr(query.from);
    const toQ = cleanStr(query.to);
    const now = Date.now();
    let cutoffIso = null;
    let untilIso = null;
    if (fromQ && /^\d{4}-\d{2}-\d{2}$/.test(fromQ)) {
      cutoffIso = new Date(`${fromQ}T00:00:00`).toISOString();
    } else if (period === 'day') {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      cutoffIso = d.toISOString();
    } else if (period === 'week') {
      cutoffIso = new Date(now - 7 * 24 * 3600 * 1000).toISOString();
    } else if (period === 'month') {
      cutoffIso = new Date(now - 30 * 24 * 3600 * 1000).toISOString();
    }
    if (toQ && /^\d{4}-\d{2}-\d{2}$/.test(toQ)) {
      untilIso = new Date(`${toQ}T23:59:59.999`).toISOString();
    }
    const inRange = (iso) => {
      if (!iso) return false;
      if (cutoffIso && iso < cutoffIso) return false;
      if (untilIso && iso > untilIso) return false;
      return true;
    };
    // Для SQL: границы без NULL, чтобы условие было одним выражением
    const sqlFrom = cutoffIso || '0000';
    const sqlTo = untilIso || '9999';
    return { period, cutoffIso, untilIso, inRange, sqlFrom, sqlTo };
  }

  router.get('/reports/summary', (req, res) => {
    const { period, inRange } = reportRange(req.query);

    const allOrders = db.prepare("SELECT * FROM orders WHERE status != 'cancelled'").all();
    const filteredOrders = allOrders.filter((o) => inRange(o.created_at));

    let totalRevenue = 0;
    let totalPaid = 0;
    let totalOrderDebt = 0;
    const statusCounts = { new: 0, ready: 0, issued: 0 };
    const paymentBreakdown = { cash: 0, kaspi: 0, card: 0, debt: 0, mixed: 0, unpaid: 0 };

    for (const o of filteredOrders) {
      totalRevenue += o.total_amount;
      totalPaid += o.paid_amount;
      totalOrderDebt += o.debt_amount;
      if (statusCounts[o.status] !== undefined) {
        statusCounts[o.status] += 1;
      }
      if (o.payment_status === 'unpaid') {
        paymentBreakdown.unpaid += o.total_amount;
      } else {
        // Оплаченная часть — в свой способ, неоплаченная — в «долг».
        // Частичная оплата делится на обе строки, поэтому сумма строк = оборот.
        if (o.paid_amount > 0) {
          const method = paymentBreakdown[o.payment_method] !== undefined && o.payment_method !== 'debt'
            ? o.payment_method
            : 'cash';
          paymentBreakdown[method] += o.paid_amount;
        }
        if (o.debt_amount > 0) paymentBreakdown.debt += o.debt_amount;
      }
    }

    const totalReceivables = db
      .prepare('SELECT COALESCE(SUM(debt), 0) AS total FROM clients')
      .get().total;
    const totalSupplierDebt = db
      .prepare('SELECT COALESCE(SUM(debt), 0) AS total FROM suppliers')
      .get().total;

    const orderIds = filteredOrders.map((o) => o.id);
    let topProducts = [];
    let grossProfit = 0;
    let profitSalesCovered = 0;
    if (orderIds.length > 0) {
      const placeholders = orderIds.map(() => '?').join(',');
      topProducts = db
        .prepare(`
          SELECT product_id, product_name,
            SUM(qty) AS total_qty,
            SUM(line_total) AS total_sales
          FROM order_items
          WHERE order_id IN (${placeholders})
          GROUP BY product_name
          ORDER BY total_sales DESC
          LIMIT 8
        `)
        .all(...orderIds);
      const profitRow = db
        .prepare(`
          SELECT
            COALESCE(SUM(CASE WHEN p.purchase_price > 0 THEN (oi.unit_price - p.purchase_price) * oi.qty ELSE 0 END), 0) AS profit,
            COALESCE(SUM(CASE WHEN p.purchase_price > 0 THEN oi.line_total ELSE 0 END), 0) AS covered
          FROM order_items oi
          LEFT JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id IN (${placeholders})
        `)
        .get(...orderIds);
      grossProfit = Math.round(profitRow?.profit || 0);
      profitSalesCovered = Math.round(profitRow?.covered || 0);
    }

    const lowStockProducts = db
      .prepare('SELECT * FROM products WHERE stock <= min_stock ORDER BY stock ASC, name ASC')
      .all();

    res.json({
      period,
      ordersCount: filteredOrders.length,
      totalRevenue: Math.round(totalRevenue),
      totalPaid: Math.round(totalPaid),
      totalOrderDebt: Math.round(totalOrderDebt),
      totalReceivables: Math.round(totalReceivables),
      totalSupplierDebt: Math.round(totalSupplierDebt),
      grossProfit,
      profitSalesCovered,
      statusCounts,
      paymentBreakdown,
      topProducts,
      lowStockProducts
    });
  });

  // Полный детальный отчёт для экрана аналитики и многостраничной выгрузки в Excel
  router.get('/reports/full', (req, res) => {
    const { period, inRange, sqlFrom, sqlTo } = reportRange(req.query);

    const allOrders = db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
    const periodOrders = allOrders.filter((o) => inRange(o.created_at));
    const activeOrders = periodOrders.filter((o) => o.status !== 'cancelled');
    const activeOrderIds = activeOrders.map((o) => o.id);

    let productSales = [];
    if (activeOrderIds.length > 0) {
      const ph = activeOrderIds.map(() => '?').join(',');
      productSales = db
        .prepare(`
          SELECT
            oi.product_id,
            oi.product_name,
            COALESCE(p.sku, oi.sku, '') AS sku,
            COALESCE(p.category, '') AS category,
            COALESCE(oi.unit, 'шт') AS unit,
            SUM(oi.qty) AS qty,
            ROUND(SUM(oi.line_total), 2) AS revenue,
            ROUND(SUM(COALESCE(p.purchase_price, 0) * oi.qty), 2) AS cost,
            ROUND(SUM(CASE WHEN COALESCE(p.purchase_price, 0) > 0 THEN (oi.unit_price - p.purchase_price) * oi.qty ELSE 0 END), 2) AS profit,
            MAX(COALESCE(p.purchase_price, 0)) AS unit_cost
          FROM order_items oi
          LEFT JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id IN (${ph})
          GROUP BY COALESCE(CAST(oi.product_id AS TEXT), oi.product_name)
          ORDER BY revenue DESC
        `)
        .all(...activeOrderIds);
    }

    const allReceipts = db
      .prepare(`
        SELECT r.*,
          (SELECT COUNT(*) FROM receipt_items ri WHERE ri.receipt_id = r.id) AS items_count,
          (SELECT COALESCE(SUM(ri.qty), 0) FROM receipt_items ri WHERE ri.receipt_id = r.id) AS total_qty
        FROM receipts r
        WHERE r.status = 'posted'
        ORDER BY r.posted_at DESC, r.id DESC
      `)
      .all()
      .filter((r) => inRange(r.posted_at || r.created_at));

    // Журнал целиком за период: дата фильтруется в SQL, иначе старые операции терялись бы за лимитом
    const MOVES_CAP = 50000;
    const range = { $from: sqlFrom, $to: sqlTo };
    const allMoves = db
      .prepare(`
        SELECT sm.*, COALESCE(p.name, 'Удалённый товар') AS product_name, COALESCE(p.variant, '') AS variant,
          COALESCE(p.sku, '') AS sku, COALESCE(p.unit, 'шт') AS unit
        FROM stock_moves sm
        LEFT JOIN products p ON p.id = sm.product_id
        WHERE sm.created_at >= $from AND sm.created_at <= $to
        ORDER BY sm.id DESC
        LIMIT ${MOVES_CAP + 1}
      `)
      .all(range);
    const movesTruncated = allMoves.length > MOVES_CAP;
    if (movesTruncated) allMoves.length = MOVES_CAP;

    // Оборотная ведомость: было на начало → пришло → ушло → осталось на конец.
    // Остаток на конец = текущий остаток минус всё, что двигалось после периода; на начало = конец минус движение за период.
    const turnover = db
      .prepare(`
        SELECT p.id AS product_id, p.name, p.variant, p.sku, p.category, p.unit, p.shelf, p.stock,
          COALESCE(p.purchase_price, 0) AS purchase_price, COALESCE(p.wholesale_price, 0) AS wholesale_price,
          COALESCE(SUM(CASE WHEN sm.created_at > $to THEN sm.qty END), 0) AS after_qty,
          COALESCE(SUM(CASE WHEN sm.created_at >= $from AND sm.created_at <= $to THEN sm.qty END), 0) AS net_qty,
          COALESCE(SUM(CASE WHEN sm.created_at >= $from AND sm.created_at <= $to
            AND (sm.type = 'receipt' OR sm.ref_type = 'receipt_unpost') THEN sm.qty END), 0) AS received,
          COALESCE(SUM(CASE WHEN sm.created_at >= $from AND sm.created_at <= $to AND sm.type = 'initial' THEN sm.qty END), 0) AS initial_qty,
          COALESCE(SUM(CASE WHEN sm.created_at >= $from AND sm.created_at <= $to AND sm.type = 'issue' THEN -sm.qty END), 0) AS issued,
          COALESCE(SUM(CASE WHEN sm.created_at >= $from AND sm.created_at <= $to AND sm.type = 'writeoff' THEN -sm.qty END), 0) AS written_off,
          COALESCE(SUM(CASE WHEN sm.created_at >= $from AND sm.created_at <= $to AND sm.type = 'adjust'
            AND sm.ref_type != 'receipt_unpost' THEN sm.qty END), 0) AS adjusted,
          COUNT(CASE WHEN sm.created_at >= $from AND sm.created_at <= $to THEN 1 END) AS moves_count
        FROM products p
        LEFT JOIN stock_moves sm ON sm.product_id = p.id
        GROUP BY p.id
        ORDER BY p.category ASC, p.name ASC
      `)
      .all(range)
      .map((r) => {
        const closing = r.stock - r.after_qty;
        const opening = closing - r.net_qty;
        return {
          product_id: r.product_id,
          name: r.name,
          variant: r.variant || '',
          sku: r.sku || '',
          category: r.category || '',
          unit: r.unit || 'шт',
          shelf: r.shelf || '',
          purchase_price: r.purchase_price,
          wholesale_price: r.wholesale_price,
          opening,
          received: r.received,
          initial: r.initial_qty,
          issued: r.issued,
          written_off: r.written_off,
          adjusted: r.adjusted,
          closing,
          closing_cost: Math.round(Math.max(0, closing) * r.purchase_price),
          moves_count: r.moves_count
        };
      })
      .filter((r) => r.moves_count > 0 || r.opening !== 0 || r.closing !== 0);

    // Кому продали: покупатели за период
    const clientRows = db
      .prepare(`
        SELECT o.client_id, o.client_name AS name,
          COUNT(*) AS orders_count,
          ROUND(SUM(o.total_amount), 2) AS revenue,
          ROUND(SUM(o.paid_amount), 2) AS paid,
          ROUND(SUM(o.debt_amount), 2) AS debt_added,
          MAX(o.created_at) AS last_at,
          (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN orders o2 ON o2.id = oi.order_id
            WHERE o2.status != 'cancelled' AND o2.created_at >= $from AND o2.created_at <= $to
              AND COALESCE(CAST(o2.client_id AS TEXT), 'n:' || o2.client_name) = COALESCE(CAST(o.client_id AS TEXT), 'n:' || o.client_name)
          ) AS units
        FROM orders o
        WHERE o.status != 'cancelled' AND o.created_at >= $from AND o.created_at <= $to
        GROUP BY COALESCE(CAST(o.client_id AS TEXT), 'n:' || o.client_name)
      `)
      .all(range);
    const repaidByClient = new Map(
      db
        .prepare(`
          SELECT client_id, ROUND(SUM(amount), 2) AS repaid
          FROM debt_transactions
          WHERE type = 'repayment' AND created_at >= $from AND created_at <= $to
          GROUP BY client_id
        `)
        .all(range)
        .map((r) => [r.client_id, r.repaid])
    );
    const clientsById = new Map(db.prepare('SELECT id, name, phone, city, debt FROM clients').all().map((c) => [c.id, c]));
    const clientSales = clientRows.map((r) => {
      const c = r.client_id ? clientsById.get(r.client_id) : null;
      return {
        client_id: r.client_id,
        name: c?.name || r.name || 'Без клиента',
        phone: c?.phone || '',
        city: c?.city || '',
        orders_count: r.orders_count,
        units: r.units,
        revenue: r.revenue,
        paid: r.paid,
        debt_added: r.debt_added,
        repaid: (r.client_id && repaidByClient.get(r.client_id)) || 0,
        debt_now: c ? Math.round(c.debt) : 0,
        last_at: r.last_at
      };
    });
    // Клиенты, которые за период только гасили долг
    for (const [clientId, repaid] of repaidByClient) {
      if (clientSales.some((s) => s.client_id === clientId)) continue;
      const c = clientsById.get(clientId);
      clientSales.push({
        client_id: clientId,
        name: c?.name || 'Удалённый клиент',
        phone: c?.phone || '',
        city: c?.city || '',
        orders_count: 0,
        units: 0,
        revenue: 0,
        paid: 0,
        debt_added: 0,
        repaid,
        debt_now: c ? Math.round(c.debt) : 0,
        last_at: null
      });
    }
    clientSales.sort((a, b) => b.revenue - a.revenue || b.repaid - a.repaid);

    // От кого пришло: поставщики за период
    const supplierRows = new Map();
    for (const r of allReceipts) {
      const key = r.supplier_id ? `s:${r.supplier_id}` : `n:${r.supplier_name || ''}`;
      const row = supplierRows.get(key) || {
        supplier_id: r.supplier_id,
        name: r.supplier_name || 'Ввод остатков',
        receipts_count: 0,
        units: 0,
        cost: 0,
        paid_on_receipt: 0,
        paid: 0,
        last_at: null
      };
      row.receipts_count += 1;
      row.units += r.total_qty || 0;
      row.cost += r.total_cost || 0;
      row.paid_on_receipt += r.paid_amount || 0;
      const at = r.posted_at || r.created_at;
      if (!row.last_at || at > row.last_at) row.last_at = at;
      supplierRows.set(key, row);
    }
    // «Сторно долга при отмене приёмки» записано как payment без способа оплаты: это не деньги, пропускаем
    const supplierPayments = db
      .prepare(`
        SELECT st.*, COALESCE(s.name, 'Удалённый поставщик') AS supplier_name
        FROM supplier_transactions st
        LEFT JOIN suppliers s ON s.id = st.supplier_id
        WHERE st.type = 'payment' AND st.payment_method != '' AND st.created_at >= $from AND st.created_at <= $to
        ORDER BY st.created_at DESC
      `)
      .all(range);
    const suppliersById = new Map(db.prepare('SELECT id, name, phone, city, debt FROM suppliers').all().map((s) => [s.id, s]));
    for (const p of supplierPayments) {
      const key = `s:${p.supplier_id}`;
      const row = supplierRows.get(key) || {
        supplier_id: p.supplier_id,
        name: p.supplier_name,
        receipts_count: 0,
        units: 0,
        cost: 0,
        paid_on_receipt: 0,
        paid: 0,
        last_at: null
      };
      row.paid += p.amount;
      supplierRows.set(key, row);
    }
    const supplierSupplies = [...supplierRows.values()]
      .map((r) => {
        const s = r.supplier_id ? suppliersById.get(r.supplier_id) : null;
        return {
          ...r,
          name: s?.name || r.name,
          phone: s?.phone || '',
          city: s?.city || '',
          cost: Math.round(r.cost),
          paid: Math.round(r.paid),
          debt_now: s ? Math.round(s.debt) : 0
        };
      })
      .sort((a, b) => b.cost - a.cost || b.paid - a.paid);

    // Деньги: откуда пришли и куда ушли
    const normMethod = (m) => (['cash', 'kaspi', 'card'].includes(m) ? m : m === 'mixed' ? 'mixed' : 'cash');
    const moneyLog = [];
    for (const o of activeOrders) {
      if (o.paid_amount > 0) {
        moneyLog.push({
          at: o.created_at,
          direction: 'in',
          kind: 'sale',
          method: normMethod(o.payment_method),
          amount: o.paid_amount,
          counterparty: o.client_name,
          doc: o.order_number
        });
      }
    }
    const repayments = db
      .prepare(`
        SELECT dt.*, COALESCE(c.name, 'Удалённый клиент') AS client_name
        FROM debt_transactions dt
        LEFT JOIN clients c ON c.id = dt.client_id
        WHERE dt.type = 'repayment' AND dt.created_at >= $from AND dt.created_at <= $to
      `)
      .all(range);
    for (const r of repayments) {
      moneyLog.push({
        at: r.created_at,
        direction: 'in',
        kind: 'repayment',
        method: normMethod(r.payment_method),
        amount: r.amount,
        counterparty: r.client_name,
        doc: r.note || 'Погашение долга'
      });
    }
    for (const p of supplierPayments) {
      moneyLog.push({
        at: p.created_at,
        direction: 'out',
        kind: 'supplier',
        method: normMethod(p.payment_method),
        amount: p.amount,
        counterparty: p.supplier_name,
        doc: p.note || 'Оплата поставщику'
      });
    }
    moneyLog.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const money = { salesIn: 0, repaymentsIn: 0, supplierOut: 0, byMethod: { cash: 0, kaspi: 0, card: 0, mixed: 0 } };
    for (const m of moneyLog) {
      if (m.kind === 'sale') money.salesIn += m.amount;
      else if (m.kind === 'repayment') money.repaymentsIn += m.amount;
      else money.supplierOut += m.amount;
      money.byMethod[m.method] = (money.byMethod[m.method] || 0) + (m.direction === 'in' ? m.amount : -m.amount);
    }
    money.salesIn = Math.round(money.salesIn);
    money.repaymentsIn = Math.round(money.repaymentsIn);
    money.supplierOut = Math.round(money.supplierOut);
    for (const k of Object.keys(money.byMethod)) money.byMethod[k] = Math.round(money.byMethod[k]);

    const clientDebts = db
      .prepare(`
        SELECT c.id, c.name, c.phone, c.city, c.price_tier, c.debt,
          (SELECT COUNT(*) FROM orders o WHERE o.client_id = c.id AND o.status != 'cancelled') AS orders_count,
          (SELECT COALESCE(SUM(o.total_amount), 0) FROM orders o WHERE o.client_id = c.id AND o.status != 'cancelled') AS total_bought
        FROM clients c
        ORDER BY c.debt DESC, c.name ASC
      `)
      .all();

    const supplierDebts = db
      .prepare(`
        SELECT s.id, s.name, s.bin, s.phone, s.city, s.debt,
          (SELECT COUNT(*) FROM receipts r WHERE r.supplier_id = s.id AND r.status = 'posted') AS receipts_count,
          (SELECT COALESCE(SUM(r.total_cost), 0) FROM receipts r WHERE r.supplier_id = s.id AND r.status = 'posted') AS total_supplied
        FROM suppliers s
        ORDER BY s.debt DESC, s.name ASC
      `)
      .all();

    const allProds = db.prepare('SELECT * FROM products ORDER BY category ASC, name ASC').all();
    let totalUnits = 0;
    let costValue = 0;
    let wholesaleValue = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    for (const p of allProds) {
      const st = Math.max(0, p.stock || 0);
      totalUnits += st;
      costValue += st * (p.purchase_price || 0);
      wholesaleValue += st * (p.wholesale_price || 0);
      if (p.stock <= (p.min_stock ?? 10)) lowStockCount += 1;
      if (p.stock <= 0) outOfStockCount += 1;
    }

    res.json({
      period,
      productSales,
      orders: periodOrders,
      receipts: allReceipts,
      stockMoves: allMoves,
      movesTruncated,
      turnover,
      clientSales,
      supplierSupplies,
      money,
      moneyLog,
      clientDebts,
      supplierDebts,
      warehouseTotals: {
        productsCount: allProds.length,
        totalUnits,
        costValue: Math.round(costValue),
        wholesaleValue: Math.round(wholesaleValue),
        lowStockCount,
        outOfStockCount
      }
    });
  });

  // ---------------- SETTINGS ----------------
  router.get('/settings', (req, res) => {
    res.json({ settings: getAllSettings() });
  });

  router.put('/settings', (req, res) => {
    const body = req.body || {};
    const allowed = ['company_name', 'bin', 'city', 'address', 'phone', 'invoice_note', 'receipt_template', 'label_template', 'store_logo'];
    const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    for (const key of allowed) {
      if (body[key] !== undefined) {
        stmt.run(key, cleanStr(body[key]));
      }
    }
    const settings = getAllSettings();
    broadcast('settings_updated', { settings });
    res.json({ settings });
  });

  router.post('/settings/logo', (req, res) => {
    const raw = String(req.body?.data || '');
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(raw);
    if (!m) throw new HttpError(400, 'VALIDATION', 'Нужна картинка PNG, JPEG или WebP');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 2 * 1024 * 1024) throw new HttpError(400, 'VALIDATION', 'Логотип больше 2 МБ');
    const prev = getAllSettings().store_logo;
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const file = `store-logo-${Date.now().toString(36)}.${ext}`;
    fs.writeFileSync(path.join(photosDir, file), buf);
    removePhotoFile(prev);
    const logoUrl = `/photos/${file}`;
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('store_logo', ?)").run(logoUrl);
    const settings = getAllSettings();
    broadcast('settings_updated', { settings });
    res.json({ settings, store_logo: logoUrl });
  });

  router.delete('/settings/logo', (req, res) => {
    const prev = getAllSettings().store_logo;
    removePhotoFile(prev);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('store_logo', '')").run();
    const settings = getAllSettings();
    broadcast('settings_updated', { settings });
    res.json({ settings });
  });

  return router;
}

