import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Switch } from '@astryxdesign/core/Switch';
import { Columns2 } from 'lucide-react';
import type { Product } from '../types';
import type { SaveState } from '../hooks/useSavedLayout';
import { AlignGroup, IconGroup, LayoutRow, LayoutSaveStatus, LayoutTools, MmInput, OrderButtons, ToggleChip } from './LayoutControls';
import { FormGroup, FormRow, NumberStepper, TarmaqModal, useIsPhone } from './ui';
import { Select } from './Select';
import { ThermalLabel, labelCode } from './ThermalLabel';
import {
  LABEL_ELEMENTS,
  LABEL_PRESETS,
  LABEL_SIZE_PRESETS,
  type LabelAlign,
  type LabelElement,
  type LabelElementId,
  type LabelSizeLevel,
  type LabelTemplate
} from '../lib/labelTemplate';

const MM = 3.78;
const PREVIEW_MAX_W = 340;

/** Пример товара, если каталог пуст: этикетку всё равно видно */
const SAMPLE: Product = {
  id: -1,
  name: 'Сок Gracio Яблоко 1 л',
  sku: 'GR-001',
  barcode: '4870001234567',
  box_barcode: '14870001234564',
  pack_size: 12,
  unit: 'шт',
  shelf: 'А-01',
  wholesale_price: 650,
  bulk_price: 600,
  brand: 'Gracio',
  variant: 'Оригинал'
} as unknown as Product;

export function LabelDesigner({
  open,
  template,
  onChange,
  onClose,
  products,
  preferredIds,
  storeLogo,
  companyName,
  saveState,
  onRetrySave
}: {
  open: boolean;
  template: LabelTemplate;
  onChange: (next: LabelTemplate) => void;
  onClose: () => void;
  products: Product[];
  /** Товары, отмеченные к печати — показываем пример на них */
  preferredIds: number[];
  storeLogo?: string;
  companyName?: string;
  saveState: SaveState;
  onRetrySave: () => void;
}) {
  const [selectedId, setSelectedId] = useState<LabelElementId | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const rowRefs = useRef<Partial<Record<LabelElementId, HTMLDivElement | null>>>({});
  const labelRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState(false);

  // Пример для просмотра: сначала отмеченные к печати, потом товары с кодом нужного типа
  const samples = useMemo(() => {
    const withCode = (p: Product) => Boolean(labelCode(p, template.codeType));
    const preferred = preferredIds.map((id) => products.find((p) => p.id === id)).filter((p): p is Product => Boolean(p && withCode(p)));
    const rest = products.filter((p) => withCode(p) && !preferredIds.includes(p.id)).slice(0, 30);
    return [...preferred, ...rest].slice(0, 40);
  }, [products, preferredIds, template.codeType]);
  const [sampleId, setSampleId] = useState<number | null>(null);
  const sample = samples.find((p) => p.id === sampleId) || samples[0] || SAMPLE;
  const sampleCode = labelCode(sample, template.codeType) || (template.codeType === 'box' ? SAMPLE.box_barcode! : SAMPLE.barcode!);

  // На телефоне этикетка остаётся на виду над настройками, поэтому мельче: видно и её, и строки под ней
  const isPhone = useIsPhone();
  const zoom = Math.min(
    4,
    Math.min(PREVIEW_MAX_W, window.innerWidth - 72) / (template.widthMm * MM),
    (isPhone ? 132 : 280) / (template.heightMm * MM)
  );

  // Всё ли помещается: если текст вылез за край этикетки — подсказываем, что уменьшить
  useLayoutEffect(() => {
    const elBox = labelRef.current;
    if (!elBox) return;
    const check = () => setOverflow(elBox.scrollHeight > elBox.clientHeight + 1 || elBox.scrollWidth > elBox.clientWidth + 1);
    check();
    const t = window.setTimeout(check, 60); // штрихкод дорисовывается после рендера
    return () => window.clearTimeout(t);
  });

  const set = (patch: Partial<LabelTemplate>) => onChange({ ...template, ...patch });
  const setEl = (id: LabelElementId, patch: Partial<LabelElement>) =>
    onChange({ ...template, elements: template.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
  const move = (from: number, to: number) => {
    if (to < 0 || to >= template.elements.length || from === to) return;
    const next = [...template.elements];
    const [m] = next.splice(from, 1);
    next.splice(to, 0, m);
    onChange({ ...template, elements: next });
  };

  // Раскрытые настройки строки — целиком на виду, откуда бы её ни выбрали
  useEffect(() => {
    if (selectedId) rowRefs.current[selectedId]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selectedId]);

  const firstVisibleIdx = template.elements.findIndex((e) => e.visible);

  const inlineAllowed = (id: LabelElementId, idx: number) => id !== 'barcode' && idx > firstVisibleIdx && firstVisibleIdx >= 0;

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      title="Макет этикетки"
      grouped
      maxWidthClass="max-w-4xl"
      footer={
        <>
          <LayoutSaveStatus state={saveState} onRetry={onRetrySave} />
          <button type="button" onClick={onClose} className="t-btn-primary">
            Готово
          </button>
        </>
      }
    >
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-5">
        {/* ---------- Живой просмотр: на телефоне прилипает сверху ---------- */}
        <div className="lg:order-2 max-lg:sticky max-lg:-top-2 max-lg:z-10 max-lg:-mx-4 max-lg:px-4 max-lg:pb-3 max-lg:pt-2 max-lg:bg-fill lg:sticky lg:top-0 self-start space-y-2">
          <div className="rounded-[14px] bg-fill-2 p-4 flex items-center justify-center min-h-[140px] lg:min-h-[260px]">
            <div style={{ width: template.widthMm * MM * zoom, height: template.heightMm * MM * zoom }} className="relative shrink-0">
              <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top left', ['--sheet-zoom' as string]: zoom }} className="absolute left-0 top-0 shadow-[0_6px_20px_rgba(0,0,0,0.12)]">
                <ThermalLabel
                  ref={labelRef}
                  product={sample}
                  code={sampleCode}
                  template={template}
                  storeLogo={storeLogo}
                  companyName={companyName}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
              </div>
            </div>
          </div>
          {overflow ? (
            <div className="rounded-[12px] bg-warning-soft px-3.5 py-2.5 text-[13px] leading-[18px] text-ink">
              Не всё помещается. Уменьшите шрифт, выключите строку или возьмите этикетку больше.
            </div>
          ) : (
            <div className="px-1 text-center text-[13px] text-muted">Нажмите на строку этикетки, чтобы настроить её</div>
          )}
        </div>

        {/* ---------- Настройки ---------- */}
        <div className="form-stack min-w-0 lg:order-1 max-lg:pt-1">
          <section>
            <h4 className="form-group-title">Готовые макеты</h4>
            <div className="grid grid-cols-2 gap-2">
              {LABEL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    const next = p.make();
                    // Размер этикетки оставляем свой, кроме макета для маленьких этикеток
                    onChange(
                      p.id === 'barcode-only'
                        ? next
                        : { ...next, sizePreset: template.sizePreset, widthMm: template.widthMm, heightMm: template.heightMm }
                    );
                    setSelectedId(null);
                  }}
                  className="rounded-[12px] bg-surface px-3.5 py-3 text-left cursor-pointer transition-colors hover:bg-accent-soft active:bg-accent-soft"
                >
                  <span className="block text-[15px] font-semibold text-ink">{p.title}</span>
                  <span className="block text-[12px] text-muted leading-snug mt-0.5">{p.hint}</span>
                </button>
              ))}
            </div>
          </section>

          <FormGroup title="Размер">
            <FormRow label="Этикетка">
              <Select<string>
                ariaLabel="Размер этикетки"
                value={template.sizePreset}
                onChange={(v) => {
                  const p = LABEL_SIZE_PRESETS.find((x) => x.id === v);
                  set(p ? { sizePreset: p.id, widthMm: p.w, heightMm: p.h } : { sizePreset: 'custom' });
                }}
                className="w-full"
                options={[
                  ...LABEL_SIZE_PRESETS.map((p) => ({ value: p.id as string, label: `${p.label} мм` })),
                  { value: 'custom', label: 'Свой размер' }
                ]}
              />
            </FormRow>
            {template.sizePreset === 'custom' && (
              <>
                <FormRow label="Ширина, мм" htmlFor="ld-w">
                  <MmInput id="ld-w" value={template.widthMm} min={20} max={150} onCommit={(n) => set({ sizePreset: 'custom', widthMm: n })} />
                </FormRow>
                <FormRow label="Высота, мм" htmlFor="ld-h">
                  <MmInput id="ld-h" value={template.heightMm} min={15} max={150} onCommit={(n) => set({ sizePreset: 'custom', heightMm: n })} />
                </FormRow>
              </>
            )}
            <FormRow label="Поля, мм" htmlFor="ld-p">
              <MmInput id="ld-p" value={template.paddingMm} min={0} max={6} step={0.5} onCommit={(n) => set({ paddingMm: n })} />
            </FormRow>
            <FormRow label="Рамка по краю">
              <Switch label="Рамка по краю" isLabelHidden value={template.showBorder} onChange={(v) => set({ showBorder: v })} />
            </FormRow>
          </FormGroup>

          <FormGroup title="Строки этикетки">
            {template.elements.map((e, idx) => {
              const info = LABEL_ELEMENTS[e.id];
              const isSel = selectedId === e.id;
              const canInline = inlineAllowed(e.id, idx);
              const inline = e.inline && e.visible && canInline;
              return (
                <LayoutRow
                  key={e.id}
                  title={info.title}
                  hint={inline ? 'В одной строке с предыдущей' : isSel ? info.hint : undefined}
                  visible={e.visible}
                  open={isSel}
                  indent={inline}
                  dragging={dragIdx === idx}
                  rowRef={(node) => {
                    rowRefs.current[e.id] = node;
                  }}
                  onToggle={() => setSelectedId(isSel ? null : e.id)}
                  onVisible={(v) => {
                    setEl(e.id, { visible: v });
                    setSelectedId(v ? e.id : null);
                  }}
                  onDragStart={() => setDragIdx(idx)}
                  onDrop={() => {
                    if (dragIdx !== null) move(dragIdx, idx);
                    setDragIdx(null);
                  }}
                  onDragEnd={() => setDragIdx(null)}
                  className="scroll-mt-64 lg:scroll-mt-4"
                >
                  <LayoutTools>
                    <IconGroup<LabelSizeLevel>
                      label={e.id === 'barcode' ? 'Высота штрихкода' : 'Размер шрифта'}
                      value={e.size}
                      options={[
                        { value: 's', icon: <span className="text-[12px] font-semibold">А</span>, title: 'Мелко' },
                        { value: 'm', icon: <span className="text-[16px] font-semibold">А</span>, title: 'Средне' },
                        { value: 'l', icon: <span className="text-[20px] font-semibold">А</span>, title: 'Крупно' }
                      ]}
                      onChange={(v) => setEl(e.id, { size: v })}
                    />
                    {!inline && <AlignGroup<LabelAlign> value={e.align} onChange={(v) => setEl(e.id, { align: v })} />}
                    {e.id !== 'barcode' && (
                      <ToggleChip active={e.bold} title="Жирный шрифт" onClick={() => setEl(e.id, { bold: !e.bold })}>
                        <span className="text-[14px] font-extrabold">Ж</span>
                        <span className="text-[12px] font-semibold">Жирный</span>
                      </ToggleChip>
                    )}
                    {canInline && (
                      <ToggleChip active={e.inline} title="В одну строку с предыдущей" onClick={() => setEl(e.id, { inline: !e.inline })}>
                        <Columns2 className="h-4 w-4 shrink-0" />
                        <span className="text-[12px] font-semibold">В строку</span>
                      </ToggleChip>
                    )}
                    <OrderButtons title={info.title} index={idx} count={template.elements.length} onMove={(to) => move(idx, to)} />
                  </LayoutTools>
                </LayoutRow>
              );
            })}
          </FormGroup>

          <FormGroup title="Содержимое" note="Макет сохраняется сам и печатается одинаково с любого устройства">
            <FormRow label="Штрихкод">
              <Select<LabelTemplate['codeType']>
                ariaLabel="Какой штрихкод печатать"
                value={template.codeType}
                onChange={(v) => set({ codeType: v })}
                className="w-full"
                options={[
                  { value: 'unit', label: 'Штуки' },
                  { value: 'box', label: 'Коробки' }
                ]}
              />
            </FormRow>
            <FormRow label="Цена">
              <Select<LabelTemplate['priceKind']>
                ariaLabel="Какая цена"
                value={template.priceKind}
                onChange={(v) => set({ priceKind: v })}
                className="w-full"
                options={[
                  { value: 'wholesale', label: 'Опт' },
                  { value: 'bulk', label: 'Крупный опт' }
                ]}
              />
            </FormRow>
            <FormRow label="Строк в названии">
              <NumberStepper
                value={template.nameLines}
                label="Строк в названии"
                max={3}
                onCommit={(n) => set({ nameLines: n as LabelTemplate['nameLines'] })}
              />
            </FormRow>
            <FormRow label="Цифры под штрихкодом">
              <Switch label="Цифры под штрихкодом" isLabelHidden value={template.barcodeDigits} onChange={(v) => set({ barcodeDigits: v })} />
            </FormRow>
            {samples.length > 1 && (
              <FormRow label="Показать на товаре">
                <Select
                  ariaLabel="Товар для примера"
                  title="Товар для примера"
                  value={sample.id}
                  onChange={(v) => setSampleId(v)}
                  className="w-full"
                  options={samples.map((p) => ({ value: p.id, label: p.name, hint: labelCode(p, template.codeType) || undefined }))}
                />
              </FormRow>
            )}
          </FormGroup>
        </div>
      </div>
    </TarmaqModal>
  );
}
