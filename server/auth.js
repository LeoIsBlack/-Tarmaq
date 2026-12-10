// Сотрудники, вход по PIN и права доступа.
// Пока нет ни одного владельца с PIN — приложение открыто всем, как раньше.
// Как только владелец задал PIN — каждое устройство входит под сотрудником, и сервер проверяет права сам,
// а не только прячет кнопки: склад не получит отчёты и закупочные цены даже прямым запросом.
import crypto from 'node:crypto';
import express from 'express';
import { db, getAllSettings } from './db.js';
import { HttpError, cleanStr } from './catalog.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    access TEXT NOT NULL DEFAULT 'warehouse',
    pin_hash TEXT NOT NULL,
    pin_salt TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );
  CREATE TABLE IF NOT EXISTS staff_sessions (
    token_hash TEXT PRIMARY KEY,
    staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  );
`);

export const ACCESS_LEVELS = ['owner', 'office', 'warehouse'];
const ACCESS_LABEL = { owner: 'Владелец', office: 'Офис и продажи', warehouse: 'Склад' };

const nowIso = () => new Date().toISOString();
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');

export function isAccessEnabled() {
  return Boolean(db.prepare("SELECT 1 FROM staff WHERE active = 1 AND access = 'owner' LIMIT 1").get());
}

const publicStaff = (s) => ({ id: s.id, name: s.name, access: s.access, access_label: ACCESS_LABEL[s.access] || s.access });

function pinError(pin) {
  const p = String(pin ?? '');
  if (!/^\d{4,8}$/.test(p)) return 'PIN — от 4 до 8 цифр';
  if (/^(\d)\1+$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p)) {
    return 'Слишком простой PIN: не используйте 1111 или 1234';
  }
  return null;
}

// ---- Защита от подбора PIN: 5 ошибок по сотруднику или 15 с одного устройства — пауза 5 минут ----
const failures = new Map();
const LOCK_AFTER = 5;
const LOCK_MS = 5 * 60 * 1000;
function lockedFor(key) {
  const f = failures.get(key);
  if (!f || !f.until) return 0;
  const left = f.until - Date.now();
  if (left <= 0) {
    failures.delete(key);
    return 0;
  }
  return left;
}
function noteFailure(key, limit = LOCK_AFTER) {
  const f = failures.get(key) || { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= limit) {
    f.until = Date.now() + LOCK_MS;
    f.count = 0;
  }
  failures.set(key, f);
}

function sessionFromToken(token) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const row = db
    .prepare(`
      SELECT s.*, ss.token_hash FROM staff_sessions ss
      JOIN staff s ON s.id = ss.staff_id
      WHERE ss.token_hash = ? AND s.active = 1
    `)
    .get(sha256(token));
  if (!row) return null;
  db.prepare('UPDATE staff_sessions SET last_seen_at = ? WHERE token_hash = ?').run(nowIso(), row.token_hash);
  return row;
}

const tokenOf = (req) => req.get('x-tarmaq-token') || (typeof req.query.token === 'string' ? req.query.token : '');

// ---- Права. Склад: только разрешённое; всё остальное закрыто ----
const WAREHOUSE_ALLOW = [
  ['GET', /^\/bootstrap$/],
  ['GET', /^\/events$/],
  ['GET', /^\/settings$/],
  ['GET', /^\/products$/],
  ['GET', /^\/products\/lookup$/],
  ['GET', /^\/products\/\d+\/history$/],
  ['PUT', /^\/products\/\d+$/],
  ['POST', /^\/products\/generate-barcode$/],
  ['POST', /^\/products\/\d+\/barcodes$/],
  ['POST', /^\/products\/\d+\/stock$/],
  ['POST', /^\/products\/\d+\/photo$/],
  ['DELETE', /^\/products\/\d+\/photo$/],
  ['GET', /^\/suppliers$/],
  ['POST', /^\/suppliers$/],
  ['GET', /^\/receipts$/],
  ['GET', /^\/receipts\/\d+$/],
  ['POST', /^\/receipts$/],
  ['PUT', /^\/receipts\/\d+$/],
  ['POST', /^\/receipts\/\d+\/(scan|items|items\/batch|submit|reopen|cancel)$/],
  ['PUT', /^\/receipts\/\d+\/items\/\d+$/],
  ['POST', /^\/receipts\/\d+\/items\/\d+\/photo$/],
  ['DELETE', /^\/receipts\/\d+\/items\/\d+\/photo$/],
  ['DELETE', /^\/receipts\/\d+\/items\/\d+$/],
  ['GET', /^\/orders$/],
  ['GET', /^\/orders\/by-qr$/],
  ['GET', /^\/orders\/\d+$/],
  ['POST', /^\/orders\/\d+\/(pick|scan|issue)$/],
  ['GET', /^\/barcode-lookup\/\d+(\/image)?$/]
];

// Офис: всё, кроме отчётов, настроек магазина и сотрудников
const OFFICE_DENY = [
  ['*', /^\/reports\//],
  ['PUT', /^\/settings$/],
  ['*', /^\/settings\/logo$/],
  ['*', /^\/staff(\/|$)/]
];

const matches = (rules, method, p) => rules.some(([m, re]) => (m === '*' || m === method) && re.test(p));

export function isAllowed(access, method, p) {
  if (access === 'owner') return true;
  if (access === 'office') return !matches(OFFICE_DENY, method, p);
  if (access === 'warehouse') return matches(WAREHOUSE_ALLOW, method, p);
  return false;
}

// Что складу не показываем: закуп, себестоимость, прибыль, долги
const HIDDEN_FOR_WAREHOUSE = new Set([
  'purchase_price',
  'cost_price',
  'total_cost',
  'unit_cost',
  'cost',
  'profit',
  'current_purchase',
  'debt'
]);
// А это склад не может менять, даже если пришлёт: цены ставит офис
const LOCKED_FOR_WAREHOUSE = new Set([
  'purchase_price',
  'cost_price',
  'wholesale_price',
  'bulk_price',
  'new_wholesale_price',
  'new_bulk_price',
  'debt',
  'paid_amount',
  'payment_method',
  'allow_zero_cost'
]);

function stripDeep(value, keys, depth = 0) {
  if (depth > 8 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (const v of value) stripDeep(v, keys, depth + 1);
    return value;
  }
  for (const k of Object.keys(value)) {
    if (keys.has(k)) delete value[k];
    else stripDeep(value[k], keys, depth + 1);
  }
  return value;
}

/** Проверка входа и прав для всех /api, кроме входа и публичного пропуска */
export function authMiddleware(req, res, next) {
  const p = req.path;
  if (p.startsWith('/auth/') || p.startsWith('/public/')) return next();
  if (!isAccessEnabled()) {
    req.staff = null;
    req.access = 'owner';
    return next();
  }
  const staff = sessionFromToken(tokenOf(req));
  if (!staff) {
    return res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Войдите под своим именем и PIN' });
  }
  req.staff = staff;
  req.access = staff.access;
  if (!isAllowed(staff.access, req.method, p)) {
    return res.status(403).json({
      error: 'FORBIDDEN',
      message: `Нет доступа для роли «${ACCESS_LABEL[staff.access] || staff.access}». Обратитесь к владельцу.`
    });
  }
  if (staff.access === 'warehouse') {
    if (req.body && typeof req.body === 'object') stripDeep(req.body, LOCKED_FOR_WAREHOUSE);
    const json = res.json.bind(res);
    // Копия, чтобы не испортить объекты, которые обработчик мог где-то держать в памяти
    res.json = (body) => json(body && typeof body === 'object' ? stripDeep(JSON.parse(JSON.stringify(body)), HIDDEN_FOR_WAREHOUSE) : body);
  }
  next();
}

function requireOwnerOrSetup(req) {
  if (!isAccessEnabled()) return;
  const staff = sessionFromToken(tokenOf(req));
  if (!staff) throw new HttpError(401, 'AUTH_REQUIRED', 'Войдите под своим именем и PIN');
  if (staff.access !== 'owner') throw new HttpError(403, 'FORBIDDEN', 'Сотрудниками управляет только владелец');
}

const activeOwnersCount = () => db.prepare("SELECT COUNT(*) AS n FROM staff WHERE active = 1 AND access = 'owner'").get().n;
const activeStaffCount = () => db.prepare('SELECT COUNT(*) AS n FROM staff WHERE active = 1').get().n;

function newSession(staffId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const t = nowIso();
  db.prepare('INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)').run(
    sha256(token),
    staffId,
    t,
    t
  );
  db.prepare('UPDATE staff SET last_login_at = ? WHERE id = ?').run(t, staffId);
  return token;
}

export function createAuthRoutes() {
  const router = express.Router();

  router.get('/auth/me', (req, res) => {
    const enabled = isAccessEnabled();
    const staff = enabled ? sessionFromToken(tokenOf(req)) : null;
    res.json({ enabled, staff: staff ? publicStaff(staff) : null });
  });

  // Плитки на экране входа: только имена и роли
  router.get('/auth/staff', (req, res) => {
    const rows = db.prepare('SELECT * FROM staff WHERE active = 1 ORDER BY access = \'owner\' DESC, name ASC').all();
    res.json({ enabled: isAccessEnabled(), staff: rows.map(publicStaff), company_name: getAllSettings().company_name || '' });
  });

  router.post('/auth/login', (req, res) => {
    const staffId = Number(req.body?.staff_id);
    const pin = String(req.body?.pin ?? '');
    const ipKey = `ip:${req.ip}`;
    const staffKey = `staff:${staffId}`;
    const wait = Math.max(lockedFor(ipKey), lockedFor(staffKey));
    if (wait > 0) {
      throw new HttpError(429, 'LOCKED', `Слишком много неверных PIN. Подождите ${Math.ceil(wait / 60000)} мин.`);
    }
    const s = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(staffId);
    const ok = s && crypto.timingSafeEqual(Buffer.from(hashPin(pin, s.pin_salt), 'hex'), Buffer.from(s.pin_hash, 'hex'));
    if (!ok) {
      noteFailure(ipKey, 15);
      noteFailure(staffKey);
      throw new HttpError(401, 'BAD_PIN', 'Неверный PIN');
    }
    failures.delete(ipKey);
    failures.delete(staffKey);
    res.json({ token: newSession(s.id), staff: publicStaff(s) });
  });

  router.post('/auth/logout', (req, res) => {
    const token = tokenOf(req);
    if (token) db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').run(sha256(token));
    res.json({ ok: true });
  });

  // ---- Управление сотрудниками: владелец (или кто угодно, пока доступ не включён — первая настройка) ----
  router.get('/staff', (req, res) => {
    requireOwnerOrSetup(req);
    const rows = db
      .prepare('SELECT id, name, access, active, created_at, last_login_at FROM staff ORDER BY active DESC, access = \'owner\' DESC, name ASC')
      .all();
    res.json({ enabled: isAccessEnabled(), staff: rows.map((r) => ({ ...r, access_label: ACCESS_LABEL[r.access] })) });
  });

  router.post('/staff', (req, res) => {
    requireOwnerOrSetup(req);
    const name = cleanStr(req.body?.name).slice(0, 60);
    const access = ACCESS_LEVELS.includes(req.body?.access) ? req.body.access : 'warehouse';
    const pin = String(req.body?.pin ?? '');
    if (!name) throw new HttpError(400, 'VALIDATION', 'Введите имя сотрудника');
    const pErr = pinError(pin);
    if (pErr) throw new HttpError(400, 'VALIDATION', pErr);
    if (!isAccessEnabled() && access !== 'owner') {
      throw new HttpError(400, 'OWNER_FIRST', 'Сначала задайте PIN владельца — иначе склад сможет открыть всё');
    }
    if (db.prepare('SELECT 1 FROM staff WHERE active = 1 AND LOWER(name) = LOWER(?)').get(name)) {
      throw new HttpError(409, 'DUPLICATE', `Сотрудник «${name}» уже есть`);
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const wasEnabled = isAccessEnabled();
    const info = db
      .prepare('INSERT INTO staff (name, access, pin_hash, pin_salt, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(name, access, hashPin(pin, salt), salt, nowIso());
    const id = Number(info.lastInsertRowid);
    const staff = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
    // Первый владелец сразу входит на этом устройстве, иначе он сам себе закроет доступ
    const token = !wasEnabled ? newSession(id) : undefined;
    res.status(201).json({ staff: publicStaff(staff), token });
  });

  router.put('/staff/:id', (req, res) => {
    requireOwnerOrSetup(req);
    const id = Number(req.params.id);
    const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Сотрудник не найден');
    const body = req.body || {};
    const name = body.name !== undefined ? cleanStr(body.name).slice(0, 60) : s.name;
    if (!name) throw new HttpError(400, 'VALIDATION', 'Введите имя сотрудника');
    const access = ACCESS_LEVELS.includes(body.access) ? body.access : s.access;
    const active = body.active !== undefined ? (body.active ? 1 : 0) : s.active;
    const losesOwner = s.access === 'owner' && s.active === 1 && (access !== 'owner' || active === 0);
    if (losesOwner && activeOwnersCount() <= 1 && activeStaffCount() > 1) {
      throw new HttpError(400, 'LAST_OWNER', 'Это единственный владелец. Сначала назначьте владельцем кого-то ещё.');
    }
    let pinHash = s.pin_hash;
    let salt = s.pin_salt;
    if (body.pin !== undefined && body.pin !== '') {
      const pErr = pinError(body.pin);
      if (pErr) throw new HttpError(400, 'VALIDATION', pErr);
      salt = crypto.randomBytes(16).toString('hex');
      pinHash = hashPin(body.pin, salt);
    }
    db.prepare('UPDATE staff SET name = ?, access = ?, active = ?, pin_hash = ?, pin_salt = ? WHERE id = ?').run(
      name,
      access,
      active,
      pinHash,
      salt,
      id
    );
    // Сменили PIN, роль или отключили — старые входы этого сотрудника больше не действуют
    if (pinHash !== s.pin_hash || access !== s.access || active === 0) {
      db.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').run(id);
    }
    res.json({ staff: publicStaff(db.prepare('SELECT * FROM staff WHERE id = ?').get(id)) });
  });

  router.delete('/staff/:id', (req, res) => {
    requireOwnerOrSetup(req);
    const id = Number(req.params.id);
    const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Сотрудник не найден');
    if (s.access === 'owner' && s.active === 1 && activeOwnersCount() <= 1 && activeStaffCount() > 1) {
      throw new HttpError(400, 'LAST_OWNER', 'Это единственный владелец. Сначала назначьте владельцем кого-то ещё.');
    }
    db.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').run(id);
    db.prepare('DELETE FROM staff WHERE id = ?').run(id);
    res.json({ ok: true, enabled: isAccessEnabled() });
  });

  return router;
}
