import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Приложение для Android и ТСД: собирает scripts/build-android.mjs */
export const apkDir = path.resolve(__dirname, '..', 'android', 'release');

let cached = { mtimeMs: -1, info: null };

/**
 * Что знаем о собранном приложении, или null, если его ещё не собирали.
 * Читаем version.json заново, только когда он поменялся.
 */
export function apkInfo() {
  try {
    const versionFile = path.join(apkDir, 'version.json');
    const st = fs.statSync(versionFile);
    if (st.mtimeMs !== cached.mtimeMs) {
      const raw = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
      const apk = fs.statSync(path.join(apkDir, 'tarmaq.apk'));
      cached = {
        mtimeMs: st.mtimeMs,
        info: {
          versionCode: Number(raw.versionCode) || 0,
          versionName: String(raw.versionName || ''),
          size: apk.size,
          builtAt: String(raw.builtAt || apk.mtime.toISOString()),
          url: '/download/tarmaq.apk'
        }
      };
    }
    return cached.info;
  } catch {
    cached = { mtimeMs: -1, info: null };
    return null;
  }
}
