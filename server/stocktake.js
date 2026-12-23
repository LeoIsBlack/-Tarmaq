import { db, getAllSettings, recordStockMove, runInTransaction } from './db.js';
import { broadcast } from './sse.js';
import { HttpError, MAX_STOCK, cleanStr, fmtLimit, productLabel, round2, toInt } from './catalog.js';

/*
  Ревизия: сравнить товар на полках с остатком в программе.
  open      — считают (можно вдвоём и с нескольких ТСД)
  review    — посчитали, офис сверяет расхождения
  posted    — проведена: остатки исправлены
  cancelled

  Магазин во время ревизии торгует, поэтому остаток не ставится числом, а сдвигается на разницу:
  book — остаток в момент подсчёта, разница = counted − book. Всё, что выдали и приняли после, остаётся в силе.
*/

db.exec(`
  CREATE TABLE IF NOT EXISTS stocktakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    number TEXT UNIQUE NOT NULL,
    scope TEXT NOT NULL DEFAULT 'all',
    scope_value TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    rev INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    submitted_by TEXT NOT NULL DEFAULT '',
    submitted_at TEXT,
    closed_by TEXT NOT NULL DEFAULT '',
    closed_at TEXT,
    uncounted INTEGER NOT NULL DEFAULT 0
  );
  -- book — остаток, когда товар начали считать; stock_seen — когда тронули в последний раз.
  -- auto_zero — товар не посчитали, ноль записан при проведении
  CREATE TABLE IF NOT EXISTS stocktake_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stocktake_id INTEGER NOT NULL REFERENCES stocktakes(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'шт',
    shelf TEXT NOT NULL DEFAULT '',
    counted INTEGER NOT NULL DEFAULT 0,
    book INTEGER NOT NULL DEFAULT 0,
    stock_seen INTEGER NOT NULL DEFAULT 0,
    unit_cost REAL NOT NULL DEFAULT 0,
    auto_zero INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    UNIQUE (stocktake_id, product_id)
  );
  -- Каждый скан со своим номером: устройство повторило отправку после обрыва связи — второй раз не посчитаем
  CREATE TABLE IF NOT EXISTS stocktake_ops (
    op_id TEXT PRIMARY KEY,
    stocktake_id INTEGER NOT NULL REFERENCES stocktakes(id) ON DELETE CASCADE,
    product_id INTEGER,
    mode TEXT NOT NULL,
    qty INTEGER NOT NULL,
    user_name TEXT NOT NULL DEFAULT '',
    at TEXT NOT NULL
  );
`);

const SCOPES = ['all', 'category', 'rack'];
const MAX_OPS = 500;
const ACTIVE = "('open', 'review')";

const nowIso = () => new Date().toISOString();
const userOf = (req) => cleanStr(req.body?.user_name).slice(0, 60);
const load = (id) => db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(id);

/** Стеллаж — начало номера полки до дефиса: «Б-04» → «Б» */
export const rackOf = (shelf) => cleanStr(shelf).split('-')[0].trim();

const inScope = (st, p) => {
  if (st.scope === 'category') return (cleanStr(p.category) || 'Общее') === st.scope_value;
  if (st.scope === 'rack') return rackOf(p.shelf) === st.scope_value;
  return true;
};

/** Чего ещё ждём: по программе товар есть, а его не считали. Нулевой остаток искать на полках незачем */
function uncountedOf(st) {
  const counted = new Set(
    db.prepare('SELECT product_id FROM stocktake_items WHERE stocktake_id = ?').all(st.id).map((r) => r.product_id)
  );
  return db
    .prepare('SELECT * FROM products WHERE stock <> 0')
    .all()
    .filter((p) => inScope(st, p) && !counted.has(p.id));
}

function totalsOf(items) {
  const t = { counted: 0, short_count: 0, short_qty: 0, short_sum: 0, over_count: 0, over_qty: 0, over_sum: 0 };
  for (const it of items) {
    if (!it.auto_zero) t.counted += 1;
    const diff = it.counted - it.book;
    if (diff < 0) {
      t.short_count += 1;
      t.short_qty -= diff;
      t.short_sum -= diff * it.unit_cost;
    } else if (diff > 0) {
      t.over_count += 1;
      t.over_qty += diff;
      t.over_sum += diff * it.unit_cost;
    }
  }
  return { ...t, short_sum: round2(t.short_sum), over_sum: round2(t.over_sum) };
}

const itemsOf = (id) => db.prepare('SELECT * FROM stocktake_items WHERE stocktake_id = ? ORDER BY updated_at DESC, id DESC').all(id);
const isActive = (st) => st.status === 'open' || st.status === 'review';

function summary(st, items = itemsOf(st.id)) {
  return { ...st, totals: totalsOf(items), uncounted: isActive(st) ? uncountedOf(st).length : st.uncounted };
}

function details(id) {
  const st = load(id);
  if (!st) return null;
  const items = itemsOf(id);
  // Собрали для клиента, но ещё не выдали: товар на складе, только стоит отдельно. Частая причина «недостачи»
  const picked = isActive(st)
    ? db
        .prepare(`
          SELECT oi.product_id, SUM(oi.picked_qty) AS qty FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.status = 'ready' AND oi.picked_qty > 0 AND oi.product_id IS NOT NULL GROUP BY oi.product_id
        `)
        .all()
    : [];
  return { stocktake: summary(st, items), items, picked };
}

function mustBeActive(id) {
  const st = load(id);
  if (!st) throw new HttpError(404, 'NOT_FOUND', 'Ревизия не найдена');
  if (st.status === 'posted') throw new HttpError(409, 'CLOSED', `Ревизия ${st.number} уже проведена`);
  if (st.status === 'cancelled') throw new HttpError(409, 'CLOSED', `Ревизия ${st.number} отменена`);
  return st;
}

const bump = (id) => db.prepare('UPDATE stocktakes SET rev = rev + 1 WHERE id = ?').run(id);
const tell = (id) => broadcast('stocktakes_updated', { stocktakeId: id, rev: load(id)?.rev ?? 0 });

/** В какой незаконченной ревизии товар уже посчитан: удалять его пока нельзя */
export function activeStocktakeWith(productId) {
  return db
    .prepare(`
      SELECT s.number FROM stocktake_items si JOIN stocktakes s ON s.id = si.stocktake_id
      WHERE si.product_id = ? AND s.status IN ${ACTIVE} LIMIT 1
    `)
    .get(productId)?.number;
}

export function createStocktakeRoutes(router) {
  router.get('/stocktakes', (req, res) => {
    const rows = db
      .prepare(`SELECT * FROM stocktakes ORDER BY CASE WHEN status IN ${ACTIVE} THEN 0 ELSE 1 END, id DESC LIMIT 200`)
      .all();
    res.json({ stocktakes: rows.map((st) => summary(st)) });
  });

  router.get('/stocktakes/:id', (req, res) => {
    const d = details(Number(req.params.id));
    if (!d) throw new HttpError(404, 'NOT_FOUND', 'Ревизия не найдена');
    res.json(d);
  });

  router.post('/stocktakes', (req, res) => {
    const body = req.body || {};
    const scope = SCOPES.includes(body.scope) ? body.scope : 'all';
    const value = scope === 'all' ? '' : cleanStr(body.scope_value).slice(0, 60);
    if (scope !== 'all' && !value) {
      throw new HttpError(400, 'VALIDATION', scope === 'rack' ? 'Выберите стеллаж' : 'Выберите категорию');
    }
    const id = runInTransaction(() => {
      // Две ревизии сразу исправили бы один и тот же товар дважды
      const other = db.prepare(`SELECT number FROM stocktakes WHERE status IN ${ACTIVE} LIMIT 1`).get();
      if (other) throw new HttpError(409, 'ALREADY_OPEN', `Уже идёт ревизия ${other.number}. Сначала закончите её`);
      const n = Math.max(1, toInt(getAllSettings().next_stocktake_num, 1));
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('next_stocktake_num', ?)").run(String(n + 1));
      const info = db
        .prepare('INSERT INTO stocktakes (number, scope, scope_value, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(`РВ-${String(n).padStart(4, '0')}`, scope, value, userOf(req), nowIso());
      return Number(info.lastInsertRowid);
    });
    tell(id);
    res.status(201).json(details(id));
  });

  /**
   * Подсчёт пачкой: ops = [{ op_id, product_id, mode: 'add' | 'set', qty }].
   * add — скан и «±», складываются от разных людей; set — число набрали руками, это новый полный подсчёт.
   */
  router.post('/stocktakes/:id/count', (req, res) => {
    const id = Number(req.params.id);
    const ops = Array.isArray(req.body?.ops) ? req.body.ops.slice(0, MAX_OPS) : [];
    const userName = userOf(req);
    const result = runInTransaction(() => {
      const st = mustBeActive(id);
      const touched = new Set();
      const rejected = [];
      for (const op of ops) {
        const opId = cleanStr(op?.op_id).slice(0, 60);
        const productId = Number(op?.product_id) || 0;
        const mode = op?.mode === 'set' ? 'set' : 'add';
        const qty = toInt(op?.qty, NaN);
        if (!opId || !Number.isFinite(qty) || Math.abs(qty) > MAX_STOCK) continue;
        touched.add(productId);
        if (db.prepare('SELECT 1 FROM stocktake_ops WHERE op_id = ?').get(opId)) continue;
        const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
        if (!p) {
          rejected.push({ product_id: productId, message: 'Товар удалён из каталога' });
          continue;
        }
        if (!inScope(st, p)) {
          rejected.push({ product_id: productId, message: `«${productLabel(p)}» не входит в эту ревизию` });
          continue;
        }
        const at = nowIso();
        const line = db.prepare('SELECT * FROM stocktake_items WHERE stocktake_id = ? AND product_id = ?').get(id, productId);
        const next = Math.max(0, Math.min(MAX_STOCK, mode === 'set' ? qty : (line?.counted ?? 0) + qty));
        if (line) {
          db.prepare(`
            UPDATE stocktake_items SET counted = ?, book = ?, stock_seen = ?, updated_by = ?, updated_at = ? WHERE id = ?
          `).run(next, mode === 'set' ? p.stock : line.book, p.stock, userName, at, line.id);
        } else {
          db.prepare(`
            INSERT INTO stocktake_items (stocktake_id, product_id, product_name, unit, shelf, counted, book, stock_seen, unit_cost, updated_by, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(id, productId, productLabel(p), p.unit || 'шт', p.shelf || '', next, p.stock, p.stock, p.purchase_price || 0, userName, at);
        }
        db.prepare('INSERT INTO stocktake_ops (op_id, stocktake_id, product_id, mode, qty, user_name, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
          opId, id, productId, mode, qty, userName, at
        );
      }
      bump(id);
      return { touched, rejected };
    });
    const items = [...result.touched]
      .map((pid) => db.prepare('SELECT * FROM stocktake_items WHERE stocktake_id = ? AND product_id = ?').get(id, pid))
      .filter(Boolean);
    tell(id);
    res.json({ items, rejected: result.rejected, rev: load(id).rev });
  });

  // Товар отсканировали по ошибке: строка уходит обратно в «Осталось»
  router.delete('/stocktakes/:id/items/:productId', (req, res) => {
    const id = Number(req.params.id);
    runInTransaction(() => {
      mustBeActive(id);
      db.prepare('DELETE FROM stocktake_items WHERE stocktake_id = ? AND product_id = ?').run(id, Number(req.params.productId));
      bump(id);
    });
    tell(id);
    res.json(details(id));
  });

  // Склад закончил — офис сверяет. Обратно — если нужно досчитать
  router.post('/stocktakes/:id/submit', (req, res) => {
    const id = Number(req.params.id);
    runInTransaction(() => {
      const st = mustBeActive(id);
      if (!db.prepare('SELECT 1 FROM stocktake_items WHERE stocktake_id = ? LIMIT 1').get(id)) {
        throw new HttpError(400, 'EMPTY', 'Ещё ничего не посчитано');
      }
      if (st.status === 'open') {
        db.prepare("UPDATE stocktakes SET status = 'review', submitted_by = ?, submitted_at = ? WHERE id = ?").run(userOf(req), nowIso(), id);
      }
      bump(id);
    });
    tell(id);
    res.json(details(id));
  });

  router.post('/stocktakes/:id/reopen', (req, res) => {
    const id = Number(req.params.id);
    runInTransaction(() => {
      mustBeActive(id);
      db.prepare("UPDATE stocktakes SET status = 'open' WHERE id = ?").run(id);
      bump(id);
    });
    tell(id);
    res.json(details(id));
  });

  router.post('/stocktakes/:id/cancel', (req, res) => {
    const id = Number(req.params.id);
    runInTransaction(() => {
      const st = mustBeActive(id);
      db.prepare("UPDATE stocktakes SET status = 'cancelled', closed_by = ?, closed_at = ?, uncounted = ? WHERE id = ?").run(
        userOf(req), nowIso(), uncountedOf(st).length, id
      );
      bump(id);
    });
    tell(id);
    res.json(details(id));
  });

  /** Сдвинуть остаток на разницу: sign = 1 — провести, −1 — вернуть как было */
  function applyDiffs(st, sign, userName) {
    for (const it of itemsOf(st.id)) {
      const diff = (it.counted - it.book) * sign;
      if (!diff || !it.product_id) continue;
      const p = db.prepare('SELECT stock FROM products WHERE id = ?').get(it.product_id);
      if (!p) continue;
      if (p.stock + diff > MAX_STOCK) {
        throw new HttpError(400, 'VALIDATION', `${it.product_name}: остаток получится больше ${fmtLimit(MAX_STOCK)}`);
      }
      db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(diff, it.product_id);
      recordStockMove({
        productId: it.product_id,
        type: 'adjust',
        qty: diff,
        refType: sign > 0 ? 'stocktake' : 'stocktake_undo',
        refId: st.id,
        refNumber: st.number,
        note: sign > 0 ? `Ревизия ${st.number}` : `Отмена ревизии ${st.number}`,
        userName
      });
    }
  }

  router.post('/stocktakes/:id/post', (req, res) => {
    const id = Number(req.params.id);
    const userName = userOf(req);
    runInTransaction(() => {
      const st = mustBeActive(id);
      const rest = uncountedOf(st);
      if (!db.prepare('SELECT 1 FROM stocktake_items WHERE stocktake_id = ? LIMIT 1').get(id)) {
        throw new HttpError(400, 'EMPTY', 'Ещё ничего не посчитано');
      }
      if (req.body?.uncounted === 'zero') {
        const ins = db.prepare(`
          INSERT INTO stocktake_items (stocktake_id, product_id, product_name, unit, shelf, counted, book, stock_seen, unit_cost, auto_zero, updated_by, updated_at)
          VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?, ?)
        `);
        for (const p of rest) {
          ins.run(id, p.id, productLabel(p), p.unit || 'шт', p.shelf || '', p.stock, p.stock, p.purchase_price || 0, userName, nowIso());
        }
      }
      applyDiffs(st, 1, userName);
      db.prepare("UPDATE stocktakes SET status = 'posted', closed_by = ?, closed_at = ?, uncounted = ? WHERE id = ?").run(
        userName, nowIso(), rest.length, id
      );
      bump(id);
    });
    tell(id);
    broadcast('products_updated', { reason: 'stocktake_posted', stocktakeId: id });
    res.json(details(id));
  });

  // Провели по ошибке: остатки возвращаются, а подсчёт остаётся — его можно поправить и провести снова
  router.post('/stocktakes/:id/unpost', (req, res) => {
    const id = Number(req.params.id);
    runInTransaction(() => {
      const st = load(id);
      if (!st) throw new HttpError(404, 'NOT_FOUND', 'Ревизия не найдена');
      if (st.status !== 'posted') throw new HttpError(409, 'NOT_POSTED', 'Отменить можно только проведённую ревизию');
      const other = db.prepare(`SELECT number FROM stocktakes WHERE status IN ${ACTIVE} LIMIT 1`).get();
      if (other) throw new HttpError(409, 'ALREADY_OPEN', `Сейчас идёт ревизия ${other.number}. Сначала закончите её`);
      applyDiffs(st, -1, userOf(req));
      db.prepare('DELETE FROM stocktake_items WHERE stocktake_id = ? AND auto_zero = 1').run(id);
      db.prepare("UPDATE stocktakes SET status = 'open', closed_by = '', closed_at = NULL, uncounted = 0 WHERE id = ?").run(id);
      bump(id);
    });
    tell(id);
    broadcast('products_updated', { reason: 'stocktake_unposted', stocktakeId: id });
    res.json(details(id));
  });
}
