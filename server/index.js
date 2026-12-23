import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { photosDir, seedIfNeeded } from './db.js';
import { sseHandler } from './sse.js';
import { createApiRouter } from './routes.js';
import { getLanUrls } from './network.js';
import { authMiddleware, createAuthRoutes } from './auth.js';
import { apkDir } from './apk.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);

seedIfNeeded();

const app = express();
app.use(express.json({ limit: '8mb' }));

// Вход сотрудников и проверка прав — раньше любых данных
app.use('/api', createAuthRoutes());
app.use('/api', authMiddleware);

// Real-time Server-Sent Events
app.get('/api/events', sseHandler);

// REST API
app.use('/api', createApiRouter(PORT));
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'NOT_FOUND', message: 'Нет такого адреса API' });
});

// Фото товаров (data/photos)
app.use('/photos', express.static(photosDir, { maxAge: '30d', immutable: true, fallthrough: false }));

// Приложение для Android и ТСД: скачивается без входа, по QR в «Телефоны и ТСД»
app.use(
  '/download',
  express.static(apkDir, {
    index: false,
    dotfiles: 'deny',
    fallthrough: false,
    setHeaders(res, file) {
      // Всегда свежая версия: по version.json приложения узнают об обновлении
      res.setHeader('Cache-Control', 'no-cache');
      if (file.endsWith('.apk')) res.setHeader('Content-Disposition', 'attachment; filename="tarmaq.apk"');
    }
  })
);

// Serve built React PWA
// TARMAQ_CLIENT_DIR — другая сборка интерфейса (для проверок), по умолчанию ../client/dist
const clientDist = path.resolve(process.env.TARMAQ_CLIENT_DIR || path.join(__dirname, '..', 'client', 'dist'));
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      return next();
    }
    res.sendFile(path.join(clientDist, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.status(200).send('Tarmaq API running. Run "npm.cmd run build" to build the client UI.');
  });
}

// Любая ошибка API уходит клиенту в JSON: приложение показывает её текст в уведомлении
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'BAD_JSON', message: 'Некорректные данные запроса' });
  }
  const status = Number(err.status) || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: typeof err.code === 'string' && status < 500 ? err.code : 'SERVER_ERROR',
    message:
      status < 500
        ? err.message
        : 'Сервер не смог обработать запрос. Проверьте введённые данные или повторите попытку через пару секунд.',
    ...(status < 500 && err.extra && typeof err.extra === 'object' ? err.extra : {})
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n=== Tarmaq Server started on port ${PORT} ===`);
  console.log(`Local PC:    http://localhost:${PORT}`);
  const urls = getLanUrls(PORT);
  for (const item of urls) {
    console.log(`Phone/Wi-Fi: ${item.url} (${item.interface})`);
  }
  console.log('===========================================\n');
});

