import fs from 'node:fs';
import path from 'node:path';
import { db, getAllSettings, photosDir, recordStockMove, runInTransaction } from './db.js';

/** Удалить файл фото из data/photos (только простое имя файла — без выхода из папки) */
function removePhotoFile(photo) {
  const name = String(photo || '').replace(/^\/photos\//, '');
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return;
  try {
    fs.unlinkSync(path.join(photosDir, name));
  } catch {
    // файла уже нет
  }
}
import { broadcast } from './sse.js';
import { generateKazakhEan13 } from './ean13.js';
import {
  HttpError,
  MAX_LINE_QTY,
  MAX_PACK,
  MAX_PRICE,
  barcodeError,
  checkProductCodes,
  cleanStr,
  codeInUse,
  fmtLimit,
  lookupCode,
  nextAutoSku,
  normalizeScan,
  phoneError,
  productLabel,
  round2,
  toInt,
  toNum
} from './catalog.js';

/*
  Приёмка товара от поставщика.
  open    — кладовщик сканирует, что пришло (количество, сроки годности)
  review  — передано в офис: проверить закупочные цены и цены продажи
  posted  — проведено: остатки выросли, долг поставщику записан, цены обновлены
  cancelled
*/

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAY_METHODS = ['cash', 'kaspi', 'card', 'transfer'];

const nowIso = () => new Date().toISOString();

function receiptNotFound() {
  return new HttpError(404, 'NOT_FOUND', 'Приёмка не найдена');
}

function getReceipt(id) {
  const receipt = db.prepare('SELECT * FROM receipts WHERE id = ?').get(id);
  if (!receipt) return null;
  const items = db
    .prepare(`
      SELECT ri.*,
        p.stock AS current_stock,
        p.wholesale_price AS current_wholesale,
        p.bulk_price AS current_bulk,
        p.purchase_price AS current_purchase,
        p.track_expiry AS track_expiry,
        COALESCE(NULLIF(p.photo, ''), ri.new_photo, '') AS photo,
        p.min_stock AS min_stock
      FROM receipt_items ri
      LEFT JOIN products p ON p.id = ri.product_id
      WHERE ri.receipt_id = ?
      ORDER BY ri.id ASC
    `)
    .all(id);
  const supplier = receipt.supplier_id ? db.prepare('SELECT * FROM suppliers WHERE id = ?').get(receipt.supplier_id) : null;
  const total = round2(items.reduce((s, it) => s + it.qty * it.cost_price, 0));
  return { receipt: { ...receipt, total_cost: receipt.status === 'posted' ? receipt.total_cost : total }, items, supplier };
}

function loadEditable(id) {
  const r = db.prepare('SELECT * FROM receipts WHERE id = ?').get(id);
  if (!r) throw receiptNotFound();
  if (r.status === 'posted') throw new HttpError(409, 'POSTED', `Приёмка ${r.receipt_number} уже проведена, менять её нельзя`);
  if (r.status === 'cancelled') throw new HttpError(409, 'CANCELLED', `Приёмка ${r.receipt_number} отменена`);
  return r;
}

function touch(receiptId) {
  broadcast('receipts_updated', { receiptId });
}

const qtyOf = (v, fallback = 1) => {
  const q = toInt(v, fallback);
  if (q < 0 || q > MAX_LINE_QTY) throw new HttpError(400, 'VALIDATION', `Количество от 0 до ${fmtLimit(MAX_LINE_QTY)}`);
  return q;
};

const priceOf = (v, label) => {
  if (v === null || v === undefined || v === '') return null;
  const n = toNum(v, -1);
  if (n < 0) throw new HttpError(400, 'VALIDATION', `${label}: введите число`);
  if (n > MAX_PRICE) throw new HttpError(400, 'VALIDATION', `${label}: не больше ${fmtLimit(MAX_PRICE)} ₸`);
  return round2(n);
};

/** Добавить штуки к строке товара (последней изменённой) или создать строку */
function addProductQty(receiptId, product, qty, { split = false } = {}) {
  const line = split
    ? null
    : db
        .prepare('SELECT * FROM receipt_items WHERE receipt_id = ? AND product_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1')
        .get(receiptId, product.id);
  if (line) {
    const next = line.qty + qty;
    if (next > MAX_LINE_QTY) throw new HttpError(400, 'VALIDATION', `В строке не больше ${fmtLimit(MAX_LINE_QTY)} шт`);
    db.prepare('UPDATE receipt_items SET qty = ?, updated_at = ? WHERE id = ?').run(next, nowIso(), line.id);
    return line.id;
  }
  const info = db
    .prepare(`
      INSERT INTO receipt_items (receipt_id, product_id, product_name, barcode, box_barcode, pack_size, unit, shelf, category, brand, variant,
        qty, cost_price, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      receiptId,
      product.id,
      productLabel(product),
      product.barcode || '',
      product.box_barcode || '',
      product.pack_size || 1,
      product.unit || 'шт',
      product.shelf || '',
      product.category || '',
      product.brand || '',
      product.variant || '',
      qty,
      product.purchase_price || 0,
      nowIso()
    );
  return Number(info.lastInsertRowid);
}

export function createInventoryRoutes(router) {
  // ---------------- SUPPLIERS ----------------
  const listSuppliers = () =>
    db
      .prepare(`
        SELECT s.*,
          (SELECT COUNT(*) FROM receipts r WHERE r.supplier_id = s.id AND r.status = 'posted') AS receipts_count,
          (SELECT MAX(r.posted_at) FROM receipts r WHERE r.supplier_id = s.id AND r.status = 'posted') AS last_receipt_at
        FROM suppliers s
        ORDER BY s.name ASC
      `)
      .all();

  router.get('/suppliers', (req, res) => {
    res.json({ suppliers: listSuppliers() });
  });

  function readSupplierBody(body, existing = null) {
    const pick = (k) => (body[k] !== undefined ? body[k] : existing ? existing[k] : '');
    const name = cleanStr(pick('name')).slice(0, 120);
    if (!name) throw new HttpError(400, 'VALIDATION', 'Введите название поставщика');
    const phone = cleanStr(pick('phone'));
    const pErr = phoneError(phone);
    if (pErr) throw new HttpError(400, 'VALIDATION', pErr);
    const bin = cleanStr(pick('bin')).replace(/\s/g, '');
    if (bin && !/^\d{12}$/.test(bin)) throw new HttpError(400, 'VALIDATION', 'В БИН или ИИН должно быть 12 цифр');
    return { name, phone, bin, city: cleanStr(pick('city')).slice(0, 80), notes: cleanStr(pick('notes')).slice(0, 500) };
  }

  router.post('/suppliers', (req, res) => {
    const body = req.body || {};
    const f = readSupplierBody(body);
    const dup = db.prepare('SELECT id FROM suppliers WHERE LOWER(name) = LOWER(?)').get(f.name);
    if (dup) throw new HttpError(409, 'DUPLICATE', `Поставщик «${f.name}» уже есть`);
    const startDebt = priceOf(body.debt, 'Долг на начало') || 0;
    const id = runInTransaction(() => {
      const info = db
        .prepare('INSERT INTO suppliers (name, phone, bin, city, notes, debt) VALUES (?, ?, ?, ?, ?, ?)')
        .run(f.name, f.phone, f.bin, f.city, f.notes, startDebt);
      const sid = Number(info.lastInsertRowid);
      if (startDebt > 0) {
        db.prepare(`
          INSERT INTO supplier_transactions (supplier_id, type, amount, note, created_at) VALUES (?, 'adjustment', ?, 'Долг на начало работы', ?)
        `).run(sid, startDebt, nowIso());
      }
      return sid;
    });
    broadcast('suppliers_updated', { supplierId: id });
    res.status(201).json({ supplier: db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) });
  });

  router.put('/suppliers/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Поставщик не найден');
    const f = readSupplierBody(req.body || {}, existing);
    db.prepare('UPDATE suppliers SET name = ?, phone = ?, bin = ?, city = ?, notes = ? WHERE id = ?').run(
      f.name, f.phone, f.bin, f.city, f.notes, id
    );
    // Имя в непроведённых приёмках следует за справочником
    db.prepare("UPDATE receipts SET supplier_name = ? WHERE supplier_id = ? AND status IN ('open', 'review')").run(f.name, id);
    broadcast('suppliers_updated', { supplierId: id });
    res.json({ supplier: db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) });
  });

  router.get('/suppliers/:id/ledger', (req, res) => {
    const id = Number(req.params.id);
    const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
    if (!supplier) throw new HttpError(404, 'NOT_FOUND', 'Поставщик не найден');
    const transactions = db
      .prepare(`
        SELECT st.*, r.receipt_number
        FROM supplier_transactions st
        LEFT JOIN receipts r ON r.id = st.receipt_id
        WHERE st.supplier_id = ?
        ORDER BY st.created_at DESC, st.id DESC
        LIMIT 300
      `)
      .all(id);
    const receipts = db
      .prepare(`SELECT id, receipt_number, status, total_cost, paid_amount, supplier_doc, created_at, posted_at
                FROM receipts WHERE supplier_id = ? ORDER BY id DESC LIMIT 50`)
      .all(id);
    res.json({ supplier, transactions, receipts });
  });

  // Оплата поставщику: уменьшает наш долг перед ним
  router.post('/suppliers/:id/pay', (req, res) => {
    const id = Number(req.params.id);
    const body = req.body || {};
    const amount = priceOf(body.amount, 'Сумма') || 0;
    if (amount <= 0) throw new HttpError(400, 'VALIDATION', 'Сумма оплаты должна быть больше 0');
    const method = PAY_METHODS.includes(body.payment_method) ? body.payment_method : 'cash';
    const supplier = runInTransaction(() => {
      const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
      if (!s) throw new HttpError(404, 'NOT_FOUND', 'Поставщик не найден');
      if (s.debt <= 0) throw new HttpError(400, 'NO_DEBT', 'Долга перед этим поставщиком нет');
      if (amount > s.debt + 0.009) {
        throw new HttpError(400, 'OVERPAY', `Сумма больше долга: мы должны ${Math.round(s.debt).toLocaleString('ru-RU')} ₸`);
      }
      db.prepare('UPDATE suppliers SET debt = ? WHERE id = ?').run(Math.max(0, round2(s.debt - amount)), id);
      db.prepare(`
        INSERT INTO supplier_transactions (supplier_id, type, amount, payment_method, note, created_at)
        VALUES (?, 'payment', ?, ?, ?, ?)
      `).run(id, amount, method, cleanStr(body.note, 'Оплата поставщику').slice(0, 200) || 'Оплата поставщику', nowIso());
      return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
    });
    broadcast('suppliers_updated', { supplierId: id });
    res.json({ supplier });
  });

  // ---------------- RECEIPTS ----------------
  router.get('/receipts', (req, res) => {
    const rows = db
      .prepare(`
        SELECT r.*,
          (SELECT COUNT(*) FROM receipt_items ri WHERE ri.receipt_id = r.id) AS items_count,
          (SELECT COALESCE(SUM(ri.qty), 0) FROM receipt_items ri WHERE ri.receipt_id = r.id) AS total_qty,
          (SELECT COALESCE(SUM(ri.qty * ri.cost_price), 0) FROM receipt_items ri WHERE ri.receipt_id = r.id) AS live_total,
          (SELECT COUNT(*) FROM receipt_items ri WHERE ri.receipt_id = r.id AND ri.product_id IS NULL) AS new_count
        FROM receipts r
        ORDER BY CASE r.status WHEN 'review' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, r.id DESC
        LIMIT 500
      `)
      .all()
      .map(({ live_total: live, ...r }) => ({ ...r, total_cost: r.status === 'posted' ? r.total_cost : round2(live) }));
    res.json({ receipts: rows });
  });

  router.get('/receipts/:id', (req, res) => {
    const details = getReceipt(Number(req.params.id));
    if (!details) throw receiptNotFound();
    res.json(details);
  });

  router.post('/receipts', (req, res) => {
    const body = req.body || {};
    const supplierId = body.supplier_id ? Number(body.supplier_id) : null;
    const supplier = supplierId ? db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId) : null;
    if (supplierId && !supplier) throw new HttpError(404, 'NOT_FOUND', 'Поставщик не найден');
    const id = runInTransaction(() => {
      const n = Math.max(1, toInt(getAllSettings().next_receipt_num, 1));
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('next_receipt_num', ?)").run(String(n + 1));
      const number = `ПР-${String(n).padStart(4, '0')}`;
      const info = db
        .prepare(`
          INSERT INTO receipts (receipt_number, supplier_id, supplier_name, supplier_doc, comment, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          number,
          supplier ? supplier.id : null,
          supplier ? supplier.name : '',
          cleanStr(body.supplier_doc).slice(0, 60),
          cleanStr(body.comment).slice(0, 300),
          cleanStr(body.user_name).slice(0, 60),
          nowIso()
        );
      return Number(info.lastInsertRowid);
    });
    touch(id);
    res.status(201).json(getReceipt(id));
  });

  router.put('/receipts/:id', (req, res) => {
    const id = Number(req.params.id);
    const r = loadEditable(id);
    const body = req.body || {};
    let supplierId = r.supplier_id;
    let supplierName = r.supplier_name;
    if (body.supplier_id !== undefined) {
      supplierId = body.supplier_id ? Number(body.supplier_id) : null;
      const s = supplierId ? db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId) : null;
      if (supplierId && !s) throw new HttpError(404, 'NOT_FOUND', 'Поставщик не найден');
      supplierName = s ? s.name : '';
    }
    db.prepare('UPDATE receipts SET supplier_id = ?, supplier_name = ?, supplier_doc = ?, comment = ? WHERE id = ?').run(
      supplierId,
      supplierName,
      body.supplier_doc !== undefined ? cleanStr(body.supplier_doc).slice(0, 60) : r.supplier_doc,
      body.comment !== undefined ? cleanStr(body.comment).slice(0, 300) : r.comment,
      id
    );
    touch(id);
    res.json(getReceipt(id));
  });

  /**
   * Скан на приёмке. Коробка = штук в коробке. Если код у нескольких товаров (оригинал и копия),
   * отвечаем AMBIGUOUS со списком — человек выбирает, и клиент повторяет запрос с product_id.
   */
  router.post('/receipts/:id/scan', (req, res) => {
    const id = Number(req.params.id);
    const code = normalizeScan(req.body?.code);
    if (!code) throw new HttpError(400, 'MISSING_CODE', 'Пустой код');
    const chosenId = req.body?.product_id ? Number(req.body.product_id) : null;
    const times = Math.max(1, Math.min(MAX_LINE_QTY, toInt(req.body?.times, 1)));

    const result = runInTransaction(() => {
      loadEditable(id);
      let matches = lookupCode(code);
      if (chosenId) matches = matches.filter((m) => m.product.id === chosenId);

      if (matches.length > 1) {
        throw new HttpError(409, 'AMBIGUOUS', `Штрихкод ${code} у нескольких товаров. Выберите, какой пришёл`, {
          candidates: matches.map((m) => ({
            product_id: m.product.id,
            name: m.product.name,
            variant: m.product.variant,
            brand: m.product.brand,
            photo: m.product.photo,
            qty: m.qty,
            stock: m.product.stock,
            unit: m.product.unit
          }))
        });
      }

      if (matches.length === 1) {
        const m = matches[0];
        const units = m.qty * times;
        const itemId = addProductQty(id, m.product, units);
        return { itemId, units, matchType: m.matchType };
      }

      // Новый товар, уже добавленный в эту приёмку, — ищем по его кодам
      const newLine = db
        .prepare('SELECT * FROM receipt_items WHERE receipt_id = ? AND product_id IS NULL AND (barcode = ? OR box_barcode = ?) LIMIT 1')
        .get(id, code, code);
      if (newLine) {
        const units = (newLine.box_barcode === code ? Math.max(1, newLine.pack_size) : 1) * times;
        db.prepare('UPDATE receipt_items SET qty = qty + ?, updated_at = ? WHERE id = ?').run(units, nowIso(), newLine.id);
        return { itemId: newLine.id, units, matchType: newLine.box_barcode === code ? 'box' : 'unit' };
      }

      throw new HttpError(404, 'UNKNOWN_CODE', `Товара со штрихкодом ${code} нет в каталоге`, { code });
    });
    touch(id);
    res.json({ ...getReceipt(id), scanned_item_id: result.itemId, scanned_units: result.units, match_type: result.matchType });
  });

  // Добавить строку: товар из каталога (product_id) или новый товар (new_product)
  router.post('/receipts/:id/items', (req, res) => {
    const id = Number(req.params.id);
    const body = req.body || {};
    const qty = qtyOf(body.qty, 1);
    const itemId = runInTransaction(() => {
      loadEditable(id);
      if (body.product_id) {
        const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(body.product_id));
        if (!p) throw new HttpError(404, 'NOT_FOUND', 'Товар не найден');
        return addProductQty(id, p, qty, { split: Boolean(body.split) });
      }
      const np = body.new_product || {};
      const name = cleanStr(np.name).slice(0, 200);
      if (!name) throw new HttpError(400, 'VALIDATION', 'Введите название нового товара');
      const barcode = normalizeScan(np.barcode);
      const boxBarcode = normalizeScan(np.box_barcode);
      const codeErr = barcodeError(barcode) || barcodeError(boxBarcode, 'Штрихкод коробки');
      if (codeErr) throw new HttpError(400, 'VALIDATION', codeErr);
      if (barcode && barcode === boxBarcode) throw new HttpError(400, 'VALIDATION', 'Штрихкод штуки и коробки должны различаться');
      const pack = Math.max(1, Math.min(MAX_PACK, toInt(np.pack_size, 1)));
      const info = db
        .prepare(`
          INSERT INTO receipt_items (receipt_id, product_id, product_name, barcode, box_barcode, pack_size, unit, shelf, category, brand, variant,
            qty, cost_price, updated_at)
          VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          name,
          barcode,
          boxBarcode,
          pack,
          cleanStr(np.unit, 'шт') || 'шт',
          cleanStr(np.shelf).slice(0, 20),
          cleanStr(np.category).slice(0, 60),
          cleanStr(np.brand).slice(0, 80),
          cleanStr(np.variant).slice(0, 40),
          qty,
          priceOf(np.cost_price, 'Закупочная цена') || 0,
          nowIso()
        );
      return Number(info.lastInsertRowid);
    });
    touch(id);
    res.status(201).json({ ...getReceipt(id), scanned_item_id: itemId });
  });

  // Несколько товаров из каталога за раз (окно «Из каталога»): одна транзакция, один ответ
  router.post('/receipts/:id/items/batch', (req, res) => {
    const id = Number(req.params.id);
    const lines = Array.isArray(req.body?.lines) ? req.body.lines.slice(0, 500) : [];
    if (lines.length === 0) throw new HttpError(400, 'VALIDATION', 'Не выбрано ни одного товара');
    const itemIds = runInTransaction(() => {
      loadEditable(id);
      const getP = db.prepare('SELECT * FROM products WHERE id = ?');
      return lines.map((l) => {
        const qty = qtyOf(l?.qty, 1);
        if (qty < 1) throw new HttpError(400, 'VALIDATION', 'Количество должно быть больше нуля');
        const p = getP.get(Number(l?.product_id));
        if (!p) throw new HttpError(404, 'NOT_FOUND', 'Один из товаров уже удалён из каталога. Обновите список');
        return addProductQty(id, p, qty);
      });
    });
    touch(id);
    res.status(201).json({ ...getReceipt(id), item_ids: itemIds });
  });

  router.put('/receipts/:id/items/:itemId', (req, res) => {
    const id = Number(req.params.id);
    const itemId = Number(req.params.itemId);
    const body = req.body || {};
    runInTransaction(() => {
      loadEditable(id);
      const it = db.prepare('SELECT * FROM receipt_items WHERE id = ? AND receipt_id = ?').get(itemId, id);
      if (!it) throw new HttpError(404, 'NOT_FOUND', 'Строка не найдена');
      const next = { ...it };
      if (body.qty !== undefined) next.qty = qtyOf(body.qty, it.qty);
      if (body.cost_price !== undefined) next.cost_price = priceOf(body.cost_price, 'Закупочная цена') ?? 0;
      if (body.new_wholesale_price !== undefined) next.new_wholesale_price = priceOf(body.new_wholesale_price, 'Опт') || null;
      if (body.new_bulk_price !== undefined) next.new_bulk_price = priceOf(body.new_bulk_price, 'Крупный опт') || null;
      if (body.expiry_date !== undefined) {
        const d = cleanStr(body.expiry_date);
        if (d && !DATE_RE.test(d)) throw new HttpError(400, 'VALIDATION', 'Срок годности: дата в формате ДД.ММ.ГГГГ');
        next.expiry_date = d;
      }
      if (body.batch !== undefined) next.batch = cleanStr(body.batch).slice(0, 40);
      // У нового товара можно поправить карточку до проведения
      if (!it.product_id) {
        for (const k of ['product_name', 'unit', 'shelf', 'category', 'brand', 'variant']) {
          if (body[k] !== undefined) next[k] = cleanStr(body[k]).slice(0, k === 'product_name' ? 200 : 80);
        }
        if (!next.product_name) throw new HttpError(400, 'VALIDATION', 'Название не может быть пустым');
        if (body.barcode !== undefined) next.barcode = normalizeScan(body.barcode);
        if (body.box_barcode !== undefined) next.box_barcode = normalizeScan(body.box_barcode);
        if (body.pack_size !== undefined) next.pack_size = Math.max(1, Math.min(MAX_PACK, toInt(body.pack_size, 1)));
        const codeErr = barcodeError(next.barcode) || barcodeError(next.box_barcode, 'Штрихкод коробки');
        if (codeErr) throw new HttpError(400, 'VALIDATION', codeErr);
      }
      db.prepare(`
        UPDATE receipt_items
        SET qty = ?, cost_price = ?, new_wholesale_price = ?, new_bulk_price = ?, expiry_date = ?, batch = ?,
            product_name = ?, unit = ?, shelf = ?, category = ?, brand = ?, variant = ?, barcode = ?, box_barcode = ?, pack_size = ?,
            updated_at = ?
        WHERE id = ?
      `).run(
        next.qty, next.cost_price, next.new_wholesale_price, next.new_bulk_price, next.expiry_date, next.batch,
        next.product_name, next.unit, next.shelf, next.category, next.brand, next.variant, next.barcode, next.box_barcode, next.pack_size,
        nowIso(), itemId
      );
    });
    touch(id);
    res.json(getReceipt(id));
  });

  // Фото нового товара прямо в приёмке (у товара из каталога фото меняется в его карточке: /products/:id/photo)
  router.post('/receipts/:id/items/:itemId/photo', (req, res) => {
    const id = Number(req.params.id);
    const itemId = Number(req.params.itemId);
    loadEditable(id);
    const it = db.prepare('SELECT * FROM receipt_items WHERE id = ? AND receipt_id = ?').get(itemId, id);
    if (!it) throw new HttpError(404, 'NOT_FOUND', 'Строка не найдена');
    if (it.product_id) throw new HttpError(400, 'IN_CATALOG', 'Этот товар уже в каталоге, фото меняется в его карточке');
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.data || ''));
    if (!m) throw new HttpError(400, 'VALIDATION', 'Нужна картинка JPEG, PNG или WebP');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 3 * 1024 * 1024) throw new HttpError(400, 'VALIDATION', 'Фото больше 3 МБ. Выберите поменьше');
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const file = `r${itemId}-${Date.now().toString(36)}.${ext}`;
    fs.writeFileSync(path.join(photosDir, file), buf);
    removePhotoFile(it.new_photo);
    db.prepare('UPDATE receipt_items SET new_photo = ?, updated_at = ? WHERE id = ?').run(`/photos/${file}`, nowIso(), itemId);
    touch(id);
    res.json(getReceipt(id));
  });

  router.delete('/receipts/:id/items/:itemId/photo', (req, res) => {
    const id = Number(req.params.id);
    const itemId = Number(req.params.itemId);
    loadEditable(id);
    const it = db.prepare('SELECT * FROM receipt_items WHERE id = ? AND receipt_id = ?').get(itemId, id);
    if (!it) throw new HttpError(404, 'NOT_FOUND', 'Строка не найдена');
    if (!it.product_id) {
      removePhotoFile(it.new_photo);
      db.prepare("UPDATE receipt_items SET new_photo = '', updated_at = ? WHERE id = ?").run(nowIso(), itemId);
    }
    touch(id);
    res.json(getReceipt(id));
  });

  router.delete('/receipts/:id/items/:itemId', (req, res) => {
    const id = Number(req.params.id);
    loadEditable(id);
    db.prepare('DELETE FROM receipt_items WHERE id = ? AND receipt_id = ?').run(Number(req.params.itemId), id);
    touch(id);
    res.json(getReceipt(id));
  });

  // Склад закончил: передаёт в офис на проверку цен
  router.post('/receipts/:id/submit', (req, res) => {
    const id = Number(req.params.id);
    const r = loadEditable(id);
    if (r.status !== 'open') throw new HttpError(409, 'STATE', 'Приёмка уже передана в офис');
    const cnt = db.prepare('SELECT COUNT(*) AS c FROM receipt_items WHERE receipt_id = ? AND qty > 0').get(id).c;
    if (cnt === 0) throw new HttpError(400, 'EMPTY', 'В приёмке нет товаров');
    db.prepare("UPDATE receipts SET status = 'review', submitted_at = ?, submitted_by = ? WHERE id = ?").run(
      nowIso(),
      cleanStr(req.body?.user_name).slice(0, 60),
      id
    );
    touch(id);
    res.json(getReceipt(id));
  });

  // Офис вернул на склад: пересчитать
  router.post('/receipts/:id/reopen', (req, res) => {
    const id = Number(req.params.id);
    const r = loadEditable(id);
    if (r.status !== 'review') throw new HttpError(409, 'STATE', 'Приёмка и так на складе');
    db.prepare("UPDATE receipts SET status = 'open', comment = ? WHERE id = ?").run(
      cleanStr(req.body?.comment, r.comment).slice(0, 300),
      id
    );
    touch(id);
    res.json(getReceipt(id));
  });

  // Открыли приёмку и ушли, ничего не приняв и не вписав: пустая в журнале не остаётся
  router.delete('/receipts/:id', (req, res) => {
    const id = Number(req.params.id);
    runInTransaction(() => {
      const r = loadEditable(id);
      const count = db.prepare('SELECT COUNT(*) AS c FROM receipt_items WHERE receipt_id = ?').get(id).c;
      if (r.status !== 'open' || count > 0 || r.supplier_id || r.supplier_doc || r.comment) {
        throw new HttpError(409, 'STATE', 'Приёмка уже не пустая');
      }
      db.prepare('DELETE FROM receipts WHERE id = ?').run(id);
      // Номер последней приёмки освобождается: в журнале нет пропусков
      const next = toInt(getAllSettings().next_receipt_num, 1);
      if (r.receipt_number === `ПР-${String(next - 1).padStart(4, '0')}`) {
        db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('next_receipt_num', ?)").run(String(next - 1));
      }
    });
    touch(id);
    res.json({ ok: true });
  });

  router.post('/receipts/:id/cancel', (req, res) => {
    const id = Number(req.params.id);
    loadEditable(id);
    db.prepare("UPDATE receipts SET status = 'cancelled' WHERE id = ?").run(id);
    touch(id);
    res.json(getReceipt(id));
  });

  /**
   * Провести приёмку: создать новые товары, прибавить остатки, обновить закуп и цены продажи,
   * записать партии со сроками и долг поставщику. Всё в одной транзакции — или ничего.
   */
  router.post('/receipts/:id/post', (req, res) => {
    const id = Number(req.params.id);
    const body = req.body || {};
    const userName = cleanStr(body.user_name).slice(0, 60);
    const method = PAY_METHODS.includes(body.payment_method) ? body.payment_method : 'cash';

    const touched = runInTransaction(() => {
      const r = loadEditable(id);
      db.prepare('DELETE FROM receipt_items WHERE receipt_id = ? AND qty <= 0').run(id);
      const items = db.prepare('SELECT * FROM receipt_items WHERE receipt_id = ? ORDER BY id').all(id);
      if (items.length === 0) throw new HttpError(400, 'EMPTY', 'В приёмке нет товаров');

      const zeroCost = items.filter((it) => it.cost_price <= 0);
      if (zeroCost.length > 0 && !body.allow_zero_cost) {
        throw new HttpError(409, 'ZERO_COST', `Нет закупочной цены: «${zeroCost[0].product_name}»${zeroCost.length > 1 ? ` и ещё ${zeroCost.length - 1}` : ''}`, {
          item_ids: zeroCost.map((it) => it.id)
        });
      }

      const total = round2(items.reduce((s, it) => s + it.qty * it.cost_price, 0));
      const paid = priceOf(body.paid_amount, 'Оплачено') || 0;
      if (paid > total + 0.009) throw new HttpError(400, 'VALIDATION', 'Оплачено больше суммы приёмки');
      if (paid < total - 0.009 && !r.supplier_id) {
        throw new HttpError(400, 'NEEDS_SUPPLIER', 'Чтобы записать долг, выберите поставщика. Или отметьте, что оплачено полностью');
      }

      const productIds = [];
      for (const it of items) {
        let productId = it.product_id;
        const label = `«${it.product_name}»`;
        const wholesaleNew = it.new_wholesale_price && it.new_wholesale_price > 0 ? it.new_wholesale_price : null;
        const bulkNew = it.new_bulk_price && it.new_bulk_price > 0 ? it.new_bulk_price : null;

        if (!productId) {
          // Новый товар появляется в каталоге только сейчас, с ценой продажи
          if (!wholesaleNew) throw new HttpError(400, 'NEEDS_PRICE', `${label}: товар новый, укажите цену опт`);
          const bulk = bulkNew ? Math.min(bulkNew, wholesaleNew) : wholesaleNew;
          try {
            checkProductCodes({
              barcode: it.barcode || null,
              boxBarcode: it.box_barcode || null,
              extras: [],
              excludeId: null,
              allowShared: true,
              variant: it.variant
            });
          } catch (err) {
            throw new HttpError(err.status || 400, err.code || 'VALIDATION', `${label}: ${err.message}`);
          }
          const barcode = it.barcode || generateKazakhEan13((c) => codeInUse(c));
          const info = db
            .prepare(`
              INSERT INTO products (name, sku, barcode, box_barcode, pack_size, unit, category, shelf, wholesale_price, bulk_price, stock,
                purchase_price, brand, variant, photo)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
            `)
            .run(
              it.product_name,
              nextAutoSku(),
              barcode,
              it.box_barcode || null,
              it.pack_size,
              it.unit,
              it.category || 'Общее',
              it.shelf,
              wholesaleNew,
              bulk,
              it.cost_price,
              it.brand,
              it.variant,
              it.new_photo || ''
            );
          productId = Number(info.lastInsertRowid);
          db.prepare('UPDATE receipt_items SET product_id = ?, barcode = ? WHERE id = ?').run(productId, barcode, it.id);
        } else {
          const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          if (!p) throw new HttpError(400, 'GONE', `${label}: товар удалён из каталога. Удалите строку`);
          if (p.track_expiry && !it.expiry_date) {
            throw new HttpError(400, 'NEEDS_EXPIRY', `${label}: укажите срок годности`, { item_ids: [it.id] });
          }
          const wholesale = wholesaleNew ?? p.wholesale_price;
          // Крупный опт «как опт» следует за новой ценой опта
          let bulk = bulkNew ?? (p.bulk_price === p.wholesale_price ? wholesale : p.bulk_price);
          if (bulk > wholesale) {
            if (bulkNew) throw new HttpError(400, 'VALIDATION', `${label}: крупный опт дороже опта`);
            bulk = wholesale;
          }
          db.prepare('UPDATE products SET wholesale_price = ?, bulk_price = ? WHERE id = ?').run(wholesale, bulk, productId);
        }

        db.prepare(`
          UPDATE products SET stock = stock + ?, purchase_price = CASE WHEN ? > 0 THEN ? ELSE purchase_price END WHERE id = ?
        `).run(it.qty, it.cost_price, it.cost_price, productId);
        recordStockMove({
          productId,
          type: 'receipt',
          qty: it.qty,
          refType: 'receipt',
          refId: id,
          refNumber: r.receipt_number,
          note: r.supplier_name || '',
          userName
        });
        if (it.expiry_date || it.batch) {
          db.prepare(`
            INSERT INTO product_batches (product_id, receipt_id, receipt_number, batch, expiry_date, qty, cost_price, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(productId, id, r.receipt_number, it.batch, it.expiry_date, it.qty, it.cost_price, nowIso());
        }
        productIds.push(productId);
      }

      if (r.supplier_id) {
        const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(r.supplier_id);
        if (s) {
          const docNote = r.supplier_doc ? ` (накл. ${r.supplier_doc})` : '';
          db.prepare(`
            INSERT INTO supplier_transactions (supplier_id, receipt_id, type, amount, note, created_at) VALUES (?, ?, 'receipt', ?, ?, ?)
          `).run(s.id, id, total, `Приёмка ${r.receipt_number}${docNote}`, nowIso());
          if (paid > 0) {
            db.prepare(`
              INSERT INTO supplier_transactions (supplier_id, receipt_id, type, amount, payment_method, note, created_at)
              VALUES (?, ?, 'payment', ?, ?, ?, ?)
            `).run(s.id, id, paid, method, `Оплата при приёмке ${r.receipt_number}`, nowIso());
          }
          db.prepare('UPDATE suppliers SET debt = ? WHERE id = ?').run(Math.max(0, round2(s.debt + total - paid)), s.id);
        }
      }

      db.prepare(`
        UPDATE receipts SET status = 'posted', posted_at = ?, posted_by = ?, total_cost = ?, paid_amount = ?, payment_method = ?
        WHERE id = ?
      `).run(nowIso(), userName, total, paid, paid > 0 ? method : '', id);
      return { productIds, supplierId: r.supplier_id };
    });

    touch(id);
    broadcast('products_updated', { reason: 'receipt_posted', receiptId: id });
    if (touched.supplierId) broadcast('suppliers_updated', { supplierId: touched.supplierId });
    res.json(getReceipt(id));
  });

  // Сторно (отмена проведения) уже проведённой приёмки: возвращает остатки и долг поставщику назад
  router.post('/receipts/:id/unpost', (req, res) => {
    const id = Number(req.params.id);
    const force = Boolean(req.body?.force);
    const userName = cleanStr(req.body?.user_name).slice(0, 60);

    const touched = runInTransaction(() => {
      const r = db.prepare('SELECT * FROM receipts WHERE id = ?').get(id);
      if (!r) throw receiptNotFound();
      if (r.status !== 'posted') {
        throw new HttpError(409, 'NOT_POSTED', 'Отменить проведение можно только у проведённой приёмки');
      }
      const items = db.prepare('SELECT * FROM receipt_items WHERE receipt_id = ?').all(id);
      const negativeWarnings = [];
      for (const it of items) {
        if (!it.product_id) continue;
        const p = db.prepare('SELECT id, name, stock, unit FROM products WHERE id = ?').get(it.product_id);
        if (p && p.stock - it.qty < 0) {
          negativeWarnings.push(`«${p.name}» (на складе ${p.stock} ${p.unit}, спишется ${it.qty})`);
        }
      }
      if (negativeWarnings.length > 0 && !force) {
        throw new HttpError(
          409,
          'NEGATIVE_STOCK',
          `Часть товара уже продана, остаток уйдёт в минус: ${negativeWarnings.slice(0, 3).join(', ')}`,
          { warnings: negativeWarnings }
        );
      }

      for (const it of items) {
        if (!it.product_id || it.qty <= 0) continue;
        const p = db.prepare('SELECT id FROM products WHERE id = ?').get(it.product_id);
        if (!p) continue;
        db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(it.qty, it.product_id);
        recordStockMove({
          productId: it.product_id,
          type: 'adjust',
          qty: -it.qty,
          refType: 'receipt_unpost',
          refId: id,
          refNumber: r.receipt_number,
          note: `Отмена проведения ${r.receipt_number}`,
          userName
        });
      }

      db.prepare('DELETE FROM product_batches WHERE receipt_id = ?').run(id);

      if (r.supplier_id) {
        const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(r.supplier_id);
        const unpaid = round2(Math.max(0, (r.total_cost || 0) - (r.paid_amount || 0)));
        if (s && unpaid > 0) {
          db.prepare('UPDATE suppliers SET debt = ? WHERE id = ?').run(Math.max(0, round2(s.debt - unpaid)), s.id);
          db.prepare(`
            INSERT INTO supplier_transactions (supplier_id, receipt_id, type, amount, note, created_at)
            VALUES (?, ?, 'payment', ?, ?, ?)
          `).run(s.id, id, unpaid, `Сторно долга при отмене ${r.receipt_number}`, nowIso());
        }
      }

      db.prepare("UPDATE receipts SET status = 'cancelled' WHERE id = ?").run(id);
      return { supplierId: r.supplier_id };
    });

    touch(id);
    broadcast('products_updated', { reason: 'receipt_unposted', receiptId: id });
    if (touched.supplierId) broadcast('suppliers_updated', { supplierId: touched.supplierId });
    res.json(getReceipt(id));
  });
}
