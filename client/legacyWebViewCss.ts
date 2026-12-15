import type { Plugin } from 'vite';

/**
 * На ТСД с Android 7–9 стоит WebView на Chrome 111–122. Он молча выбрасывает из CSS Astryx:
 *  • light-dark() (нужен Chrome 123+) — цвет пропадает целиком: синяя кнопка «Войти» белая на белом;
 *  • блоки @scope (нужен Chrome 118+) — в них лежит тема Tarmaq, без неё видны цвета Astryx.
 *
 * Плагин только добавляет запасные правила для старых WebView; новые браузеры видят то же, что и без него:
 *  1) перед каждым `@scope (R) to (…) { … }` — его копия без @scope: `:scope` → R, остальные
 *     селекторы → `:where(R) селектор`. Специфичность та же, а копия стоит раньше — новый браузер
 *     всё равно берёт правило из @scope;
 *  2) правило с light-dark(светлый, тёмный) получает светлый цвет, а исходное правило повторяется
 *     сразу за ним внутри `@supports (color: light-dark(…))` — его применяют только новые браузеры;
 *  3) тень с color-mix(… var() …) старый WebView рисует цветом текста — чёрной рамкой вокруг поля
 *     в фокусе (проверено на WebView 113). Lightning CSS уже кладёт перед такой тенью запасную с готовым
 *     цветом, а саму тень — в `@supports (color: color-mix(…))`. Это условие старый WebView проходит,
 *     поэтому дописываем к нему `and (color: light-dark(…))`: такие тени берут только Chrome 123+.
 *     То же для переменных с color-mix(… var() …): они тоже попадают в тени (--_press-paint у Astryx);
 *  4) в JS Astryx хранит цвета по умолчанию как light-dark(…) и может ставить их в style="…" —
 *     там запасное правило не добавить, поэтому в JS light-dark(светлый, тёмный) → светлый:
 *     приложение всегда в светлой теме.
 */
export function legacyWebViewCss(): Plugin {
  return {
    name: 'tarmaq-legacy-webview-css',
    apply: 'build',
    // Обычный (не post) плагин: получает уже собранный CSS до минификации и расчёта хеша имени файла,
    // поэтому новая версия CSS не застрянет в кэше ТСД под старым именем
    transform(code, id) {
      if (!/\.css(?:$|\?)/.test(id) || (!code.includes('@scope') && !code.includes(NEEDLE))) return null;
      return { code: legacyWebViewFallbacks(code), map: null };
    },
    // До расчёта хеша: новая версия JS тоже придёт на ТСД под новым именем
    renderChunk(code) {
      return code.includes(NEEDLE) ? { code: flattenLightDark(code), map: null } : null;
    }
  };
}

export function legacyWebViewFallbacks(css: string): string {
  return guardShadowColorMix(guardLightDark(addScopeFallbacks(css)));
}

/** Кусок CSS: либо текст между правилами (`@layer a, b;`, объявления), либо правило `prelude { body }` */
type Item = string | { prelude: string; body: string };

const GROUPING = /^@(?:media|supports|layer|container|document|-moz-document|starting-style)\b/i;
const SUPPORTS_LIGHT_DARK = '@supports (color:light-dark(red,red))';
const SHADOW_COLOR_MIX_VAR = /(?:^|[;{\s])(?:box-shadow|text-shadow|--[\w-]+)\s*:[^;}]*color-mix\([^;}]*var\(/i;

function addScopeFallbacks(css: string): string {
  if (!css.includes('@scope')) return css;
  return parse(css)
    .map((it) => {
      if (typeof it === 'string') return it;
      const head = it.prelude.trim();
      const root = /^@scope\s*\(/i.test(head) ? scopeRoot(head) : null;
      if (root) return unscope(it.body, root) + rule(it.prelude, it.body);
      return GROUPING.test(head) ? rule(it.prelude, addScopeFallbacks(it.body)) : rule(it.prelude, it.body);
    })
    .join('');
}

/** Тело @scope без самого @scope: так же выбирает элементы внутри R, только без нижней границы `to (…)` */
function unscope(body: string, root: string): string {
  const anchor = splitTopLevel(root).length > 1 ? `:is(${root})` : root;
  return parse(body)
    .map((it) => {
      if (typeof it === 'string') return it;
      const head = it.prelude.trim();
      if (head.startsWith('@')) {
        return GROUPING.test(head) ? rule(it.prelude, unscope(it.body, root)) : rule(it.prelude, flattenLightDark(it.body));
      }
      const selectors = splitTopLevel(head).map((sel) => {
        const s = sel.trim();
        if (/:scope\b|(?<!\\)&/.test(s)) return s.replace(/:scope\b/g, anchor).replace(/(?<!\\)&/g, `:is(${root})`);
        return `:where(${anchor}) ${s}`;
      });
      return rule(selectors.join(','), flattenLightDark(it.body));
    })
    .join('');
}

function guardLightDark(css: string): string {
  if (!css.includes(NEEDLE)) return css;
  return parse(css)
    .map((it) => {
      if (typeof it === 'string') return it;
      const head = it.prelude.trim();
      if (!it.body.includes(NEEDLE)) return rule(it.prelude, it.body);
      if (GROUPING.test(head) || /^@scope\b/i.test(head)) return rule(it.prelude, guardLightDark(it.body));
      // @keyframes, @font-face, @property: внутрь @supports их не положить — остаётся светлый цвет
      if (head.startsWith('@')) return rule(it.prelude, flattenLightDark(it.body));
      return rule(it.prelude, flattenLightDark(it.body)) + rule(SUPPORTS_LIGHT_DARK, rule(it.prelude, it.body));
    })
    .join('');
}

function guardShadowColorMix(css: string): string {
  if (!css.includes('color-mix(')) return css;
  return parse(css)
    .map((it) => {
      if (typeof it === 'string') return it;
      const head = it.prelude.trim();
      if (/^@supports\b/i.test(head) && /color-mix\(/i.test(head) && SHADOW_COLOR_MIX_VAR.test(it.body)) {
        return rule(`${head} and (color:light-dark(red,red))`, it.body);
      }
      return GROUPING.test(head) || /^@scope\b/i.test(head) ? rule(it.prelude, guardShadowColorMix(it.body)) : rule(it.prelude, it.body);
    })
    .join('');
}

const rule = (prelude: string, body: string) => `${prelude}{${body}}`;

function scopeRoot(prelude: string): string | null {
  const open = prelude.indexOf('(');
  let depth = 0;
  for (let i = open; i < prelude.length; i++) {
    if (prelude[i] === '(') depth++;
    else if (prelude[i] === ')' && --depth === 0) return prelude.slice(open + 1, i).trim() || null;
  }
  return null;
}

function parse(css: string): Item[] {
  const items: Item[] = [];
  let start = 0;
  for (let i = 0; i < css.length; ) {
    const c = css[i];
    if (c === '"' || c === "'") i = skipString(css, i);
    else if (c === '/' && css[i + 1] === '*') i = skipComment(css, i);
    else if (c === ';') {
      items.push(css.slice(start, i + 1));
      start = ++i;
    } else if (c === '{') {
      const close = matchBrace(css, i);
      items.push({ prelude: css.slice(start, i), body: css.slice(i + 1, close) });
      start = i = close + 1;
    } else i++;
  }
  if (start < css.length) items.push(css.slice(start));
  return items;
}

function matchBrace(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; ) {
    const c = css[i];
    if (c === '"' || c === "'") i = skipString(css, i);
    else if (c === '/' && css[i + 1] === '*') i = skipComment(css, i);
    else {
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return i;
      i++;
    }
  }
  return css.length;
}

function skipString(css: string, i: number): number {
  const quote = css[i];
  for (let j = i + 1; j < css.length; j++) {
    if (css[j] === '\\') j++;
    else if (css[j] === quote || css[j] === '\n') return j + 1;
  }
  return css.length;
}

function skipComment(css: string, i: number): number {
  const end = css.indexOf('*/', i + 2);
  return end < 0 ? css.length : end + 2;
}

/** Делит список селекторов по запятым верхнего уровня */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '"' || c === "'") i = skipString(text, i) - 1;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

const NEEDLE = 'light-dark(';
/** Дальше этих символов значение цвета не продолжается (`}` не стоп: в JS бывает light-dark(${a}, ${b})) */
const STOP = new Set([';', '\n', '"', "'", '`']);

/** light-dark(a, b) → a */
export function flattenLightDark(text: string): string {
  let out = '';
  let from = 0;
  for (;;) {
    const at = text.indexOf(NEEDLE, from);
    if (at < 0) return out + text.slice(from);
    const start = at + NEEDLE.length;
    // «…-light-dark(» — часть другого имени, не функция цвета
    if (at > 0 && /[\w-]/.test(text[at - 1])) {
      out += text.slice(from, start);
      from = start;
      continue;
    }
    let depth = 0;
    let comma = -1;
    let commas = 0;
    let end = -1;
    for (let j = start; j < text.length && j < start + 600; j++) {
      const c = text[j];
      if (STOP.has(c)) break;
      if (c === '(') depth++;
      else if (c === ')') {
        if (depth === 0) {
          end = j;
          break;
        }
        depth--;
      } else if (c === ',' && depth === 0) {
        commas++;
        if (comma < 0) comma = j;
      }
    }
    if (end < 0 || commas !== 1) {
      out += text.slice(from, start);
      from = start;
      continue;
    }
    out += text.slice(from, at) + flattenLightDark(text.slice(start, comma).trim());
    from = end + 1;
  }
}
