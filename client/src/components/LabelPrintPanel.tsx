import { SectionSearch } from './SectionSearch';
import { SectionEmptyArt, SectionHero, SectionSummary } from './SectionHero';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Check, LayoutTemplate, Printer } from 'lucide-react';
import type { Product, Settings } from '../types';
import { plural, productLabel, showName } from '../lib/api';
import { feedbackError } from '../lib/feedback';
import { printPage } from '../lib/native';
import { matchesProduct, searchTokens } from '../lib/search';
import { useHotkeys } from '../hooks/useHotkeys';
import { useBarcodeWedge } from '../hooks/useBarcodeWedge';
import { useSavedLayout } from '../hooks/useSavedLayout';
import { matchCode } from '../lib/codes';
import { normalizeBarcode } from '../lib/limits';
import { ScanButton } from './ScanButton';
import { Select } from './Select';
import { ThermalLabel, labelCode } from './ThermalLabel';
import { LabelDesigner } from './LabelDesigner';
import { MoreRow, NumberStepper, useIsPhone, useListPart } from './ui';
import { LABEL_SIZE_PRESETS, parseLabelTemplate, type LabelTemplate } from '../lib/labelTemplate';

interface LabelPrintPanelProps {
  products: Product[];
  settings?: Settings;
  preselect?: { items: { productId: number; qty: number }[]; nonce: number } | null;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const MAX_COPIES = 100;
/** Столько этикеток держим готовыми к печати постоянно; если больше — собираем их перед самой печатью */
const READY_LIMIT = 300;
/** «Выбрать все» — для найденного поиском, а не для каталога в тысячи товаров */
const PICK_ALL_LIMIT = 200;

type LabelItem = { key: string; product: Product; code: string };

const labelsCount = (n: number) => `${n.toLocaleString('ru-RU')} ${plural(n, 'этикетку', 'этикетки', 'этикеток')}`;

export function LabelPrintPanel({ products, settings, preselect, onNotify }: LabelPrintPanelProps) {
  const isPhone = useIsPhone();
  // Сколько этикеток каждого товара; порядок ключей не хранится, поэтому рядом — в каком порядке выбирали
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [order, setOrder] = useState<number[]>([]);
  const [tab, setTab] = useState<'all' | 'picked'>('all');
  // Отсканировали товар: его строка вспыхивает, список подкручивается к ней
  const [flash, setFlash] = useState<{ id: number; n: number } | null>(null);
  const rowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});
  useEffect(() => {
    if (flash) rowRefs.current[flash.id]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [flash]);

  const lastPreselectNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!preselect || preselect.nonce === lastPreselectNonce.current) return;
    lastPreselectNonce.current = preselect.nonce;
    const next: Record<number, number> = {};
    for (const it of preselect.items) {
      next[it.productId] = Math.max(1, Math.min(MAX_COPIES, Math.floor(it.qty) || 1));
    }
    setSelected(next);
    setOrder(preselect.items.map((it) => it.productId));
    setTab('picked');
  }, [preselect]);
  // Макет этикетки хранится на сервере (настройки) — одинаково печатается с любого устройства
  const { value: template, update: updateTemplate, flush: saveNow, saveState } = useSavedLayout<LabelTemplate>(
    'label_template',
    settings?.label_template || '',
    parseLabelTemplate
  );
  const [designOpen, setDesignOpen] = useState(false);
  const [query, setQuery] = useState('');

  const codeType = template.codeType;
  const effW = template.widthMm;
  const effH = template.heightMm;

  useEffect(() => {
    const onAfterPrint = () => {
      document.body.classList.remove('print-mode-labels');
      document.getElementById('label-page-size')?.remove();
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      onAfterPrint();
    };
  }, []);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const picked = useMemo(
    () => Array.from(new Set(order)).filter((id) => selected[id]).map((id) => byId.get(id)).filter((p): p is Product => Boolean(p)),
    [order, selected, byId]
  );
  const filtered = useMemo(() => {
    const tokens = searchTokens(query);
    return (tab === 'picked' ? picked : products).filter((p) => matchesProduct(p, tokens));
  }, [products, picked, tab, query]);
  const page = useListPart(filtered, `${tab}|${query}`);

  // Печатаем в том же порядке, в каком выбирали или принимали товар
  const labelsQueue = useMemo(() => {
    const list: LabelItem[] = [];
    for (const p of picked) {
      const code = labelCode(p, codeType);
      if (!code) continue;
      for (let i = 0; i < selected[p.id]; i += 1) list.push({ key: `${p.id}-${i}`, product: p, code });
    }
    return list;
  }, [picked, selected, codeType]);

  const setCount = (id: number, count: number) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (count > 0) next[id] = Math.min(MAX_COPIES, count);
      else delete next[id];
      return next;
    });
    if (count > 0) setOrder((prev) => (prev.includes(id) ? prev : [...prev, id]));
    else setOrder((prev) => prev.filter((x) => x !== id));
  };

  const clearAll = () => {
    setSelected({});
    setOrder([]);
    setTab('all');
  };

  const printable = tab === 'all' && filtered.length <= PICK_ALL_LIMIT ? filtered.filter((p) => labelCode(p, codeType)) : [];
  const allSelected = printable.length > 0 && printable.every((p) => selected[p.id]);
  const toggleAll = () => {
    const ids = printable.map((p) => p.id);
    setSelected((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        if (allSelected) delete next[id];
        else if (!next[id]) next[id] = 1;
      }
      return next;
    });
    setOrder((prev) => (allSelected ? prev.filter((id) => !ids.includes(id)) : [...prev, ...ids.filter((id) => !prev.includes(id))]));
  };

  // Скан товара: выбирает его для печати, каждый следующий скан — ещё одна этикетка
  const addByBarcode = (raw: string) => {
    const code = normalizeBarcode(raw.trim());
    if (!code) return;
    const p = matchCode(products, code)[0]?.product;
    if (!p) {
      feedbackError();
      onNotify?.('error', 'Товар не найден', `Штрихкода ${code} нет в каталоге`);
      return;
    }
    if (!labelCode(p, codeType)) {
      feedbackError();
      onNotify?.('warning', 'Нет штрихкода коробки', productLabel(p));
      return;
    }
    setQuery('');
    setTab('picked');
    setCount(p.id, (selected[p.id] || 0) + 1);
    setFlash((prev) => ({ id: p.id, n: (prev?.n || 0) + 1 }));
  };

  useBarcodeWedge(addByBarcode, !designOpen);

  // Много этикеток: собираем их на странице только перед печатью
  const [prepared, setPrepared] = useState<LabelItem[]>([]);
  useEffect(() => setPrepared([]), [labelsQueue]);
  const forPrint = labelsQueue.length <= READY_LIMIT ? labelsQueue : prepared;

  const handlePrint = useCallback(async () => {
    if (labelsQueue.length === 0) {
      onNotify?.('info', 'Выберите товары', 'Отметьте их в списке или отсканируйте');
      return;
    }
    if (labelsQueue.length > READY_LIMIT) {
      flushSync(() => setPrepared(labelsQueue));
      const images = Array.from(document.querySelectorAll<HTMLImageElement>('#print-labels-root img'));
      await Promise.race([
        Promise.all(images.map((img) => img.decode().catch(() => undefined))),
        new Promise((r) => window.setTimeout(r, 1500))
      ]);
    }
    // Страница = размер этикетки, без полей: иначе термопринтер напечатает её на «листе A4»
    let style = document.getElementById('label-page-size');
    if (!style) {
      style = document.createElement('style');
      style.id = 'label-page-size';
      document.head.appendChild(style);
    }
    style.textContent = `@page { size: ${effW}mm ${effH}mm; margin: 0; }`;
    document.body.classList.remove('print-mode-invoice');
    document.body.classList.add('print-mode-labels');
    printPage('Этикетки Tarmaq', `${effW}x${effH}`);
  }, [labelsQueue, effW, effH, onNotify]);

  useHotkeys({ F9: () => void handlePrint() }, true);

  const previewLimit = isPhone ? 2 : 8;
  const hiddenInPreview = labelsQueue.length - previewLimit;

  return (
    <>
      <div className="screen-fill space-y-3">
        <SectionSummary>
          <SectionHero
            main={{ label: 'К печати', value: labelsQueue.length }}
            caption={plural(labelsQueue.length, 'этикетка', 'этикетки', 'этикеток')}
            illustration={{ src: '/brand/labels.webp', width: 720, height: 480 }}
            stackMetrics
            metrics={[
              {
                label: 'Товаров',
                value: picked.length,
                hint: 'Показать выбранные товары',
                selected: tab === 'picked',
                onClick: () => {
                  setTab(tab === 'picked' ? 'all' : 'picked');
                  setQuery('');
                }
              },
              { label: 'Размер', value: `${effW}×${effH} мм`, onClick: () => setDesignOpen(true) }
            ]}
          />
          <section className="t-toolbar @container !justify-start lg:content-center">
            <SectionSearch
              label="Поиск товара"
              placeholder="Название или код"
              hints={['Название', 'Штрихкод']}
              value={query}
              onChange={setQuery}
              onKeyDown={e => {
                if (e.key === 'Enter' && /^\d{8,}$/.test(normalizeBarcode(query.trim()))) {
                  e.preventDefault();
                  addByBarcode(query);
                  setQuery('');
                }
              }}
            />
            <ScanButton onCode={addByBarcode} title="Выбрать товар сканом" label={isPhone ? undefined : 'Скан'} />

            <div className="@max-3xl:w-full @max-3xl:order-1 flex items-center gap-2">
              <Select<string>
                ariaLabel="Размер этикетки"
                value={template.sizePreset}
                onChange={(v) => {
                  const p = LABEL_SIZE_PRESETS.find((x) => x.id === v);
                  if (p) updateTemplate({ ...template, sizePreset: p.id, widthMm: p.w, heightMm: p.h });
                  else {
                    updateTemplate({ ...template, sizePreset: 'custom' });
                    setDesignOpen(true);
                  }
                }}
                className="@max-3xl:flex-1 min-w-0 @3xl:w-36"
                options={[
                  ...LABEL_SIZE_PRESETS.map((p) => ({ value: p.id as string, label: `${p.label} мм` })),
                  template.sizePreset === 'custom'
                    ? { value: 'custom', label: `${template.widthMm}×${template.heightMm} мм` }
                    : { value: 'custom', label: 'Свой размер' }
                ]}
              />
              <Select<LabelTemplate['codeType']>
                ariaLabel="Какой штрихкод печатать"
                value={codeType}
                onChange={(v) => updateTemplate({ ...template, codeType: v })}
                className="@max-3xl:flex-1 min-w-0 @3xl:w-36"
                options={[
                  { value: 'unit', label: 'На штуку' },
                  { value: 'box', label: 'На коробку' }
                ]}
              />
            </div>
            <button
              type="button"
              onClick={() => setDesignOpen(true)}
              title="Макет этикетки: что печатать, размер шрифта, порядок строк"
              className="t-btn-secondary shrink-0"
            >
              <LayoutTemplate className="size-4 @max-xs:hidden" />
              Макет
            </button>

            <button
              type="button"
              disabled={labelsQueue.length === 0}
              onClick={() => void handlePrint()}
              className="t-btn-primary max-lg:hidden"
            >
              <Printer className="h-4 w-4" />
              {labelsQueue.length > 0 ? `Напечатать ${labelsCount(labelsQueue.length)}` : 'Напечатать'}
            </button>
          </section>
        </SectionSummary>

        <LabelDesigner
          open={designOpen}
          template={template}
          onChange={updateTemplate}
          onClose={() => {
            setDesignOpen(false);
            void saveNow();
          }}
          products={products}
          preferredIds={order}
          storeLogo={settings?.store_logo}
          companyName={settings?.company_name}
          saveState={saveState}
          onRetrySave={() => void saveNow()}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <section className="lg:col-span-7 t-panel overflow-hidden">
            <div className="px-3 py-2 sm:px-4 border-b border-line flex flex-wrap items-center justify-between gap-x-2">
              <SegmentedControl
                label="Какие товары показать"
                size={isPhone ? 'sm' : 'md'}
                value={tab}
                onChange={(v) => {
                  setTab(v as 'all' | 'picked');
                  setQuery('');
                }}
              >
                <SegmentedControlItem value="all" label="Все" />
                <SegmentedControlItem value="picked" label={picked.length > 0 ? `Выбранные (${picked.length})` : 'Выбранные'} />
              </SegmentedControl>
              {tab === 'picked' && picked.length > 0 ? (
                <button type="button" onClick={clearAll} className="min-h-11 text-[14px] font-medium text-accent cursor-pointer">
                  Очистить
                </button>
              ) : printable.length > 0 ? (
                <button type="button" onClick={toggleAll} className="min-h-11 text-[14px] font-medium text-accent cursor-pointer">
                  {allSelected ? 'Снять все' : 'Выбрать все'}
                </button>
              ) : null}
            </div>

            <div className="lg:max-h-[calc(100vh-240px)] lg:overflow-auto">
              <table className="t-table">
                <thead className="max-sm:hidden">
                  <tr>
                    <th className="w-10">
                      <span className="sr-only">Выбран</span>
                    </th>
                    <th className="text-left">Товар</th>
                    <th className="text-left w-40">{codeType === 'box' ? 'Штрихкод коробки' : 'Штрихкод'}</th>
                    <th className="text-right">Этикеток</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={4} className="text-center !py-10 px-4 text-[14px] text-muted">
                        {query.trim() ? (
                          <div className="mx-auto max-w-md space-y-2">
                            <div className="text-[16px] font-semibold text-ink">Товар по запросу не найден</div>
                            <div>Проверьте название или штрихкод либо очистите поиск.</div>
                            <button type="button" onClick={() => setQuery('')} className="t-btn-secondary mt-1">
                              Сбросить поиск
                            </button>
                          </div>
                        ) : tab === 'picked' ? (
                          <div className="mx-auto max-w-md space-y-2">
                            <SectionEmptyArt />
                            <div className="text-[16px] font-semibold text-ink">Пока ничего не выбрано для печати</div>
                            <div>Отсканируйте товар сканером или выберите позиции во вкладке «Все».</div>
                            <button type="button" onClick={() => setTab('all')} className="t-btn-secondary mt-1">
                              Перейти ко всем товарам
                            </button>
                          </div>
                        ) : (
                          <div className="mx-auto max-w-md space-y-1">
                            <SectionEmptyArt />
                            <div className="text-[16px] font-semibold text-ink">Каталог товаров пока пуст</div>
                            <div>Добавьте товары через «Приёмку» или раздел «Товары», чтобы печатать этикетки.</div>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                  {page.shown.map((p) => {
                    const code = labelCode(p, codeType);
                    const count = selected[p.id] || 0;
                    const isChecked = count > 0 && Boolean(code);
                    const noCode = codeType === 'box' ? 'Нет штрихкода коробки' : 'Нет штрихкода';
                    const copies = isChecked && (
                      <NumberStepper value={count} label={`Этикеток: ${p.name}`} max={MAX_COPIES} onCommit={(n) => setCount(p.id, n)} />
                    );
                    return (
                      <tr
                        key={p.id}
                        ref={(el) => {
                          rowRefs.current[p.id] = el;
                        }}
                        onClick={() => {
                          if (code) setCount(p.id, count > 0 ? 0 : 1);
                          else if (count > 0) setCount(p.id, 0);
                          else onNotify?.('info', noCode, 'Добавьте его в карточке товара, и этикетку можно будет напечатать');
                        }}
                        aria-disabled={!code}
                        className={`cursor-pointer scroll-mt-24 scroll-mb-40 ${code ? '' : 'text-faint'} ${
                          flash?.id === p.id ? (flash.n % 2 ? 'receipt-row-flash-a' : 'receipt-row-flash-b') : ''
                        }`}
                      >
                        <td className="w-10 max-sm:align-top max-sm:!pt-[17px] max-sm:!pr-0">
                          <span
                            className={`inline-flex h-[22px] w-[22px] items-center justify-center rounded-full align-middle transition-colors ${
                              isChecked
                                ? 'bg-accent text-white'
                                : code
                                ? 'border-[1.5px] border-line-strong'
                                : 'border-[1.5px] border-line'
                            }`}
                          >
                            {isChecked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                          </span>
                        </td>
                        <td className="w-full max-w-0 max-sm:!py-2.5">
                          <div className={`line-clamp-2 leading-snug ${code ? 'font-medium text-ink' : ''}`}>{showName(productLabel(p))}</div>
                          <div className={`text-[13px] tabular-nums ${code ? 'sm:hidden text-muted' : ''}`}>{code || noCode}</div>
                          {isPhone && copies && (
                            <div className="mt-2 flex items-center justify-between gap-3" onClick={(e) => e.stopPropagation()}>
                              <span className="text-[14px] text-muted">Этикеток</span>
                              {copies}
                            </div>
                          )}
                        </td>
                        <td className="text-[13px] text-muted tabular-nums max-sm:hidden">{code}</td>
                        <td className="text-right max-sm:hidden" onClick={(e) => isChecked && e.stopPropagation()}>
                          {!isPhone && copies}
                        </td>
                      </tr>
                    );
                  })}
                  <MoreRow rest={page.rest} onMore={page.more} colSpan={4} />
                </tbody>
              </table>
            </div>
          </section>

          <section
            className={`lg:col-span-5 t-panel overflow-hidden ${labelsQueue.length === 0 || tab === 'all' ? 'max-lg:hidden' : ''}`}
          >
            <div className="h-14 px-4 border-b border-line flex items-center justify-between gap-3">
              <h2 className="section-title truncate">Так напечатается</h2>
              <button
                type="button"
                onClick={() => setDesignOpen(true)}
                className="min-h-11 text-[14px] font-medium text-accent cursor-pointer whitespace-nowrap"
              >
                Изменить макет
              </button>
            </div>

            <div className="p-4 bg-fill min-h-[200px]">
              {labelsQueue.length === 0 ? (
                <div className="py-14 text-center text-[14px] text-muted">Выберите товары, и здесь появятся этикетки</div>
              ) : (
                <div className="flex flex-wrap gap-3 justify-center sm:justify-start">
                  {labelsQueue.slice(0, previewLimit).map((item) => (
                    <ThermalLabel
                      key={item.key}
                      product={item.product}
                      code={item.code}
                      template={template}
                      storeLogo={settings?.store_logo}
                      companyName={settings?.company_name}
                    />
                  ))}
                  {hiddenInPreview > 0 && (
                    <div className="self-center text-[14px] text-muted tabular-nums">и ещё {hiddenInPreview.toLocaleString('ru-RU')}</div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Телефон: кнопка печати всегда под пальцем, без прокрутки наверх */}
        {labelsQueue.length > 0 && (
          <div className="lg:hidden screen-bar">
            <button type="button" onClick={() => void handlePrint()} className="t-btn-primary thumb-btn w-full">
              <Printer className="h-5 w-5" />
              Напечатать {labelsCount(labelsQueue.length)}
            </button>
          </div>
        )}
      </div>

      {createPortal(
        <div id="print-labels-root">
          {forPrint.map((item) => (
            <ThermalLabel
              key={item.key}
              product={item.product}
              code={item.code}
              template={template}
              storeLogo={settings?.store_logo}
              companyName={settings?.company_name}
            />
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
