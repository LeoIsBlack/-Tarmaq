/*
  Справочник штрихкодов для работы без интернета: data/barcodes.sqlite.

  Источник — открытый справочник UHTT (5,7 млн кодов с русскими названиями):
  https://github.com/papyrussolution/UhttBarcodeReference/releases  →  uhtt_barcode_ref_all.7z
  Распакуйте архив (WinRAR или 7-Zip) и запустите:

    node scripts/build-barcode-base.mjs путь\к\uhtt_barcode_ref_all.csv [куда\barcodes.sqlite]

  Основную базу (qazopt.sqlite) скрипт не открывает. Готовый файл можно просто скопировать на другой компьютер.
*/
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { tidyBrand } from '../server/productName.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.TARMAQ_DATA_DIR ? path.resolve(process.env.TARMAQ_DATA_DIR) : path.join(root, 'data');
const [src, outArg] = process.argv.slice(2);
if (!src || !fs.existsSync(src)) {
  console.error('Укажите распакованный файл справочника: node scripts/build-barcode-base.mjs uhtt_barcode_ref_all.csv');
  process.exit(1);
}
const out = path.resolve(outArg || path.join(dataDir, 'barcodes.sqlite'));
const tmp = `${out}.tmp`;
fs.mkdirSync(path.dirname(out), { recursive: true });
for (const f of [tmp, `${tmp}-journal`]) fs.rmSync(f, { force: true });

const CYRILLIC = /[а-яё]/i;
const NO_CATEGORY = '1';

/** Причина не брать строку или пусто. code — 13 цифр с ведущими нулями */
function skipReason(code13, name, categoryId, brandId) {
  if (!name || name.length < 3 || /\?{3,}/.test(name)) return 'название нечитаемо';
  const p = Number(code13.slice(0, 3));
  // Книги и журналы: к опту отношения не имеют
  if (p >= 977 && p <= 979) return 'книги';
  // Внутренние коды магазинов (весовой товар): один и тот же код в каждом магазине значит своё
  if ((p >= 200 && p <= 299) || (p >= 20 && p <= 29) || (p >= 40 && p <= 49)) return 'внутренние коды';
  if (p <= 139 && !CYRILLIC.test(name) && categoryId === NO_CATEGORY && brandId === '0') return 'США без описания';
  return '';
}

const started = Date.now();
const db = new DatabaseSync(tmp);
db.exec(`
  PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -262144; PRAGMA temp_store = FILE;
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE brands (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE categories (id INTEGER PRIMARY KEY, path TEXT NOT NULL);
  CREATE TABLE brand_words (key TEXT PRIMARY KEY, name TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE items (code INTEGER PRIMARY KEY, name TEXT NOT NULL, brand INTEGER NOT NULL, category INTEGER NOT NULL);
  CREATE TEMP TABLE raw (code INTEGER, name TEXT, brand INTEGER, category INTEGER);
`);
const insRaw = db.prepare('INSERT INTO raw VALUES (?, ?, ?, ?)');
const insBrand = db.prepare('INSERT OR IGNORE INTO brands VALUES (?, ?)');
const insCat = db.prepare('INSERT OR IGNORE INTO categories VALUES (?, ?)');
const brands = new Map();
const cats = new Set();
const skipped = {};
let total = 0;
let kept = 0;

db.exec('BEGIN');
const lines = readline.createInterface({ input: fs.createReadStream(src, { encoding: 'utf8', highWaterMark: 1 << 20 }), crlfDelay: Infinity });
for await (const line of lines) {
  // ID, UPCEAN, Name, CategoryID, CategoryName, BrandID, BrandName
  const a = line.split('\t');
  if (a.length !== 7 || !/^\d{8,14}$/.test(a[1])) continue;
  total += 1;
  const name = a[2].trim();
  const why = skipReason(a[1].length === 14 ? a[1].slice(1) : a[1].padStart(13, '0'), name, a[3], a[5]);
  if (why) {
    skipped[why] = (skipped[why] || 0) + 1;
    continue;
  }
  const brand = Number(a[5]) || 0;
  const cat = a[3] === NO_CATEGORY ? 0 : Number(a[3]) || 0;
  if (brand && !brands.has(brand)) {
    const brandName = tidyBrand(a[6]);
    brands.set(brand, brandName);
    if (brandName) insBrand.run(brand, brandName);
  }
  if (cat && !cats.has(cat)) {
    cats.add(cat);
    insCat.run(cat, a[4].replaceAll(' (folder)', '').trim());
  }
  // Число убирает ведущие нули: один товар — один код, как бы его ни прочитал сканер (12, 13 или 14 цифр)
  insRaw.run(Number(a[1]), name.slice(0, 200), brand, cat);
  kept += 1;
}
// По порядку кодов: файл получается плотным, а товары одного производителя лежат рядом
db.exec('INSERT OR IGNORE INTO items SELECT code, name, brand, category FROM raw ORDER BY code');
const rows = db.prepare('SELECT COUNT(*) AS c FROM items').get().c;

/*
  Слова-бренды: чтобы в «ВАФЛИ ЯШКИНО 120ГР» узнать «Яшкино». Бренды называют и обычными словами («Белый», «Классик»),
  поэтому слово берём, только если товары с ним в названии почти всегда этого бренда.
*/
const brandKeys = new Map();
for (const name of brands.values()) {
  const key = name.toLowerCase();
  if (key.length >= 3 && key.split(' ').length <= 3 && !/^[\d\s.,-]+$/.test(key) && !brandKeys.has(key)) brandKeys.set(key, { name, all: 0, own: 0 });
}
for (const it of db.prepare('SELECT name, brand FROM items WHERE brand > 0').iterate()) {
  const own = (brands.get(it.brand) || '').toLowerCase();
  const w = it.name.toLowerCase().split(/[\s,;:()"«»]+/);
  for (let i = 0; i < w.length; i += 1) {
    let key = '';
    for (let n = 0; n < 3 && i + n < w.length; n += 1) {
      key = n ? `${key} ${w[i + n]}` : w[i];
      const b = brandKeys.get(key);
      if (b) {
        b.all += 1;
        if (key === own) b.own += 1;
      }
    }
  }
}
const insWord = db.prepare('INSERT OR IGNORE INTO brand_words VALUES (?, ?)');
let words = 0;
for (const [key, b] of brandKeys) {
  if (b.own < 3 || b.own / b.all < 0.6) continue;
  insWord.run(key, b.name);
  words += 1;
}
const setMeta = db.prepare('INSERT INTO meta VALUES (?, ?)');
for (const [k, v] of Object.entries({
  source: 'UHTT',
  url: 'https://github.com/papyrussolution/UhttBarcodeReference',
  rows: String(rows),
  built_at: new Date().toISOString()
})) {
  setMeta.run(k, v);
}
db.exec('COMMIT');
db.close();
if (rows < 1000) {
  fs.rmSync(tmp, { force: true });
  console.error(`В файле только ${rows} подходящих кодов — похоже, это не справочник UHTT. Ничего не изменено.`);
  process.exit(1);
}

try {
  fs.renameSync(tmp, out);
} catch (err) {
  console.error(`Справочник собран, но старый файл занят программой (${err.code}). Остановите Tarmaq и переименуйте ${tmp} в ${out}.`);
  process.exit(1);
}
const n = (x) => x.toLocaleString('ru-RU');
console.log(`Готово за ${Math.round((Date.now() - started) / 1000)} с: ${n(rows)} кодов из ${n(total)}, ${n(brands.size)} брендов (${n(words)} узнаём в названии), ${Math.round(fs.statSync(out).size / 1e6)} МБ`);
console.log('Не взяли:', Object.entries(skipped).map(([k, v]) => `${k} ${n(v)}`).join(', '), `· взяли ${n(kept)}`);
console.log(out);
