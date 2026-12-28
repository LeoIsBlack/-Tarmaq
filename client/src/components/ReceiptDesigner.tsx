import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { Switch } from '@astryxdesign/core/Switch';
import { VStack } from '@astryxdesign/core/VStack';
import type { Client, Order, OrderItem, Settings } from '../types';
import { apiFetch } from '../lib/api';
import { useSavedLayout } from '../hooks/useSavedLayout';
import { confirmDialog } from './ConfirmDialog';
import { AlignGroup, LayoutOption, LayoutRow, LayoutSaveStatus, LayoutTools, MmInput, OrderButtons } from './LayoutControls';
import { ReceiptDocumentSheet, ReceiptPrintRoot, SheetOnScreen, isTape, printReceipt, useSheetFit } from './ReceiptDocument';
import { Select } from './Select';
import { FormGroup, FormRow, NumberStepper, TarmaqModal } from './ui';
import {
  BLOCK_LABELS,
  PAPER_PRESETS,
  applyPaperPreset,
  defaultReceiptTemplate,
  parseReceiptTemplate,
  setDevicePaper,
  type BlockAlign,
  type PaperPreset,
  type ReceiptBlockConfig,
  type ReceiptBlockId,
  type ReceiptTemplate
} from '../lib/receiptTemplate';

/** Сжать логотип с сохранением прозрачности до 600 точек по большей стороне */
async function compressLogoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, 600 / Math.max(img.width, img.height, 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Не удалось обработать картинку'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Выберите картинку PNG, JPG или WebP'));
    };
    img.src = url;
  });
}

/** В шапке «в одну строку» эти части стоят на своих местах, порядок на них не действует */
const HEADER_PARTS: ReceiptBlockId[] = ['logo', 'company', 'qr'];
const NO_ALIGN: ReceiptBlockId[] = ['items', 'signatures'];

/** Вид чека с автосохранением. Живёт выше самого экрана: закрыли и сразу открыли — правки на месте */
export function useReceiptLayout(settings: Settings) {
  // Новый логотип виден сразу, а в общие настройки он приходит чуть позже
  const [logo, setLogo] = useState(settings.store_logo || '');
  useEffect(() => setLogo(settings.store_logo || ''), [settings.store_logo]);
  const shownSettings = logo === settings.store_logo ? settings : { ...settings, store_logo: logo };

  const { value: template, update, flush, saveState } = useSavedLayout<ReceiptTemplate>(
    'receipt_template',
    settings.receipt_template || '',
    (raw) => parseReceiptTemplate(raw, Boolean(logo))
  );
  return { template, update, flush, saveState, logo, setLogo, shownSettings };
}

type ReceiptLayout = ReturnType<typeof useReceiptLayout>;

interface DesignerProps {
  order: Order;
  items: OrderItem[];
  client: Client | null;
  settings: Settings;
  onNotify?: (title: string, detail?: string) => void;
}

/** Просмотр и настройки: одни и те же на экране настроек и в окне печати накладной */
function DesignerBody({
  layout,
  order,
  items,
  client,
  settings,
  onNotify,
  isScreen = false
}: DesignerProps & { layout: ReceiptLayout; isScreen?: boolean }) {
  const { template, update, flush, saveState, logo, setLogo, shownSettings } = layout;
  const [selected, setSelected] = useState<ReceiptBlockId | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  const rows = useRef<Partial<Record<ReceiptBlockId, HTMLDivElement | null>>>({});
  const preview = useRef<HTMLDivElement>(null);
  const { setBox, sheetPx, fit } = useSheetFit(template);

  const tape = isTape(template);
  const compact = template.compactHeaderRow && !tape;

  const set = (patch: Partial<ReceiptTemplate>) => update({ ...template, ...patch });
  const setBlock = (id: ReceiptBlockId, patch: Partial<ReceiptBlockConfig>) =>
    set({ blocks: template.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
  const move = (from: number, to: number) => {
    if (to < 0 || to >= template.blocks.length || from === to) return;
    const blocks = [...template.blocks];
    const [moved] = blocks.splice(from, 1);
    blocks.splice(to, 0, moved);
    set({ blocks });
  };

  const choosePaper = (paper: PaperPreset) => {
    update(applyPaperPreset(template, paper));
    // Бумагу выбрали для всех — прежний выбор этого устройства больше не нужен
    setDevicePaper(null);
  };

  /** Часть чека — в середину просмотра. Само окно при этом не прокручивается */
  const showOnSheet = (id: ReceiptBlockId) => {
    const box = preview.current;
    const sheet = box?.querySelector('.receipt-paper');
    const part = sheet?.querySelector(`[data-part="${id}"]`);
    if (!box || !sheet || !part) return;
    const p = part.getBoundingClientRect();
    const s = sheet.getBoundingClientRect();
    // Старые браузеры (ТСД) меряют уменьшенный лист так, будто он не уменьшен
    const k = (sheetPx * fit) / s.width;
    box.scrollTo({ top: (p.top - s.top) * k - Math.max(0, (box.clientHeight - p.height * k) / 2), behavior: 'smooth' });
  };
  // После правки часть чека могла переехать — ждём, пока лист перерисуется
  const orderKey = template.blocks.map((b) => `${b.id}${b.visible ? 1 : 0}`).join();
  useEffect(() => {
    if (!selected) return;
    showOnSheet(selected);
    // Раскрытые настройки — целиком на виду
    rows.current[selected]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected, orderKey]);

  const uploadLogo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoBusy(true);
    try {
      const data = await compressLogoFile(file);
      const res = await apiFetch<{ store_logo: string }>('/api/settings/logo', { method: 'POST', body: JSON.stringify({ data }) });
      setLogo(res.store_logo);
      set({ logoMode: 'custom' });
    } catch (err) {
      onNotify?.('Логотип не загружен', err instanceof Error ? err.message : undefined);
    } finally {
      setLogoBusy(false);
    }
  };

  const removeLogo = async () => {
    const ok = await confirmDialog({
      title: 'Удалить логотип магазина?',
      message: 'На чеках и этикетках его больше не будет.',
      confirmLabel: 'Удалить логотип',
      danger: true
    });
    if (!ok) return;
    setLogoBusy(true);
    try {
      await apiFetch('/api/settings/logo', { method: 'DELETE' });
      setLogo('');
      set({ logoMode: 'tarmaq' });
    } catch (err) {
      onNotify?.(
        'Не удалось удалить логотип',
        err instanceof Error ? err.message : 'Проверьте связь со складским компьютером и попробуйте снова'
      );
    } finally {
      setLogoBusy(false);
    }
  };

  const plain = defaultReceiptTemplate(template, Boolean(logo));
  const changed = JSON.stringify(plain) !== JSON.stringify({ ...plain, ...template });
  const reset = async () => {
    const ok = await confirmDialog({
      title: 'Сбросить оформление чека?',
      message: 'Порядок, размеры и переключатели станут стандартными. Бумага и логотип сохранятся.',
      confirmLabel: 'Сбросить оформление'
    });
    if (!ok) return;
    update(plain);
    setSelected(null);
  };

  /** Настройки одной части: то, что меняет только её */
  const options: Partial<Record<ReceiptBlockId, ReactNode>> = {
    logo: (
      <>
        {logo && (
          <LayoutOption label="Какой логотип">
            <Select<ReceiptTemplate['logoMode']>
              ariaLabel="Какой логотип печатать"
              value={template.logoMode}
              onChange={(logoMode) => set({ logoMode })}
              className="w-full"
              options={[
                { value: 'custom', label: 'Свой' },
                { value: 'tarmaq', label: 'Tarmaq' }
              ]}
            />
          </LayoutOption>
        )}
        <LayoutOption label="Размер">
          <NumberStepper
            label="Размер логотипа"
            value={template.logoHeightPx}
            min={18}
            max={120}
            step={4}
            onCommit={(n) => set({ logoHeightPx: n })}
          />
        </LayoutOption>
        <LayoutTools>
          <button type="button" disabled={logoBusy} onClick={() => logoInput.current?.click()} className="t-btn-secondary t-btn-sm">
            {logoBusy ? 'Загружаем…' : logo ? 'Заменить логотип' : 'Загрузить свой логотип'}
          </button>
          {logo && (
            <button type="button" disabled={logoBusy} onClick={() => void removeLogo()} className="t-btn-secondary t-btn-sm !text-danger">
              Удалить
            </button>
          )}
        </LayoutTools>
      </>
    ),
    company: (
      <LayoutSwitch label="Значки адреса и телефона" value={template.showContactIcons} onChange={(v) => set({ showContactIcons: v })} />
    ),
    title: (
      <LayoutOption label="Заголовок" htmlFor="rd-title">
        <input
          id="rd-title"
          value={template.docTitle}
          maxLength={60}
          onChange={(e) => set({ docTitle: e.target.value })}
          placeholder={tape ? 'Товарный чек' : 'Расходная накладная'}
          className="t-input w-full"
        />
      </LayoutOption>
    ),
    pay: <LayoutSwitch label="Значок способа оплаты" value={template.showPayIcon} onChange={(v) => set({ showPayIcon: v })} />,
    items: (
      <>
        <LayoutSwitch label="Артикул" value={template.showSkuCol} onChange={(v) => set({ showSkuCol: v })} />
        <LayoutSwitch label="Полка" value={template.showShelfBadge} onChange={(v) => set({ showShelfBadge: v })} />
        <LayoutSwitch label="Сколько это коробок" value={template.showBoxesHint} onChange={(v) => set({ showBoxesHint: v })} />
      </>
    ),
    totals: (
      <LayoutSwitch label="Общий долг клиента" value={template.showClientTotalDebt} onChange={(v) => set({ showClientTotalDebt: v })} />
    ),
    qr: (
      <LayoutOption label="Размер">
        <NumberStepper
          label="Размер QR-кода"
          value={template.qrSizePx}
          min={56}
          max={180}
          step={8}
          onCommit={(n) => set({ qrSizePx: n })}
        />
      </LayoutOption>
    )
  };

  return (
    <>
      <div className="lg:grid lg:grid-cols-[380px_minmax(0,1fr)] lg:gap-5">
        {/* ---------- Живой просмотр: на телефоне прилипает сверху ---------- */}
        <div className={`lg:order-2 sticky max-lg:z-10 max-lg:pb-3 max-lg:pt-2 max-lg:bg-fill lg:top-0 self-start space-y-2 ${
            isScreen ? 'max-lg:top-0 max-lg:-mx-3 max-lg:px-3 max-lg:sm:-mx-6 max-lg:sm:px-6' : 'max-lg:-top-2 max-lg:-mx-4 max-lg:px-4'
          }`}>
          <div ref={preview} className="rounded-[14px] bg-fill-2 p-3 lg:p-5 overflow-y-auto max-h-[28vh] lg:max-h-[calc(92vh-190px)]">
            <div ref={setBox}>
              <SheetOnScreen sheetPx={sheetPx} zoom={fit}>
                <ReceiptDocumentSheet
                  order={order}
                  items={items}
                  client={client}
                  settings={shownSettings}
                  template={template}
                  selectedId={selected}
                  onSelect={setSelected}
                />
              </SheetOnScreen>
            </div>
          </div>
          {/* На экране настроек подвала нет: сохранилось ли, видно здесь, пока листают настройки */}
          {isScreen && saveState !== 'idle' && (
            <HStack className="min-h-5 px-1">
              <LayoutSaveStatus state={saveState} onRetry={() => void flush()} />
            </HStack>
          )}
          <div className="px-1 text-center text-[13px] text-muted">Нажмите на часть чека, чтобы настроить её</div>
        </div>

        {/* ---------- Настройки ---------- */}
        <div className="form-stack min-w-0 lg:order-1 max-lg:pt-1">
          <FormGroup title="Бумага">
            <FormRow label="Размер">
              <Select<PaperPreset>
                ariaLabel="Размер бумаги"
                value={template.paper}
                onChange={choosePaper}
                className="w-full"
                options={PAPER_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
              />
            </FormRow>
            {template.paper === 'custom' && (
              <FormRow label="Ширина, мм" htmlFor="rd-w">
                <MmInput id="rd-w" value={template.widthMm} min={42} max={297} onCommit={(n) => set({ widthMm: n })} />
              </FormRow>
            )}
            <FormRow label="Поля, мм" htmlFor="rd-m">
              <MmInput id="rd-m" value={template.marginMm} min={0} max={25} onCommit={(n) => set({ marginMm: n })} />
            </FormRow>
            <FormRow label="Размер текста">
              <NumberStepper
                label="Размер текста"
                value={template.fontSizePx}
                min={9}
                max={18}
                onCommit={(n) => set({ fontSizePx: n })}
              />
            </FormRow>
          </FormGroup>

          <FormGroup title="Что печатать и в каком порядке">
            {!tape && (
              <FormRow label="Логотип и QR в одной строке">
                <Switch
                  label="Логотип и QR в одной строке"
                  isLabelHidden
                  value={template.compactHeaderRow}
                  onChange={(v) => set({ compactHeaderRow: v })}
                />
              </FormRow>
            )}
            {template.blocks.map((block, idx) => {
              const inHeader = compact && HEADER_PARTS.includes(block.id);
              const canAlign = !NO_ALIGN.includes(block.id) && !(compact && block.id === 'qr');
              return (
                <LayoutRow
                  key={block.id}
                  title={BLOCK_LABELS[block.id]}
                  hint={block.id === 'note' && block.visible && !settings.invoice_note ? 'Пока пусто: текст вводят в реквизитах' : undefined}
                  visible={block.visible}
                  open={selected === block.id}
                  dragging={dragIdx === idx}
                  rowRef={(node) => {
                    rows.current[block.id] = node;
                  }}
                  onToggle={() => setSelected(selected === block.id ? null : block.id)}
                  onVisible={(visible) => {
                    setBlock(block.id, { visible });
                    setSelected(visible ? block.id : null);
                  }}
                  onDragStart={() => setDragIdx(idx)}
                  onDrop={() => {
                    if (dragIdx !== null) move(dragIdx, idx);
                    setDragIdx(null);
                  }}
                  onDragEnd={() => setDragIdx(null)}
                  className="max-lg:scroll-mt-[37vh] lg:scroll-mt-4"
                >
                  {options[block.id]}
                  {(canAlign || !inHeader) && (
                    <LayoutTools>
                      {canAlign && <AlignGroup<BlockAlign> value={block.align} onChange={(align) => setBlock(block.id, { align })} />}
                      {!inHeader && (
                        <OrderButtons
                          title={BLOCK_LABELS[block.id]}
                          index={idx}
                          count={template.blocks.length}
                          onMove={(to) => move(idx, to)}
                        />
                      )}
                    </LayoutTools>
                  )}
                </LayoutRow>
              );
            })}
          </FormGroup>

          {changed && (
            <FormGroup>
              <button type="button" onClick={() => void reset()} className="form-more font-medium text-accent">
                Вернуть обычный вид
              </button>
            </FormGroup>
          )}
        </div>
      </div>
      <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => void uploadLogo(e)} className="hidden" />
    </>
  );
}

/** «Вид чека и логотип» в настройках: полноэкранный раздел, как «Реквизиты» */
export function ReceiptScreen({ layout, ...props }: DesignerProps & { layout: ReceiptLayout }) {
  const { template, flush, shownSettings } = layout;
  // Ушли назад сразу после правки — сохраняем, не дожидаясь паузы
  useEffect(
    () => () => {
      void flush();
    },
    [flush]
  );
  return (
    <VStack gap={4}>
      <DesignerBody layout={layout} {...props} isScreen />
      <HStack hAlign="end">
        <button type="button" onClick={() => printReceipt(props.order, template)} className="t-btn-secondary !bg-surface w-full sm:w-auto">
          Пробная печать
        </button>
      </HStack>
      <ReceiptPrintRoot order={props.order} items={props.items} client={props.client} settings={shownSettings} template={template} />
    </VStack>
  );
}

/**
 * Вид чека и накладной поверх окна печати: нажали на часть чека — настроили её.
 * Сохраняется само и печатается одинаково с любого устройства.
 */
export function ReceiptDesigner({ open, onClose, ...props }: DesignerProps & { open: boolean; onClose: () => void }) {
  const layout = useReceiptLayout(props.settings);
  const close = () => {
    void layout.flush();
    onClose();
  };
  return (
    <TarmaqModal
      open={open}
      onClose={close}
      title="Вид чека и логотип"
      grouped
      maxWidthClass="max-w-5xl"
      footer={
        <>
          <LayoutSaveStatus state={layout.saveState} onRetry={() => void layout.flush()} />
          <button type="button" onClick={close} className="t-btn-primary">
            Готово
          </button>
        </>
      }
    >
      <DesignerBody layout={layout} {...props} />
    </TarmaqModal>
  );
}

function LayoutSwitch({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <LayoutOption label={label}>
      <Switch label={label} isLabelHidden value={value} onChange={onChange} />
    </LayoutOption>
  );
}
