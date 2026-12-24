import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

export function database(url = process.env.CHAT_DATABASE_URL) {
  if (!url) throw Error('Задайте CHAT_DATABASE_URL для отдельной БД мессенджера');
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000, statement_timeout: 15000 });
  pool.on('error', (err) => console.error('PostgreSQL:', err.code));
  return pool;
}

export async function migrate(db) {
  await db.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
}

export async function transaction(pool, work) {
  const conn = await pool.connect();
  try {
    await conn.query('BEGIN');
    const result = await work(conn);
    await conn.query('COMMIT');
    return result;
  } catch (e) {
    await conn.query('ROLLBACK');
    throw e;
  } finally {
    conn.release();
  }
}

export const one = async (db, sql, args) => (await db.query(sql, args)).rows[0];
export const digest = (s) => crypto.createHash('sha256').update(s).digest('hex');
export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
export function uuid(value) {
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(String(value))) fail(400, 'Некорректный идентификатор');
  return value;
}
export function field(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0'))
    fail(400, 'Проверьте заполнение полей');
  return value.trim();
}
export function phone(raw) {
  let v = String(raw ?? '').replace(/[\s()+-]/g, '');
  if (v.length === 10) v = '7' + v;
  v = v.replace(/^8/, '7');
  if (!/^7[1-9]\d{9}$/.test(v)) fail(400, 'Проверьте номер телефона');
  return v;
}
export function installation(req) {
  const token = req.get ? req.get('authorization') : req.headers.authorization;
  if (!/^Bearer [a-f0-9]{64}$/.test(token)) fail(401, 'Подключите компанию');
  return digest(token.slice(7));
}
export const publicFields = 'id,name,city,verification_status';
export const ownFields = publicFields + ',phone,bin_iin';
export const companyFor = (db, hash) =>
  one(db, `SELECT ${ownFields} FROM companies WHERE installation_hash=$1`, [hash]);

// Ограничения действуют и на неудачные запросы. Устаревшие ключи удаляются.
export function throttle() {
  const counters = new Map();
  return (key, max, windowMs = 60000) => {
    const now = Date.now();
    if (counters.size > 2000) {
      for (const [k, x] of counters) if (x.until <= now) counters.delete(k);
    }
    let item = counters.get(key);
    if (!item || item.until <= now) {
      item = { count: 0, until: now + windowMs };
      counters.set(key, item);
    }
    if (++item.count > max) fail(429, 'Слишком много попыток. Повторите позже');
  };
}
