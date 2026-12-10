import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import { AlertTriangle, AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, CheckCircle2, Columns2, GripVertical, LayoutTemplate } from 'lucide-react';
import type { Product } from '../types';
import { TarmaqModal } from './ui';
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
const PREVIEW_MAX_H = 300;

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
  saveState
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
  saveState: 'idle' | 'saving' | 'saved' | 'error';
}) {
  const [selectedId, setSelectedId] = useState<LabelElementId | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const rowRefs = useRef<Partial<Record<LabelElementId, HTMLLIElement | null>>>({});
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

  const zoom = Math.min(4, PREVIEW_MAX_W / (template.widthMm * MM), PREVIEW_MAX_H / (template.heightMm * MM));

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

  const selectFromPreview = (id: LabelElementId) => {
    setSelectedId(id);
    rowRefs.current[id]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const firstVisibleIdx = template.elements.findIndex((e) => e.visible);

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      title="Макет этикетки"
      subtitle="Сохраняется сам и печатается так на всех устройствах"
      icon={<LayoutTemplate className="h-5 w-5" />}
      maxWidthClass="max-w-5xl"
      footer={
        <>
          <span className="mr-auto text-[12px] text-muted">
            {saveState === 'saving' && 'Сохраняем…'}
            {saveState === 'saved' && (
              <span className="inline-flex items-center gap-1 text-success">
                <CheckCircle2 className="h-3.5 w-3.5" /> Сохранено
              </span>
            )}
            {saveState === 'error' && <span className="text-danger">Не сохранилось — проверьте связь с сервером</span>}
          </span>
          <button type="button" onClick={onClose} className="t-btn-primary">
            Готово
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-5">
        {/* ---------- Настройки ---------- */}
        <div className="space-y-5 min-w-0 order-2 lg:order-1">
          <section className="space-y-2">
            <h4 className="text-[13px] font-bold text-ink">Готовые макеты</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                  className="rounded-[12px] border border-line bg-white hover:border-accent hover:bg-accent-soft/50 px-3 py-2.5 text-left cursor-pointer transition-colors"
                >
                  <span className="block text-[13px] font-semibold text-ink">{p.title}</span>
                  <span className="block text-[11px] text-muted leading-snug mt-0.5">{p.hint}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h4 className="text-[13px] font-bold text-ink">Размер этикетки</h4>
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl
                label="Размер этикетки"
                size="sm"
                value={template.sizePreset}
                onChange={(v) => {
                  const p = LABEL_SIZE_PRESETS.find((x) => x.id === v);
                  set(p ? { sizePreset: p.id, widthMm: p.w, heightMm: p.h } : { sizePreset: 'custom' });
                }}
              >
                {LABEL_SIZE_PRESETS.map((p) => (
                  <SegmentedControlItem key={p.id} value={p.id} label={p.label} />
                ))}
                <SegmentedControlItem value="custom" label="Свой" />
              </SegmentedControl>
              <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
                <MmInput
                  value={template.widthMm}
                  min={20}
                  max={150}
                  label="Ширина этикетки, мм"
                  onCommit={(n) => set({ sizePreset: 'custom', widthMm: n })}
                />
                ×
                <MmInput
                  value={template.heightMm}
                  min={15}
                  max={150}
                  label="Высота этикетки, мм"
                  onCommit={(n) => set({ sizePreset: 'custom', heightMm: n })}
                />
                мм
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
              <span className="inline-flex items-center gap-1.5 text-muted">
                Поля
                <MmInput value={template.paddingMm} min={0} max={6} step={0.5} label="Поля этикетки, мм" onCommit={(n) => set({ paddingMm: n })} />
                мм
              </span>
              <Switch size="sm" label="Рамка по краю" value={template.showBorder} onChange={(v) => set({ showBorder: v })} />
            </div>
          </section>

          <section className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="text-[13px] font-bold text-ink">Что и где на этикетке</h4>
              <span className="text-[11px] text-muted">перетаскивайте строки или ↑↓</span>
            </div>
            <ul className="rounded-[14px] border border-line divide-y divide-line overflow-hidden">
              {template.elements.map((e, idx) => {
                const info = LABEL_ELEMENTS[e.id];
                const isSel = selectedId === e.id;
                const canInline = e.id !== 'barcode' && idx > firstVisibleIdx && firstVisibleIdx >= 0;
                return (
                  <li
                    key={e.id}
                    ref={(node) => {
                      rowRefs.current[e.id] = node;
                    }}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(ev) => ev.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null) move(dragIdx, idx);
                      setDragIdx(null);
                    }}
                    onDragEnd={() => setDragIdx(null)}
                    onClick={() => setSelectedId(e.id)}
                    className={`px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 transition-colors ${
                      isSel ? 'bg-accent-soft/60' : 'bg-white'
                    } ${dragIdx === idx ? 'opacity-50' : ''} ${e.inline && e.visible && canInline ? 'pl-8' : ''}`}
                  >
                    <span className="flex items-center gap-2 min-w-0 flex-1 basis-[180px]">
                      <GripVertical className="h-4 w-4 text-faint shrink-0 cursor-grab hidden sm:block" />
                      <Switch
                        size="sm"
                        label={`Показывать: ${info.title}`}
                        isLabelHidden
                        value={e.visible}
                        onChange={(v) => setEl(e.id, { visible: v })}
                      />
                      <span className="min-w-0">
                        <span className={`block text-[14px] font-semibold truncate ${e.visible ? 'text-ink' : 'text-faint'}`}>
                          {e.inline && e.visible && canInline ? '↳ ' : ''}
                          {info.title}
                        </span>
                        <span className="block text-[11px] text-muted truncate">{info.hint}</span>
                      </span>
                    </span>

                    {e.visible && (
                      <span className="flex items-center gap-1.5 flex-wrap" onClick={(ev) => ev.stopPropagation()}>
                        <IconGroup<LabelAlign>
                          label="Выравнивание"
                          value={e.align}
                          disabled={e.inline && canInline}
                          options={[
                            { value: 'left', icon: <AlignLeft className="h-3.5 w-3.5" />, title: 'Слева' },
                            { value: 'center', icon: <AlignCenter className="h-3.5 w-3.5" />, title: 'По центру' },
                            { value: 'right', icon: <AlignRight className="h-3.5 w-3.5" />, title: 'Справа' }
                          ]}
                          onChange={(v) => setEl(e.id, { align: v })}
                        />
                        <IconGroup<LabelSizeLevel>
                          label={e.id === 'barcode' ? 'Высота штрихкода' : 'Размер шрифта'}
                          value={e.size}
                          options={[
                            { value: 's', icon: <span className="text-[11px] font-bold">S</span>, title: 'Мелко' },
                            { value: 'm', icon: <span className="text-[12px] font-bold">M</span>, title: 'Средне' },
                            { value: 'l', icon: <span className="text-[13px] font-bold">L</span>, title: 'Крупно' }
                          ]}
                          onChange={(v) => setEl(e.id, { size: v })}
                        />
                        {e.id !== 'barcode' && (
                          <ToggleChip
                            active={e.bold}
                            title="Жирный шрифт"
                            onClick={() => setEl(e.id, { bold: !e.bold })}
                          >
                            <span className="text-[13px] font-extrabold">Ж</span>
                          </ToggleChip>
                        )}
                        {canInline && (
                          <ToggleChip
                            active={e.inline}
                            title="В одну строку с предыдущим (слева — предыдущий, справа — этот)"
                            onClick={() => setEl(e.id, { inline: !e.inline })}
                          >
                            <Columns2 className="h-3.5 w-3.5" />
                          </ToggleChip>
                        )}
                      </span>
                    )}

                    <span className="flex items-center gap-0.5 ml-auto" onClick={(ev) => ev.stopPropagation()}>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => move(idx, idx - 1)}
                        aria-label={`Выше: ${info.title}`}
                        className="h-8 w-8 rounded-full flex items-center justify-center text-muted hover:bg-fill disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === template.elements.length - 1}
                        onClick={() => move(idx, idx + 1)}
                        aria-label={`Ниже: ${info.title}`}
                        className="h-8 w-8 rounded-full flex items-center justify-center text-muted hover:bg-fill disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="space-y-2.5">
            <h4 className="text-[13px] font-bold text-ink">Содержимое</h4>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
              <SegmentedControl
                label="Какой штрихкод печатать"
                size="sm"
                value={template.codeType}
                onChange={(v) => set({ codeType: v as LabelTemplate['codeType'] })}
              >
                <SegmentedControlItem value="unit" label="Штрихкод штуки" />
                <SegmentedControlItem value="box" label="Штрихкод коробки" />
              </SegmentedControl>
              <SegmentedControl
                label="Какая цена"
                size="sm"
                value={template.priceKind}
                onChange={(v) => set({ priceKind: v as LabelTemplate['priceKind'] })}
              >
                <SegmentedControlItem value="wholesale" label="Опт" />
                <SegmentedControlItem value="bulk" label="Крупный опт" />
              </SegmentedControl>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-[13px]">
              <span className="inline-flex items-center gap-2 text-muted">
                Название в
                <SegmentedControl
                  label="Строк названия"
                  size="sm"
                  value={String(template.nameLines)}
                  onChange={(v) => set({ nameLines: Number(v) as LabelTemplate['nameLines'] })}
                >
                  <SegmentedControlItem value="1" label="1" />
                  <SegmentedControlItem value="2" label="2" />
                  <SegmentedControlItem value="3" label="3" />
                </SegmentedControl>
                строки
              </span>
              <Switch size="sm" label="Цифры под штрихкодом" value={template.barcodeDigits} onChange={(v) => set({ barcodeDigits: v })} />
            </div>
          </section>
        </div>

        {/* ---------- Живой просмотр ---------- */}
        <div className="order-1 lg:order-2 lg:sticky lg:top-0 self-start space-y-2.5">
          <div className="rounded-[16px] bg-fill p-4 flex items-center justify-center min-h-[220px]">
            <div style={{ width: template.widthMm * MM * zoom, height: template.heightMm * MM * zoom }} className="relative shrink-0">
              <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }} className="absolute left-0 top-0 shadow-[0_6px_20px_rgba(0,0,0,0.12)]">
                <ThermalLabel
                  ref={labelRef}
                  product={sample}
                  code={sampleCode}
                  template={template}
                  storeLogo={storeLogo}
                  companyName={companyName}
                  selectedId={selectedId}
                  onSelect={selectFromPreview}
                />
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 text-[12px] text-muted">
            <span className="tabular-nums">
              {template.widthMm}×{template.heightMm} мм · масштаб ×{zoom.toFixed(1)}
            </span>
            <span>Нажмите на элемент, чтобы настроить</span>
          </div>
          {overflow ? (
            <div className="flex items-start gap-2 rounded-[12px] bg-warning-soft px-3 py-2 text-[12px] text-ink">
              <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-px" />
              <span>Не всё помещается. Уменьшите шрифт (S), скройте строку, сократите название до 1 строки или увеличьте этикетку.</span>
            </div>
          ) : null}
          {samples.length > 1 && (
            <div>
              <span className="t-label">Пример товара</span>
              <Select
                ariaLabel="Товар для примера"
                title="Товар для примера"
                value={sample.id}
                onChange={(v) => setSampleId(v)}
                options={samples.map((p) => ({ value: p.id, label: p.name, hint: labelCode(p, template.codeType) || undefined }))}
              />
            </div>
          )}
        </div>
      </div>
    </TarmaqModal>
  );
}

function IconGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false
}: {
  label: string;
  value: T;
  options: { value: T; icon: React.ReactNode; title: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <span role="radiogroup" aria-label={label} className={`inline-flex rounded-[10px] bg-fill p-0.5 ${disabled ? 'opacity-40 pointer-events-none' : ''}`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          aria-label={o.title}
          onClick={() => onChange(o.value)}
          className={`h-7 min-w-7 px-1.5 rounded-[8px] flex items-center justify-center cursor-pointer transition-colors ${
            value === o.value ? 'bg-white text-ink shadow-[0_1px_3px_rgba(0,0,0,0.12)]' : 'text-muted hover:text-ink'
          }`}
        >
          {o.icon}
        </button>
      ))}
    </span>
  );
}

function ToggleChip({ active, title, onClick, children }: { active: boolean; title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`h-8 min-w-8 px-2 rounded-[10px] flex items-center justify-center cursor-pointer transition-colors ${
        active ? 'bg-accent text-white' : 'bg-fill text-muted hover:text-ink'
      }`}
    >
      {children}
    </button>
  );
}

/** Миллиметры: можно стереть и набрать заново, значение применяется по Enter или уходу из поля */
function MmInput({
  value,
  min,
  max,
  step = 1,
  label,
  onCommit
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  label: string;
  onCommit: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft.replace(',', '.'));
    if (Number.isFinite(n) && draft.trim() !== '') onCommit(Math.max(min, Math.min(max, Math.round(n / step) * step)));
    setDraft(null);
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(null);
      }}
      aria-label={label}
      className="t-input !h-8 w-14 text-center tabular-nums"
    />
  );
}
