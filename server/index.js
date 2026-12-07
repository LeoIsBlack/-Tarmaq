import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedIfNeeded } from './db.js';
import { sseHandler } from './sse.js';
import { createApiRouter } from './routes.js';
import { getLanUrls } from './network.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);

seedIfNeeded();

const app = express();
app.use(express.json({ limit: '8mb' }));

// Real-time Server-Sent Events
app.get('/api/events', sseHandler);

// REST API
app.use('/api', createApiRouter(PORT));

// Serve built React PWA
const clientDist = path.resolve(__dirname, '..', 'client', 'dist');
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

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n=== Tarmaq Server started on port ${PORT} ===`);
  console.log(`Local PC:    http://localhost:${PORT}`);
  const urls = getLanUrls(PORT);
  for (const item of urls) {
    console.log(`Phone/Wi-Fi: ${item.url} (${item.interface})`);
  }
  console.log('===========================================\n');
});

