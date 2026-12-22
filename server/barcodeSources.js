import { db } from './db.js';
import { baseLookup, withBrand } from './barcodeBase.js';
import {
  agreement,
  chooseNames,
  applyBrand,
  composeName,
  goodType,
  hasHan,
  hasRussian,
  sizeOf,
  tidyBrand,
  tidyName,
  tidyQuantity
} from './productName.js';

/*
  Откуда берём товар по штрихкоду:
  - справочник на этом компьютере (barcodeBase.js) — сразу и без интернета;
  - Национальный каталог товаров РК (nct.gov.kz) — почти всё, что продаётся в Казахстане;
  - Open Food / Products / Beauty Facts — фото и товары из Китая и других стран.
  Наружу уходит только сам штрихкод. Ответы каждого источника запоминаются отдельно:
  если один не ответил, спросим его в следующий раз, а остальных — нет.
*/

db.exec(`
  CREATE TABLE IF NOT EXISTS barcode_sources (
    code TEXT NOT NULL,
    source TEXT NOT NULL,
    found INTEGER NOT NULL,
    data TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (code, source)
  ) WITHOUT ROWID;
`);

const LABELS = { nct: 'Каталог товаров РК', base: 'Справочник штрихкодов', off: 'Open Food Facts' };
const USER_AGENT = 'StockApp/1.0 (barcode lookup)';
const TIMEOUT_MS = 3000;
const DAY = 24 * 3600 * 1000;
const FOUND_TTL = 120 * DAY;
const NOT_FOUND_TTL = 7 * DAY;
// Источник не ответил — следующие сканы его не ждут
const PAUSE_MS = 20_000;
// Название уже есть на этом компьютере: каталоги в интернете могут его уточнить, но ждать их долго незачем
const REFINE_MS = 1200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const IMAGE_RE = /^https:\/\/images\.open(food|products|beauty|petfood)facts\.org\/[\w\-./]+\.(jpg|jpeg|png|webp)$/i;
const OFF_HOST_RE = /^world\.open(food|products|beauty|petfood)facts\.org$/;
const OFF_FIELDS =
  'code,product_name,product_name_ru,product_name_kk,product_name_en,product_name_zh,generic_name_ru,brands,quantity,categories_tags_ru,image_front_url';

// ---------- Код ----------

/** Один товар — один код, сколько бы ведущих нулей ни прислал сканер */
export const canonicalCode = (code) => String(code).replace(/^0+/, '');

/** Контрольная цифра верна: код дочитан до конца и без ошибок */
export function isValidGtin(code) {
  if (!/^\d{8,14}$/.test(code)) return false;
  const d = code.padStart(14, '0');
  let sum = 0;
  for (let i = 0; i < 13; i += 1) sum += Number(d[i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(d[13]);
}

/** Внутренний код магазина или весов: начинается с 2, в каждом магазине значит своё */
export const isInternalCode = (code) => /^0*2\d{12}$/.test(code) && canonicalCode(code).length === 13;

/** Как один и тот же код записывают в справочниках: 8, 12, 13 или 14 цифр */
function codeForms(canon) {
  return [8, 12, 13, 14].filter((n) => n >= canon.length).map((n) => canon.padStart(n, '0'));
}

// ---------- Кэш по источникам ----------

const readCache = db.prepare('SELECT * FROM barcode_sources WHERE code = ? AND source = ?');
const writeCache = db.prepare(`
  INSERT INTO barcode_sources (code, source, found, data, fetched_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(code, source) DO UPDATE SET found = excluded.found, data = excluded.data, fetched_at = excluded.fetched_at
`);

/** undefined — не спрашивали или устарело; null — в источнике такого нет; иначе данные */
function cached(canon, source, anyAge = false) {
  const row = readCache.get(canon, source);
  if (!row) return undefined;
  const age = Date.now() - Date.parse(row.fetched_at);
  if (!anyAge && !(age < (row.found ? FOUND_TTL : NOT_FOUND_TTL))) return undefined;
  if (!row.found) return null;
  try {
    return JSON.parse(row.data);
  } catch {
    return undefined;
  }
}
const remember = (canon, source, data) =>
  writeCache.run(canon, source, data ? 1 : 0, data ? JSON.stringify(data) : '', new Date().toISOString());

// ---------- Сеть ----------

const pausedUntil = { nct: 0, off: 0 };

async function getJson(url, source) {
  if (Date.now() < pausedUntil[source]) throw new Error('paused');
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let pause = PAUSE_MS;
  try {
    for (;;) {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal });
      if (res.status === 429) {
        // Каталог РК просит подождать секунду, Open Food Facts — минуту
        const wait = Math.max(1, Math.min(600, Number(res.headers.get('retry-after')) || 1)) * 1000;
        if (wait > 1000 || signal.aborted) {
          pause = wait;
          throw new Error('rate limited');
        }
        await sleep(wait);
        continue;
      }
      if (res.status === 404) return { res, json: null };
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { res, json: await res.json() };
    }
  } catch (err) {
    pausedUntil[source] = Date.now() + pause;
    throw err;
  }
}

/** Каталог РК: сразу много кодов. Возвращает Map код → названия */
async function fetchNct(canons, forms = canons.flatMap(codeForms)) {
  const { json } = await getJson(`https://nct.gov.kz/api/integration/ofd/search_ofd/?tin=${forms.join(',')}`, 'nct');
  if (!Array.isArray(json)) throw new Error('unexpected answer');
  const out = new Map(canons.map((c) => [c, []]));
  for (const it of json) {
    // 2 и 3 — работы и услуги
    if (it.product_type && it.product_type !== 1) continue;
    const name = String(it.name_ru || it.name_kk || '').trim();
    if (!name) continue;
    for (const key of new Set([it.gtin, it.ntin_code].filter(Boolean).map((v) => canonicalCode(v)))) {
      const list = out.get(key);
      if (list && !list.includes(name) && list.length < 12) list.push(name);
    }
  }
  return out;
}

async function fetchOff(canon) {
  const code = canon.padStart(canon.length <= 8 ? 8 : 13, '0');
  // product_type=all: еда, бытовая химия и косметика — разные базы, нужная найдётся сама
  const { res, json } = await getJson(
    `https://world.openfoodfacts.org/api/v2/product/${code}.json?product_type=all&lc=ru&fields=${OFF_FIELDS}`,
    'off'
  );
  if (!OFF_HOST_RE.test(new URL(res.url).hostname)) throw new Error('unexpected host');
  return json?.status === 1 && json.product ? json.product : null;
}

const inFlight = new Map();
/** Данные источника из кэша или из сети. { data, failed } */
async function ask(canon, source) {
  const known = cached(canon, source);
  if (known !== undefined) return { data: known, failed: false };
  const key = `${source}:${canon}`;
  if (!inFlight.has(key)) {
    const job = (async () => {
      const data = source === 'nct' ? (await fetchNct([canon])).get(canon) : await fetchOff(canon);
      const kept = Array.isArray(data) ? (data.length ? data : null) : data;
      remember(canon, source, kept);
      return kept;
    })();
    inFlight.set(key, job);
    job.catch(() => undefined).finally(() => inFlight.delete(key));
  }
  try {
    return { data: await inFlight.get(key), failed: false };
  } catch {
    // Нет связи — сгодится и старый ответ
    const old = cached(canon, source, true);
    return { data: old ?? null, failed: old === undefined };
  }
}

// ---------- Ответы источников → варианты названия ----------

function fromNct(names) {
  return (names || []).map((raw) => {
    const t = tidyName(raw);
    const b = withBrand(t.name);
    return { source: 'nct', name: b.name, brand: b.brand, pack: t.pack };
  });
}

function fromBase(hit) {
  if (!hit) return [];
  let { name } = hit;
  // «Nongfu Spring Water 550 мл» без типа товара кладовщику ничего не скажет: «Вода Nongfu Spring…»
  const type = goodType(hit.type);
  if (!hasRussian(name) && type) name = composeName({ type, latin: name });
  const b = withBrand(name, hit.brand);
  return [{ ...hit, name: b.name, brand: b.brand, type, weak: isSuspicious(hit) }];
}

/** В названии нет ни своего бренда, ни своего типа: «Люстра» у бренда «Простоквашино». Такой строке верим последней */
function isSuspicious(hit) {
  if (!hit?.brand) return false;
  const words = [hit.brand, hit.type].filter((x) => x && x.length >= 3);
  return words.every((w) => agreement(w, hit.name) < 0.5);
}

const firstReadable = (list) => list.map((x) => String(x || '').trim()).find((x) => x && !hasHan(x)) || '';

function fromOff(p) {
  if (!p) return { list: [], original: '', image: '' };
  const brand = tidyBrand(firstReadable(String(p.brands || '').split(',')));
  // Категории идут от общей к точной; без перевода приходят с языком: «en:bottled»
  const type = (p.categories_tags_ru || []).map((c) => (/^[a-z]{2,3}:/.test(c) || / и /.test(c) ? '' : goodType(c))).filter(Boolean).pop() || '';
  const quantity = tidyQuantity(p.quantity);
  const russian = firstReadable([p.product_name_ru, p.product_name, p.generic_name_ru].filter(hasRussian));
  const latin = firstReadable([p.product_name_en, p.product_name].filter((x) => !hasRussian(x)));
  const original = [p.product_name_zh, p.product_name].map((x) => String(x || '').trim()).find(hasHan) || '';
  const image = IMAGE_RE.test(String(p.image_front_url || '')) ? p.image_front_url : '';

  let name = '';
  if (russian) {
    const short = russian.trim().split(/\s+/).length <= 2;
    name = applyBrand(composeName({ type: short && type && agreement(type, russian) === 0 ? type : '', latin: russian, quantity }), brand);
  } else if (type || brand || latin) {
    name = composeName({ type, brand, latin, quantity });
  }
  if (!name || (!type && !russian && !latin)) return { list: [], original, image };
  return { list: [{ source: 'off', name, brand, type, pack: 0, extra: latin, weak: !russian }], original, image };
}

/** Собрать ответ из того, что рассказали источники (без сети — чтобы легко проверить) */
export function mergeSources({ nct, base, off }) {
  const o = fromOff(off);
  const offItem = o.list[0];
  const fromFile = fromBase(base);
  // В справочнике только латиница, а что это за товар, знает другой источник: «Вода» + «Nongfu Spring Water 550 мл»
  const own = fromFile[0];
  if (own && !hasRussian(own.name) && offItem?.type && agreement(`${own.name} ${own.brand}`, `${offItem.brand} ${offItem.extra}`) >= 0.3) {
    own.type = offItem.type;
    own.name = composeName({ type: offItem.type, latin: own.name });
  }
  const { best, others, conflict } = chooseNames([...fromNct(nct), ...fromFile, ...o.list]);
  if (!best) return null;
  const view = (c) => {
    // Фото и категория — только от источника, который говорит о том же товаре
    const samePhoto = o.image && (!offItem || c === offItem || agreement(c.name, `${offItem.name} ${offItem.brand} ${offItem.extra}`) >= 0.3);
    const sameBase = base && (c.source === 'base' || agreement(c.name, `${base.name} ${base.brand}`) >= 0.3);
    return {
      name: c.name,
      brand: c.brand || (sameBase && base.brand) || (samePhoto && offItem?.brand) || '',
      type: goodType(c.type) || (sameBase && goodType(base.type)) || (samePhoto && offItem?.type) || '',
      category: (sameBase && base.category) || '',
      pack: c.pack || 0,
      image_url: samePhoto ? o.image : '',
      source_label: LABELS[c.source]
    };
  };
  return { ...view(best), original: o.original, conflict: conflict || (best.source === 'base' && best.weak), options: others.map(view) };
}

/** Спросить все источники про один код. { item, offline } */
export async function findProduct(canon, { network = true } = {}) {
  const base = baseLookup(canon);
  if (!network) return { item: mergeSources({ nct: null, base, off: null }), offline: false };
  const late = { data: null, failed: true };
  const got = { nct: late, off: late };
  const all = Promise.all(
    Object.keys(got).map(async (source) => {
      got[source] = await ask(canon, source);
    })
  );
  // Опоздавший ответ не пропадает: он ляжет в кэш и пригодится в следующий раз
  await (base && hasRussian(base.name) && !isSuspicious(base) ? Promise.race([all, sleep(REFINE_MS)]) : all);
  return { item: mergeSources({ nct: got.nct.data, base, off: got.off.data }), offline: got.nct.failed && got.off.failed };
}

export const cachedImageUrl = (canon) => {
  const url = String(cached(canon, 'off', true)?.image_front_url || '');
  return IMAGE_RE.test(url) ? url : '';
};
export const imageHeaders = { 'User-Agent': USER_AGENT };

/** Много кодов сразу (загрузка из Excel): справочник на компьютере, а чего в нём нет — каталог РК пачками */
export async function findMany(canons) {
  const base = new Map(canons.map((c) => [c, baseLookup(c)]));
  const names = new Map();
  const missing = [];
  for (const c of canons) {
    const known = cached(c, 'nct');
    if (known !== undefined) names.set(c, known);
    else if (!base.get(c) || !hasRussian(base.get(c).name) || isSuspicious(base.get(c))) missing.push(c);
  }
  let offline = false;
  // Каталог принимает до 100 кодов за раз; запасаем место на короткие коды, которые пишут по-разному
  for (let i = 0; i < missing.length && !offline; i += 70) {
    const part = missing.slice(i, i + 70);
    const forms = part.flatMap((c) => (c.length >= 13 ? [c] : [...new Set([codeForms(c)[0], c.padStart(13, '0')])])).slice(0, 100);
    try {
      if (i) await sleep(700);
      for (const [c, list] of await fetchNct(part, forms)) {
        remember(c, 'nct', list.length ? list : null);
        names.set(c, list);
      }
    } catch {
      offline = true;
    }
  }
  const out = new Map();
  for (const c of canons) {
    const item = mergeSources({ nct: names.get(c), base: base.get(c), off: cached(c, 'off', true) });
    if (item) out.set(c, item);
  }
  return { items: out, offline };
}
