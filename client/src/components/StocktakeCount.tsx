import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { List, ListItem } from '@astryxdesign/core/List';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { Camera, CheckCircle2, ListChecks, Minus, PackagePlus, Plus, RotateCcw, ScanLine, Search, Trash2, XCircle } from 'lucide-react';
import type { Product, Stocktake, StocktakeDetails } from '../types';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import {
  ApiError,
  goodsCount,
  plural,
  productLabel,
  showName,
  whenInline
} from '../lib/api';
import { useAccess } from '../lib/auth';
import { lookupAllFast, type CodeMatch } from '../lib/db';
import { feedbackError, feedbackOk } from '../lib/feedback';
import { MAX_STOCK, normalizeBarcode } from '../lib/limits';
import { nativeAppInfo } from '../lib/native';
import { emptyProductDraft, type ProductCardDraft } from '../lib/productDraft';
import { looksLikeOrderCode } from '../lib/scan';
import { matchesProduct, searchTokens } from '../lib/search';
import {
  categoryOf,
  changeStocktake,
  closeStocktake,
  countLines,
  countProduct,
  dismissProblems,
  inStocktake,
  openStocktake,
  pickedChanged,
  scopeName,
  useStocktake,
  type CountLine
} from '../lib/stocktake';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { chooseDialog, confirmDialog } from './ConfirmDialog';
import { HoldButton, stepTo } from './HoldButton';
import { MenuButton, type MenuItem } from './Menu';
import { NewProductSheet } from './NewProductSheet';
import { CounterNameRow, CountSheet, PostSheet, signed, signedTenge, totalsOf, type CountTarget, type DiffSide } from './StocktakeSheets';
import { InlineListSkeleton } from './StoreSkeleton';
import { RollingText } from './RollingText';
import { EmptyState, KpiCard, MoreRow, ScrollTabs, useIsPhone, useListPart } from './ui';
import { Banner } from './ui21st/Banner';
import { CircleProgress } from './ui21st/CircleProgress';

type Notify = (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;

interface CountProps {
  products: Product[];
  /** Обновить список ревизий */
  onRefresh: () => void;
  /** Обновить остатки: ревизию провели или вернули */
  onRefreshAll: () => Promise<void>;
  onNotify: Notify;
}

const num = (n: number) => n.toLocaleString('ru-RU');
const collator = new Intl.Collator('ru', { numeric: true });
/** По полкам — так короче путь по складу; товары без полки в конце */
const byShelf = (a: { shelf: string; name: string }, b: { shelf: string; name: string }) =>
  Number(!a.shelf) - Number(!b.shelf) || collator.compare(a.shelf, b.shelf) || collator.compare(a.name, b.name);

const diffOf = (l: CountLine) => l.counted - l.book;
/** Самое дорогое расхождение первым; без закупочной цены — по количеству */
const byDamage = (a: CountLine, b: CountLine) =>
  Math.abs(diffOf(b)) * (b.unit_cost || 0) - Math.abs(diffOf(a)) * (a.unit_cost || 0) || Math.abs(diffOf(b)) - Math.abs(diffOf(a));

const ASK_KEY = 'tarmaq.stocktakeAsk';
/** Телефон: после скана спрашиваем, сколько на полке. ТСД и компьютер со сканером: 1 скан — 1 шт */
function readAsk(): boolean {
  try {
    const saved = localStorage.getItem(ASK_KEY);
    if (saved) return saved === '1';
  } catch {
    // память недоступна: как принято на этом устройстве
  }
  // Телефон узнаём по пальцу, а не по отсутствию мыши: у компьютера беспроводная мышь засыпает, и способ счёта менялся бы сам
  return !nativeAppInfo()?.tsd && window.matchMedia('(pointer: coarse)').matches;
}

/** Открытая ревизия: считают, сверяют или смотрят, чем закончилась */
export function StocktakeCount({ id, ...rest }: CountProps & { id: number }) {
  const { details } = useStocktake();
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    openStocktake(id).catch((err: Error) => setError(err.message));
  };
  useEffect(() => {
    load();
    return closeStocktake;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Сдали, провели или вернули — открывается другой экран: показываем его с начала
  const status = details?.stocktake.id === id ? details.stocktake.status : null;
  const shownStatus = useRef(status);
  useEffect(() => {
    if (status && shownStatus.current && status !== shownStatus.current) window.scrollTo(0, 0);
    if (status) shownStatus.current = status;
  }, [status]);

  if (details?.stocktake.id !== id) {
    return (
      <section className="t-panel overflow-hidden">
        {error ? (
          <EmptyState
            title="Ревизия не открылась"
            hint={error}
            actions={
              <button type="button" onClick={load} className="t-btn-secondary">
                Повторить
              </button>
            }
          />
        ) : (
          <InlineListSkeleton label="Открываем ревизию…" rows={6} />
        )}
      </section>
    );
  }
  if (status === 'posted' || status === 'cancelled') return <Result key={status} details={details} {...rest} />;
  // Сдали на сверку или вернули — это другой экран: вкладки и последний скан начинаются заново
  return <Count key={status} details={details} {...rest} />;
}

/** Одно действие с ревизией: пока идёт, кнопки не нажимаются; не вышло — говорим почему */
function useAction(st: Stocktake, { onRefresh, onNotify }: Pick<CountProps, 'onRefresh' | 'onNotify'>) {
  const [isBusy, setIsBusy] = useState(false);
  const run = async (
    action: Parameters<typeof changeStocktake>[1],
    done: { title: string; detail?: string } | null,
    body?: object
  ): Promise<boolean> => {
    setIsBusy(true);
    try {
      await changeStocktake(st.id, action, body);
      if (done) {
        feedbackOk();
        onNotify('success', done.title, done.detail);
      }
      onRefresh();
      return true;
    } catch (err) {
      feedbackError();
      onNotify('error', 'Не получилось', err instanceof Error ? err.message : undefined);
      // На другом устройстве ревизию уже закрыли или вернули: показываем, как есть сейчас
      if (err instanceof ApiError && err.status === 409) void openStocktake(st.id).catch(() => undefined);
      return false;
    } finally {
      setIsBusy(false);
    }
  };
  return { isBusy, run };
}

/* ---------------- Подсчёт и сверка ---------------- */

type Tab = 'left' | 'counted' | 'short' | 'over';
type Last = { isOk: true; n: number; product: Product; note: string } | { isOk: false; n: number; text: string; newCode?: string };

function Count({ details, products, onRefresh, onRefreshAll, onNotify }: CountProps & { details: StocktakeDetails }) {
  const { ops, waiting } = useStocktake();
  const acc = useAccess();
  const isPhone = useIsPhone();
  // На ТСД сканер свой, на кнопке: большая кнопка камеры там не нужна
  const isTsd = Boolean(nativeAppInfo()?.tsd);
  const st = details.stocktake;
  const isReview = st.status === 'review';
  // Сдали на сверку — правит тот, кто сверяет; кладовщик может вернуть ревизию и досчитать
  const canCount = !isReview || acc.canPrice;
  // Остаток в программе кладовщик увидит после подсчёта: иначе проще вписать его, чем посчитать
  const isBlind = !isReview && !acc.canPrice;
  const { isBusy, run } = useAction(st, { onRefresh, onNotify });

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const lines = useMemo(() => countLines(details, ops, byId), [details, ops, byId]);
  const lineOf = useMemo(() => new Map(lines.map((l) => [l.product_id, l])), [lines]);
  const goods = useMemo(
    () => products.filter((p) => inStocktake({ scope: st.scope, scope_value: st.scope_value }, p)).sort(byShelf),
    [products, st.scope, st.scope_value]
  );
  // Нулевой остаток на полках не ищем: найдут — отсканируют
  const left = useMemo(() => goods.filter((p) => p.stock !== 0 && !lineOf.has(p.id)), [goods, lineOf]);
  const totals = useMemo(() => totalsOf(lines), [lines]);
  const picked = useMemo(() => new Map(details.picked.map((p) => [p.product_id, p.qty])), [details.picked]);
  const hasShelves = goods.some((p) => p.shelf);
  const isDone = left.length === 0 && lines.length > 0;

  const [tab, setTab] = useState<Tab>(() =>
    !isReview ? 'left' : totals.short.count > 0 ? 'short' : totals.over.count > 0 ? 'over' : 'counted'
  );
  const [search, setSearch] = useState('');
  const query = search.trim();
  const rows = useMemo((): { product?: Product; line?: CountLine }[] => {
    const fromLine = (line: CountLine) => ({ line, product: byId.get(line.product_id ?? 0) });
    // Ищут товар, а не вкладку: смотрим всё, что входит в ревизию
    if (query) {
      const tokens = searchTokens(query);
      return goods.filter((p) => matchesProduct(p, tokens)).map((product) => ({ product, line: lineOf.get(product.id) }));
    }
    if (tab === 'left') return left.map((product) => ({ product }));
    if (tab === 'counted') return lines.map(fromLine);
    return lines
      .filter((l) => (tab === 'short' ? diffOf(l) < 0 : diffOf(l) > 0))
      .sort(byDamage)
      .map(fromLine);
  }, [query, tab, goods, left, lines, lineOf, byId]);
  const page = useListPart(rows, `${tab}|${query}`);

  // Остатки обновились — значит, что-то собрали, выдали или приняли
  const seenProducts = useRef(products);
  useEffect(() => {
    if (seenProducts.current !== products) pickedChanged();
    seenProducts.current = products;
  }, [products]);

  const [ask, setAsk] = useState(readAsk);
  const [last, setLast] = useState<Last | null>(null);
  const [target, setTarget] = useState<(CountTarget & { isFromCamera?: boolean }) | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isPosting, setIsPosting] = useState(false);
  const [newProduct, setNewProduct] = useState<ProductCardDraft | null>(null);
  const scans = useRef(0);

  const fail = (text: string, newCode?: string) => {
    feedbackError();
    scans.current += 1;
    setLast({ isOk: false, n: scans.current, text, newCode });
  };
  const write = (product: Product, mode: 'add' | 'set' | 'remove', qty: number) => {
    const have = lineOf.get(product.id)?.counted ?? 0;
    if (mode === 'add' && have + qty > MAX_STOCK) {
      fail(`Не больше ${num(MAX_STOCK)} ${product.unit || 'шт'} одного товара`);
      return;
    }
    feedbackOk();
    countProduct(product, mode, qty);
    scans.current += 1;
    setLast({
      isOk: true,
      n: scans.current,
      product,
      note: mode === 'remove' ? 'Снова в «Осталось»' : mode === 'add' && qty !== 0 ? signed(qty) : 'Записано'
    });
  };

  const handleCode = async (raw: string, isFromCamera = false) => {
    setIsScannerOpen(false);
    setTarget(null);
    // «24*код» — сразу 24 шт, как в накладной и приёмке
    const times = /^\s*(\d{1,5})\s*[*×]\s*(.+)$/.exec(raw);
    const code = normalizeBarcode(times ? times[2] : raw);
    if (!code) return;
    if (!canCount) return fail('Подсчёт уже сдан на сверку. Нажмите «Досчитать», чтобы продолжить');
    if (looksLikeOrderCode(code)) return fail('Это QR накладной, а не товар');
    const found = lookupAllFast(code);
    const here = found.filter((m) => inStocktake(st, m.product));
    if (here.length === 0) {
      if (found.length > 0) return fail(`${showName(productLabel(found[0].product))}: не входит в эту ревизию, считаем только «${scopeName(st)}»`);
      return fail(acc.canPrice ? `Нет в каталоге: ${code}` : `Нет в каталоге: ${code}. Отложите товар и скажите офису`, code);
    }
    let match = here[0];
    if (here.length > 1) {
      const answer = await chooseDialog<CodeMatch>({
        title: 'Какой это товар?',
        message: `Штрихкод ${code} у ${goodsCount(here.length, 'gen')}`,
        options: here.map((m) => ({
          value: m,
          label: productLabel(m.product),
          image: m.product.photo || '',
          hint: m.product.shelf ? `Полка ${m.product.shelf}` : undefined
        }))
      });
      if (!answer) return;
      match = answer;
    }
    const units = match.suggestedQty * Math.max(1, Number(times?.[1] ?? 1));
    if (!times && (ask || here.length > 1)) {
      feedbackOk();
      setTarget({ product: match.product, line: lineOf.get(match.product.id), units, isFromCamera });
      return;
    }
    write(match.product, 'add', units);
  };
  useBarcodeWedge(handleCode, !target && !isScannerOpen && !isPosting && !newProduct);

  const openRow = (row: { product?: Product; line?: CountLine }) => {
    if (row.product && canCount) setTarget({ product: row.product, line: row.line });
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !query) return;
    e.preventDefault();
    if (/^\d{1,5}\s*[*×]/.test(query) || lookupAllFast(normalizeBarcode(query)).length > 0 || /^\d{8,}$/.test(normalizeBarcode(query))) {
      setSearch('');
      void handleCode(query);
    } else if (rows.length === 1) {
      openRow(rows[0]);
    }
  };

  const finish = async () => {
    if (acc.canPrice) {
      setIsPosting(true);
      return;
    }
    const isSure =
      left.length === 0 ||
      (await confirmDialog({
        title: 'Сдать на сверку?',
        message: `Не посчитано: ${goodsCount(left.length)}. Офис решит, что с ними делать.`,
        confirmLabel: 'Сдать',
        cancelLabel: 'Считать дальше'
      }));
    if (isSure) await run('submit', { title: `${st.number} сдана на сверку`, detail: 'Офис проверит расхождения и исправит остатки' });
  };
  const post = async (uncounted: 'keep' | 'zero') => {
    if (
      uncounted === 'zero' &&
      !(await confirmDialog({
        title: `Списать в ноль ${goodsCount(left.length)}?`,
        message: `Их не посчитали. Остаток ${plural(left.length, 'этого товара', 'этих товаров', 'этих товаров')} в программе станет 0.`,
        confirmLabel: 'Списать и провести',
        danger: true
      }))
    ) {
      return;
    }
    if (await run('post', { title: `Ревизия ${st.number} проведена`, detail: 'Остатки в программе исправлены' }, { uncounted })) {
      setIsPosting(false);
      void onRefreshAll();
    }
  };
  const cancel = async () => {
    const isSure = await confirmDialog({
      title: `Отменить ревизию ${st.number}?`,
      message: 'Остатки в программе не изменятся. Посчитанное останется в истории.',
      confirmLabel: 'Отменить ревизию',
      cancelLabel: 'Не отменять',
      danger: true
    });
    if (isSure) await run('cancel', { title: `Ревизия ${st.number} отменена` });
  };
  const toggleAsk = () => {
    setAsk(!ask);
    try {
      localStorage.setItem(ASK_KEY, ask ? '0' : '1');
    } catch {
      // запомнить не вышло: действует, пока ревизия открыта
    }
  };

  const menu: MenuItem[] = [
    ...(canCount
      ? [
          ask
            ? { label: 'Каждый скан — 1 шт', hint: 'Сейчас после скана спрашиваем количество', icon: <ScanLine className="h-5 w-5" />, onSelect: toggleAsk }
            : { label: 'Спрашивать количество', hint: 'Сейчас каждый скан прибавляет 1 шт', icon: <ListChecks className="h-5 w-5" />, onSelect: toggleAsk }
        ]
      : []),
    ...(isReview && acc.canPrice
      ? [{ label: 'Вернуть на подсчёт', hint: 'Склад сможет считать дальше', icon: <RotateCcw className="h-5 w-5" />, onSelect: () => void run('reopen', null) }]
      : []),
    { label: 'Отменить ревизию', icon: <Trash2 className="h-5 w-5" />, onSelect: () => void cancel(), danger: true }
  ];

  const tabs: { value: Tab; label: string }[] = [
    { value: 'left', label: `Осталось ${num(left.length)}` },
    { value: 'counted', label: `Посчитано ${num(lines.length)}` },
    ...(isBlind
      ? []
      : [
          { value: 'short' as const, label: `Недостача ${num(totals.short.count)}` },
          { value: 'over' as const, label: `Излишек ${num(totals.over.count)}` }
        ])
  ];

  // На сверке главное — провести, поэтому камера остаётся маленькой кнопкой рядом
  const isCameraMain = isPhone && !isTsd && canCount && !isDone && !isReview;
  const unsent = new Set(ops.filter((o) => o.stocktake_id === st.id).map((o) => o.product_id)).size;

  return (
    <VStack className="screen-fill" gap={3}>
      <Problems />
      {waiting && unsent > 0 && (
        <Banner variant="warning" role="status">
          {`Нет связи с Tarmaq. Посчитанное сохранено на этом устройстве (${goodsCount(unsent)}) и уйдёт само, считайте дальше.`}
        </Banner>
      )}
      {isReview && (
        <Banner variant="info">
          {`${acc.canPrice ? 'Подсчёт закончен' : 'Сдано на сверку'}: ${[st.submitted_by, whenInline(st.submitted_at)].filter(Boolean).join(', ')}. ${
            acc.canPrice ? 'Проверьте расхождения и проведите ревизию.' : 'Офис проверит расхождения и исправит остатки.'
          }`}
        </Banner>
      )}

      <section className="pick-layout">
        <aside className="pick-side">
          <HStack className="pick-progress" gap={3} vAlign="center">
            <CircleProgress
              progress={lines.length / Math.max(1, lines.length + left.length)}
              size={44}
              radius={18}
              strokeWidth={4}
              indicatorClassName={isDone ? 'text-success' : 'text-accent'}
            />
            <VStack className="min-w-0 flex-1">
              <Text className="truncate text-sm text-muted">{scopeName(st)}</Text>
              <Text className="text-2xl font-bold tracking-tight text-ink tabular-nums">
                <RollingText text={num(lines.length)} /> <Text className="text-2xl font-bold text-muted">из {num(lines.length + left.length)}</Text>
              </Text>
            </VStack>
            <MenuButton compact label="Ещё" items={menu} />
          </HStack>

          <VStack className="pick-bar" gap={2}>
            <LastScan
              last={last}
              line={last?.isOk ? lineOf.get(last.product.id) : undefined}
              isBlind={isBlind}
              idle={
                !canCount
                  ? 'Посчитали не всё? Нажмите «Досчитать»'
                  : isReview
                  ? 'Отсканируйте товар, если его надо пересчитать'
                  : isDone
                  ? 'Всё посчитано, можно завершать'
                  : ask
                  ? 'Отсканируйте товар и впишите, сколько его на полке'
                  : 'Сканируйте товар: 1 скан = 1 шт'
              }
              onEdit={openRow}
              onAddProduct={
                acc.canPrice
                  ? (code) =>
                      setNewProduct({
                        ...emptyProductDraft(st.scope === 'category' ? st.scope_value : ''),
                        shelf: st.scope === 'rack' ? st.scope_value : '',
                        barcode: code
                      })
                  : undefined
              }
            />
            <HStack gap={2}>
              {canCount && (
                <button
                  type="button"
                  onClick={() => setIsScannerOpen(true)}
                  aria-label="Сканировать камерой"
                  title="Сканировать камерой"
                  className={isCameraMain ? 't-btn-primary min-w-0 flex-1' : 't-btn-secondary shrink-0'}
                >
                  <Camera className="h-5 w-5" />
                  {isCameraMain && 'Сканировать'}
                </button>
              )}
              {canCount ? (
                <button
                  type="button"
                  disabled={isBusy || lines.length === 0}
                  onClick={() => void finish()}
                  className={`${isDone || isReview ? 't-btn-primary btn-ready' : 't-btn-secondary'} min-w-0 ${isCameraMain ? '' : 'flex-1'}`}
                >
                  {isReview ? 'Провести ревизию' : 'Завершить'}
                </button>
              ) : (
                <button type="button" disabled={isBusy} onClick={() => void run('reopen', null)} className="t-btn-secondary min-w-0 flex-1">
                  Досчитать
                </button>
              )}
            </HStack>
          </VStack>
        </aside>

        <VStack className="pick-list" gap={3}>
          <section className="t-toolbar">
            <label className="relative min-w-0 flex-1 basis-60">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={onSearchKey}
                aria-label="Найти товар в ревизии"
                placeholder="Название, полка или код"
                className="t-input w-full !pl-9"
              />
            </label>
            <ScrollTabs className="max-sm:w-full">
              <SegmentedControl
                label="Какие товары показать"
                value={query ? '' : tab}
                onChange={(v) => {
                  setSearch('');
                  setTab(v as Tab);
                }}
              >
                {tabs.map((t) => (
                  <SegmentedControlItem key={t.value} value={t.value} label={t.label} />
                ))}
              </SegmentedControl>
            </ScrollTabs>
          </section>

          <section className="t-panel overflow-hidden" aria-label="Товары">
            {rows.length === 0 ? (
              <EmptyRows
                tab={tab}
                query={query}
                isStarted={lines.length > 0}
                scope={scopeName(st)}
                onReset={() => setSearch('')}
              />
            ) : (
              <List hasDividers>
                {page.shown.map((r) => (
                  <CountRow
                    key={r.line?.product_id ?? r.product?.id}
                    product={r.product}
                    line={r.line}
                    picked={picked.get(r.product?.id ?? 0)}
                    isBlind={isBlind}
                    isDiff={!query && (tab === 'short' || tab === 'over')}
                    hasShelves={hasShelves}
                    onOpen={canCount && r.product ? () => openRow(r) : undefined}
                  />
                ))}
                <MoreRow rest={page.rest} onMore={page.more} />
              </List>
            )}
          </section>
          {!acc.staff && canCount && <CounterNameRow />}
        </VStack>
      </section>

      <CountSheet
        target={target}
        isBlind={isBlind}
        onSave={(product, mode, qty) => {
          write(product, mode, qty);
          setTarget(null);
          // Считают камерой телефона: записали — сразу следующий товар
          if (target?.isFromCamera && mode !== 'remove') setIsScannerOpen(true);
        }}
        onScan={(code) => void handleCode(code)}
        onClose={() => setTarget(null)}
      />
      <PostSheet
        open={isPosting}
        stocktake={st}
        totals={totals}
        left={left.length}
        unsent={unsent}
        isBusy={isBusy}
        onPost={(uncounted) => void post(uncounted)}
        onClose={() => setIsPosting(false)}
      />
      <BarcodeScannerModal
        open={isScannerOpen}
        title="Сканируйте товар"
        hint="Наведите камеру на штрихкод товара или коробки"
        onDetected={(code) => void handleCode(code, true)}
        onClose={() => setIsScannerOpen(false)}
      />
      <NewProductSheet
        start={newProduct}
        products={products}
        categoryNames={[...new Set(products.map(categoryOf))]}
        submitLabel="Создать и посчитать"
        onClose={() => setNewProduct(null)}
        onSaved={onRefreshAll}
        onCreated={(p) => {
          if (!inStocktake(st, p)) onNotify('info', 'Товар создан', `В этой ревизии считаем только «${scopeName(st)}», поэтому он в неё не вошёл`);
          // Остаток вписали сразу — это и есть подсчёт
          else if (p.stock > 0) write(p, 'set', p.stock);
          else setTarget({ product: p });
        }}
        onNextScan={(code) => {
          setNewProduct(null);
          void handleCode(code);
        }}
        onNotify={onNotify}
      />
    </VStack>
  );
}

/** Сканы, которые не вошли: ревизию закрыли раньше, чем они дошли, или товар не из неё */
export function Problems() {
  const { problems } = useStocktake();
  if (problems.length === 0) return null;
  return (
    <Banner variant="danger" role="alert" isClosable onClose={dismissProblems}>
      <VStack gap={1}>
        {[...new Set(problems)].map((p) => (
          <Text key={p} className="text-sm text-ink">
            {p}
          </Text>
        ))}
      </VStack>
    </Banner>
  );
}

/**
 * Последний скан: что посчитали и сколько уже. Ошибка остаётся до следующего скана — человек смотрит на полку, а не на экран.
 * «−» до нуля снимает случайный скан, товар возвращается в «Осталось». Ноль вписывают в окне.
 */
function LastScan({
  last,
  line,
  isBlind,
  idle,
  onEdit,
  onAddProduct
}: {
  last: Last | null;
  line?: CountLine;
  isBlind: boolean;
  idle: string;
  onEdit: (row: { product: Product; line?: CountLine }) => void;
  onAddProduct?: (code: string) => void;
}) {
  const box = 'min-h-14 px-3 py-1.5';
  if (!last) {
    return (
      <HStack className={`${box} rounded-xl bg-fill text-muted`} gap={2} vAlign="center" role="status">
        <ScanLine className="h-5 w-5 shrink-0" />
        <Text className="min-w-0 text-base text-muted">{idle}</Text>
      </HStack>
    );
  }
  if (!last.isOk) {
    return (
      <VStack className="rounded-xl bg-danger-soft text-danger" role="alert">
        <HStack key={last.n} className={`${box} cart-item-enter`} gap={2} vAlign="center">
          <XCircle className="h-5 w-5 shrink-0" />
          <Text className="min-w-0 flex-1 text-base font-medium break-words text-danger">{last.text}</Text>
          {last.newCode && onAddProduct && (
            <button type="button" onClick={() => onAddProduct(last.newCode!)} className="t-btn-secondary t-btn-sm is-on-danger shrink-0">
              <PackagePlus className="h-4 w-4" />
              Добавить
            </button>
          )}
        </HStack>
      </VStack>
    );
  }

  const { product } = last;
  const have = line?.counted ?? 0;
  const step = (dir: 1 | -1) => (size: number) => {
    const next = Math.min(MAX_STOCK, Math.max(0, stepTo(have, dir, size)));
    if (next === have) return false;
    if (next === 0) countProduct(product, 'remove');
    else countProduct(product, 'add', next - have);
  };
  return (
    <VStack className="overflow-hidden rounded-xl bg-fill">
      {/* Новый скан — короткая вспышка, даже если это тот же товар */}
      <VStack key={last.n} className="line-added px-3 py-2">
        <Text className="line-clamp-2 text-base font-semibold break-words text-ink">{showName(productLabel(product))}</Text>
        <HStack gap={2} vAlign="center">
          <Text className="min-w-0 flex-1 text-sm text-muted tabular-nums" role="status" aria-live="assertive">
            {line ? [last.note, !isBlind && `по программе ${num(line.book)}`].filter(Boolean).join(', ') : 'Снова в «Осталось»'}
          </Text>
          <HStack className="shrink-0" gap={1} vAlign="center">
            <HoldButton onStep={step(-1)} disabled={have <= 0} aria-label="Меньше на 1" className="round-step">
              <Minus className="h-5 w-5" strokeWidth={2.5} />
            </HoldButton>
            <button
              type="button"
              onClick={() => onEdit({ product, line })}
              aria-label={`Посчитано ${num(have)}. Вписать другое число`}
              className="h-11 min-w-12 cursor-pointer rounded-lg px-1 text-lg font-bold text-ink tabular-nums hover:bg-fill-2"
            >
              {num(have)}
            </button>
            <HoldButton onStep={step(1)} disabled={have >= MAX_STOCK} aria-label="Больше на 1" className="round-step">
              <Plus className="h-5 w-5" strokeWidth={2.5} />
            </HoldButton>
          </HStack>
        </HStack>
      </VStack>
    </VStack>
  );
}

function EmptyRows({
  tab,
  query,
  isStarted,
  scope,
  onReset
}: {
  tab: Tab;
  query: string;
  isStarted: boolean;
  scope: string;
  onReset: () => void;
}) {
  if (query) {
    return (
      <EmptyState
        title="Ничего не нашлось"
        hint="Такого товара нет в каталоге, или он не входит в эту ревизию"
        actions={
          <button type="button" onClick={onReset} className="t-btn-secondary">
            Сбросить поиск
          </button>
        }
      />
    );
  }
  if (tab === 'short') return <EmptyState title="Недостачи нет" />;
  if (tab === 'over') return <EmptyState title="Излишка нет" />;
  if (tab === 'counted') return <EmptyState title="Пока ничего не посчитано" hint="Отсканируйте первый товар или нажмите на него в списке «Осталось»" />;
  return isStarted ? (
    <EmptyState title="Всё посчитано" hint="Нажмите «Завершить», чтобы увидеть итог" />
  ) : (
    <EmptyState title="По программе здесь пусто" hint={`${scope}: товаров с остатком нет. Если на полке что-то стоит, отсканируйте это`} />
  );
}

/* ---------------- Строка товара ---------------- */

function CountRow({
  product,
  line,
  picked,
  isBlind = false,
  isDiff = false,
  hasShelves,
  onOpen
}: {
  product?: Product;
  line?: CountLine;
  /** Собрано по накладным, но не выдано: стоит отдельно от полки */
  picked?: number;
  isBlind?: boolean;
  /** Справа — расхождение, а не посчитанное */
  isDiff?: boolean;
  hasShelves: boolean;
  onOpen?: () => void;
}) {
  const acc = useAccess();
  const unit = (product?.unit ?? line?.unit) || 'шт';
  const shelf = product?.shelf ?? line?.shelf ?? '';
  const name = product ? productLabel(product) : (line?.product_name ?? '');
  const diff = line ? diffOf(line) : 0;

  const facts: ReactNode[] = [];
  if (!line) facts.push(isBlind ? product?.barcode || 'Без штрихкода' : `По программе ${num(product?.stock ?? 0)} ${unit}`);
  else if (line.auto_zero) facts.push(`Не нашли, по программе ${num(line.book)} ${unit}`);
  else if (isDiff) facts.push(`На полке ${num(line.counted)} вместо ${num(line.book)}`);
  else facts.push([line.updated_by, whenInline(line.updated_at)].filter(Boolean).join(', '));
  // Пересчитать можно, пока ревизия не закрыта
  const isMoved = onOpen && line && line.stock_seen !== line.book;

  const sum = Math.abs(diff) * (line?.unit_cost || 0);
  const diffText = diff ? `${signed(diff)} ${unit}` : '';
  const diffTone = diff < 0 ? 'text-danger' : 'text-warning';

  return (
    <ListItem
      align="center"
      onClick={onOpen}
      startContent={
        hasShelves ? (
          <Text className="t-shelf min-w-12 max-w-16 justify-center sm:max-w-32">
            <Text className="truncate text-xs font-bold text-white">{shelf || '—'}</Text>
          </Text>
        ) : undefined
      }
      label={<Text className="line-clamp-2 text-base font-semibold break-words text-ink">{showName(name)}</Text>}
      description={
        <VStack>
          {facts.map((f, i) => (
            <Text key={i} className="text-sm text-muted tabular-nums">
              {f}
            </Text>
          ))}
          {picked ? <Text className="text-sm text-ink tabular-nums">{`Собрано для клиентов: ${num(picked)} ${unit}, их тоже посчитайте`}</Text> : null}
          {isMoved ? <Text className="text-sm text-warning">Товар продавали, пока его считали: лучше пересчитать</Text> : null}
        </VStack>
      }
      endContent={
        line ? (
          <VStack hAlign="end">
            {isDiff ? (
              <Text className={`text-base font-bold whitespace-nowrap tabular-nums ${diffTone}`}>{diffText}</Text>
            ) : (
              <Text className="text-base font-bold whitespace-nowrap text-ink tabular-nums">{`${num(line.counted)} ${unit}`}</Text>
            )}
            {isDiff
              ? acc.seesCosts && sum > 0 && <Text className="text-sm whitespace-nowrap text-muted tabular-nums">{signedTenge(diff < 0 ? -sum : sum)}</Text>
              : !isBlind &&
                (diff ? (
                  <Text className={`text-sm font-medium whitespace-nowrap tabular-nums ${diffTone}`}>{signed(diff)}</Text>
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-success" aria-label="Сошлось" />
                ))}
          </VStack>
        ) : undefined
      }
    />
  );
}

/* ---------------- Итог ---------------- */

/** На сколько не сошлось: «−14 500 ₸», а без закупочных цен — у скольких товаров */
const sideText = (side: DiffSide, sign: 1 | -1, seesCosts: boolean) =>
  seesCosts && side.sum > 0 ? signedTenge(side.sum * sign) : num(side.count);

function Result({ details, onRefresh, onRefreshAll, onNotify }: CountProps & { details: StocktakeDetails }) {
  const acc = useAccess();
  const st = details.stocktake;
  const isPosted = st.status === 'posted';
  const { isBusy, run } = useAction(st, { onRefresh, onNotify });
  const totals = useMemo(() => totalsOf(details.items), [details.items]);
  const [tab, setTab] = useState<'short' | 'over' | 'even'>(totals.short.count ? 'short' : totals.over.count ? 'over' : 'even');
  const rows = useMemo(
    () =>
      details.items
        .filter((l) => (tab === 'short' ? diffOf(l) < 0 : tab === 'over' ? diffOf(l) > 0 : diffOf(l) === 0))
        .sort((a, b) => (tab === 'even' ? byShelf({ shelf: a.shelf, name: a.product_name }, { shelf: b.shelf, name: b.product_name }) : byDamage(a, b))),
    [details.items, tab]
  );
  const page = useListPart(rows, tab);
  const even = details.items.length - totals.short.count - totals.over.count;
  const zeroed = details.items.filter((l) => l.auto_zero).length;
  const kept = isPosted ? st.uncounted - zeroed : st.uncounted;

  const unpost = async () => {
    const isSure = await confirmDialog({
      title: 'Вернуть прежние остатки?',
      message: `Программа отменит то, что исправила ревизия ${st.number}. Подсчёт сохранится: его можно поправить и провести снова.`,
      confirmLabel: 'Вернуть остатки'
    });
    if (isSure && (await run('unpost', { title: 'Остатки вернулись', detail: `Ревизия ${st.number} снова открыта` }))) void onRefreshAll();
  };

  const kpi = (key: typeof tab, label: string, value: string, hint: string, tone?: 'danger' | 'warning', className?: string) => (
    <KpiCard label={label} value={value} hint={hint} tone={tone} selected={tab === key} onClick={() => setTab(key)} className={className} />
  );

  return (
    <VStack gap={3}>
      <Problems />
      <HStack className="px-1" gap={3} vAlign="center">
        <VStack className="min-w-0 flex-1">
          <Text as="h2" className="text-xl font-bold tracking-tight break-words text-ink">
            {scopeName(st)}
          </Text>
          <Text className="text-sm text-muted tabular-nums">
            {[isPosted ? 'Проведена' : 'Отменена', whenInline(st.closed_at), st.closed_by].filter(Boolean).join(', ')}
          </Text>
        </VStack>
        {isPosted && acc.canPrice && (
          <MenuButton
            compact
            label="Ещё"
            items={[
              {
                label: 'Вернуть прежние остатки',
                hint: 'Если провели по ошибке',
                icon: <RotateCcw className="h-5 w-5" />,
                onSelect: () => !isBusy && void unpost()
              }
            ]}
          />
        )}
      </HStack>

      {!isPosted && <Banner variant="default">Остатки в программе не менялись. Ниже то, что успели посчитать.</Banner>}
      {kept > 0 && isPosted && <Banner variant="default">{`Не посчитано: ${goodsCount(kept)}. Их остаток не менялся.`}</Banner>}

      {/* На телефоне по две в ряд: втроём сумма в миллион не помещается */}
      <section className="kpi-strip grid-cols-2 sm:grid-cols-3" aria-label="Итог">
        {kpi('short', 'Недостача', sideText(totals.short, -1, acc.seesCosts), totals.short.count ? goodsCount(totals.short.count) : 'Нет', totals.short.count ? 'danger' : undefined)}
        {kpi('over', 'Излишек', sideText(totals.over, 1, acc.seesCosts), totals.over.count ? goodsCount(totals.over.count) : 'Нет', totals.over.count ? 'warning' : undefined)}
        {kpi('even', 'Сошлось', num(even), plural(even, 'товар', 'товара', 'товаров'), undefined, 'max-sm:col-span-2')}
      </section>

      <section className="t-panel overflow-hidden" aria-label="Товары">
        {rows.length === 0 ? (
          <EmptyState title={tab === 'short' ? 'Недостачи нет' : tab === 'over' ? 'Излишка нет' : 'Без расхождений ничего нет'} />
        ) : (
          <List hasDividers>
            {page.shown.map((l) => (
              <CountRow key={l.id} line={l} isDiff={tab !== 'even'} hasShelves={details.items.some((x) => x.shelf)} />
            ))}
            <MoreRow rest={page.rest} onMore={page.more} />
          </List>
        )}
      </section>
    </VStack>
  );
}
