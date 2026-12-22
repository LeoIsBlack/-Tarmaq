import { useEffect, useMemo, useState } from 'react';
import type { AndroidAppInfo, NetworkUrl, Order, OrderItem, Product, Settings } from '../types';
import { apiFetch, formatDay, plural, publicOrigin } from '../lib/api';
import { formatPhone } from '../lib/auth';
import { cleanPhoneInput } from '../lib/limits';
import { isNativeApp, nativeAppInfo, openAppSettings } from '../lib/native';
import { QrCodeImg } from './QrCodeImg';
import { ReceiptDesigner } from './ReceiptDesigner';
import { StaffAccessPanel } from './StaffAccessPanel';
import { FormGroup, FormRow, LinkRow } from './ui';

type Notify = (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;

const FIELDS = ['company_name', 'bin', 'city', 'phone', 'address', 'invoice_note'] as const;
type Field = (typeof FIELDS)[number];

/** Настройки: реквизиты и чек, сотрудники, подключение телефонов. На широком экране в две колонки */
export function SettingsPanel({
  canSettings,
  canStaff,
  products,
  settings,
  networkUrls,
  androidApp,
  onRefreshAll,
  onNotify
}: {
  canSettings: boolean;
  canStaff: boolean;
  products: Product[];
  settings: Settings;
  networkUrls: NetworkUrl[];
  androidApp: AndroidAppInfo | null;
  onRefreshAll: () => Promise<void>;
  onNotify: Notify;
}) {
  const [designerOpen, setDesignerOpen] = useState(false);
  const sample = useSampleOrder(products);

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12 lg:gap-4">
      <div className="form-stack min-w-0 lg:col-span-7">
        {canSettings && <CompanyForm settings={settings} onRefreshAll={onRefreshAll} onNotify={onNotify} />}
        {canSettings && (
          <FormGroup title="Чек и накладная">
            <LinkRow label="Вид чека и логотип" hint="Бумага 58 и 80 мм, A5 и A4: что печатать и в каком порядке" onClick={() => setDesignerOpen(true)} />
          </FormGroup>
        )}
        {canStaff && <StaffAccessPanel onNotify={onNotify} />}
      </div>

      <div className="form-stack min-w-0 lg:col-span-5">
        <ConnectDevices networkUrls={networkUrls} />
        <AndroidAppGroup app={androidApp} origin={publicOrigin()} />
        <BarcodeBase />
      </div>

      {canSettings && (
        <ReceiptDesigner
          open={designerOpen}
          order={sample.order}
          items={sample.items}
          client={null}
          settings={settings}
          testPrint
          onClose={() => setDesignerOpen(false)}
          onNotify={(title, detail) => onNotify('error', title, detail)}
        />
      )}
    </div>
  );
}

/* ───── Реквизиты ───── */

function CompanyForm({ settings, onRefreshAll, onNotify }: { settings: Settings; onRefreshAll: () => Promise<void>; onNotify: Notify }) {
  // Храним только то, что человек изменил: обновление с другого устройства не сотрёт набранное
  const [draft, setDraft] = useState<Partial<Record<Field, string>>>({});
  const [saving, setSaving] = useState(false);
  const value = (f: Field) => draft[f] ?? (f === 'phone' ? formatPhone(settings.phone) : settings[f]) ?? '';
  const set = (f: Field) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const next = e.target.value;
    setDraft((d) => ({ ...d, [f]: next }));
  };
  const changed = FIELDS.filter((f) => draft[f] !== undefined && draft[f] !== (settings[f] ?? ''));
  const bin = value('bin');
  const nameMissing = !value('company_name').trim();

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || nameMissing || changed.length === 0) return;
    setSaving(true);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(Object.fromEntries(changed.map((f) => [f, draft[f]!.trim()])))
      });
      await onRefreshAll();
      setDraft({});
      onNotify('success', 'Реквизиты сохранены');
    } catch (err) {
      onNotify('error', 'Реквизиты не сохранены', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} noValidate>
      <FormGroup title="Реквизиты" note="Печатаются на чеках и накладных.">
        <FormRow label="Название" htmlFor="set-name" note={nameMissing ? 'Без названия накладную не напечатать' : undefined} noteTone="danger">
          <input
            id="set-name"
            value={value('company_name')}
            onChange={set('company_name')}
            maxLength={120}
            placeholder="ТОО «Оптовая база»"
            className="t-input w-full"
          />
        </FormRow>
        <FormRow label="БИН или ИИН" htmlFor="set-bin" note={bin && bin.length !== 12 ? `Нужно 12 цифр, сейчас ${bin.length}` : undefined} noteTone="danger">
          <input
            id="set-bin"
            inputMode="numeric"
            value={bin}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, 12);
              setDraft((d) => ({ ...d, bin: digits }));
            }}
            placeholder="12 цифр"
            className="t-input w-full tabular-nums"
          />
        </FormRow>
        <FormRow label="Телефон" htmlFor="set-phone">
          <input
            id="set-phone"
            type="tel"
            value={value('phone')}
            onChange={(e) => {
              const phone = cleanPhoneInput(e.target.value);
              setDraft((d) => ({ ...d, phone }));
            }}
            onBlur={() => draft.phone && setDraft((d) => ({ ...d, phone: formatPhone(d.phone) }))}
            placeholder="+7 707 123 45 67"
            className="t-input w-full tabular-nums"
          />
        </FormRow>
        <FormRow label="Город" htmlFor="set-city">
          <input id="set-city" value={value('city')} onChange={set('city')} maxLength={80} placeholder="Алматы" className="t-input w-full" />
        </FormRow>
        <FormRow label="Адрес" htmlFor="set-address" stacked>
          <input
            id="set-address"
            value={value('address')}
            onChange={set('address')}
            maxLength={200}
            placeholder="Где забирать товар"
            className="t-input w-full"
          />
        </FormRow>
        <FormRow label="Текст внизу чека" htmlFor="set-note" stacked>
          <textarea
            id="set-note"
            rows={2}
            value={value('invoice_note')}
            onChange={set('invoice_note')}
            maxLength={400}
            placeholder="Например: возврат в течение 14 дней"
            className="t-input w-full resize-none leading-snug"
          />
        </FormRow>
      </FormGroup>
      {changed.length > 0 && (
        <div className="mt-3 flex gap-2 sm:justify-end">
          <button type="button" onClick={() => setDraft({})} className="t-btn-secondary !bg-surface">
            Не менять
          </button>
          <button type="submit" disabled={saving || nameMissing} className="t-btn-primary max-sm:flex-1">
            {saving ? 'Сохраняем…' : 'Сохранить'}
          </button>
        </div>
      )}
    </form>
  );
}

/* ───── Телефоны, ТСД и приложение ───── */

function ConnectDevices({ networkUrls }: { networkUrls: NetworkUrl[] }) {
  const url = publicOrigin();
  const others = networkUrls.filter((u) => u.url !== url);
  return (
    <div data-tour="settings-devices">
      <FormGroup
        title="Подключить телефон или ТСД"
        note={
          <>
            Устройство должно быть в том же Wi-Fi, что и этот компьютер. Нужен Chrome 111 или новее, сканер ТСД в режиме «Эмуляция клавиатуры».
            {others.length > 0 && ` Другие адреса этого компьютера: ${others.map((u) => `${u.url} (${u.interface})`).join(', ')}.`}
          </>
        }
      >
        <div className="flex flex-col items-center gap-3 px-4 py-5 text-center">
          <QrCodeImg value={url} size={176} alt="Адрес Tarmaq в этой сети" />
          <div>
            <div className="text-[15px] text-ink">Наведите камеру или введите адрес в браузере</div>
            <div className="break-all text-[17px] font-semibold tabular-nums text-ink">{url}</div>
          </div>
        </div>
      </FormGroup>
    </div>
  );
}

const formatMb = (bytes: number) => `${(bytes / 1048576).toFixed(1).replace('.', ',')} МБ`;

/**
 * Приложение Tarmaq для ТСД и телефонов: QR на файл с этого компьютера.
 * Внутри самого приложения — ещё и вход в его настройки (сервер, проверка сканера).
 */
function AndroidAppGroup({ app, origin }: { app: AndroidAppInfo | null; origin: string }) {
  const native = isNativeApp();
  const info = native ? nativeAppInfo() : null;
  const apkUrl = `${origin}/download/tarmaq.apk`;
  const newer = Boolean(app && info && app.versionCode > info.versionCode);

  return (
    <FormGroup
      title="Приложение для Android и ТСД"
      note={
        app
          ? 'Сканер ТСД работает в любом режиме, продавать можно и без сети.'
          : 'Приложения на этом компьютере ещё нет. Запустите build-android.bat, и здесь появится QR-код для установки.'
      }
    >
      {app && (
        <div className="flex items-center gap-4 px-4 py-4">
          <QrCodeImg value={apkUrl} size={104} alt="Скачать приложение Tarmaq" />
          <ol className="min-w-0 list-decimal space-y-1.5 pl-4 text-[14px] leading-[19px] text-ink">
            <li>Наведите камеру на код, скачается tarmaq.apk</li>
            <li>Откройте файл и разрешите установку</li>
            <li>Запустите Tarmaq, компьютер в этом Wi-Fi он найдёт сам</li>
          </ol>
        </div>
      )}
      {app && (
        <a href={apkUrl} download="tarmaq.apk" className="form-more">
          <span className="flex-1 text-accent">
            {native ? (newer ? `Обновить до ${app.versionName}` : 'Установить заново') : 'Скачать файл приложения'}
          </span>
          <span className="shrink-0 tabular-nums text-muted">
            {app.versionName}, {formatMb(app.size)}
          </span>
        </a>
      )}
      {info && (
        <LinkRow
          label="Настройки приложения"
          hint={`На этом устройстве Tarmaq ${info.versionName}${info.device ? `, ${info.device}` : ''}`}
          onClick={openAppSettings}
        />
      )}
      {!app && !info && <div className="px-4 py-4 text-[15px] text-muted">Не собрано</div>}
    </FormGroup>
  );
}

/* ───── База штрихкодов ───── */

interface BaseInfo {
  installed: boolean;
  rows: number;
  built_at: string;
}

/** Откуда берутся названия по штрихкоду и сколько их уже на этом компьютере */
function BarcodeBase() {
  const [info, setInfo] = useState<BaseInfo | null>(null);
  useEffect(() => {
    let alive = true;
    apiFetch<BaseInfo>('/api/barcode-base')
      .then((r) => alive && setInfo(r))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!info) return null;
  return (
    <FormGroup
      title="Названия по штрихкоду"
      note={
        info.installed
          ? 'Нового товара нет в вашем каталоге: название ищем в базе на этом компьютере, потом в Национальном каталоге Казахстана и Open Food Facts через интернет.'
          : 'База не установлена. Названия новых товаров ищем только через интернет: в Национальном каталоге Казахстана и Open Food Facts.'
      }
    >
      <div className="form-item">
        <span className="flex-1 text-ink">База на компьютере</span>
        <span className="text-right tabular-nums text-muted">
          {info.installed ? `${info.rows.toLocaleString('ru-RU')} ${plural(info.rows, 'код', 'кода', 'кодов')}` : 'нет'}
        </span>
      </div>
      {info.installed && info.built_at && (
        <div className="form-item">
          <span className="flex-1 text-ink">Собрана</span>
          <span className="tabular-nums text-muted">{formatDay(info.built_at)}</span>
        </div>
      )}
    </FormGroup>
  );
}

/* ───── Образец для конструктора чека ───── */

/**
 * Номер и QR вымышленные: из конструктора можно печатать и делиться ссылкой,
 * настоящая накладная с чужими суммами уйти клиенту не должна. Товар — первый из каталога.
 */
function useSampleOrder(products: Product[]): { order: Order; items: OrderItem[] } {
  const p = products[0];
  return useMemo(() => {
    const price = p?.wholesale_price || 1180;
    const qty = 20;
    const now = new Date().toISOString();
    return {
      order: {
        id: 0,
        order_number: 'TM-0000',
        qr_token: 'TARMAQ:TM-0000:DEMO',
        offline_id: null,
        client_id: null,
        client_name: 'ИП «Береке Маркет»',
        price_tier: 'wholesale',
        seller_name: 'Менеджер',
        status: 'ready',
        payment_status: 'paid',
        payment_method: 'kaspi',
        total_amount: price * qty,
        paid_amount: price * qty,
        debt_amount: 0,
        comment: '',
        created_at: now,
        processed_at: now,
        issued_at: null,
        issued_by: ''
      },
      items: [
        {
          id: 1,
          order_id: 0,
          product_id: p?.id ?? null,
          product_name: p?.name || 'Чай Пиала Gold 250 г',
          sku: p?.sku || 'BAK-001',
          barcode: p?.barcode || '4870200020018',
          shelf: p?.shelf || 'Б-01',
          unit: p?.unit || 'шт',
          pack_size: p?.pack_size || 20,
          qty,
          picked_qty: qty,
          unit_price: price,
          line_total: price * qty
        }
      ]
    };
  }, [p]);
}
