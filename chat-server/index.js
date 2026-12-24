import express from 'express';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { photoStorage } from './storage.js';
import { WebSocketServer } from 'ws';
import { database, migrate, companyFor, installation, throttle } from './core.js';
import { companyRoutes, sendSMS } from './companies.js';
import { partnershipRoutes } from './partnerships.js';
import { messageRoutes } from './messages.js';

export async function createHub(db, { sms = sendSMS, storage } = {}) {
  await migrate(db);
  const app = express();
  const server = createServer(app);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const limit = throttle();
  function publish(ids, room = null) {
    const frame = JSON.stringify({ room });
    for (const ws of sockets.clients) {
      if (ws.readyState === 1 && ids.includes(ws.company)) ws.send(frame);
    }
  }

  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    try {
      if (req.url !== '/events') return socket.destroy();
      const c = await companyFor(db, installation(req));
      if (c?.verification_status !== 'verified') return socket.destroy();
      sockets.handleUpgrade(req, socket, head, (ws) => {
        ws.company = c.id;
        ws.alive = true;
        ws.on('error', () => ws.terminate());
        ws.on('pong', () => {
          ws.alive = true;
        });
      });
    } catch {
      socket.destroy();
    }
  });
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 25000);
  heartbeat.unref();
  server.on('close', () => clearInterval(heartbeat));
  app.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  app.use(express.json({ limit: '4mb' }));
  companyRoutes(app, db, limit, sms);
  partnershipRoutes(app, db, limit, publish);
  messageRoutes(app, db, limit, publish, await photoStorage(storage));
  app.use((err, req, res, next) => {
    if (!err.status && err.code !== '23505') console.error('Tarmaq Chat:', err.code, err.message);
    const status = err.status || (err.code === '23505' ? 409 : 500);
    res
      .status(status)
      .json({
        error: 'CHAT_ERROR',
        message: err.type
          ? 'Проверьте формат и размер запроса'
          : err.status
            ? err.message
            : status === 409
              ? 'Запись уже существует'
              : 'Ошибка сервера переписки'
      });
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await createHub(database());
  const port = Number(process.env.CHAT_PORT || 4430);
  server.listen(port, '127.0.0.1', () => console.log('Tarmaq Chat слушает 127.0.0.1:' + port));
}
