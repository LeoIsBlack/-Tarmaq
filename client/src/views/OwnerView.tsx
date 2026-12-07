import { useEffect, useState } from 'react';
import { AlertTriangle, BarChart3, Building2, Wifi } from 'lucide-react';
import type { NetworkUrl, Product, ReportSummary, Settings } from '../types';
import { apiFetch, formatTenge } from '../lib/api';
import { QrCodeImg } from '../components/QrCodeImg';
import { KpiCard } from '../components/ui';

interface OwnerViewProps {
  products: Product[];
  settings: Settings;
  networkUrls: NetworkUrl[];
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export function OwnerView({
  products,
  settings,
  networkUrls,
  onRefreshAll,
  onNotify
}: OwnerViewProps) {
  const [tab, setTab] = useState<'reports' | 'settings'>('reports');
  const [period, setPeriod] = useState<'day' | 'week' | 'month' | 'all'>('month');
  const [report, setReport] = useState<ReportSummary | null>(null);

  const [settingsForm, setSettingsForm] = useState<Settings>(settings);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setSettingsForm(settings);
  }, [settings]);

  useEffect(() => {
    if (tab !== 'reports') return;
    apiFetch<ReportSummary>(`/api/reports/summary?period=${period}`)
      .then(setReport)
      .catch(() => {});
  }, [tab, period, products]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settingsForm)
      });
      await onRefreshAll();
      onNotify('success', 'Реквизиты компании сохранены');
    } catch (err) {
      onNotify('error', 'Ошибка сохранения', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingSettings(false);
    }
  };

  const primaryLanUrl = networkUrls[0]?.url || window.location.origin;

  return (
    <div className="space-y-3">
      {/* Unified Top Toolbar */}
      <div className="t-toolbar">
        <div className="t-tabs">
          <button
            type="button"
            onClick={() => setTab('reports')}
            className={`t-tab ${tab === 'reports' ? 't-tab-active' : ''}`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Финансовые отчёты
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            className={`t-tab ${tab === 'settings' ? 't-tab-active' : ''}`}
          >
            <Building2 className="h-3.5 w-3.5" />
            Реквизиты и Wi-Fi
          </button>
        </div>

        {tab === 'reports' && (
          <div className="t-tabs">
            {[
              { key: 'day', label: 'Сегодня' },
              { key: 'week', label: '7 дней' },
              { key: 'month', label: '30 дней' },
              { key: 'all', label: 'Всё время' }
            ].map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setPeriod(p.key as typeof period)}
                className={`t-tab ${period === p.key ? 't-tab-active' : ''}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {tab === 'reports' && report && (
        <div className="space-y-3">
          {/* Unified KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label="Общий оборот"
              value={formatTenge(report.totalRevenue)}
              hint={`Проведено накладных: ${report.ordersCount}`}
              tone="accent"
            />
            <KpiCard
              label="Оплачено в кассу"
              value={formatTenge(report.totalPaid)}
              hint="Наличные / Kaspi / карта"
              tone="success"
            />
            <KpiCard
              label="Отгружено в долг"
              value={formatTenge(report.totalOrderDebt)}
              hint="За выбранный период"
              tone="warning"
            />
            <KpiCard
              label="Весь долг клиентов"
              value={formatTenge(report.totalReceivables)}
              hint="Общая дебиторская задолженность"
              tone="danger"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="t-panel overflow-hidden">
              <div className="h-10 px-3 border-b border-[#E5E5EA] bg-[#F5F5F7] flex items-center justify-between">
                <span className="text-xs font-bold text-[#1D1D1F]">
                  Воронка и способы оплаты
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="t-badge badge-warning tabular-nums">
                    Касса: {report.statusCounts.new}
                  </span>
                  <span className="t-badge badge-info tabular-nums">
                    Склад: {report.statusCounts.ready}
                  </span>
                  <span className="t-badge badge-success tabular-nums">
                    Выдано: {report.statusCounts.issued}
                  </span>
                </div>
              </div>

              <table className="t-table">
                <thead>
                  <tr>
                    <th className="text-left">Канал / статус оплаты</th>
                    <th className="text-right">Сумма</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { label: 'Kaspi / Перевод', val: report.paymentBreakdown.kaspi },
                    { label: 'Наличные', val: report.paymentBreakdown.cash },
                    { label: 'Банковская карта', val: report.paymentBreakdown.card },
                    { label: 'В долг', val: report.paymentBreakdown.debt },
                    { label: 'Частичная оплата', val: report.paymentBreakdown.mixed },
                    { label: 'Ожидает оплаты в кассе', val: report.paymentBreakdown.unpaid }
                  ].map((row) => (
                    <tr key={row.label}>
                      <td className="font-medium text-[#1D1D1F]">{row.label}</td>
                      <td className="text-right font-bold tabular-nums text-[#1D1D1F]">
                        {formatTenge(row.val)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="t-panel overflow-hidden">
              <div className="h-10 px-3 border-b border-[#E5E5EA] bg-[#F5F5F7] flex items-center justify-between">
                <span className="text-xs font-bold text-[#1D1D1F]">
                  Топ товаров по выручке
                </span>
              </div>
              {report.topProducts.length === 0 ? (
                <div className="text-xs text-[#6E6E73] py-10 text-center">Пока нет продаж</div>
              ) : (
                <table className="t-table">
                  <thead>
                    <tr>
                      <th className="text-left">Товар</th>
                      <th className="text-right">Кол-во</th>
                      <th className="text-right">Выручка</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.topProducts.map((tp, i) => (
                      <tr key={tp.product_name}>
                        <td className="font-semibold text-[#1D1D1F] truncate max-w-[230px]">
                          {i + 1}. {tp.product_name}
                        </td>
                        <td className="text-right tabular-nums text-xs text-[#6E6E73]">
                          {tp.total_qty} шт
                        </td>
                        <td className="text-right tabular-nums font-bold text-[#1D1D1F]">
                          {formatTenge(tp.total_sales)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {report.lowStockProducts.length > 0 && (
            <div className="rounded-lg border p-3.5 badge-danger space-y-2">
              <div className="flex items-center gap-2 font-bold text-xs">
                <AlertTriangle className="h-4 w-4" />
                Товары с критическим остатком (≤ 10)
              </div>
              <div className="flex flex-wrap gap-2">
                {report.lowStockProducts.map((p) => (
                  <span
                    key={p.id}
                    className="rounded border border-[#F9C9CF] bg-white px-2.5 py-1 text-xs font-semibold text-[#1D1D1F] tabular-nums"
                  >
                    {p.name}: <strong className="text-[#D70015]">{p.stock} {p.unit}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <form
            onSubmit={saveSettings}
            className="lg:col-span-7 t-panel overflow-hidden"
          >
            <div className="h-10 px-4 border-b border-[#E5E5EA] bg-[#F5F5F7] flex items-center">
              <span className="text-xs font-bold text-[#1D1D1F]">
                Реквизиты оптовой базы (для накладной A4)
              </span>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="t-label">Название компании</label>
                  <input
                    value={settingsForm.company_name}
                    onChange={(e) =>
                      setSettingsForm((s) => ({ ...s, company_name: e.target.value }))
                    }
                    className="t-input w-full"
                  />
                </div>
                <div>
                  <label className="t-label">БИН / ИИН</label>
                  <input
                    value={settingsForm.bin}
                    onChange={(e) => setSettingsForm((s) => ({ ...s, bin: e.target.value }))}
                    className="t-input w-full font-mono"
                  />
                </div>
                <div>
                  <label className="t-label">Город</label>
                  <input
                    value={settingsForm.city}
                    onChange={(e) => setSettingsForm((s) => ({ ...s, city: e.target.value }))}
                    className="t-input w-full"
                  />
                </div>
                <div>
                  <label className="t-label">Телефон</label>
                  <input
                    value={settingsForm.phone}
                    onChange={(e) => setSettingsForm((s) => ({ ...s, phone: e.target.value }))}
                    className="t-input w-full"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="t-label">Адрес склада / базы</label>
                  <input
                    value={settingsForm.address}
                    onChange={(e) => setSettingsForm((s) => ({ ...s, address: e.target.value }))}
                    className="t-input w-full"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="t-label">Примечание внизу накладной</label>
                  <textarea
                    rows={2}
                    value={settingsForm.invoice_note}
                    onChange={(e) =>
                      setSettingsForm((s) => ({ ...s, invoice_note: e.target.value }))
                    }
                    className="w-full rounded-md border border-[#E5E5EA] bg-white px-3 py-2 text-[13px] text-[#1D1D1F] focus:border-[#2F6BEA] focus:outline-none"
                  />
                </div>
              </div>
              <div className="pt-1">
                <button type="submit" disabled={savingSettings} className="t-btn-primary">
                  {savingSettings ? 'Сохранение...' : 'Сохранить реквизиты'}
                </button>
              </div>
            </div>
          </form>

          <div className="lg:col-span-5 t-panel overflow-hidden">
            <div className="h-10 px-4 border-b border-[#E5E5EA] bg-[#F5F5F7] flex items-center gap-2">
              <Wifi className="h-3.5 w-3.5 text-[#2F6BEA]" />
              <span className="text-xs font-bold text-[#1D1D1F]">
                Открыть Tarmaq на телефоне / ТСД по Wi-Fi
              </span>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-[#6E6E73]">
                Подключите телефон продавца и кладовщика к тому же Wi-Fi и отсканируйте QR-код:
              </p>
              <div className="flex justify-center py-1">
                <div className="rounded-md border border-[#E5E5EA] p-2.5 bg-white">
                  <QrCodeImg value={primaryLanUrl} size={160} />
                </div>
              </div>
              <div className="space-y-1.5">
                {networkUrls.length > 0 ? (
                  networkUrls.map((u) => (
                    <div
                      key={u.url}
                      className="rounded border border-[#E5E5EA] bg-[#F5F5F7] px-3 py-2 text-xs flex items-center justify-between"
                    >
                      <span className="font-mono font-bold text-[#2F6BEA]">{u.url}</span>
                      <span className="text-[#6E6E73]">{u.interface}</span>
                    </div>
                  ))
                ) : (
                  <div className="rounded border border-[#E5E5EA] bg-[#F5F5F7] px-3 py-2 text-xs font-mono text-[#1D1D1F]">
                    {window.location.origin}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
