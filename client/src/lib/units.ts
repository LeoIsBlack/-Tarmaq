/** Единицы измерения, которые предлагаются кнопками. Любую другую можно вписать вручную. */
export const UNIT_OPTIONS = ['шт', 'кг', 'л', 'м', 'уп', 'кор', 'пара', 'рулон'] as const;

export interface UnitSuggestion {
  unit: string;
  reason: string;
  /** true — явный признак (развес, метраж): можно ставить сразу. false — только подсказка «Похоже, …?» */
  strong: boolean;
}

/*
 * В опте «Сахар 1 кг» или «Сок 1 л» почти всегда считают штуками (пачками, бутылками).
 * Поэтому вес или объём в названии единицу НЕ меняют: сразу ставим её только по явным словам
 * «развес», «на вес», «метраж», «на отрез», «розлив».
 */
const STRONG_RULES: { re: RegExp; unit: string; reason: string }[] = [
  // «на вес» только отдельными словами — иначе сработает на «Навес для двери»
  { re: /развес|(^|[^а-яё])на\s+вес([^а-яё]|$)|весов(ой|ая|ое|ые)([^а-яё]|$)/i, unit: 'кг', reason: 'в названии «развес / на вес»' },
  { re: /метраж|(^|[^а-яё])на\s+отрез|погонн|пог\.\s*м/i, unit: 'м', reason: 'в названии «метраж / на отрез»' },
  { re: /розлив|разлив/i, unit: 'л', reason: 'в названии «на розлив»' }
];

const WEAK_RULES: { re: RegExp; unit: string; reason: string }[] = [
  { re: /кроссовк|ботин|туфл|сапог|перчат|носк|тапоч|тапк|шлепан|сандал|кед[ыа]?\b/i, unit: 'пара', reason: 'обувь и перчатки считают парами' },
  { re: /кабел|провод|шланг|ткан|тесьм|цеп[ьи]\b|сетка\s+рабиц/i, unit: 'м', reason: 'такой товар часто продают метрами' },
  { re: /обо[ий]\b|обои|скотч|плёнк|пленк|рубероид|линолеум/i, unit: 'рулон', reason: 'такой товар часто считают рулонами' }
];

export function suggestUnit(
  name: string,
  category: string,
  products: { category?: string | null; unit: string }[]
): UnitSuggestion | null {
  const text = name.trim();
  if (text) {
    for (const r of STRONG_RULES) if (r.re.test(text)) return { unit: r.unit, reason: r.reason, strong: true };
  }

  // Как обычно считают товары этой категории в вашем каталоге
  const cat = category.trim().toLowerCase();
  if (cat) {
    const counts = new Map<string, number>();
    for (const p of products) {
      if ((p.category || '').trim().toLowerCase() !== cat) continue;
      const u = (p.unit || 'шт').trim();
      counts.set(u, (counts.get(u) || 0) + 1);
    }
    let best = '';
    let bestN = 0;
    let total = 0;
    for (const [u, n] of counts) {
      total += n;
      if (n > bestN) {
        best = u;
        bestN = n;
      }
    }
    if (best && best !== 'шт' && bestN >= 2 && bestN / total >= 0.6) {
      return { unit: best, reason: `так считают ${bestN} из ${total} товаров категории «${category.trim()}»`, strong: false };
    }
  }

  if (text) {
    for (const r of WEAK_RULES) if (r.re.test(text)) return { unit: r.unit, reason: r.reason, strong: false };
  }
  return null;
}

/** «120 шт · 15 кг · 4 л» — без складывания штук с килограммами */
export function unitsSummary(items: { qty: number; unit?: string | null }[]): string {
  const map = new Map<string, number>();
  for (const it of items) {
    const u = (it.unit || 'шт').trim() || 'шт';
    map.set(u, (map.get(u) || 0) + it.qty);
  }
  if (map.size === 0) return '0 шт';
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([u, n]) => `${n.toLocaleString('ru-RU')} ${u}`)
    .join(' · ');
}
