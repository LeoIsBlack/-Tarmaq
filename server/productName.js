/*
  Из сырых названий справочников («ПЕЧЕНЬЕ ЯШКИНО КЛУБНИКА 137ГР КОР 1/12», «Duru sof.sens. 4x0.09kg #2»)
  делаем название, которое не стыдно напечатать в накладной: «Печенье Яшкино клубника 137 г».
  Только чистые функции: ни базы, ни сети.
*/

const CYR = /[а-яё]/i;
const HAN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
// Граница слова для кириллицы: \b в JavaScript её не понимает
const END = '(?![a-zа-яё])';
const START = '(?<![a-zа-яё])';

/** Есть русское слово (а не только «г» или «мл») */
export const hasRussian = (s) => /[а-яё]{3,}/i.test(String(s || ''));
export const hasHan = (s) => HAN.test(String(s || ''));
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const upFirst = (s) => s.replace(/^([^a-zа-яё0-9]*)([a-zа-яё])/i, (_, p, c) => p + c.toUpperCase());
const titleWord = (w) => w.toLowerCase().replace(/(^|[-'’/&.])([a-zà-ÿа-яё])/g, (_, p, c) => (p === "'" || p === '’' ? p + c : p + c.toUpperCase()));

const ENTITIES = { quot: '"', amp: '&', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const decode = (s) =>
  s
    .replace(/&(quot|amp|apos|lt|gt|nbsp);/gi, (_, e) => ENTITIES[e.toLowerCase()])
    .replace(/&#(\d{2,5});/g, (_, n) => String.fromCodePoint(Number(n)));

// ---------- Единицы ----------

const num = (s) => Number(String(s).replace(',', '.'));
const fmt = (n) => String(Math.round(n * 1000) / 1000).replace('.', ',');

const plural = (n, [one, few, many]) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (!Number.isInteger(n)) return few;
  if (a > 10 && a < 20) return many;
  return b === 1 ? one : b >= 2 && b <= 4 ? few : many;
};
// «15предм», «12лист», «10цв» → словом
const COUNTED = {
  предм: ['предмет', 'предмета', 'предметов'],
  лист: ['лист', 'листа', 'листов'],
  цв: ['цвет', 'цвета', 'цветов'],
  табл: ['таблетка', 'таблетки', 'таблеток'],
  пар: ['пара', 'пары', 'пар']
};

/** «0.11 kg» → «110 г», «0.5l» → «0,5 л»: так, как пишут на ценниках */
function unitText(value, unit) {
  const v = num(value);
  const u = unit.toLowerCase().replace('.', '');
  if (/^(ml|мл)$/.test(u)) return `${fmt(v)} мл`;
  if (/^(cl|сл)$/.test(u)) return `${fmt(v * 10)} мл`;
  if (/^(l|li|л|lt|ltr|литр|литра|литров)$/.test(u)) return v > 0 && v < 0.1 ? `${fmt(v * 1000)} мл` : `${fmt(v)} л`;
  if (/^(kg|кг)$/.test(u)) return v > 0 && v < 1 ? `${fmt(v * 1000)} г` : `${fmt(v)} кг`;
  if (/^(g|gr|gm|г|гр|грамм)$/.test(u)) return `${fmt(v)} г`;
  if (/^(mg|мг)$/.test(u)) return `${fmt(v)} мг`;
  if (/^(mm|мм)$/.test(u)) return `${fmt(v)} мм`;
  if (/^(cm|см)$/.test(u)) return `${fmt(v)} см`;
  if (/^(m|м)$/.test(u)) return `${fmt(v)} м`;
  if (/^(pcs|pc|шт|штук)$/.test(u)) return `${fmt(v)} шт`;
  if (/^(w|вт)$/.test(u)) return `${fmt(v)} Вт`;
  if (/^(gb|гб)$/.test(u)) return `${fmt(v)} ГБ`;
  if (/^(tb|тб)$/.test(u)) return `${fmt(v)} ТБ`;
  if (/^(inch|дюйм)$/.test(u)) return `${fmt(v)} ${plural(v, ['дюйм', 'дюйма', 'дюймов'])}`;
  if (COUNTED[u]) return `${fmt(v)} ${plural(v, COUNTED[u])}`;
  return `${value} ${unit}`;
}

const UNIT_WORDS = 'ml|мл|cl|сл|ltr|lt|li|l|литров|литра|литр|л|kg|кг|gr|gm|g|грамм|гр|г|mg|мг|mm|мм|cm|см|m|м|pcs|pc|штук|шт|w|вт|gb|гб|tb|тб|inch|дюйм|предм|лист|цв|табл|пар';
const NUMBER = '\\d+(?:[.,]\\d+)?';
// «12x16 x 9cm», «4x0.09kg», «5*80ГР»: множители и единица в конце
const MULTI_RE = new RegExp(`(?<![\\d.,a-zа-яё-])(${NUMBER}(?:\\s*[xх×*]\\s*${NUMBER})+)\\s*(${UNIT_WORDS})\\.?${END}`, 'gi');
const SINGLE_RE = new RegExp(`(?<![\\da-zа-яё-]|\\d[.,])(${NUMBER})\\s*(${UNIT_WORDS})\\.?${END}`, 'gi');
const TIDY_SIZE = /(\d+(?:,\d+)?)\s(мл|л|кг|г|мг)(?![а-яё])/;

function tidyUnits(s) {
  // «d-17.5cm», «h=32см» → «d 17,5 см»
  let out = s.replace(/(?<![a-zа-яё])([dhlдшвн])\s*[-=]\s*(?=\d+(?:[.,]\d+)?\s*(?:cm|mm|см|мм))/gi, '$1 ');
  out = out.replace(MULTI_RE, (_, dims, unit) => {
    const parts = dims.split(/\s*[xх×*]\s*/i);
    // У веса и объёма пересчитываем только последнее число: «4x0.09kg» — четыре по 90 г
    const last = unitText(parts.pop(), unit);
    return `${parts.map((p) => fmt(num(p))).join('×')}×${last}`;
  });
  out = out.replace(SINGLE_RE, (_, v, unit) => unitText(v, unit));
  // Размеры без единицы: «140x205» → «140×205»; память «8/256gb» → «8/256 ГБ»
  return out
    .replace(/(?<![\d.,a-zа-яё-])\d+(?:[.,]\d+)?(?:[xх*]\d+(?:[.,]\d+)?)+(?![\da-zа-яё-])/gi, (m) => m.replace(/[xх*]/gi, '×'))
    .replace(/(\d+\/\d+)(gb|гб)(?![a-zа-яё])/gi, '$1 ГБ')
    .replace(/(\d)\s*[%℅]/g, '$1%')
    .replace(/(\d)\.(\d+)%/g, '$1,$2%');
}

/** Объём или вес из названия: «330 мл», «1 л» → миллилитры или граммы, чтобы сравнивать между справочниками */
export function sizeOf(name) {
  const m = TIDY_SIZE.exec(name);
  if (!m) return 0;
  const v = num(m[1]);
  return Math.round(m[2] === 'л' || m[2] === 'кг' ? v * 1000 : v);
}

/** «330 ml» → «330 мл» */
export const tidyQuantity = (q) => squash(tidyUnits(decode(squash(q)))).slice(0, 40);

// ---------- Лишнее в названиях ----------

const COUNTRIES = 'россия|рф|казахстан|кз|беларусь|белоруссия|рб|китай|кнр|узбекистан|украина|кыргызстан|киргизия|турция|германия|польша|италия|франция|испания|индия|южная корея|корея|япония|латвия|литва|эстония|сербия|вьетнам|сша|швейцария|австрия|нидерланды|голландия|чехия|словакия|венгрия|румыния|болгария|греция|португалия|израиль|иран|пакистан|таиланд|тайланд|малайзия|индонезия|тайвань|шри-ланка|грузия|армения|азербайджан|молдова|таджикистан|туркменистан|монголия|англия|великобритания|швеция|финляндия|норвегия|дания|бельгия|ирландия|мексика|бразилия|канада|египет';
const COUNTRY_TAIL = new RegExp(`[\\s,(]+(?:${COUNTRIES})[\\s).,]*$`, 'i');
// Упаковка, которая покупателю ничего не говорит. «Ж/б», «ст/б» и «ПЭТ» оставляем: по ним отличают товар
const PACKAGING = new RegExp(
  `${START}(?:мяг\\/уп|мягуп|мяг\\/у|тв\\/уп|твуп|т\\/уп|т\\/у|в\\/у|вак\\.?\\s?уп|в\\/уп|карт[\\s/]уп|к\\/уп|пл[\\\\/]уп|фл[/.]п|тва|п\\/э|п\\/бут|п\\/п|п\\.п|п\\/уп|д\\/п|д\\.п|дойпак|дой-пак|пл\\/ст|п\\/ст|пл\\/бут|пл\\/б|п\\/б|п\\.б|т\\/п|т\\/пак|т\\/б|тетрапак|tetra\\s?pak|tetrapak|пюрпак|ассортим|асс-т|б\\/ц)\\.?${END}`,
  'gi'
);
// «(rakhat/Kazakh.)», «(vetekspress/astana)» — фирма и город из кассовых выгрузок. Цвета и модели в скобках не трогаем
const PLACES = [
  'kaz\\w*|kz\\w*|almaty|astana|ural\\w*|rudniy|pavl\\w*|karag\\w*|shymk\\w*|aktob\\w*|kokshe\\w*|russia\\w*|msk|mos|moskv\\w*|spb|m\\.?o|lipetsk?',
  'novos\\w*|omsk|perm|samara?|sar|saratov|saransk|tula|izhevsk|ekat\\w*|kirov|penza|voronezh|barn\\w*|biysk|irkutsk|kazan|ufa|tyumen|ryazan',
  'tomsk?|kaluga|klngr|krasnod\\w*|volg\\w*|chel\\w*|tv\\.?o|bashk?|belarus|minsk|ua|ukrain\\w*|turk\\w*|china|germany|poland|italy|france|japan|korea|armenia'
].join('|');
const MAKER_PLACE = new RegExp(`\\([^()]*\\/\\s*(?:g\\.\\s?)?(?:${PLACES})\\.?\\s*\\)`, 'gi');
// «500ml j bo l g», «0.4kg s» — виды упаковки латинскими сокращениями после веса. Только строчные: «L» и «XL» — размер
const POS_TAIL =
  /(\d\s?(?:ml|l|kg|gr|g|мл|л|кг|гр|г))(?:\s+(?:[a-z]|bo|us|ts|tms|yc|wp|cw|bl|lft|sp|spm|tu|tb|nf|vapo|usg|gr|grn|fw|dd|cbl|sr|fl|dw|wg|sgl|pet|btl|st|rl|hu|ns|sl|pm|nq|fp|kp|pl|tg|rdg|ctn|jar|whfl))+(?=(?:\s+\d+(?:[.,]\d+)?%)?\s*$)/;
// «лапша a h 0.4kg», «c i 1.5l» — их же пометки перед весом. Одна буква может значить своё: «витамин c 100 мл»
const POS_CODES = /(?<!витамин[а-яё]*|vit[a-z.]*)(?:\s(?:[a-z]|whfl)){2,}(?=\s\d+(?:[.,]\d+)?\s?(?:ml|l|kg|gr|g|мл|л|кг|гр|г)$)/i;
const TAIL_BOX = /(?<!\d)[\s,]+(?:кор|уп|к\/к|пак|шт)\.?$/i;

/** Убираем служебные хвосты; «1/24» в конце — это штук в коробке */
function stripNoise(raw) {
  let s = raw;
  let pack = 0;
  const box = (n) => {
    const v = Number(n);
    if (!pack && v >= 2 && v <= 200) pack = v;
    return ' ';
  };
  s = s
    .replace(/[®™©_]|!{2,}/g, ' ')
    // Сам штрихкод, ГОСТ и фирма-отправитель в названии не нужны
    .replace(/(?<![\d-])\d{12,14}(?![\d-])/g, ' ')
    .replace(/гост\s*р?\s*\d[\d-]*/gi, ' ')
    .replace(/\((?:ооо|оао|зао|ао|тоо|ип)\s[^()]*\)/gi, ' ')
    // Чай: «pk 25tb» — пакетики, а не терабайты
    .replace(/(?<![a-z])pk\s+(\d{1,3})\s?tb(?![a-z])/gi, (_, n) => `${n} ${plural(Number(n), ['пакетик', 'пакетика', 'пакетиков'])}`)
    // «арах.и мол.шок.» → «арах. и мол. шок.»
    .replace(/([а-яё]{2,})\.(?=[a-zа-яё\d])/gi, '$1. ')
    .replace(/["«»„“”]/g, ' ')
    .replace(/[`´‘’]/g, "'")
    // Кавычки вокруг слов убираем, апостроф внутри слова (L'Oréal) оставляем
    .replace(/(?<![a-zа-яё])'|'(?![a-zа-яё])/gi, ' ')
    // В выгрузках теряется запятая: «0 33 Л»
    .replace(/(?<![\d.,])0 (\d{1,3})(?=\s*(?:л|l|кг|kg)(?![a-zа-яё]))/gi, '0,$1')
    .replace(/\((?:\s*#?\s*\d*\s*)\)/g, ' ')
    .replace(/\(\s*1\s*[xх/]\s*(\d{1,4})\s*\)/gi, (_, n) => box(n))
    .replace(/\(\s*(?:упак|уп|кор)\.?\s*(\d{1,4})\s*шт\s*\)/gi, (_, n) => box(n))
    .replace(/\(\s*шк\s*[-–:]?\s*\d+\s*\)/gi, ' ')
    // «(RAKHAT/KAZAKHSTAN)» — выгрузка с фирмой и страной в скобках
    .replace(MAKER_PLACE, ' ')
    .replace(/#\s*\d+/g, ' ')
    .replace(/\/{2,}/g, ' ')
    .replace(/,?\s*ш\/к\s*\d+/gi, ' ')
    // Код ТН ВЭД и слово «Штука» — хвосты из бухгалтерских выгрузок
    .replace(/(?<!\d)\d{10}(?!\d)/g, ' ')
    .replace(/\s+штука\s*$/i, ' ')
    .replace(/\/\s*\d{4,}\s*\//g, ' ');
  s = squash(s);
  for (let i = 0; i < 3; i += 1) {
    const before = s;
    s = s
      .replace(/[\s,(]+1\s*\/\s*(\d{1,4})[\s)]*$/, (_, n) => box(n))
      // «800мл*12шт», «270 г х 10» — штук в коробке после веса
      .replace(/(\d\s*(?:мл|ml|л|l|г|гр|g|кг|kg))\s*[*xх×]\s*(\d{1,3})\s*(?:шт\.?)?(?:\s+\d{4,})?\s*$/i, (_, size, n) => `${size}${box(n)}`)
      .replace(/(?:\s\d{4}){2}\s*$/, ' ')
      .replace(/[\s,]*\/\s*(\d{1,3})\s*(?:шт\.?)?\s*\/?$/i, (m, n, at, all) => (/\d\s*$/.test(all.slice(0, at)) ? m : box(n)))
      .replace(COUNTRY_TAIL, ' ')
      .replace(/\s0\s*$/, ' ');
    s = squash(s);
    if (s === before) break;
  }
  s = squash(s.replace(PACKAGING, ' ')).replace(TAIL_BOX, '').replace(POS_TAIL, '$1').replace(POS_CODES, '');
  // «Соль д/ван», «Средство д/посуды»: кассовое сокращение — словом
  s = s
    .replace(new RegExp(`${START}д\\/\\s?(?=[а-яё]{3,})`, 'gi'), 'для ')
    .replace(new RegExp(`(?<=${START}для\\s)ван${END}`, 'gi'), 'ванн');
  // «18*145г … 1/18»: коробка указана дважды, в названии хватит веса одной штуки
  if (pack) s = s.replace(new RegExp(`(?<![\\d.,])${pack}\\s*[*xх×]\\s*(?=\\d)`, 'i'), '');
  // Название записано дважды подряд: «Кетчуп Heinz томатный 550 г кетчуп қызанақ»
  s = s.replace(/(?<![а-яё])([а-яё]{5,}) \1(?![а-яё])/gi, '$1');
  const first = s.split(' ')[0].toLowerCase();
  const again = first.length >= 4 ? s.toLowerCase().indexOf(` ${first} `, first.length + 8) : -1;
  if (again > 0 && /\d/.test(s.slice(0, again))) s = s.slice(0, again);
  s = s
    .replace(new RegExp(`${START}(?:ж[/.]б|жб)${END}`, 'gi'), 'ж/б')
    .replace(new RegExp(`${START}(?:ст\\/бут|стбут|ст\\/б|стб|с\\/б)${END}`, 'gi'), 'ст/б')
    .replace(new RegExp(`${START}пэт${END}`, 'gi'), 'ПЭТ');
  return { text: squash(s), pack };
}

// ---------- Регистр букв ----------

const KEEP_CAPS = new Set(
  'LED USB UHT SPF UV HD DVD CD TV PC RGB XL XXL XXXL XS WC BBQ DHA NFC HDMI SSD LG HP JBL BMW IKEA VIP ПЭТ ЛДСП ДСП МДФ ПВХ СССР ГОСТ СВЧ ТВ ФМ РК'.split(' ')
);
const LATIN_SMALL = new Set(['of', 'and', 'the', 'with', 'for', 'to', 'in', 'on', 'by', 'a', 'de', 'la', 'le', 'for']);

/** Доля заглавных среди букв: выше 0,6 — название набрано КАПСОМ */
function isCaps(s) {
  const letters = s.match(/[a-zа-яё]/gi) || [];
  if (letters.length < 5) return false;
  const upper = letters.filter((c) => c === c.toUpperCase()).length;
  return upper / letters.length > 0.6;
}

function tidyCase(s) {
  const caps = isCaps(s);
  // Часть слов КАПСОМ, часть нет: «МАЙОНЕЗ ПРОВАНСАЛЬ 800 г ведро»
  const shouted = (s.match(/(?<![а-яё])[А-ЯЁ]{4,}(?![а-яё])/g) || []).length >= 2;
  return s
    .split(' ')
    .map((w, i) => {
      const bare = w.replace(/[^a-zа-яё]/gi, '');
      if (!bare || w === 'ж/б' || w === 'ст/б') return w;
      if (KEEP_CAPS.has(bare.toUpperCase()) && (caps || bare === bare.toUpperCase())) return w.toUpperCase();
      const latin = /[a-z]/i.test(bare) && !CYR.test(bare);
      if (latin) {
        // Модель: буквы вместе с цифрами — «kl-5044», «a920»
        if (/\d/.test(w)) return w === w.toLowerCase() && w.length <= 14 && !/\d(?:мл|г)$/.test(w) ? w.toUpperCase() : w;
        if (i > 0 && LATIN_SMALL.has(w.toLowerCase())) return w.toLowerCase();
        if (caps || (bare === bare.toUpperCase() && bare.length >= 4)) return titleWord(w);
        return w === w.toLowerCase() && bare.length >= 3 ? titleWord(w) : w;
      }
      return caps || (shouted && bare === bare.toUpperCase() && bare.length > 1) ? w.toLowerCase() : w;
    })
    .join(' ');
}

// ---------- Бренд ----------

/** «COCA-COLA SERVICES SA/NV» → «Coca-Cola», «белоснежка (RAKHAT/KAZAKHSTAN)» → «Белоснежка» */
export function tidyBrand(raw) {
  let b = squash(decode(String(raw ?? ''))).replace(/[®™©"«»]/g, '');
  b = squash(b.replace(/\s*\([^)]*\)?\s*/g, ' '));
  b = b
    .replace(/\s+(services\s+)?(sa\/nv|s\.?a\.?|llc|ltd|gmbh|inc|co|corp|ооо|тоо|ао|зао|оао|ип)\.?$/i, '')
    .replace(/^(тоо|ооо|ао|зао|оао|ип)\s+/i, '')
    .trim();
  if (!b || /^\d+$/.test(b) || /\?{2,}/.test(b)) return '';
  if (/^(no brand|noname|no name|без бренда|нет бренда|тендер|default|unknown|нет|китай|china)$/i.test(b)) return '';
  b = b.replace(/(?<![a-zа-яё])[A-ZА-ЯЁ]{5,}(?![a-zа-яё])/g, (w) => (KEEP_CAPS.has(w) ? w : titleWord(w)));
  if (b === b.toLowerCase() || (b === b.toUpperCase() && b.replace(/[^a-zа-яё]/gi, '').length > 3 && !KEEP_CAPS.has(b))) {
    b = b.split(' ').map(titleWord).join(' ');
  }
  return b.slice(0, 80);
}

/** Бренд в названии — так, как он пишется: «коврик perfecto linea» → «Коврик Perfecto Linea» */
export function applyBrand(name, brand) {
  if (!brand || (brand.length < 3 && brand !== brand.toUpperCase())) return name;
  // «COCA COLA», «RedBull» — тот же бренд, просто записан слитно или без дефиса
  const loose = brand
    .split(/[\s-]+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\s-]*');
  return name.replace(new RegExp(`${START}${loose}${END}`, 'gi'), brand);
}

// ---------- Готовое название ----------

/** Название из справочника → { name, pack }. pack — сколько штук в коробке, если это написано в названии */
export function tidyName(raw, brand = '') {
  const { text, pack } = stripNoise(squash(decode(String(raw ?? ''))));
  let s = tidyUnits(text);
  s = tidyCase(s);
  s = s
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/,(?=[a-zа-яё(])/gi, ', ')
    .replace(/\(\s+/g, '(')
    .replace(/\(\s*\)/g, '')
    .replace(/[,;]{2,}/g, ',')
    .replace(/^[\s,.;:/\\\-–*]+/, '')
    .replace(/[\s,;:/\\\-–*(]+$/, '');
  // Точка в конце нужна только сокращению вроде «негаз.»
  s = squash(applyBrand(squash(s), brand)).replace(/(\d|\))\.$/, '$1');
  return { name: upFirst(s).slice(0, 200), pack };
}

// Категории в справочниках во множественном числе, а товар один
const SINGULAR = new Map(
  Object.entries({
    напитки: 'напиток', 'газированные напитки': 'газированный напиток', 'энергетические напитки': 'энергетический напиток', соки: 'сок',
    нектары: 'нектар', лимонады: 'лимонад', 'минеральные воды': 'минеральная вода', воды: 'вода', чаи: 'чай', йогурты: 'йогурт', сыры: 'сыр',
    батончики: 'батончик', 'шоколадные батончики': 'шоколадный батончик', соусы: 'соус', кетчупы: 'кетчуп', майонезы: 'майонез', масла: 'масло',
    кремы: 'крем', шампуни: 'шампунь', мыла: 'мыло', дезодоранты: 'дезодорант', 'зубные пасты': 'зубная паста', 'гели для душа': 'гель для душа',
    'кремы для рук': 'крем для рук', 'кремы для лица': 'крем для лица', помады: 'помада', духи: 'духи', супы: 'суп', джемы: 'джем',
    торты: 'торт', пирожные: 'пирожное', десерты: 'десерт', 'жевательные резинки': 'жевательная резинка', 'детское питание': 'детское питание'
  })
);
// «Продукты быстрого приготовления», «Хозяйственные товары»: рубрика, а не то, что лежит в руках
const VAGUE_TYPE = /продукт|товар|издели|принадлежност|аксессуар|прочее|прочие|закуск|добавлен|сырь|блюда|питани|еда|косметика|гигиена|аптека|средства$/i;

/** Тип товара, который можно поставить первым словом в названии; рубрика — пусто */
export function goodType(raw) {
  const t = squash(raw).toLowerCase();
  if (!t || t.length > 34 || !/^[а-яё][а-яё\s-]+$/.test(t) || VAGUE_TYPE.test(t)) return '';
  return SINGULAR.get(t) || t;
}

/** Тип товара по-русски + бренд + латинское название: «Вода Wahaha 596 мл» */
export function composeName({ type = '', brand = '', latin = '', quantity = '' }) {
  const title = latin ? tidyName(latin, brand).name : '';
  const parts = [];
  if (type) parts.push(upFirst(type));
  // «NONGUF SPRING» при бренде Nongfu Spring — тот же бренд с опечаткой, второй раз не пишем
  const onlyBrand = brand && title && nameTokens(title).length <= nameTokens(brand).length && agreement(title, brand) >= 0.5;
  if (brand && (onlyBrand || !title.toLowerCase().includes(brand.toLowerCase()))) parts.push(brand);
  if (title && !(onlyBrand && type)) parts.push(title);
  let name = squash(parts.join(' '));
  const qty = tidyQuantity(quantity);
  if (qty && !sizeOf(name) && !name.includes(qty)) name = `${name} ${qty}`;
  return upFirst(name).slice(0, 200);
}

// ---------- Сравнение и выбор ----------

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'j', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'u', я: 'a'
};
const COMMON = new Set('для без при или вкус вкусом шт мл кг гр см мм pet пэт негаз газ'.split(' '));

/** Слова названия на слух: «Кока-Кола» и «Coca-Cola» дают одно и то же */
export function nameTokens(s) {
  return [
    ...new Set(
      String(s || '')
        .toLowerCase()
        .split(/[^a-zà-ÿа-яё]+/)
        .filter((w) => w.length >= 3 && !COMMON.has(w))
        .map((w) =>
          (CYR.test(w) ? [...w].map((c) => TRANSLIT[c] ?? c).join('') : w.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
            .replace(/ck|c(?=[aoukl])|q/g, 'k')
            .replace(/c(?=[eiy])/g, 's')
            .replace(/ph/g, 'f')
            .replace(/w/g, 'v')
            .replace(/x/g, 'ks')
            .replace(/y/g, 'i')
            .replace(/(.)\1+/g, '$1')
        )
        .filter((w) => w.length >= 2)
    )
  ];
}

function bigrams(w) {
  const out = [];
  for (let i = 0; i < w.length - 1; i += 1) out.push(w.slice(i, i + 2));
  return out;
}
function sameWord(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  const A = bigrams(a);
  const B = bigrams(b);
  const rest = [...B];
  let hit = 0;
  for (const g of A) {
    const i = rest.indexOf(g);
    if (i >= 0) {
      hit += 1;
      rest.splice(i, 1);
    }
  }
  return (2 * hit) / (A.length + B.length) >= 0.6;
}

/** 0…1: насколько два названия говорят об одном товаре (по более короткому из них) */
export function agreement(a, b) {
  const A = nameTokens(a);
  const B = nameTokens(b);
  if (!A.length || !B.length) return 0;
  const [few, many] = A.length <= B.length ? [A, B] : [B, A];
  const hit = few.filter((t) => many.some((x) => sameWord(t, x))).length;
  return hit / few.length;
}

const SOURCE_WEIGHT = { nct: 6, base: 5, off: 4 };

function quality(c) {
  const n = c.name;
  const words = n.split(' ').length;
  let q = SOURCE_WEIGHT[c.source] || 0;
  if (hasRussian(n)) q += 14;
  if (sizeOf(n)) q += 7;
  if (words >= 3) q += 4;
  if (words < 2) q -= 8;
  if (n.length > 70) q -= Math.min(16, (n.length - 70) / 4);
  // Обрубленные сокращения: «напиток с/г мин пит»
  q -= Math.min(6, (n.match(/(?:^|\s)[а-яё]{1,4}\.(?=[а-яё\s])/gi) || []).length * 2);
  if (/\.\.|_|\*|!/.test(n)) q -= 6;
  // Чужой артикул посреди названия и дважды написанный объём — признаки выгрузки из бухгалтерии
  if (/\s\/|\/\s/.test(n)) q -= 3;
  if (c.source === 'nct' && /(?:^|\s)\d{5,}(?=\s|$)/.test(n)) q -= 5;
  if ((n.match(/\d\s(?:мл|л|кг|г)(?![а-яё])/g) || []).length > 1) q -= 6;
  if (/[«(]?(?:^|\s)[A-ZА-ЯЁ]{4,}(?:\s[A-ZА-ЯЁ]{4,})+/.test(n)) q -= 5;
  // Одиночные латинские буквы — обрывки торговых сокращений: «chicken a l 360 г s»
  q -= Math.min(8, (n.match(/(?:^|\s)[a-z](?=\s|$)/g) || []).length * 3);
  if (c.weak) q -= 6;
  return q;
}

/**
  Лучшее название из нескольких справочников.
  Справочники ошибаются, поэтому важнее всего согласие между ними: название, которое подтвердил другой источник,
  выигрывает у красивого, но одинокого. conflict — источники говорят о разных товарах, человеку нужно посмотреть.
*/
export function chooseNames(candidates) {
  const list = candidates.filter((c) => c.name && c.name.length >= 2);
  if (list.length === 0) return { best: null, others: [], conflict: false };
  // Подтверждать должно само название: бренд и категория в справочнике бывают верными при чужом названии
  const text = (c) => (c.weak ? c.name : `${c.name} ${c.brand || ''} ${c.extra || ''}`);
  const scored = list.map((c) => {
    let support = 0;
    for (const o of list) {
      if (o === c || o.source === c.source) continue;
      let a = agreement(c.name, text(o));
      const s1 = sizeOf(c.name);
      const s2 = sizeOf(o.name) || o.size || 0;
      if (a > 0 && s1 && s2) a += s1 === s2 ? 0.25 : -0.15;
      support = Math.max(support, a);
    }
    return { c, support, score: quality(c) + (support >= 0.3 ? 12 + 10 * Math.min(1, support) : 0) };
  });
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0].c;
  // Латиница без бренда («Css Iron Penyapu») человеку ничего не скажет — вторым вариантом её не предлагаем
  const useful = (c) => hasRussian(c.name) || Boolean(c.brand);
  const others = [];
  for (const s of scored.slice(1)) {
    if (!useful(s.c)) continue;
    const same = [best, ...others].some((x) => {
      const a = agreement(x.name, s.c.name);
      return a >= 0.75 && (sizeOf(x.name) === sizeOf(s.c.name) || !sizeOf(s.c.name));
    });
    if (!same) others.push(s.c);
    if (others.length === 2) break;
  }
  const sources = new Set(list.map((c) => c.source));
  const conflict = sources.size > 1 && list.some((o) => useful(o) && o.source !== best.source && agreement(best.name, text(o)) < 0.2);
  return { best, others, conflict };
}
