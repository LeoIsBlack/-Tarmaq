import { db } from './db.js';
import { HttpError, normalizeScan } from './catalog.js';

/*
  Подсказка по незнакомому штрихкоду: название, бренд и фото.
  1) Свои данные: такой же новый товар уже вписан в другую (ещё не проведённую) приёмку.
  2) Открытые базы Open Food Facts / Open Products Facts / Open Beauty Facts.
     Ответ кэшируется (и «не нашли» тоже), чтобы повторный скан и работа без интернета ничего не стоили.
  Фото берём только по адресу из своего кэша и только с images.open*facts.org — клиент адрес не передаёт.
*/

db.exec(`
  CREATE TABLE IF NOT EXISTS barcode_lookup_cache (
    code TEXT PRIMARY KEY,
    found INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT '',
    quantity TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL DEFAULT ''
  );
`);

const SOURCES = [
  { host: 'world.openfoodfacts.org', label: 'Open Food Facts' },
  { host: 'world.openproductsfacts.org', label: 'Open Products Facts' },
  { host: 'world.openbeautyfacts.org', label: 'Open Beauty Facts' }
];
const FIELDS = 'product_name,product_name_ru,product_name_kk,product_name_en,generic_name,brands,quantity,image_front_url,image_url';
const IMAGE_RE = /^https:\/\/images\.open(food|products|beauty|petfood)facts\.org\/[\w\-./]+\.(jpg|jpeg|png|webp)$/i;
const USER_AGENT = 'Tarmaq/1.0 (warehouse app)';
const NOT_FOUND_TTL_MS = 14 * 24 * 3600 * 1000;
const TIMEOUT_MS = 3500;

const clean = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** «330 ml» → «330 мл»: единицы по-русски, как у нас в каталоге */
function ruQuantity(q) {
  return clean(q, 40)
    .replace(/(\d)\s*ml\b/gi, '$1 мл')
    .replace(/(\d)\s*cl\b/gi, '$1 сл')
    .replace(/(\d)\s*l\b/gi, '$1 л')
    .replace(/(\d)\s*kg\b/gi, '$1 кг')
    .replace(/(\d)\s*g\b/gi, '$1 г')
    .replace(/(\d)\s*pcs?\b/gi, '$1 шт');
}

/** «COCA-COLA SERVICES SA/NV» → «Coca-Cola»: без юр. формы и без КАПСА */
function tidyBrand(raw) {
  let b = clean(raw, 80).replace(/\s+(services\s+)?(sa\/nv|s\.?a\.?|llc|ltd|gmbh|inc|ооо|тоо|ао)\.?$/i, '').replace(/^(тоо|ооо|ао)\s+/i, '').trim();
  if (b.length > 3 && b === b.toUpperCase() && /[A-ZА-Я]/.test(b)) {
    b = b.toLowerCase().replace(/(^|[\s\-/])([a-zа-яё])/g, (_, s, c) => s + c.toUpperCase());
  }
  return b;
}

function pickName(p) {
  const base = clean(p.product_name_ru) || clean(p.product_name) || clean(p.product_name_kk) || clean(p.product_name_en) || clean(p.generic_name);
  if (!base) return '';
  const qty = ruQuantity(p.quantity);
  const digits = qty.match(/\d+([.,]\d+)?/)?.[0];
  // Объём дописываем, только если в названии его ещё нет
  if (qty && digits && !base.includes(digits)) return clean(`${base} ${qty}`);
  return base;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  // 404 у этих баз — нормальный ответ «нет такого товара»
  if (res.status === 404) return { status: 0 };
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** null — сеть недоступна (не кэшируем); объект — ответ (found: true/false) */
async function fetchExternal(code) {
  // «Не нашли» запоминаем, только если ответила главная база (Open Food Facts):
  // если она не ответила, а запасные сказали «нет» — это ещё не значит, что товара нет
  let mainAnswered = false;
  for (const src of SOURCES) {
    try {
      const data = await fetchJson(`https://${src.host}/api/v2/product/${code}.json?fields=${FIELDS}`);
      if (src === SOURCES[0]) mainAnswered = true;
      if (data?.status === 1 && data.product) {
        const p = data.product;
        const name = pickName(p);
        if (!name) continue;
        const img = clean(p.image_front_url || p.image_url, 500);
        return {
          found: true,
          name,
          brand: tidyBrand(String(p.brands || '').split(',')[0]),
          quantity: ruQuantity(p.quantity),
          image_url: IMAGE_RE.test(img) ? img : '',
          source: src.label
        };
      }
    } catch {
      // эта база не ответила — пробуем следующую
    }
  }
  return mainAnswered ? { found: false, name: '', brand: '', quantity: '', image_url: '', source: '' } : null;
}

const getCached = (code) => db.prepare('SELECT * FROM barcode_lookup_cache WHERE code = ?').get(code);

async function externalLookup(code) {
  const cached = getCached(code);
  if (cached && (cached.found || Date.now() - Date.parse(cached.fetched_at) < NOT_FOUND_TTL_MS)) {
    return { ...cached, found: Boolean(cached.found), cached: true };
  }
  const fresh = await fetchExternal(code);
  if (!fresh) return cached ? { ...cached, found: Boolean(cached.found), cached: true } : { found: false, offline: true };
  db.prepare(`
    INSERT INTO barcode_lookup_cache (code, found, name, brand, quantity, image_url, source, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET found = excluded.found, name = excluded.name, brand = excluded.brand,
      quantity = excluded.quantity, image_url = excluded.image_url, source = excluded.source, fetched_at = excluded.fetched_at
  `).run(code, fresh.found ? 1 : 0, fresh.name, fresh.brand, fresh.quantity, fresh.image_url, fresh.source, new Date().toISOString());
  return { ...fresh, code };
}

function readCode(raw) {
  const code = normalizeScan(raw);
  if (!/^\d{8,14}$/.test(code)) throw new HttpError(400, 'VALIDATION', 'Штрихкод — от 8 до 14 цифр');
  return code;
}

export function createBarcodeLookupRoutes(router) {
  router.get('/barcode-lookup/:code', async (req, res) => {
    const code = readCode(req.params.code);

    // Свой источник: тот же новый товар уже вписан в другую приёмку
    const local = db
      .prepare(`
        SELECT ri.product_name, ri.brand, ri.variant, ri.unit, ri.category, ri.shelf, ri.pack_size, ri.new_photo, r.receipt_number
        FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
        WHERE ri.product_id IS NULL AND ri.barcode = ? AND r.status IN ('open', 'review')
        ORDER BY ri.updated_at DESC LIMIT 1
      `)
      .get(code);
    if (local) {
      return res.json({
        found: true,
        source: 'receipt',
        source_label: `уже вписан в ${local.receipt_number}`,
        name: local.product_name,
        brand: local.brand,
        variant: local.variant,
        unit: local.unit,
        category: local.category,
        shelf: local.shelf,
        pack_size: local.pack_size,
        photo: local.new_photo || ''
      });
    }

    const ext = await externalLookup(code);
    if (!ext.found) return res.json({ found: false, offline: Boolean(ext.offline) });
    res.json({
      found: true,
      source: 'external',
      source_label: ext.source,
      name: ext.name,
      brand: tidyBrand(ext.brand),
      quantity: ext.quantity,
      image: ext.image_url ? `/api/barcode-lookup/${code}/image` : ''
    });
  });

  // Картинка из открытой базы — через наш сервер, только по адресу из кэша
  router.get('/barcode-lookup/:code/image', async (req, res) => {
    const code = readCode(req.params.code);
    const cached = getCached(code);
    if (!cached?.image_url || !IMAGE_RE.test(cached.image_url)) throw new HttpError(404, 'NOT_FOUND', 'Фото нет');
    let upstream;
    try {
      upstream = await fetch(cached.image_url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'error', signal: AbortSignal.timeout(6000) });
    } catch {
      throw new HttpError(502, 'OFFLINE', 'Фото не загрузилось — нет связи с базой');
    }
    const type = upstream.headers.get('content-type') || '';
    if (!upstream.ok || !/^image\/(jpeg|png|webp)$/.test(type.split(';')[0].trim())) {
      throw new HttpError(502, 'BAD_IMAGE', 'База вернула не картинку');
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > 3 * 1024 * 1024) throw new HttpError(502, 'BAD_IMAGE', 'Фото слишком большое');
    res.set('Content-Type', type.split(';')[0].trim());
    res.set('Cache-Control', 'private, max-age=86400');
    res.send(buf);
  });
}
