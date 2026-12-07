import express from 'express';
import crypto from 'node:crypto';
import { db, getAllSettings, runInTransaction } from './db.js';
import { broadcast } from './sse.js';
import { generateKazakhEan13 } from './ean13.js';
import { getLanUrls } from './network.js';

export function createApiRouter(port) {
  const router = express.Router();

  const cleanStr = (val, fallback = '') =>
    val === undefined || val === null ? fallback : String(val).trim();

  const nullableStr = (val) => {
    const s = cleanStr(val, '');
    return s.length > 0 ? s : null;
  };

  const toNum = (val, fallback = 0) => {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };

  const toInt = (val, fallback = 0) => Math.trunc(toNum(val, fallback));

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

  function barcodeExists(code, excludeProductId = null) {
    if (!code) return false;
    const row = excludeProductId
      ? db
          .prepare('SELECT id FROM products WHERE (barcode = ? OR box_barcode = ?) AND id != ?')
          .get(code, code, excludeProductId)
      : db.prepare('SELECT id FROM products WHERE barcode = ? OR box_barcode = ?').get(code, code);
    return Boolean(row);
  }

  // ---------------- BOOTSTRAP ----------------
  router.get('/bootstrap', (req, res) => {
    const settings = getAllSettings();
    const products = db.prepare('SELECT * FROM products ORDER BY category ASC, name ASC').all();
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
      serverTime: new Date().toISOString()
    });
  });

  // ---------------- PRODUCTS ----------------
  router.get('/products', (req, res) => {
    const q = cleanStr(req.query.q).toLowerCase();
    const category = cleanStr(req.query.category);
    let rows = db.prepare('SELECT * FROM products ORDER BY category ASC, name ASC').all();
    if (category && category !== 'Все') {
      rows = rows.filter((p) => p.category === category);
    }
    if (q) {
      rows = rows.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.sku && p.sku.toLowerCase().includes(q)) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)) ||
          (p.box_barcode && p.box_barcode.toLowerCase().includes(q)) ||
          (p.shelf && p.shelf.toLowerCase().includes(q))
      );
    }
    res.json({ products: rows });
  });

  router.get('/products/lookup', (req, res) => {
    const code = cleanStr(req.query.code);
    if (!code) {
      return res.status(400).json({ error: 'MISSING_CODE', message: 'Не указан штрихкод' });
    }
    const byBox = db.prepare('SELECT * FROM products WHERE box_barcode = ?').get(code);
    if (byBox) {
      return res.json({
        product: byBox,
        matchType: 'box',
        suggestedQty: Math.max(1, byBox.pack_size || 1)
      });
    }
    const byUnit = db
      .prepare('SELECT * FROM products WHERE barcode = ? OR LOWER(sku) = LOWER(?)')
      .get(code, code);
    if (byUnit) {
      return res.json({
        product: byUnit,
        matchType: 'unit',
        suggestedQty: 1
      });
    }
    return res.status(404).json({
      error: 'NOT_FOUND',
      message: `Товар со штрихкодом «${code}» не найден`
    });
  });

  router.post('/products/generate-barcode', (req, res) => {
    const barcode = generateKazakhEan13((c) => barcodeExists(c));
    res.json({ barcode });
  });

  router.post('/products', (req, res) => {
    const body = req.body || {};
    const name = cleanStr(body.name);
    if (!name) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Введите название товара' });
    }
    const wholesale = toNum(body.wholesale_price, -1);
    if (wholesale < 0) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Укажите оптовую цену' });
    }
    const bulk = toNum(body.bulk_price, wholesale);
    const barcode = nullableStr(body.barcode) || generateKazakhEan13((c) => barcodeExists(c));
    const boxBarcode = nullableStr(body.box_barcode);
    const sku = nullableStr(body.sku) || `SKU-${Date.now().toString().slice(-6)}`;

    try {
      const info = db
        .prepare(`
          INSERT INTO products (name, sku, barcode, box_barcode, pack_size, unit, category, shelf, wholesale_price, bulk_price, stock, emoji)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          name,
          sku,
          barcode,
          boxBarcode,
          Math.max(1, toInt(body.pack_size, 1)),
          cleanStr(body.unit, 'шт') || 'шт',
          cleanStr(body.category, 'Общее') || 'Общее',
          cleanStr(body.shelf, ''),
          wholesale,
          bulk,
          toInt(body.stock, 0),
          cleanStr(body.emoji, '📦') || '📦'
        );
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(info.lastInsertRowid));
      broadcast('products_updated', { productId: product.id });
      res.status(201).json({ product });
    } catch (err) {
      res.status(400).json({ error: 'DUPLICATE_OR_INVALID', message: err.message });
    }
  });

  router.put('/products/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Товар не найден' });
    }
    const body = req.body || {};
    const name = cleanStr(body.name, existing.name);
    if (!name) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Название не может быть пустым' });
    }
    try {
      db.prepare(`
        UPDATE products
        SET name = ?, sku = ?, barcode = ?, box_barcode = ?, pack_size = ?, unit = ?, category = ?, shelf = ?, wholesale_price = ?, bulk_price = ?, stock = ?, emoji = ?
        WHERE id = ?
      `).run(
        name,
        nullableStr(body.sku ?? existing.sku),
        nullableStr(body.barcode ?? existing.barcode),
        nullableStr(body.box_barcode ?? existing.box_barcode),
        Math.max(1, toInt(body.pack_size ?? existing.pack_size, 1)),
        cleanStr(body.unit ?? existing.unit, 'шт') || 'шт',
        cleanStr(body.category ?? existing.category, 'Общее') || 'Общее',
        cleanStr(body.shelf ?? existing.shelf, ''),
        Math.max(0, toNum(body.wholesale_price ?? existing.wholesale_price, 0)),
        Math.max(0, toNum(body.bulk_price ?? existing.bulk_price, 0)),
        toInt(body.stock ?? existing.stock, 0),
        cleanStr(body.emoji ?? existing.emoji, '📦') || '📦',
        id
      );
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      broadcast('products_updated', { productId: id });
      res.json({ product });
    } catch (err) {
      res.status(400).json({ error: 'UPDATE_FAILED', message: err.message });
    }
  });

  router.delete('/products/:id', (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare('DELETE FROM products WHERE id = ?').run(id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Товар не найден' });
    }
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

    runInTransaction(() => {
      const findByBarcode = db.prepare('SELECT * FROM products WHERE barcode = ?');
      const findBySku = db.prepare('SELECT * FROM products WHERE sku = ?');
      const insertStmt = db.prepare(`
        INSERT INTO products (name, sku, barcode, box_barcode, pack_size, unit, category, shelf, wholesale_price, bulk_price, stock, emoji)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const updateStmt = db.prepare(`
        UPDATE products
        SET name = ?, box_barcode = ?, pack_size = ?, unit = ?, category = ?, shelf = ?, wholesale_price = ?, bulk_price = ?, stock = ?
        WHERE id = ?
      `);

      for (const raw of rows) {
        const name = cleanStr(raw.name);
        if (!name) {
          skipped += 1;
          continue;
        }
        const sku = nullableStr(raw.sku);
        let barcode = nullableStr(raw.barcode);
        const boxBarcode = nullableStr(raw.box_barcode);
        const packSize = Math.max(1, toInt(raw.pack_size, 1));
        const unit = cleanStr(raw.unit, 'шт') || 'шт';
        const category = cleanStr(raw.category, 'Общее') || 'Общее';
        const shelf = cleanStr(raw.shelf, '');
        const wholesale = Math.max(0, toNum(raw.wholesale_price, 0));
        const bulk = Math.max(0, toNum(raw.bulk_price, wholesale));
        const stock = toInt(raw.stock, 0);
        const emoji = cleanStr(raw.emoji, '📦') || '📦';

        let existing = barcode ? findByBarcode.get(barcode) : null;
        if (!existing && sku) {
          existing = findBySku.get(sku);
        }

        if (existing) {
          updateStmt.run(
            name,
            boxBarcode ?? existing.box_barcode,
            packSize,
            unit,
            category,
            shelf || existing.shelf,
            wholesale,
            bulk,
            stock,
            existing.id
          );
          updated += 1;
        } else {
          if (!barcode || barcodeExists(barcode)) {
            barcode = generateKazakhEan13((c) => barcodeExists(c));
          }
          const finalSku =
            sku && !findBySku.get(sku) ? sku : `IMP-${Date.now().toString().slice(-4)}-${created + 1}`;
          insertStmt.run(
            name,
            finalSku,
            barcode,
            boxBarcode && !barcodeExists(boxBarcode) ? boxBarcode : null,
            packSize,
            unit,
            category,
            shelf,
            wholesale,
            bulk,
            stock,
            emoji
          );
          created += 1;
        }
      }
    });

    broadcast('products_updated', { imported: created + updated });
    res.json({ created, updated, skipped });
  });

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
        return { notFound: true };
      }
      const nextDebt = Math.max(0, Math.round((client.debt - amount) * 100) / 100);
      db.prepare('UPDATE clients SET debt = ? WHERE id = ?').run(nextDebt, clientId);
      db.prepare(`
        INSERT INTO debt_transactions (client_id, order_id, type, amount, payment_method, note, created_at)
        VALUES (?, NULL, 'repayment', ?, ?, ?, ?)
      `).run(clientId, amount, paymentMethod, note, new Date().toISOString());

      const updatedClient = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
      return { client: updatedClient };
    });

    if (result.notFound) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Клиент не найден' });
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

    const clientId = body.client_id ? Number(body.client_id) : null;
    const client = clientId ? db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId) : null;
    const clientName = cleanStr(body.client_name, client?.name || 'Разовый оптовый клиент');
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
          product_name: cleanStr(item.product_name, product?.name || 'Товар'),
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
        if (paid.errorStatus) throw new Error(paid.message);
        return paid;
      }
      return getOrderWithDetails(orderId);
    });

    broadcast('order_created', {
      orderId: details.order.id,
      orderNumber: details.order.order_number,
      clientName: details.order.client_name,
      totalAmount: details.order.total_amount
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
        message: 'У товара есть штрихкод — отсканируйте его'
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
    const code = cleanStr(req.body?.code);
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
        const product = db
          .prepare('SELECT id, name, pack_size FROM products WHERE barcode = ? OR box_barcode = ? OR sku = ?')
          .get(code, code, code);
        if (product) {
          matches = items.filter((it) => it.product_id === product.id);
          const byBox = db.prepare('SELECT 1 FROM products WHERE id = ? AND box_barcode = ?').get(product.id, code);
          if (byBox) units = Math.max(1, product.pack_size || 1);
          if (matches.length === 0) {
            return {
              errorStatus: 422,
              error: 'NOT_IN_ORDER',
              message: `«${product.name}» нет в этой накладной`
            };
          }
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
          message: `Коробка — ${units} шт, а осталось ${target.qty - target.picked_qty}. Пикайте поштучно`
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
          message: `Не всё проверено: осталось ${left} шт. в ${missing.length} поз.`
        };
      }
      const deductStmt = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
      for (const item of items) {
        if (item.product_id) {
          deductStmt.run(item.qty, item.product_id);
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
  router.get('/reports/summary', (req, res) => {
    const period = cleanStr(req.query.period, 'month');
    const now = Date.now();
    let cutoffIso = null;

    if (period === 'day') {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      cutoffIso = d.toISOString();
    } else if (period === 'week') {
      cutoffIso = new Date(now - 7 * 24 * 3600 * 1000).toISOString();
    } else if (period === 'month') {
      cutoffIso = new Date(now - 30 * 24 * 3600 * 1000).toISOString();
    }

    const allOrders = db.prepare("SELECT * FROM orders WHERE status != 'cancelled'").all();
    const filteredOrders = cutoffIso
      ? allOrders.filter((o) => o.created_at >= cutoffIso)
      : allOrders;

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
        const method = o.payment_method || (o.payment_status === 'debt' ? 'debt' : 'cash');
        if (paymentBreakdown[method] !== undefined) {
          paymentBreakdown[method] += o.paid_amount > 0 ? o.paid_amount : o.total_amount;
        }
      }
    }

    const totalReceivables = db
      .prepare('SELECT COALESCE(SUM(debt), 0) AS total FROM clients')
      .get().total;

    const orderIds = filteredOrders.map((o) => o.id);
    let topProducts = [];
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
    }

    const lowStockProducts = db
      .prepare('SELECT * FROM products WHERE stock <= 10 ORDER BY stock ASC, name ASC')
      .all();

    res.json({
      period,
      ordersCount: filteredOrders.length,
      totalRevenue: Math.round(totalRevenue),
      totalPaid: Math.round(totalPaid),
      totalOrderDebt: Math.round(totalOrderDebt),
      totalReceivables: Math.round(totalReceivables),
      statusCounts,
      paymentBreakdown,
      topProducts,
      lowStockProducts
    });
  });

  // ---------------- SETTINGS ----------------
  router.get('/settings', (req, res) => {
    res.json({ settings: getAllSettings() });
  });

  router.put('/settings', (req, res) => {
    const body = req.body || {};
    const allowed = ['company_name', 'bin', 'city', 'address', 'phone', 'invoice_note'];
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

  return router;
}

