import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { Product, Stocktake } from '../types';
import { useFormScan } from '../hooks/useFormScan';
import { formatTenge, goodsCount, plural, productLabel, showName } from '../lib/api';
import { useAccess } from '../lib/auth';
import { MAX_STOCK } from '../lib/limits';
import { categoryOf, counterName, inStocktake, rackOf, saveCounterName, type CountLine } from '../lib/stocktake';
import { Select } from './Select';
import { Banner } from './ui21st/Banner';
import { FormGroup, FormRow, LinkRow, Stepper, TarmaqModal, useIsPhone } from './ui';

const num = (n: number) => n.toLocaleString('ru-RU');
/** «−2», «+3»: настоящий минус, а не дефис */
export const signed = (n: number) => (n > 0 ? `+${num(n)}` : n < 0 ? `−${num(Math.abs(n))}` : '0');

/** Вторая кнопка внизу окна: на сером её видно, на телефоне — в рост главной */
const SECOND = 't-btn-secondary !bg-fill-2 max-sm:!h-13 max-sm:!rounded-xl';

/** Имя того, кто считает, — если сотрудники не входят под своим именем */
export function CounterNameRow() {
  const [name, setName] = useState(counterName);
  return (
    <FormGroup>
      <FormRow label="Кто считает" htmlFor="stocktake-name">
        <input
          id="stocktake-name"
          value={name}
          maxLength={60}
          placeholder="Ваше имя"
          className="t-input w-full"
          onChange={(e) => {
            setName(e.target.value);
            saveCounterName(e.target.value.trim());
          }}
          onKeyDown={(e) => {
            // Enter снимает фокус: следующий скан товара не попадёт в это поле
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        />
      </FormRow>
    </FormGroup>
  );
}

function ChoiceRow({ label, hint, isChecked, onPick }: { label: ReactNode; hint?: ReactNode; isChecked: boolean; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={isChecked} onClick={onPick} className="form-choice">
      <VStack className="min-w-0 flex-1">
        <Text className="text-base text-ink">{label}</Text>
        {hint && <Text className="text-sm text-muted">{hint}</Text>}
      </VStack>
      <Check className="form-choice-check h-5 w-5" strokeWidth={2.5} />
    </button>
  );
}

/* ---------------- Новая ревизия ---------------- */

export function StartSheet({
  open,
  products,
  isBusy,
  onStart,
  onClose
}: {
  open: boolean;
  products: Product[];
  isBusy: boolean;
  onStart: (scope: Stocktake['scope'], value: string) => void;
  onClose: () => void;
}) {
  const acc = useAccess();
  const [scope, setScope] = useState<Stocktake['scope']>('all');
  const [picked, setPicked] = useState({ category: '', rack: '' });

  // Сколько товаров с остатком в каждой категории и на каждом стеллаже: столько и придётся посчитать
  const parts = useMemo(() => {
    const count = (keyOf: (p: Product) => string) => {
      const map = new Map<string, number>();
      for (const p of products) {
        const key = keyOf(p);
        if (key) map.set(key, (map.get(key) ?? 0) + (p.stock !== 0 ? 1 : 0));
      }
      return [...map]
        .sort((a, b) => a[0].localeCompare(b[0], 'ru', { numeric: true }))
        .map(([value, n]) => ({ value, label: value, hint: goodsCount(n) }));
    };
    return { category: count(categoryOf), rack: count((p) => rackOf(p.shelf)) };
  }, [products]);

  const options = scope === 'all' ? [] : parts[scope];
  const value = scope === 'all' ? '' : options.some((o) => o.value === picked[scope]) ? picked[scope] : (options[0]?.value ?? '');
  const total = products.filter((p) => p.stock !== 0 && inStocktake({ scope, scope_value: value }, p)).length;

  return (
    <TarmaqModal
      open={open}
      title="Новая ревизия"
      onClose={onClose}
      grouped
      footer={
        <button type="button" disabled={isBusy} onClick={() => onStart(scope, value)} className="t-btn-primary">
          {isBusy ? 'Начинаем…' : 'Начать'}
        </button>
      }
    >
      <VStack gap={5}>
        <VStack role="radiogroup" aria-label="Что считаем">
          <FormGroup
            title="Что считаем"
            note={`По программе здесь ${goodsCount(total)} с остатком`}
          >
            <ChoiceRow label="Весь склад" isChecked={scope === 'all'} onPick={() => setScope('all')} />
            {parts.category.length > 1 && (
              <ChoiceRow label="Одну категорию" isChecked={scope === 'category'} onPick={() => setScope('category')} />
            )}
            {parts.rack.length > 0 && <ChoiceRow label="Один стеллаж" isChecked={scope === 'rack'} onPick={() => setScope('rack')} />}
            {scope !== 'all' && (
              <FormRow label={scope === 'rack' ? 'Стеллаж' : 'Категория'}>
                <Select
                  ariaLabel={scope === 'rack' ? 'Стеллаж' : 'Категория'}
                  title={scope === 'rack' ? 'Стеллаж' : 'Категория'}
                  value={value}
                  options={options}
                  onChange={(v) => setPicked((p) => ({ ...p, [scope]: v }))}
                  className="w-full"
                />
              </FormRow>
            )}
          </FormGroup>
        </VStack>
        {!acc.staff && <CounterNameRow />}
      </VStack>
    </TarmaqModal>
  );
}

/* ---------------- Сколько на полке ---------------- */

export interface CountTarget {
  product: Product;
  line?: CountLine;
  /** Открыли сканом: сколько штук он дал. Нет — нажали на строку и вписывают сами */
  units?: number;
}

/** Коробки и штуки отдельно: «3 коробки и 4 штуки» считают именно так */
function split(units: number, pack: number) {
  return pack > 1 ? { boxes: Math.floor(units / pack), pieces: units % pack } : { boxes: 0, pieces: units };
}

interface CountSheetProps {
  /** Кладовщик не видит остаток в программе: иначе проще вписать его, чем посчитать */
  isBlind: boolean;
  onSave: (product: Product, mode: 'add' | 'set' | 'remove', qty: number) => void;
  /** Пока окно открыто, отсканировали другой товар: этот уже записан */
  onScan: (code: string) => void;
  onClose: () => void;
}

/**
 * Количество товара. Отсканировали — вписанное прибавится к уже посчитанному (тот же товар на другой полке),
 * нажали на строку — новое число заменит прежнее. target null — окно закрыто.
 */
export function CountSheet({ target, ...rest }: CountSheetProps & { target: CountTarget | null }) {
  // Пока окно уезжает, в нём остаётся тот же товар; следующий скан — новое окно с нуля
  const last = useRef<{ target: CountTarget; key: number } | null>(null);
  if (target && target !== last.current?.target) last.current = { target, key: (last.current?.key ?? 0) + 1 };
  if (!last.current) return null;
  return <OpenCountSheet key={last.current.key} open={Boolean(target)} target={last.current.target} {...rest} />;
}

function OpenCountSheet({
  open,
  target,
  isBlind,
  onSave,
  onScan,
  onClose
}: CountSheetProps & { open: boolean; target: CountTarget }) {
  const { product, line, units } = target;
  const isPhone = useIsPhone();
  const pack = Math.max(1, product.pack_size || 1);
  const unit = product.unit || 'шт';
  const have = line?.counted ?? 0;
  const isScan = units !== undefined;
  const [start] = useState(() => {
    const from = isScan ? split(units, pack) : line ? split(have, pack) : null;
    // Ещё не считали — поля пустые: ноль записывают нарочно, а не потому, что он уже стоял
    return from ? { boxes: String(from.boxes), pieces: String(from.pieces) } : { boxes: '', pieces: '' };
  });
  const [boxes, setBoxes] = useState(start.boxes);
  const [pieces, setPieces] = useState(start.pieces);
  const boxesRef = useRef<HTMLInputElement>(null);
  const piecesRef = useRef<HTMLInputElement>(null);

  const isEmpty = !boxes.trim() && !pieces.trim();
  const total = Math.max(0, Math.floor(Number(boxes) || 0)) * pack + Math.max(0, Math.floor(Number(pieces) || 0));
  const isTouched = boxes !== start.boxes || pieces !== start.pieces;
  // Остаток после подсчёта изменился: новое число может быть и про «сейчас», и про «тогда»
  const isMoved = !isScan && Boolean(line) && product.stock !== line!.stock_seen;
  const isTooMany = total > MAX_STOCK || (isScan && have + total > MAX_STOCK);

  const save = (mode: 'add' | 'set', qty: number) => {
    if (isEmpty || isTooMany) return;
    onSave(product, mode, qty);
  };
  // Прибавить ноль нельзя: пустую полку записывают кнопкой «Заменить на 0»
  const isNothingToAdd = isScan && Boolean(line) && total === 0;
  const saveMain = () => {
    if (isNothingToAdd) return;
    save(isScan ? 'add' : 'set', total);
  };

  useFormScan((code) => {
    // Другой товар: этот считаем вписанным. Строку открыли и ничего не меняли — просто закрываем
    if (!isEmpty && !isTooMany && (isScan || isTouched)) saveMain();
    onScan(code);
  }, open);

  const field = (id: string, label: string, value: string, set: (v: string) => void, ref: typeof boxesRef, max: number) => (
    <FormRow label={label} htmlFor={id}>
      <Stepper id={id} label={label} value={value} onChange={set} min={0} max={max} inputRef={ref} />
    </FormRow>
  );

  const facts = [product.shelf && `Полка ${product.shelf}`, !isBlind && `по программе ${num(product.stock)} ${unit}`].filter(Boolean).join(', ');

  return (
    <TarmaqModal
      open={open}
      title={showName(productLabel(product))}
      subtitle={facts ? facts.charAt(0).toUpperCase() + facts.slice(1) : undefined}
      onClose={onClose}
      grouped
      footer={
        isMoved && isTouched ? (
          <>
            <button type="button" disabled={isEmpty || isTooMany} onClick={() => save('add', total - have)} className={SECOND}>
              При подсчёте было {num(total)}
            </button>
            <button type="button" disabled={isEmpty || isTooMany} onClick={() => save('set', total)} className="t-btn-primary">
              Сейчас на полке {num(total)}
            </button>
          </>
        ) : isScan && line ? (
          <>
            <button type="button" disabled={isEmpty || isTooMany} onClick={() => save('set', total)} className={SECOND}>
              Заменить на {num(total)}
            </button>
            <button type="button" disabled={isEmpty || isTooMany || isNothingToAdd} onClick={saveMain} className="t-btn-primary">
              Добавить {num(total)}
            </button>
          </>
        ) : (
          <button type="button" disabled={isEmpty || isTooMany} onClick={saveMain} className="t-btn-primary">
            {isEmpty ? 'Записать' : `Записать ${num(total)} ${unit}`}
          </button>
        )
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!(isMoved && isTouched)) saveMain();
        }}
      >
        <VStack gap={5}>
          <FormGroup
            title="Сколько на полке"
            note={
              isTooMany
                ? `Не больше ${num(MAX_STOCK)} ${unit}`
                : isScan && line
                ? `Уже посчитано ${num(have)} ${unit}. Вместе будет ${num(have + total)}`
                : pack > 1 && !isEmpty
                ? `Всего ${num(total)} ${unit}`
                : undefined
            }
          >
            {pack > 1 && field('count-boxes', `Коробок по ${num(pack)}`, boxes, setBoxes, boxesRef, Math.floor(MAX_STOCK / pack))}
            {field('count-pieces', pack > 1 ? 'Штук отдельно' : 'Количество', pieces, setPieces, piecesRef, MAX_STOCK)}
          </FormGroup>

          {isMoved && (
            <Banner variant="warning">
              {`После подсчёта товар продавали или принимали: было ${num(line!.stock_seen)}, сейчас ${num(product.stock)} ${unit}. Если исправляете число, выберите внизу, к какому времени оно относится.`}
            </Banner>
          )}

          {line ? (
            <FormGroup>
              <button type="button" onClick={() => onSave(product, 'remove', 0)} className="form-more text-danger">
                {isPhone ? 'Убрать из посчитанных' : 'Убрать из посчитанных: товар вернётся в «Осталось»'}
              </button>
            </FormGroup>
          ) : (
            !isScan && (
              <FormGroup>
                {!isBlind && product.stock > 0 && (
                  <LinkRow label="Всё на месте" value={`${num(product.stock)} ${unit}`} onClick={() => onSave(product, 'set', product.stock)} />
                )}
                <LinkRow label="На полке пусто" value={`0 ${unit}`} onClick={() => onSave(product, 'set', 0)} />
              </FormGroup>
            )
          )}
        </VStack>
        {/* Enter в поле записывает: видимая кнопка живёт в подвале окна, вне формы */}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </TarmaqModal>
  );
}

/* ---------------- Проведение ---------------- */

export interface DiffSide {
  /** Сколько товаров не сошлось */
  count: number;
  /** По закупу; 0 — цены нет или её не показывают */
  sum: number;
}

export interface StocktakeTotals {
  counted: number;
  /** units — на сколько не сошлось, штуки отдельно от килограммов */
  short: DiffSide & { units: Map<string, number> };
  over: DiffSide & { units: Map<string, number> };
  /** У скольких расхождений нет закупочной цены: в сумму они не вошли */
  noCost: number;
}

export function totalsOf(lines: CountLine[]): StocktakeTotals {
  const t: StocktakeTotals = {
    counted: 0,
    short: { count: 0, sum: 0, units: new Map() },
    over: { count: 0, sum: 0, units: new Map() },
    noCost: 0
  };
  for (const l of lines) {
    if (!l.auto_zero) t.counted += 1;
    const diff = l.counted - l.book;
    if (!diff) continue;
    const side = diff < 0 ? t.short : t.over;
    const unit = l.unit || 'шт';
    side.count += 1;
    side.sum += Math.abs(diff) * (l.unit_cost || 0);
    side.units.set(unit, (side.units.get(unit) ?? 0) + diff);
    if (!l.unit_cost) t.noCost += 1;
  }
  return t;
}

/** «−14 500 ₸» у недостачи, «+1 200 ₸» у излишка */
export const signedTenge = (n: number) => (n > 0 ? `+${formatTenge(n)}` : formatTenge(n));

export function PostSheet({
  open,
  stocktake,
  totals,
  left,
  unsent,
  isBusy,
  onPost,
  onClose
}: {
  open: boolean;
  stocktake: Stocktake;
  totals: StocktakeTotals;
  /** Сколько товаров с остатком не посчитано */
  left: number;
  unsent: number;
  isBusy: boolean;
  onPost: (uncounted: 'keep' | 'zero') => void;
  onClose: () => void;
}) {
  const acc = useAccess();
  const [rest, setRest] = useState<'keep' | 'zero'>('keep');
  const isEven = totals.short.count + totals.over.count === 0;
  const row = (label: string, side: StocktakeTotals['short'], sign: 1 | -1) => (
    <HStack className="form-item" vAlign="center">
      <VStack className="min-w-0 flex-1">
        <Text className="text-base text-ink">{label}</Text>
        <Text className="text-sm text-muted">{side.count ? goodsCount(side.count) : 'Нет'}</Text>
      </VStack>
      {side.count > 0 && (
        <VStack hAlign="end">
          {[...side.units].map(([unit, n]) => (
            <Text key={unit} className={`text-base font-semibold tabular-nums ${sign < 0 ? 'text-danger' : 'text-warning'}`}>
              {signed(n)} {unit}
            </Text>
          ))}
          {acc.seesCosts && side.sum > 0 && <Text className="text-sm text-muted tabular-nums">{signedTenge(side.sum * sign)}</Text>}
        </VStack>
      )}
    </HStack>
  );

  return (
    <TarmaqModal
      open={open}
      title={`Провести ${stocktake.number}`}
      subtitle="Остатки в программе станут такими, как на полках"
      onClose={onClose}
      grouped
      footer={
        <button type="button" disabled={isBusy || unsent > 0} onClick={() => onPost(left > 0 ? rest : 'keep')} className="t-btn-primary">
          {isBusy ? 'Проводим…' : 'Провести ревизию'}
        </button>
      }
    >
      <VStack gap={5}>
        {unsent > 0 && (
          <Banner variant="warning">
            {`Ещё не отправлено: ${goodsCount(unsent)}. Провести можно, когда появится связь и всё уйдёт.`}
          </Banner>
        )}
        <FormGroup
          title={`Посчитано: ${goodsCount(totals.counted)}`}
          note={
            isEven
              ? 'Всё сошлось, остатки не изменятся.'
              : acc.seesCosts && totals.noCost > 0
              ? `Суммы по закупу. Без закупочной цены ${goodsCount(totals.noCost)}: в сумму не вошли.`
              : acc.seesCosts
              ? 'Суммы по закупу.'
              : undefined
          }
        >
          {row('Недостача', totals.short, -1)}
          {row('Излишек', totals.over, 1)}
        </FormGroup>
        {left > 0 && (
          <VStack role="radiogroup" aria-label="Что делать с непосчитанным">
            <FormGroup title={`Не посчитано: ${goodsCount(left)}`}>
              <ChoiceRow
                label="Оставить как есть"
                hint={`Остаток ${plural(left, 'этого товара', 'этих товаров', 'этих товаров')} не изменится`}
                isChecked={rest === 'keep'}
                onPick={() => setRest('keep')}
              />
              <ChoiceRow
                label="Списать в ноль"
                hint={`На полках ${plural(left, 'его', 'их', 'их')} точно нет`}
                isChecked={rest === 'zero'}
                onPick={() => setRest('zero')}
              />
            </FormGroup>
          </VStack>
        )}
      </VStack>
    </TarmaqModal>
  );
}
