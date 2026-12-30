// Сотрудники: вход по номеру телефона и паролю, доступы и журнал «кто кому что выдал».
// Пока нет ни одного владельца — приложение открыто всем, как раньше.
// Как только владелец задал свой номер и пароль — каждое устройство входит под сотрудником, и сервер проверяет
// доступы сам, а не только прячет кнопки: без «Закуп и прибыль» закупочные цены не придут даже прямым запросом.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { db, getAllSettings, photosDir, runInTransaction } from './db.js';
import { HttpError, cleanStr } from './catalog.js';
import { reportRange } from './period.js';
import { broadcast, onlineStaffIds, signOutStaff } from './sse.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    access TEXT NOT NULL DEFAULT 'warehouse',
    pin_hash TEXT NOT NULL DEFAULT '',
    pin_salt TEXT NOT NULL DEFAULT '',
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
  -- Журнал доступа. Имена и номера — снимком на момент события: запись не «поплывёт», если сотрудника переименуют
  CREATE TABLE IF NOT EXISTS staff_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    action TEXT NOT NULL,
    actor_id INTEGER,
    actor_name TEXT,
    actor_role TEXT,
    target_id INTEGER,
    target_name TEXT,
    target_phone TEXT,
    before_json TEXT,
    after_json TEXT,
    note TEXT,
    ip TEXT,
    device TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_staff_audit_target ON staff_audit(target_id, id);
  -- Записи журнала нельзя ни исправить, ни удалить — даже владельцу и даже прямым запросом к базе через приложение
  CREATE TRIGGER IF NOT EXISTS staff_audit_no_update BEFORE UPDATE ON staff_audit
    BEGIN SELECT RAISE(ABORT, 'Журнал доступа нельзя изменять'); END;
  CREATE TRIGGER IF NOT EXISTS staff_audit_no_delete BEFORE DELETE ON staff_audit
    BEGIN SELECT RAISE(ABORT, 'Журнал доступа нельзя удалять'); END;
`);

// Новые колонки для баз, созданных до входа по телефону
{
  const cols = new Set(db.prepare('PRAGMA table_info(staff)').all().map((c) => c.name));
  const add = (name, sql) => {
    if (!cols.has(name)) db.exec(`ALTER TABLE staff ADD COLUMN ${name} ${sql}`);
  };
  add('phone', 'TEXT');
  add('password_hash', 'TEXT');
  add('password_salt', 'TEXT');
  add('perms', 'TEXT');
  add('created_by', 'INTEGER');
  add('updated_at', 'TEXT');
  add('photo', "TEXT NOT NULL DEFAULT ''");
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_phone_active ON staff(phone) WHERE active = 1 AND phone IS NOT NULL');
}

// ---- Роли и доступы ----
export const ROLES = ['owner', 'admin', 'office', 'warehouse'];
const ROLE_LABEL = { owner: 'Владелец', admin: 'Администратор', office: 'Офис и продажи', warehouse: 'Склад' };

/** Отдельные доступы. Каждый закрывает свою группу адресов API на сервере (см. RULES) */
export const PERMISSIONS = [
  'chat', 'manage_partners',
  'sales',
  'warehouse',
  'receiving',
  'catalog',
  'labels',
  'costs',
  'prices',
  'reports',
  'settings',
  'staff'
];
const PERM_LABEL = {
  chat: 'Чаты',
  manage_partners: 'Управление партнёрами',
  sales: 'Продажа и заказы',
  warehouse: 'Выдача со склада',
  receiving: 'Приёмка',
  catalog: 'Товары и остатки',
  labels: 'Печать этикеток',
  costs: 'Закуп и прибыль',
  prices: 'Цены, проведение приёмки и ревизии',
  reports: 'Отчёты',
  settings: 'Настройки магазина',
  staff: 'Сотрудники и доступы'
};

/** С чего начинается новый сотрудник этой роли; владелец/админ потом включает и выключает доступы поштучно */
export const ROLE_PRESETS = {
  owner: [...PERMISSIONS],
  admin: ['sales', 'warehouse', 'receiving', 'catalog', 'labels', 'costs', 'prices', 'settings', 'staff', 'chat', 'manage_partners'],
  office: ['sales', 'warehouse', 'receiving', 'catalog', 'labels', 'costs', 'prices', 'chat'],
  warehouse: ['warehouse', 'receiving', 'catalog', 'labels']
};

/** Привести набор доступов к правилам: известные ключи, «Цены» без «Закупа» не бывает, «Сотрудники» — только у админа */
function normalizePerms(role, list) {
  if (role === 'owner') return [...PERMISSIONS];
  const set = new Set((Array.isArray(list) ? list : []).filter((p) => PERMISSIONS.includes(p)));
  if (set.has('prices')) set.add('costs');
  if (set.has('manage_partners')) set.add('chat');
  if (role !== 'admin') set.delete('staff');
  return PERMISSIONS.filter((p) => set.has(p));
}

function permsOf(s) {
  if (!s) return [];
  if (s.access === 'owner') return [...PERMISSIONS];
  let list = null;
  try {
    list = s.perms ? JSON.parse(s.perms) : null;
  } catch {
    list = null;
  }
  return normalizePerms(s.access, list ?? ROLE_PRESETS[s.access] ?? []);
}

const nowIso = () => new Date().toISOString();
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hashSecret = (secret, salt) => crypto.scryptSync(String(secret), salt, 32).toString('hex');
const sameHash = (a, b) => {
  const x = Buffer.from(String(a || ''), 'hex');
  const y = Buffer.from(String(b || ''), 'hex');
  return x.length === 32 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---- Телефон: храним 11 цифр «77071234567», показываем «+7 707 123 45 67» ----
export function normalizePhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '8') d = `7${d.slice(1)}`;
  if (d.length === 10) d = `7${d}`;
  if (!/^7[1-9]\d{9}$/.test(d)) return null;
  return d;
}
export const formatPhone = (d) =>
  d && d.length === 11 ? `+7 ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7, 9)} ${d.slice(9)}` : d || '';

const SIMPLE_PASSWORDS = new Set([
  '123456', '1234567', '12345678', '123456789', '1234567890', '654321', '987654321', '000000', '111111',
  'qwerty', 'qwerty123', 'password', 'password1', 'йцукен', 'пароль', 'admin', 'admin123', 'tarmaq', '123123'
]);

function passwordError(pw, phone) {
  if (typeof pw !== 'string') return 'Введите пароль';
  const chars = [...pw];
  if (chars.length < 6) return 'В пароле нужно минимум 6 символов';
  if (chars.length > 64) return 'Пароль должен быть не длиннее 64 символов';
  if (!pw.trim()) return 'Пароль не может состоять из пробелов';
  if (/[\u0000-\u001f\u007f]/.test(pw)) return 'В пароле есть недопустимые символы';
  const low = pw.toLowerCase();
  if (SIMPLE_PASSWORDS.has(low) || /^(.)\1+$/u.test(pw) || '01234567890'.includes(pw) || '09876543210'.includes(pw)) {
    return 'Слишком простой пароль: его подберут за минуту';
  }
  const digits = pw.replace(/\D/g, '');
  if (phone && digits.length >= 6 && digits === pw && phone.endsWith(digits)) {
    return 'Пароль не должен совпадать с номером телефона';
  }
  return null;
}

export function isAccessEnabled() {
  return Boolean(db.prepare("SELECT 1 FROM staff WHERE active = 1 AND access = 'owner' LIMIT 1").get());
}

/** Старый вход по PIN: у сотрудника ещё нет пароля — после входа он обязан задать номер и пароль */
const needsPassword = (s) => !s.password_hash;

const publicStaff = (s) => ({
  id: s.id,
  name: s.name,
  access: s.access,
  access_label: ROLE_LABEL[s.access] || s.access,
  phone: s.phone || null,
  photo: s.photo || '',
  perms: permsOf(s),
  needs_password: needsPassword(s)
});

function removeStaffPhotoFile(photo) {
  const name = String(photo || '').replace(/^\/photos\//, '');
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return;
  try {
    fs.unlinkSync(path.join(photosDir, name));
  } catch {
    // файла уже нет
  }
}

function saveStaffPhotoData(staffId, dataUrl, prevPhoto = '') {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw new HttpError(400, 'VALIDATION', 'Нужна картинка JPEG, PNG или WebP');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 3 * 1024 * 1024) throw new HttpError(400, 'VALIDATION', 'Фото больше 3 МБ. Выберите поменьше');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const file = `st${staffId}-${Date.now().toString(36)}.${ext}`;
  fs.writeFileSync(path.join(photosDir, file), buf);
  removeStaffPhotoFile(prevPhoto);
  return `/photos/${file}`;
}

// ---- Журнал ----
const deviceOf = (req) => String(req?.get?.('user-agent') || '').slice(0, 200) || null;
const snapshot = (s) =>
  s && {
    name: s.name,
    phone: s.phone || null,
    role: s.access,
    perms: permsOf(s),
    active: s.active ? 1 : 0
  };

/**
 * Одна запись журнала. actor — кто сделал (строка staff или null для «первой настройки»/сброса с компьютера).
 * Пароли и их хэши сюда не попадают никогда.
 */
export function audit({ req = null, action, actor = null, actorName = null, target = null, targetName = null, targetPhone = null, before = null, after = null, note = null }) {
  db.prepare(`
    INSERT INTO staff_audit (at, action, actor_id, actor_name, actor_role, target_id, target_name, target_phone, before_json, after_json, note, ip, device)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    nowIso(),
    action,
    actor?.id ?? null,
    actor?.name ?? actorName,
    actor?.access ?? null,
    target?.id ?? null,
    target?.name ?? targetName,
    target?.phone ?? targetPhone,
    before ? JSON.stringify(before) : null,
    after ? JSON.stringify(after) : null,
    note,
    req ? String(req.ip || '').slice(0, 60) : null,
    deviceOf(req)
  );
}

// ---- Защита от подбора: 5 ошибок по номеру или 15 с одного устройства — пауза 5 минут ----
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
  if (failures.size > 5000) failures.clear();
}
function checkLock(keys) {
  const wait = Math.max(...keys.map(lockedFor));
  if (wait > 0) {
    throw new HttpError(429, 'LOCKED', `Слишком много неверных попыток. Подождите ${Math.ceil(wait / 60000)} мин.`);
  }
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

const onlyLabelTemplate = (body) => {
  const keys = Object.keys(body && typeof body === 'object' ? body : {});
  return keys.length === 1 && keys[0] === 'label_template';
};

// ---- Какой доступ нужен для какого адреса. null — любой вошедший. Не нашли правило — только владелец ----
const RULES = [
  ['*', /^\/chat\/(companies|partnerships)(\/|$)/, 'manage_partners'],
  ['*', /^\/chat\//, 'chat'],
  ['GET', /^\/bootstrap$/, null],
  ['GET', /^\/events$/, null],
  ['GET', /^\/settings$/, null],
  // Макет этикетки настраивает тот, кто её печатает. Всё остальное — только с доступом к настройкам
  ['PUT', /^\/settings$/, (body) => (onlyLabelTemplate(body) ? ['labels', 'settings'] : 'settings')],
  ['*', /^\/settings\/logo$/, 'settings'],

  ['GET', /^\/products$/, null],
  ['GET', /^\/products\/lookup$/, null],
  ['GET', /^\/products\/\d+\/history$/, null],
  ['GET', /^\/barcode-lookup\/[^/]+(\/image)?$/, null],
  ['GET', /^\/barcode-base$/, null],
  ['POST', /^\/barcode-lookup\/batch$/, ['prices', 'catalog', 'receiving']],
  ['POST', /^\/products\/generate-barcode$/, ['catalog', 'receiving', 'prices']],
  ['PUT', /^\/products\/\d+$/, 'catalog'],
  ['POST', /^\/products\/\d+\/(barcodes|stock|photo)$/, 'catalog'],
  ['DELETE', /^\/products\/\d+\/photo$/, 'catalog'],
  ['POST', /^\/products$/, 'prices'],
  ['POST', /^\/products\/import$/, 'prices'],
  ['DELETE', /^\/products\/\d+$/, 'prices'],

  ['GET', /^\/clients$/, 'sales'],
  ['POST', /^\/clients$/, 'sales'],
  ['PUT', /^\/clients\/\d+$/, 'sales'],
  ['GET', /^\/clients\/\d+\/(prices|ledger)$/, 'sales'],
  ['PUT', /^\/clients\/\d+\/prices$/, 'prices'],
  ['POST', /^\/clients\/\d+\/repay$/, 'sales'],

  ['GET', /^\/orders$/, null],
  ['GET', /^\/orders\/by-qr$/, ['sales', 'warehouse']],
  ['GET', /^\/orders\/\d+$/, null],
  ['POST', /^\/orders$/, 'sales'],
  ['POST', /^\/orders\/\d+\/(payment|cancel)$/, 'sales'],
  ['POST', /^\/orders\/\d+\/(pick|scan|issue)$/, 'warehouse'],

  ['GET', /^\/suppliers$/, null],
  ['POST', /^\/suppliers$/, ['receiving', 'prices']],
  ['PUT', /^\/suppliers\/\d+$/, 'prices'],
  ['GET', /^\/suppliers\/\d+\/ledger$/, 'costs'],
  ['POST', /^\/suppliers\/\d+\/pay$/, 'costs'],

  ['GET', /^\/receipts$/, null],
  ['GET', /^\/receipts\/\d+$/, null],
  ['POST', /^\/receipts$/, 'receiving'],
  ['PUT', /^\/receipts\/\d+$/, 'receiving'],
  ['DELETE', /^\/receipts\/\d+$/, 'receiving'],
  ['POST', /^\/receipts\/\d+\/(scan|items|items\/batch|submit|reopen|cancel)$/, 'receiving'],
  ['PUT', /^\/receipts\/\d+\/items\/\d+$/, 'receiving'],
  ['POST', /^\/receipts\/\d+\/items\/\d+\/photo$/, 'receiving'],
  ['DELETE', /^\/receipts\/\d+\/items\/\d+(\/photo)?$/, 'receiving'],
  ['POST', /^\/receipts\/\d+\/(post|unpost)$/, 'prices'],

  // Считает склад, а исправляет остатки тот, кто проводит и приёмки
  ['GET', /^\/stocktakes(\/\d+)?$/, 'catalog'],
  ['POST', /^\/stocktakes$/, 'catalog'],
  ['POST', /^\/stocktakes\/\d+\/(count|submit|reopen|cancel)$/, 'catalog'],
  ['DELETE', /^\/stocktakes\/\d+\/items\/\d+$/, 'catalog'],
  ['POST', /^\/stocktakes\/\d+\/(post|unpost)$/, 'prices'],

  ['*', /^\/reports\//, 'reports'],
  ['*', /^\/staff(\/|$)/, 'staff']
];

/** Можно ли сотруднику с этими доступами этот запрос. Возвращает нужный доступ, если нельзя */
export function missingPerm(role, perms, method, p, body) {
  if (role === 'owner') return null;
  const rule = RULES.find(([m, re]) => (m === '*' || m === method) && re.test(p));
  if (!rule) return 'owner';
  const need = typeof rule[2] === 'function' ? rule[2](body) : rule[2];
  if (need === null) return null;
  const anyOf = Array.isArray(need) ? need : [need];
  return anyOf.some((x) => perms.includes(x)) ? null : anyOf[0];
}

// Без «Закуп и прибыль» не показываем закуп, себестоимость, прибыль
const HIDDEN_WITHOUT_COSTS = ['purchase_price', 'cost_price', 'total_cost', 'unit_cost', 'cost', 'profit', 'current_purchase', 'short_sum', 'over_sum'];
// Без «Цен» эти поля нельзя поменять, даже если прислать
const LOCKED_WITHOUT_PRICES = [
  'purchase_price',
  'cost_price',
  'wholesale_price',
  'bulk_price',
  'new_wholesale_price',
  'new_bulk_price',
  'allow_zero_cost'
];
// Долги и оплата — дело продаж
const LOCKED_WITHOUT_SALES = ['debt', 'paid_amount', 'payment_method'];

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

/** Проверка входа и доступов для всех /api, кроме входа и публичного пропуска */
export function authMiddleware(req, res, next) {
  const p = req.path;
  if (p.startsWith('/auth/') || p.startsWith('/public/')) return next();
  if (!isAccessEnabled()) {
    req.staff = null;
    req.access = 'owner';
    req.perms = [...PERMISSIONS];
    return next();
  }
  const staff = sessionFromToken(tokenOf(req));
  if (!staff) {
    return res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Войдите по номеру телефона и паролю' });
  }
  if (needsPassword(staff)) {
    return res.status(403).json({ error: 'SET_PASSWORD', message: 'Сначала задайте свой номер телефона и пароль' });
  }
  const perms = permsOf(staff);
  req.staff = staff;
  req.access = staff.access;
  req.perms = perms;
  const missing = missingPerm(staff.access, perms, req.method, p, req.body);
  if (missing) {
    const what = missing === 'owner' ? 'только у владельца' : `нужен доступ «${PERM_LABEL[missing]}»`;
    return res.status(403).json({
      error: 'FORBIDDEN',
      message: `Нет доступа: ${what}. Обратитесь к владельцу или администратору.`
    });
  }
  const locked = new Set([
    ...(perms.includes('prices') ? [] : LOCKED_WITHOUT_PRICES),
    ...(perms.includes('sales') ? [] : LOCKED_WITHOUT_SALES)
  ]);
  if (locked.size && req.body && typeof req.body === 'object') stripDeep(req.body, locked);
  // Кто сделал — берём из входа, а не из присланного: в истории товара, приёмки и выдачи имя всегда настоящее
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    req.body.user_name = staff.name;
    req.body.issued_by = staff.name;
    // Накладную, набранную без сети, мог отправить уже другой сотрудник: имя продавца в ней остаётся
    if (!String(req.body.seller_name || '').trim()) req.body.seller_name = staff.name;
  }
  const hidden = new Set([
    ...(perms.includes('costs') ? [] : HIDDEN_WITHOUT_COSTS),
    ...(perms.includes('sales') || perms.includes('costs') ? [] : ['debt'])
  ]);
  if (hidden.size) {
    const json = res.json.bind(res);
    // Копия, чтобы не испортить объекты, которые обработчик мог где-то держать в памяти
    res.json = (body) => json(body && typeof body === 'object' ? stripDeep(JSON.parse(JSON.stringify(body)), hidden) : body);
  }
  next();
}

// ---- Кто кем управляет ----
// Владелец — всеми. Администратор с доступом «Сотрудники» — только офисом и складом,
// и выдаёт только те доступы, которые есть у него самого. Себя никто не правит через этот список.
function managerOf(req) {
  if (!isAccessEnabled()) return { setup: true, staff: null, perms: [...PERMISSIONS] };
  const staff = sessionFromToken(tokenOf(req));
  if (!staff) throw new HttpError(401, 'AUTH_REQUIRED', 'Войдите по номеру телефона и паролю');
  if (needsPassword(staff)) throw new HttpError(403, 'SET_PASSWORD', 'Сначала задайте свой номер телефона и пароль');
  const perms = permsOf(staff);
  if (staff.access !== 'owner' && !perms.includes('staff')) {
    throw new HttpError(403, 'FORBIDDEN', 'Сотрудниками управляют владелец и администратор с доступом «Сотрудники и доступы»');
  }
  return { setup: false, staff, perms };
}

const isOwnerMgr = (mgr) => mgr.setup || mgr.staff?.access === 'owner';

/** Роли, которые этот управляющий может назначать */
const grantableRoles = (mgr) => (isOwnerMgr(mgr) ? ROLES : ['office', 'warehouse']);

/** Почему управляющий не может менять этого сотрудника, или null */
function cannotManage(mgr, target) {
  if (isOwnerMgr(mgr)) return null;
  if (target.id === mgr.staff.id) return 'Свои доступы может поменять только владелец';
  if (target.access === 'owner' || target.access === 'admin') return 'Владельцев и администраторов меняет только владелец';
  const extra = permsOf(target).filter((p) => !mgr.perms.includes(p));
  if (extra.length) return `У сотрудника есть доступы, которых нет у вас: ${extra.map((p) => PERM_LABEL[p]).join(', ')}`;
  return null;
}

/** Проверить, что выдаваемые доступы не больше своих */
function checkGrant(mgr, role, perms) {
  if (!grantableRoles(mgr).includes(role)) {
    throw new HttpError(403, 'FORBIDDEN', `Роль «${ROLE_LABEL[role]}» может назначить только владелец`);
  }
  if (isOwnerMgr(mgr)) return;
  const extra = perms.filter((p) => !mgr.perms.includes(p));
  if (extra.length) {
    throw new HttpError(403, 'FORBIDDEN', `Нельзя выдать доступ, которого нет у вас: ${extra.map((p) => PERM_LABEL[p]).join(', ')}`);
  }
}

const activeOwnersCount = () => db.prepare("SELECT COUNT(*) AS n FROM staff WHERE active = 1 AND access = 'owner'").get().n;
const activeStaffCount = () => db.prepare('SELECT COUNT(*) AS n FROM staff WHERE active = 1').get().n;

function phoneTaken(phone, exceptId = 0) {
  return db.prepare('SELECT id, name FROM staff WHERE active = 1 AND phone = ? AND id <> ?').get(phone, exceptId);
}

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

const getStaff = (id) => db.prepare('SELECT * FROM staff WHERE id = ?').get(id);

function readName(v) {
  const name = cleanStr(v).replace(/\s+/g, ' ').slice(0, 60);
  if (!name) throw new HttpError(400, 'VALIDATION', 'Введите имя сотрудника');
  return name;
}
function readPhone(v) {
  const phone = normalizePhone(v);
  if (!phone) throw new HttpError(400, 'VALIDATION', 'Номер телефона: +7 и 10 цифр, например +7 707 123 45 67');
  return phone;
}
function readPassword(v, phone) {
  const err = passwordError(v, phone);
  if (err) throw new HttpError(400, 'VALIDATION', err);
  const salt = crypto.randomBytes(16).toString('hex');
  return { hash: hashSecret(v, salt), salt };
}

export function createAuthRoutes() {
  const router = express.Router();

  router.get('/auth/me', (req, res) => {
    const enabled = isAccessEnabled();
    const staff = enabled ? sessionFromToken(tokenOf(req)) : null;
    res.json({ enabled, staff: staff ? publicStaff(staff) : null });
  });

  // Экран входа: название компании и, на время перехода, кто ещё входит по старому PIN.
  // Список всех сотрудников наружу больше не отдаём.
  router.get('/auth/staff', (req, res) => {
    const legacy = db
      .prepare("SELECT * FROM staff WHERE active = 1 AND password_hash IS NULL AND pin_hash <> '' ORDER BY access = 'owner' DESC, name ASC")
      .all()
      .map((s) => ({ id: s.id, name: s.name, access: s.access, access_label: ROLE_LABEL[s.access] || s.access }));
    res.json({ enabled: isAccessEnabled(), legacy, company_name: getAllSettings().company_name || '' });
  });

  router.post('/auth/login', (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 200) : '';
    const ipKey = `ip:${req.ip}`;
    const phoneKey = `phone:${phone || String(req.body?.phone ?? '').slice(0, 30)}`;
    checkLock([ipKey, phoneKey]);
    const s = phone ? db.prepare('SELECT * FROM staff WHERE active = 1 AND phone = ?').get(phone) : null;
    // Хэш считаем и для несуществующего номера — по времени ответа не понять, есть ли такой сотрудник
    const ok = sameHash(hashSecret(password, s?.password_salt || 'tarmaq-no-user'), s?.password_hash || '');
    if (!ok) {
      noteFailure(ipKey, 15);
      noteFailure(phoneKey);
      audit({
        req,
        action: 'login_failed',
        target: s || null,
        targetPhone: phone,
        note: s ? 'Неверный пароль' : 'Номер не найден'
      });
      throw new HttpError(401, 'BAD_LOGIN', 'Неверный номер или пароль');
    }
    failures.delete(ipKey);
    failures.delete(phoneKey);
    const token = newSession(s.id);
    audit({ req, action: 'login', actor: s, target: s });
    res.json({ token, staff: publicStaff(getStaff(s.id)) });
  });

  // Старый вход по PIN — только для тех, кому ещё не задали пароль. Сразу после входа — задать номер и пароль.
  router.post('/auth/login-pin', (req, res) => {
    const staffId = Number(req.body?.staff_id);
    const pin = String(req.body?.pin ?? '').slice(0, 20);
    const ipKey = `ip:${req.ip}`;
    const staffKey = `staff:${staffId}`;
    checkLock([ipKey, staffKey]);
    const s = db.prepare("SELECT * FROM staff WHERE id = ? AND active = 1 AND password_hash IS NULL AND pin_hash <> ''").get(staffId);
    const ok = s && sameHash(hashSecret(pin, s.pin_salt), s.pin_hash);
    if (!ok) {
      noteFailure(ipKey, 15);
      noteFailure(staffKey);
      if (s) audit({ req, action: 'login_failed', target: s, note: 'Неверный PIN (старый вход)' });
      throw new HttpError(401, 'BAD_PIN', 'Неверный PIN');
    }
    failures.delete(ipKey);
    failures.delete(staffKey);
    const token = newSession(s.id);
    audit({ req, action: 'login', actor: s, target: s, note: 'Старый вход по PIN' });
    res.json({ token, staff: publicStaff(s) });
  });

  // Свой номер и пароль: первый раз после старого PIN — без текущего пароля, потом — только с ним
  router.post('/auth/credentials', (req, res) => {
    const me = sessionFromToken(tokenOf(req));
    if (!me) throw new HttpError(401, 'AUTH_REQUIRED', 'Войдите по номеру телефона и паролю');
    const first = needsPassword(me);
    if (!first) {
      const current = typeof req.body?.current_password === 'string' ? req.body.current_password.slice(0, 200) : '';
      const key = `self:${me.id}`;
      checkLock([key]);
      if (!sameHash(hashSecret(current, me.password_salt), me.password_hash)) {
        noteFailure(key);
        throw new HttpError(400, 'BAD_PASSWORD', 'Текущий пароль введён неверно');
      }
      failures.delete(key);
    }
    const phone = req.body?.phone !== undefined ? readPhone(req.body.phone) : me.phone;
    if (!phone) throw new HttpError(400, 'VALIDATION', 'Введите номер телефона');
    const taken = phoneTaken(phone, me.id);
    if (taken) throw new HttpError(409, 'DUPLICATE', 'Этот номер уже занят другим сотрудником');
    const pw = readPassword(req.body?.password, phone);
    const token = runInTransaction(() => {
      const before = snapshot(me);
      db.prepare("UPDATE staff SET phone = ?, password_hash = ?, password_salt = ?, pin_hash = '', pin_salt = '', updated_at = ? WHERE id = ?").run(
        phone,
        pw.hash,
        pw.salt,
        nowIso(),
        me.id
      );
      const after = getStaff(me.id);
      audit({
        req,
        action: first ? 'credentials_set' : 'password_changed_self',
        actor: me,
        target: after,
        before: first || before.phone !== after.phone ? { phone: before.phone } : null,
        after: first || before.phone !== after.phone ? { phone: after.phone } : null
      });
      // Все прочие входы закрываем, этому устройству выдаём новый
      db.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').run(me.id);
      return newSession(me.id);
    });
    signOutStaff(me.id, me.token_hash);
    res.json({ token, staff: publicStaff(getStaff(me.id)) });
  });

  router.post('/auth/logout', (req, res) => {
    const token = tokenOf(req);
    if (token) db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').run(sha256(token));
    res.json({ ok: true });
  });

  // Своё фото профиля может обновить или убрать любой вошедший сотрудник
  router.post('/auth/photo', (req, res) => {
    const me = sessionFromToken(tokenOf(req));
    if (!me) throw new HttpError(401, 'AUTH_REQUIRED', 'Войдите по номеру телефона и паролю');
    const url = saveStaffPhotoData(me.id, req.body?.data, me.photo);
    db.prepare('UPDATE staff SET photo = ?, updated_at = ? WHERE id = ?').run(url, nowIso(), me.id);
    broadcast('staff_online', {});
    res.json({ staff: publicStaff(getStaff(me.id)) });
  });

  router.delete('/auth/photo', (req, res) => {
    const me = sessionFromToken(tokenOf(req));
    if (!me) throw new HttpError(401, 'AUTH_REQUIRED', 'Войдите по номеру телефона и паролю');
    removeStaffPhotoFile(me.photo);
    db.prepare("UPDATE staff SET photo = '', updated_at = ? WHERE id = ?").run(nowIso(), me.id);
    broadcast('staff_online', {});
    res.json({ staff: publicStaff(getStaff(me.id)) });
  });

  // ---- Управление сотрудниками ----
  const listRow = (mgr) => (r) => {
    const reason = cannotManage(mgr, r);
    return {
      id: r.id,
      name: r.name,
      phone: r.phone || null,
      photo: r.photo || '',
      access: r.access,
      access_label: ROLE_LABEL[r.access],
      perms: permsOf(r),
      active: r.active,
      needs_password: needsPassword(r),
      created_at: r.created_at,
      created_by_name: r.created_by_name || null,
      last_login_at: r.last_login_at,
      can_manage: !reason,
      cannot_manage_reason: reason
    };
  };

  /**
   * Что каждый сделал за период. В накладных, выдаче и приёмке записано имя, а не номер сотрудника,
   * поэтому тёзкам цифры не приписываем: лучше не показать, чем показать чужое.
   * Суммы — только тому, кому открыты отчёты: эти адреса идут мимо общей проверки доступов.
   */
  const workOf = (rows, period, withSums) => {
    const { sqlFrom, sqlTo } = reportRange({ period });
    const now = new Map();
    for (const r of rows) {
      const list = now.get(r.name) || [];
      now.set(r.name, [...list, r]);
    }
    const byName = new Map();
    for (const [name, list] of now) {
      const active = list.filter((r) => r.active);
      const pick = active.length ? active : list;
      byName.set(name, pick.length === 1 ? pick[0].id : null);
    }
    // Переименовали — то, что сделано под прежним именем, остаётся за этим же человеком.
    // Прежнее имя носит кто-то ещё — за период с переименованием продажи двоих перемешаны, не показываем никому
    for (const a of db.prepare("SELECT at, target_id, before_json, after_json FROM staff_audit WHERE action = 'profile_changed' AND before_json IS NOT NULL").all()) {
      let was = '';
      let became = '';
      try {
        was = JSON.parse(a.before_json).name || '';
        became = JSON.parse(a.after_json).name || '';
      } catch {
        /* запись без имени */
      }
      if (!was || was === became) continue;
      if (now.has(was)) {
        if (a.at >= sqlFrom && now.get(was).some((r) => r.id !== a.target_id)) byName.set(was, null);
        continue;
      }
      byName.set(was, byName.has(was) && byName.get(was) !== a.target_id ? null : a.target_id);
    }
    const work = new Map();
    const other = { sales: 0, sum: 0 };
    const total = { sales: 0, sum: 0 };
    const add = (name, patch) => {
      const id = byName.get(name);
      if (!id) return false;
      const w = work.get(id) || { sales: 0, sum: 0, issued: 0, receipts: 0 };
      for (const [k, v] of Object.entries(patch)) w[k] += v;
      work.set(id, w);
      return true;
    };
    const range = [sqlFrom, sqlTo];
    for (const o of db
      .prepare("SELECT seller_name AS name, COUNT(*) AS n, SUM(total_amount) AS sum FROM orders WHERE status <> 'cancelled' AND created_at BETWEEN ? AND ? GROUP BY seller_name")
      .all(...range)) {
      total.sales += o.n;
      total.sum += o.sum || 0;
      if (!add(o.name, { sales: o.n, sum: o.sum || 0 })) {
        other.sales += o.n;
        other.sum += o.sum || 0;
      }
    }
    for (const o of db
      .prepare("SELECT issued_by AS name, COUNT(*) AS n FROM orders WHERE status = 'issued' AND issued_at BETWEEN ? AND ? GROUP BY issued_by")
      .all(...range)) {
      add(o.name, { issued: o.n });
    }
    for (const o of db
      .prepare("SELECT created_by AS name, COUNT(*) AS n FROM receipts WHERE status <> 'cancelled' AND created_at BETWEEN ? AND ? GROUP BY created_by")
      .all(...range)) {
      add(o.name, { receipts: o.n });
    }
    const clean = (w) => (withSums ? w : { ...w, sum: undefined });
    return {
      of: (r) => (byName.get(r.name) === r.id ? clean(work.get(r.id) || { sales: 0, sum: 0, issued: 0, receipts: 0 }) : null),
      other: clean(other),
      total: clean(total)
    };
  };

  router.get('/staff', (req, res) => {
    const mgr = managerOf(req);
    const rows = db
      .prepare(`
        SELECT s.*, c.name AS created_by_name FROM staff s LEFT JOIN staff c ON c.id = s.created_by
        ORDER BY s.active DESC, s.access = 'owner' DESC, s.access = 'admin' DESC, s.name ASC
      `)
      .all();
    const period = ['day', 'week', 'month'].includes(req.query.period) ? req.query.period : 'day';
    const work = workOf(rows, period, mgr.perms.includes('reports'));
    const online = onlineStaffIds();
    const seen = new Map(
      db.prepare('SELECT staff_id, MAX(last_seen_at) AS at FROM staff_sessions GROUP BY staff_id').all().map((r) => [r.staff_id, r.at])
    );
    const row = listRow(mgr);
    res.json({
      enabled: isAccessEnabled(),
      staff: rows.map((r) => ({
        ...row(r),
        online: Boolean(r.active) && online.has(r.id),
        last_seen_at: seen.get(r.id) || r.last_login_at || null,
        work: work.of(r)
      })),
      period,
      total: work.total,
      other: work.other,
      me: { id: mgr.staff?.id ?? null, perms: mgr.perms, roles: grantableRoles(mgr) },
      presets: ROLE_PRESETS
    });
  });

  router.post('/staff', (req, res) => {
    const mgr = managerOf(req);
    const body = req.body || {};
    const name = readName(body.name);
    const phone = readPhone(body.phone);
    const role = ROLES.includes(body.access) ? body.access : 'warehouse';
    if (mgr.setup && role !== 'owner') {
      throw new HttpError(400, 'OWNER_FIRST', 'Сначала задайте вход владельца, иначе склад сможет открыть всё');
    }
    const perms = normalizePerms(role, Array.isArray(body.perms) ? body.perms : ROLE_PRESETS[role]);
    checkGrant(mgr, role, perms);
    const pw = readPassword(body.password, phone);
    const taken = phoneTaken(phone);
    if (taken) throw new HttpError(409, 'DUPLICATE', `Номер ${formatPhone(phone)} уже у сотрудника «${taken.name}»`);

    const result = runInTransaction(() => {
      const t = nowIso();
      const info = db
        .prepare(`
          INSERT INTO staff (name, access, pin_hash, pin_salt, phone, password_hash, password_salt, perms, created_by, created_at, updated_at)
          VALUES (?, ?, '', '', ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(name, role, phone, pw.hash, pw.salt, JSON.stringify(perms), mgr.staff?.id ?? null, t, t);
      const id = Number(info.lastInsertRowid);
      if (body.photo) {
        const url = saveStaffPhotoData(id, body.photo);
        db.prepare('UPDATE staff SET photo = ? WHERE id = ?').run(url, id);
      }
      const staff = getStaff(id);
      audit({
        req,
        action: mgr.setup ? 'setup_owner' : 'created',
        actor: mgr.staff || staff,
        target: staff,
        after: snapshot(staff),
        note: mgr.setup ? 'Первая настройка: вход по телефону включён' : null
      });
      // После сброса владельца новая учётная запись не наследует ключ переписки.
      if (mgr.setup && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chat_installation'").get()) {
        db.exec('DELETE FROM chat_installation');
      }
      // Первый владелец сразу входит на этом устройстве, иначе он сам себе закроет доступ
      return { staff, token: mgr.setup ? newSession(staff.id) : undefined };
    });
    broadcast('staff_online', {});
    res.status(201).json({ staff: publicStaff(result.staff), token: result.token });
  });

  // Фото сотрудника: управляющий (или сам сотрудник) загружает уменьшенный снимок
  router.post('/staff/:id/photo', (req, res) => {
    const id = Number(req.params.id);
    const s = getStaff(id);
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Сотрудник не найден');
    const me = sessionFromToken(tokenOf(req));
    if (!me || me.id !== id) {
      const mgr = managerOf(req);
      const reason = cannotManage(mgr, s);
      if (reason) throw new HttpError(403, 'FORBIDDEN', reason);
    }
    const url = saveStaffPhotoData(id, req.body?.data, s.photo);
    db.prepare('UPDATE staff SET photo = ?, updated_at = ? WHERE id = ?').run(url, nowIso(), id);
    broadcast('staff_online', {});
    res.json({ staff: publicStaff(getStaff(id)) });
  });

  router.delete('/staff/:id/photo', (req, res) => {
    const id = Number(req.params.id);
    const s = getStaff(id);
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Сотрудник не найден');
    const me = sessionFromToken(tokenOf(req));
    if (!me || me.id !== id) {
      const mgr = managerOf(req);
      const reason = cannotManage(mgr, s);
      if (reason) throw new HttpError(403, 'FORBIDDEN', reason);
    }
    removeStaffPhotoFile(s.photo);
    db.prepare("UPDATE staff SET photo = '', updated_at = ? WHERE id = ?").run(nowIso(), id);
    broadcast('staff_online', {});
    res.json({ staff: publicStaff(getStaff(id)) });
  });

  router.put('/staff/:id', (req, res) => {
    const mgr = managerOf(req);
    const id = Number(req.params.id);
    const s = getStaff(id);
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Сотрудник не найден');
    const reason = cannotManage(mgr, s);
    if (reason) throw new HttpError(403, 'FORBIDDEN', reason);
    const body = req.body || {};

    const name = body.name !== undefined ? readName(body.name) : s.name;
    const phone = body.phone !== undefined ? readPhone(body.phone) : s.phone;
    const role = body.access !== undefined ? (ROLES.includes(body.access) ? body.access : s.access) : s.access;
    // Сменили роль без списка доступов — берём набор этой роли
    const permsInput = Array.isArray(body.perms) ? body.perms : role !== s.access ? ROLE_PRESETS[role] : permsOf(s);
    const perms = normalizePerms(role, permsInput);
    const active = body.active !== undefined ? (body.active ? 1 : 0) : s.active;
    if (role !== s.access || JSON.stringify(perms) !== JSON.stringify(permsOf(s))) checkGrant(mgr, role, perms);
    if (mgr.staff && id === mgr.staff.id && (role !== 'owner' || !active)) {
      throw new HttpError(400, 'SELF', 'Нельзя снять с себя роль владельца или отключить себя. Это может сделать другой владелец.');
    }
    const losesOwner = s.access === 'owner' && s.active === 1 && (role !== 'owner' || active === 0);
    if (losesOwner && activeOwnersCount() <= 1) {
      throw new HttpError(400, 'LAST_OWNER', 'Это единственный владелец. Сначала назначьте владельцем кого-то ещё.');
    }
    if (active && phone) {
      const taken = phoneTaken(phone, id);
      if (taken) throw new HttpError(409, 'DUPLICATE', `Номер ${formatPhone(phone)} уже у сотрудника «${taken.name}»`);
    }
    if (active && !s.active && !phone) {
      throw new HttpError(400, 'VALIDATION', 'Чтобы включить сотрудника, укажите его номер телефона');
    }
    const newPassword = body.password !== undefined && body.password !== '' ? readPassword(body.password, phone) : null;

    let signOut = null;
    runInTransaction(() => {
      const before = snapshot(s);
      db.prepare('UPDATE staff SET name = ?, phone = ?, access = ?, perms = ?, active = ?, updated_at = ? WHERE id = ?').run(
        name,
        phone,
        role,
        JSON.stringify(perms),
        active,
        nowIso(),
        id
      );
      if (newPassword) {
        db.prepare("UPDATE staff SET password_hash = ?, password_salt = ?, pin_hash = '', pin_salt = '' WHERE id = ?").run(
          newPassword.hash,
          newPassword.salt,
          id
        );
      }
      const after = snapshot(getStaff(id));
      const actor = mgr.staff;
      const target = getStaff(id);
      // Одна запись на каждое осмысленное изменение — так журнал читается без расшифровки
      if (before.active !== after.active) {
        audit({ req, action: after.active ? 'activated' : 'deactivated', actor, target });
      }
      if (before.role !== after.role || JSON.stringify(before.perms) !== JSON.stringify(after.perms)) {
        audit({
          req,
          action: 'access_changed',
          actor,
          target,
          before: { role: before.role, perms: before.perms },
          after: { role: after.role, perms: after.perms }
        });
      }
      if (before.name !== after.name || before.phone !== after.phone) {
        audit({
          req,
          action: 'profile_changed',
          actor,
          target,
          before: { name: before.name, phone: before.phone },
          after: { name: after.name, phone: after.phone }
        });
      }
      if (newPassword) audit({ req, action: 'password_reset', actor, target });
      // Сменили пароль, номер, доступы или отключили — старые входы этого сотрудника больше не действуют
      // Себя (владелец правит свою карточку) не выкидываем с этого устройства — только с остальных
      if (newPassword || before.phone !== after.phone || before.role !== after.role || JSON.stringify(before.perms) !== JSON.stringify(after.perms) || !after.active) {
        signOut = mgr.staff && id === mgr.staff.id ? sha256(tokenOf(req)) : '';
        db.prepare('DELETE FROM staff_sessions WHERE staff_id = ? AND token_hash <> ?').run(id, signOut);
      }
    });
    if (signOut !== null) signOutStaff(id, signOut);
    res.json({ staff: publicStaff(getStaff(id)) });
  });

  // Удаления нет: сотрудник отключается, а его история в журнале остаётся с именем и номером
  router.delete('/staff/:id', (req, res) => {
    const mgr = managerOf(req);
    const id = Number(req.params.id);
    const s = getStaff(id);
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Сотрудник не найден');
    const reason = cannotManage(mgr, s);
    if (reason) throw new HttpError(403, 'FORBIDDEN', reason);
    if (!s.active) return res.json({ ok: true, enabled: isAccessEnabled() });
    if (mgr.staff && id === mgr.staff.id && activeStaffCount() > 1) {
      throw new HttpError(400, 'SELF', 'Нельзя отключить себя. Это может сделать другой владелец.');
    }
    if (s.access === 'owner' && activeOwnersCount() <= 1 && activeStaffCount() > 1) {
      throw new HttpError(400, 'LAST_OWNER', 'Это единственный владелец. Сначала назначьте владельцем кого-то ещё.');
    }
    runInTransaction(() => {
      db.prepare('UPDATE staff SET active = 0, updated_at = ? WHERE id = ?').run(nowIso(), id);
      db.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').run(id);
      audit({
        req,
        action: 'deactivated',
        actor: mgr.staff,
        target: getStaff(id),
        note: isAccessEnabled() ? null : 'Последний владелец отключён: приложение снова открыто без входа'
      });
    });
    signOutStaff(id);
    res.json({ ok: true, enabled: isAccessEnabled() });
  });

  // Журнал: читать могут владелец и админ, менять — никто
  router.get('/staff/audit', (req, res) => {
    managerOf(req);
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const before = Number(req.query.before) || 0;
    const target = Number(req.query.target_id) || 0;
    const withLogins = req.query.logins === '1';
    const where = [];
    const args = [];
    if (before > 0) {
      where.push('id < ?');
      args.push(before);
    }
    if (target > 0) {
      where.push('(target_id = ? OR actor_id = ?)');
      args.push(target, target);
    }
    if (!withLogins) where.push("action NOT IN ('login', 'login_failed')");
    const rows = db
      .prepare(`SELECT * FROM staff_audit ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`)
      .all(...args, limit + 1);
    const parse = (j) => {
      try {
        return j ? JSON.parse(j) : null;
      } catch {
        return null;
      }
    };
    res.json({
      entries: rows.slice(0, limit).map((r) => ({
        ...r,
        before: parse(r.before_json),
        after: parse(r.after_json),
        before_json: undefined,
        after_json: undefined
      })),
      has_more: rows.length > limit
    });
  });

  return router;
}

export { ROLE_LABEL, PERM_LABEL };
