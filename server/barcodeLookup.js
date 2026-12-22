import { db } from './db.js';
import { HttpError, normalizeScan } from './catalog.js';
import { baseInfo, baseLookup, makerHint } from './barcodeBase.js';
import { cachedImageUrl, canonicalCode, findMany, findProduct, imageHeaders, isInternalCode, isValidGtin } from './barcodeSources.js';
import { nameTokens } from './productName.js';

/*
  Товар по незнакомому штрихкоду: название, бренд, категория и фото, чтобы их не вбивали руками.
  1) Свои данные: такой же новый товар уже вписан в другую (ещё не проведённую) приёмку.
  2) Справочники — см. barcodeSources.js.
  Фото отдаём только по адресу из своего кэша: клиент адрес не передаёт.
*/

const MAX_BATCH = 500;

function readCode(raw) {
  const code = normalizeScan(raw);
  if (!/^\d{8,14}$/.test(code)) throw new HttpError(400, 'VALIDATION', 'Штрихкод — от 8 до 14 цифр');
  return code;
}

// ---------- Категория: своя, если подходит, иначе обычное название ----------

// Слово ищем с начала: «песок» — не «сок», «подводка» — не «водка»
const words = (list) => new RegExp(`(?:^|[^а-яё])(?:${list})`, 'i');

// [о чём говорит справочник, как такую категорию называют у себя, как назвать, если её ещё нет]
const CATEGORY_HINTS = [
  [words('детск|детям|для детей|уход за детьми|подгузник|соск'), [/дет/i], 'Детские товары'],
  [words('парфюм|туалетная вода|духи|одеколон'), [/космет|гигиен|красот|парфюм/i], 'Косметика и гигиена'],
  [words('автомоб|эксплуатация и ремонт авто|моторн|масло (?:мотор|трансмис)|антифриз|омыват'), [/авто/i], 'Автотовары'],
  [words('животн|корм для|корм сух|корм влаж|для кошек|для собак'), [/живот|зоо|корм/i], 'Зоотовары'],
  // Посуда раньше напитков: «Фужер для шампанского», «Кувшин для воды», «Чайный набор»
  [words('фужер|бокал|рюмк|кувшин|графин|термос|штопор|кружк|сервиз|блюдц|нож консерв|чайн(?:ый|ая|ые) (?:набор|пар|сервиз|лож|чаш)|набор (?:чайн|кофейн)|кофейн(?:ый|ая|ые) (?:набор|пар|сервиз|лож|чаш)'), [/посуд/i, /хоз|быт(?!.*хим)|дом/i], 'Хозтовары'],
  [words('пиво|вин[оа](?![а-яё])|водка|коньяк|виски|ликёр|ликер|шампанск|алкогол|слабоалкогол'), [/алког/i, /напит/i], 'Алкоголь'],
  [words('напит|вода(?![а-яё]| мицел)|сок(?:и|а)?(?![а-яё])|нектар|лимонад|крем-сод|квас|морс(?:ы|а)?(?![а-яё])|энергет'), [/напит|вода|сок/i], 'Напитки'],
  [words('кондитер|конфет|шоколад|печенье|вафл|жевательн|жвачк|батончик|мармелад|пряник|зефир|карамел|драже|леден|(?<!для )торт|кекс|халва'), [/сладос|сладк|кондитер|конфет/i, /бакале/i], 'Сладости'],
  [words('чай(?!ник|[а-мо-яё])|кофе(?!мол|вар|маш)|какао'), [/чай|кофе/i, /бакале/i], 'Чай и кофе'],
  [words('чипс|снэк|снек|сухарик|попкорн|орех|арахис|фисташк|семечк|сухофрукт'), [/снэк|снек|чипс/i, /бакале/i], 'Снэки'],
  [words('молоко|молоч|йогурт|сыр(?:ы|ок)?(?![а-яё])|сметан|творо[гж]|кефир|сливк|морожен|ряженк|айран'), [/молоч/i], 'Молочные продукты'],
  [words('бытовая хим|стирк|стиральн[ыа][йя] (?:порош|гел)|моющ|чистящ|посудомо|освежител|отбелив|дезинфиц|кондиционер для белья|для унитаз|средств[оа] для (?:мытья|чистки|посуды|стирки|пола|окон)'), [/хими/i], 'Бытовая химия'],
  [words('шампун|мыло|гигиен|космет|макияж|парфюм|духи|дезодорант|зубн|уход за|крем(?![а-яё]|-сод| для обув)|помад|(?:соль|пена|бомб[а-яё]*|масло) для ванн(?!о)|гель для душа|мицелл|для волос|для (?:бров|век|губ|глаз|ресниц)|для лица|для тела|для бритья|прокладк|салфетк|туалетн|ватн'), [/космет|гигиен|красот|парфюм/i, /хими/i], 'Косметика и гигиена'],
  [words('макарон|круп[аы]|мука|масложиров|масло(?! (?:для|косм|эфир|облепих|массаж|касторов))|приправ|специ[ия]|соус|кетчуп|майонез|консерв|тушёнк|тушенк|сахар(?![а-яё])|соль(?! для)|лапша|хлопь|мюсли|рис(?![а-яё])|гречк|каш[аи]|бакале'), [/бакале/i], 'Бакалея'],
  [words('игруш|игр[аы](?![а-яё])|кукл|конструктор|пазл|развивающ'), [/игруш/i], 'Игрушки'],
  [words('канцел|тетрад|ручк[аи] (?:шарик|гел)|карандаш|бумаг(?!а для выпеч|а наждач)|школьн|фломастер|пенал'), [/канц|школ/i], 'Канцтовары'],
  [words('инструмент|строител|сантехн|метиз|крепёж|крепеж|шуруп|саморез|свер[лх]|отвёртк|отвертк|краск[аи]'), [/инструмент|строй|строит|сантех/i, /хоз/i], 'Инструменты и стройка'],
  [words('электр|батарейк|светильн|ламп|цифров|техник|кабел|зарядн|наушник|аккумулятор|чайник|кофевар|кофемол|фен(?![а-яё])'), [/электр|техник/i], 'Электротовары'],
  [words('посуд|кружк|тарелк|кастрюл|сковор|стакан|нож(?:и|ниц)?(?![а-яё])|хозяйств|губк|пакет|коврик|полотенц|контейнер|ведр|щётк|щетк|швабр|верёвк|веревк|прищеп|фольг|бумага для выпеч|для дома|для кухни|товары для дома'), [/посуд/i, /хоз|быт(?!.*хим)|дом/i], 'Хозтовары'],
  [words('одежд|обувь|тапоч|колгот|нос(?:ки|ок)(?![а-яё])|текстил|галантер|футболк|брюк|бель[её](?![а-яё])|перчатк'), [/одежд|текстил|галант|обув/i], 'Одежда и текстиль'],
  [words('колбас|сосиск|мяс[оа]|рыб[аы]|хлеб(?![а-яё])|хлебц|овощ|фрукт|продукт'), [/продукт|питани/i, /бакале/i], 'Продукты питания']
];

/** Что это за товар, по началу названия: «соль», но «соль для ванн» — уже другое */
function kindOf(name) {
  const [first = '', purpose = ''] = nameTokens(name);
  return /^\S+\s+для\s/i.test(name) ? `${first} ${purpose}` : first;
}

/** Категория для найденного товара: как у похожих товаров каталога, потом по смыслу */
function categoryPicker() {
  const products = db.prepare("SELECT name, category FROM products WHERE TRIM(category) <> '' AND category <> 'Общее'").all();
  const categories = [...new Set(products.map((p) => p.category))];
  const byKind = new Map();
  for (const p of products) {
    const k = kindOf(p.name);
    if (!k) continue;
    if (!byKind.has(k)) byKind.set(k, new Map());
    const m = byKind.get(k);
    m.set(p.category, (m.get(p.category) || 0) + 1);
  }
  return (item) => {
    const same = byKind.get(kindOf(item.name));
    if (same) return [...same.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return categoryFor(item, categories);
  };
}

/** Сначала смотрим на само название: раздел справочника бывает общим («Товары для дома») или чужим */
export function categoryFor(item, categories) {
  for (const about of [item.name.split(' ').slice(0, 3).join(' '), item.type, item.category]) {
    if (!about) continue;
    const hint = CATEGORY_HINTS.find(([what]) => what.test(about));
    if (!hint) continue;
    for (const re of hint[1]) {
      const own = categories.find((c) => re.test(c));
      if (own) return own;
    }
    return hint[2];
  }
  return '';
}

const view = (item, code, pick) => ({
  name: item.name,
  brand: item.brand,
  category: pick(item),
  pack: item.pack,
  image: item.image_url ? `/api/barcode-lookup/${code}/image` : '',
  source_label: item.source_label
});

export function createBarcodeLookupRoutes(router) {
  // Есть ли справочник на этом компьютере (Настройки)
  router.get('/barcode-base', (req, res) => res.json(baseInfo()));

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
        source_label: local.receipt_number,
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

    // Внутренний код весов или магазина: в справочниках под ним лежит что угодно
    if (isInternalCode(code)) return res.json({ found: false, reason: 'internal' });
    const canon = canonicalCode(code);
    // Последняя цифра не сходится — код дочитан не до конца или набран с ошибкой, наружу с ним не идём
    const valid = isValidGtin(code);
    if (!valid && !baseLookup(canon)) return res.json({ found: false, reason: 'check' });

    const { item, offline } = await findProduct(canon, { network: valid });
    const pick = categoryPicker();
    if (!item) {
      const maker = makerHint(canon.padStart(13, '0'));
      return res.json({
        found: false,
        reason: offline ? 'offline' : 'unknown',
        offline,
        maker: maker && { ...maker, category: pick({ name: maker.type, type: maker.type, category: '' }) }
      });
    }
    res.json({
      found: true,
      source: 'external',
      ...view(item, code, pick),
      original: item.original,
      // Справочники называют товар по-разному — показываем все варианты
      conflict: item.conflict,
      options: item.options.map((o) => view(o, code, pick))
    });
  });

  // Названия сразу для многих кодов: загрузка прайса из Excel без колонки с названием
  router.post('/barcode-lookup/batch', async (req, res) => {
    const codes = [...new Set((Array.isArray(req.body?.codes) ? req.body.codes : []).slice(0, MAX_BATCH).map(normalizeScan))].filter(
      (c) => isValidGtin(c) && !isInternalCode(c)
    );
    const { items, offline } = await findMany([...new Set(codes.map(canonicalCode))]);
    const pick = categoryPicker();
    const out = {};
    for (const c of codes) {
      const item = items.get(canonicalCode(c));
      if (item) out[c] = { ...view(item, c, pick), conflict: item.conflict };
    }
    res.json({ items: out, offline });
  });

  // Картинка из открытой базы — через наш сервер, только по адресу из кэша
  router.get('/barcode-lookup/:code/image', async (req, res) => {
    const url = cachedImageUrl(canonicalCode(readCode(req.params.code)));
    if (!url) throw new HttpError(404, 'NOT_FOUND', 'Фото нет');
    let upstream;
    try {
      upstream = await fetch(url, { headers: imageHeaders, redirect: 'error', signal: AbortSignal.timeout(6000) });
    } catch {
      throw new HttpError(502, 'OFFLINE', 'Фото не загрузилось — нет связи с базой');
    }
    const type = (upstream.headers.get('content-type') || '').split(';')[0].trim();
    if (!upstream.ok || !/^image\/(jpeg|png|webp)$/.test(type)) throw new HttpError(502, 'BAD_IMAGE', 'База вернула не картинку');
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > 3 * 1024 * 1024) throw new HttpError(502, 'BAD_IMAGE', 'Фото слишком большое');
    res.set('Content-Type', type);
    res.set('Cache-Control', 'private, max-age=86400');
    res.send(buf);
  });
}
