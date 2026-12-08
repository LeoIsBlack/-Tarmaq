import { useEffect, useState } from 'react';
import type { NetworkUrl, Order, Product, ReportSummary, Settings } from '../types';
import { apiFetch, formatTenge, publicOrigin } from '../lib/api';
import { QrCodeImg } from '../components/QrCodeImg';
import { KpiCard } from '../components/ui';

interface OwnerViewProps {
  products: Product[];
  orders: Order[];
  settings: Settings;
  networkUrls: NetworkUrl[];
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const PERIODS = [
  { key: 'day', label: 'Сегодня' },
  { key: 'week', label: '7 дней' },
  { key: 'month', label: '30 дней' },
  { key: 'all', label: 'Всё время' }
] as const;

type Period = (typeof PERIODS)[number]['key'];

export function OwnerView({ products, orders, settings, networkUrls, onRefreshAll, onNotify }: OwnerViewProps) {
  const [tab, setTab] = useState<'reports' | 'settings'>('reports');
  const [period, setPeriod] = useState<Period>('month');
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [reportError, setReportError] = useState(false);

  const [settingsForm, setSettingsForm] = useState<Settings>(settings);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setSettingsForm(settings);
  }, [settings]);

  // Отчёт пересчитывается при каждой продаже, оплате и выдаче
  useEffect(() => {
    if (tab !== 'reports') return;
    let cancelled = false;
    apiFetch<ReportSummary>(`/api/reports/summary?period=${period}`)
      .then((r) => {
        if (cancelled) return;
        setReport(r);
        setReportError(false);
      })
      .catch(() => {
        if (!cancelled) setReportError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, period, products, orders]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settingsForm)
      });
      await onRefreshAll();
      onNotify('success', 'Реквизиты сохранены');
    } catch (err) {
      onNotify('error', 'Не удалось сохранить', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingSettings(false);
    }
  };

  const phoneUrl = publicOrigin();

  const setField = (key: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setSettingsForm((s) => ({ ...s, [key]: e.target.value }));

  return (
    <div className="space-y-3">
      <div className="t-toolbar">
        <div className="t-tabs" data-tour="owner-tabs">
          <button
            type="button"
            onClick={() => setTab('reports')}
            className={`t-tab ${tab === 'reports' ? 't-tab-active' : ''}`}
          >
            Отчёты
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            className={`t-tab ${tab === 'settings' ? 't-tab-active' : ''}`}
          >
            Реквизиты и подключение
          </button>
        </div>

        {tab === 'reports' && (
          <div className="t-tabs" data-tour="owner-period">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setPeriod(p.key)}
                className={`t-tab ${period === p.key ? 't-tab-active' : ''}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {tab === 'reports' && !report && (
        <div className="t-panel py-16 text-center text-[15px] text-muted">
          {reportError ? 'Отчёт недоступен: нет связи с сервером' : 'Считаем…'}
        </div>
      )}

      {tab === 'reports' && report && (
        <div className="space-y-3">
          <div className="kpi-strip grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Оборот" value={formatTenge(report.totalRevenue)} hint={`Накладных: ${report.ordersCount}`} />
            <KpiCard label="Получено деньгами" value={formatTenge(report.totalPaid)} hint="Наличные, Kaspi, карта" />
            <KpiCard label="Отпущено в долг" value={formatTenge(report.totalOrderDebt)} hint="За выбранный период" />
            <KpiCard
              label="Должны клиенты"
              value={formatTenge(report.totalReceivables)}
              hint="Сейчас, по всем клиентам"
              tone={report.totalReceivables > 0 ? 'danger' : 'default'}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
            <section className="t-panel overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3">
                <h2 className="section-title">Как платили</h2>
              </div>
              <table className="t-table">
                <tbody>
                  {[
                    { label: 'Наличные', val: report.paymentBreakdown.cash },
                    { label: 'Kaspi', val: report.paymentBreakdown.kaspi },
                    { label: 'Карта', val: report.paymentBreakdown.card },
                    { label: 'Частичная оплата', val: report.paymentBreakdown.mixed },
                    { label: 'В долг', val: report.paymentBreakdown.debt },
                    { label: 'Не оплачено', val: report.paymentBreakdown.unpaid }
                  ].map((row) => (
                    <tr key={row.label}>
                      <td className="text-ink whitespace-nowrap">{row.label}</td>
                      <td
                        className={`text-right tabular-nums whitespace-nowrap ${
                          row.val > 0 ? 'font-semibold text-ink' : 'text-muted'
                        }`}
                      >
                        <span className="inline-block max-w-[200px] truncate align-bottom" title={formatTenge(row.val)}>
                          {formatTenge(row.val)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="t-panel overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3">
                <h2 className="section-title">Что продаётся лучше всего</h2>
                <div className="text-[13px] text-muted">По выручке за период</div>
              </div>
              {report.topProducts.length === 0 ? (
                <div className="px-5 pb-8 pt-4 text-center text-[14px] text-muted">За этот период продаж нет</div>
              ) : (
                <table className="t-table">
                  <tbody>
                    {report.topProducts.map((tp, i) => (
                      <tr key={tp.product_name}>
                        <td className="w-full max-w-0 min-w-[140px]">
                          <div className="truncate text-ink" title={tp.product_name}>
                            <span className="text-muted tabular-nums mr-2">{i + 1}</span>
                            {tp.product_name}
                          </div>
                        </td>
                        <td className="text-right tabular-nums text-[13px] text-muted whitespace-nowrap">
                          {Number(tp.total_qty).toLocaleString('ru-RU')} шт
                        </td>
                        <td className="text-right tabular-nums font-semibold text-ink whitespace-nowrap">
                          <span className="inline-block max-w-[160px] truncate align-bottom" title={formatTenge(tp.total_sales)}>
                            {formatTenge(tp.total_sales)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>

          {report.lowStockProducts.length > 0 && (
            <section className="t-panel overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3">
                <h2 className="section-title">Заканчиваются</h2>
                <div className="text-[13px] text-muted">Осталось 10 шт и меньше</div>
              </div>
              <table className="t-table">
                <tbody>
                  {report.lowStockProducts.map((p) => (
                    <tr key={p.id}>
                      <td className="w-full max-w-0">
                        <div className="truncate text-ink">{p.name}</div>
                      </td>
                      <td className="text-[13px] text-muted whitespace-nowrap">{p.shelf && `Полка ${p.shelf}`}</td>
                      <td
                        className={`text-right tabular-nums font-semibold whitespace-nowrap ${
                          p.stock <= 0 ? 'text-danger' : 'text-warning'
                        }`}
                      >
                        {p.stock <= 0 ? 'Нет' : `${p.stock} ${p.unit}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}

      {tab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <form onSubmit={saveSettings} className="lg:col-span-7 t-panel p-4 sm:p-5 space-y-4">
            <div>
              <h2 className="section-title">Реквизиты</h2>
              <div className="text-[13px] text-muted">Печатаются в шапке каждой накладной</div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="set-company" className="t-label">Название компании</label>
                <input id="set-company" value={settingsForm.company_name} onChange={setField('company_name')} className="t-input w-full" />
              </div>
              <div>
                <label htmlFor="set-bin" className="t-label">БИН / ИИН</label>
                <input
                  id="set-bin"
                  inputMode="numeric"
                  value={settingsForm.bin}
                  onChange={setField('bin')}
                  className="t-input w-full tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="set-city" className="t-label">Город</label>
                <input id="set-city" value={settingsForm.city} onChange={setField('city')} className="t-input w-full" />
              </div>
              <div>
                <label htmlFor="set-phone" className="t-label">Телефон</label>
                <input id="set-phone" type="tel" value={settingsForm.phone} onChange={setField('phone')} className="t-input w-full" />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="set-address" className="t-label">Адрес склада</label>
                <input id="set-address" value={settingsForm.address} onChange={setField('address')} className="t-input w-full" />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="set-note" className="t-label">Примечание внизу накладной</label>
                <textarea
                  id="set-note"
                  rows={2}
                  value={settingsForm.invoice_note}
                  onChange={setField('invoice_note')}
                  className="t-input w-full !h-auto py-2.5 leading-snug resize-none"
                />
              </div>
            </div>
            <button type="submit" disabled={savingSettings} className="t-btn-primary">
              {savingSettings ? 'Сохраняем…' : 'Сохранить'}
            </button>
          </form>

          <section className="lg:col-span-5 t-panel p-4 sm:p-5 space-y-3">
            <div>
              <h2 className="section-title">Телефоны и ТСД</h2>
              <div className="text-[13px] text-muted">
                Подключите устройство к тому же Wi-Fi, что и этот компьютер, и наведите камеру на код
              </div>
            </div>
            <div className="flex justify-center py-1">
              <div className="rounded-[14px] border border-line p-3 bg-white">
                <QrCodeImg value={phoneUrl} size={168} alt="Адрес Tarmaq в локальной сети" />
              </div>
            </div>
            <div className="rounded-[12px] bg-fill px-3.5 py-2.5 text-center">
              <div className="text-[16px] font-semibold text-ink tabular-nums break-all">{phoneUrl}</div>
              <div className="text-[12px] text-muted">или введите этот адрес в браузере</div>
            </div>
            {networkUrls.length > 1 && (
              <div className="text-[13px] text-muted">
                Другие адреса этого компьютера:{' '}
                {networkUrls
                  .filter((u) => u.url !== phoneUrl)
                  .map((u) => `${u.url} (${u.interface})`)
                  .join(', ')}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
