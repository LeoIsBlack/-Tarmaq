import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dataDir } from './db.js';
import { applyBrand, tidyBrand, tidyName } from './productName.js';

/*
  Справочник штрихкодов на этом компьютере (data/barcodes.sqlite): работает без интернета.
  Собирается отдельно — scripts/build-barcode-base.mjs. Здесь файл только читаем; нет файла — просто меньше подсказок.
*/

const basePath = path.join(dataDir, 'barcodes.sqlite');
let base = null;
let nextTry = 0;

function open() {
  if (base) return base;
  if (Date.now() < nextTry) return null;
  // Файл могли положить рядом, пока программа работает, — заглядываем раз в минуту
  nextTry = Date.now() + 60_000;
  if (!fs.existsSync(basePath)) return null;
  try {
    const db = new DatabaseSync(basePath, { readOnly: true });
    const item = `
      SELECT i.code, i.name, i.brand AS brand_id, i.category AS category_id, b.name AS brand, c.path AS category
      FROM items i LEFT JOIN brands b ON b.id = i.brand LEFT JOIN categories c ON c.id = i.category`;
    base = {
      one: db.prepare(`${item} WHERE i.code = ?`),
      near: db.prepare(`${item} WHERE i.code >= ? AND i.code < ? LIMIT 300`),
      word: db.prepare('SELECT name FROM brand_words WHERE key = ?'),
      meta: Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]))
    };
  } catch (err) {
    console.error('Справочник штрихкодов не открылся:', err.message);
    base = null;
  }
  return base;
}

export function baseInfo() {
  const b = open();
  return b ? { installed: true, rows: Number(b.meta.rows) || 0, built_at: b.meta.built_at || '' } : { installed: false, rows: 0, built_at: '' };
}

/** Тип товара — последняя ступень категории: «Посуда/Кружка» → «Кружка» */
const typeOf = (p) => {
  const leaf = String(p || '').split('/').pop().replace(/\s*\([^)]*\)/g, '').trim();
  return /^[а-яё][а-яё\s-]{2,40}$/i.test(leaf) ? leaf : '';
};

/** Товар по коду: { name, brand, type, category, pack } или null */
export function baseLookup(code) {
  const b = open();
  const row = b && b.one.get(Number(code));
  if (!row) return null;
  const brand = tidyBrand(row.brand);
  const { name, pack } = tidyName(row.name, brand);
  return { source: 'base', name, brand, type: typeOf(row.category), category: row.category || '', pack };
}

/** Бренд, который упомянут в названии: «ВАФЛИ ЯШКИНО» → «Яшкино» */
export function findBrand(name) {
  const b = open();
  if (!b) return '';
  const w = String(name || '').toLowerCase().split(/[\s,;:()"«»]+/).filter(Boolean);
  let best = '';
  for (let i = 0; i < w.length; i += 1) {
    for (let n = Math.min(3, w.length - i); n >= 1; n -= 1) {
      const key = w.slice(i, i + n).join(' ');
      if (key.length < 3 || key.length <= best.length) continue;
      const hit = b.word.get(key);
      if (hit) best = hit.name;
    }
  }
  return best;
}

/** Название с узнанным брендом: { name, brand } */
export function withBrand(name, brand = '') {
  const found = brand || findBrand(name);
  return { name: found ? applyBrand(name, found) : name, brand: found };
}

/**
  Кода нет нигде, но у одного производителя коды начинаются одинаково: по соседним товарам видно, чей он и что это обычно.
  Возвращает { brand, type, examples } — только если соседи согласны между собой.
*/
export function makerHint(code13) {
  const b = open();
  if (!b || !/^\d{13}$/.test(code13)) return null;
  const num = Number(code13);
  for (const len of [10, 9, 8]) {
    const step = 10 ** (13 - len);
    const from = Math.floor(num / step) * step;
    const rows = b.near.all(from, from + step);
    if (rows.length < 2) continue;
    const top = (key) => {
      const count = new Map();
      for (const r of rows) if (r[key]) count.set(r[key], (count.get(r[key]) || 0) + 1);
      const [value, n] = [...count.entries()].sort((x, y) => y[1] - x[1])[0] || ['', 0];
      return n >= 2 && n / rows.length >= 0.6 ? value : '';
    };
    const brand = tidyBrand(top('brand'));
    const type = typeOf(top('category'));
    if (!brand && !type) continue;
    return { brand, type };
  }
  return null;
}
