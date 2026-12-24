import express from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { db } from '../db.js';
import { chatChanged } from '../sse.js';
import { isAccessEnabled } from '../auth.js';

// Только перечисленные маршруты, ни один URL или заголовок клиента не пересылается как есть.
const gets = /^\/(company|unread|rooms|partnerships|rooms\/[a-f0-9-]{36}\/messages|attachments\/[a-f0-9-]{36})$/;
const posts =
  /^\/(company\/(register|verify)|companies\/search|partnerships(\/[a-f0-9-]{36}\/(accept|reject|cancel|block|unblock))?|rooms\/[a-f0-9-]{36}\/(read|delivered|messages)|attachments)$/;

export function chatRouter() {
  const router = express.Router();
  const origin = process.env.TARMAQ_CHAT_URL ? new URL(process.env.TARMAQ_CHAT_URL) : null;
  if (
    origin &&
    origin.protocol !== 'https:' &&
    !(origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname))
  ) {
    throw Error('Для TARMAQ_CHAT_URL нужен HTTPS');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS chat_installation (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), origin TEXT NOT NULL, secret TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chat_staff (
    staff_id INTEGER PRIMARY KEY REFERENCES staff(id), external_id TEXT UNIQUE NOT NULL
  )`);
  const session = db.prepare('SELECT 1 FROM staff_sessions WHERE token_hash=?');
  const binding = () => db.prepare('SELECT * FROM chat_installation').get();
  const announce = (room) => chatChanged((hash) => Boolean(session.get(hash)), room);
  let socket,
    timer,
    watch,
    retry = 1000;
  function connect() {
    const link = binding();
    if (!origin || !link || link.origin !== origin.origin || socket || !isAccessEnabled()) return;
    clearTimeout(timer);
    const url = new URL('/events', origin);
    url.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = (socket = new WebSocket(url, {
      headers: { Authorization: 'Bearer ' + link.secret },
      handshakeTimeout: 10000,
      maxPayload: 2048
    }));
    const pulse = () => {
      clearTimeout(watch);
      watch = setTimeout(() => ws.terminate(), 65000);
    };
    ws.on('open', () => {
      retry = 1000;
      pulse();
      announce();
    });
    ws.on('ping', pulse);
    ws.on('message', (data) => {
      if (binding()?.secret !== link.secret) return ws.terminate();
      try {
        announce(JSON.parse(data.toString()).room);
      } catch {
        ws.terminate();
      }
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(watch);
      socket = null;
      timer = setTimeout(connect, retry);
      timer.unref();
      retry = Math.min(retry * 2, 30000);
    });
  }
  router.use(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const error = (status, message) => res.status(status).json({ error: 'CHAT', message });
    if (!req.staff || !req.perms.includes('chat')) return error(403, 'Для чатов нужен вход сотрудника');
    const route = req.path;
    if (!(req.method === 'GET' ? gets.test(route) : req.method === 'POST' && posts.test(route)))
      return error(404, 'Нет такого запроса');
    if (route.startsWith('/company/') && req.access !== 'owner')
      return error(403, 'Подключить компанию может только владелец');
    if (!origin)
      return route === '/company'
        ? res.json({ configured: false, company: null })
        : error(503, 'Сервер чатов не настроен');
    let link = binding();
    if (!link && route === '/company/register') {
      db.prepare('INSERT INTO chat_installation VALUES (1,?,?)').run(origin.origin, randomBytes(32).toString('hex'));
      link = binding();
    }
    if (!link && route === '/company') return res.json({ configured: true, company: null });
    if (!link || link.origin !== origin.origin) return error(409, 'Проверьте подключение компании');
    db.prepare('INSERT OR IGNORE INTO chat_staff VALUES (?,?)').run(req.staff.id, randomUUID());
    const actor = db.prepare('SELECT external_id FROM chat_staff WHERE staff_id=?').get(req.staff.id);
    const url = new URL(route, origin);
    if (req.query.before !== undefined) url.searchParams.set('before', String(req.query.before));
    try {
      const answer = await fetch(url, {
        method: req.method,
        redirect: 'error',
        signal: AbortSignal.timeout(16000),
        headers: {
          Authorization: 'Bearer ' + link.secret,
          'Content-Type': 'application/json',
          'X-Chat-Staff': actor.external_id,
          'X-Chat-Name': encodeURIComponent(req.staff.name)
        },
        body: req.method === 'POST' ? JSON.stringify(req.body) : undefined
      });
      if (!session.get(req.staff.token_hash)) return error(403, 'Войдите заново');
      if (answer.ok && route.startsWith('/attachments/')) {
        return res.type('jpeg').send(Buffer.from(await answer.arrayBuffer()));
      }
      const body = await answer.json();
      if (route === '/company' && answer.ok) {
        body.configured = true;
        body.staffId = actor.external_id;
        if (body.company?.verification_status === 'verified') connect();
        if (req.access !== 'owner' && body.company) {
          delete body.company.bin_iin;
          delete body.company.phone;
        }
      }
      if (route === '/unread' && !req.perms.includes('manage_partners')) body.requests = 0;
      if (answer.ok && route.startsWith('/company/')) announce();
      res.status(answer.status).json(body);
    } catch {
      error(503, 'Нет связи с сервером чатов. Повторите попытку');
    }
  });
  return router;
}
