import { useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import type { AndroidAppInfo, NetworkUrl, Order, Product, Settings } from '../types';
import { ReportsPanel } from '../components/ReportsPanel';
import { SettingsPanel } from '../components/SettingsPanel';
import { useIsPhone } from '../components/ui';
import { useAccess } from '../lib/auth';

interface OwnerViewProps {
  products: Product[];
  orders: Order[];
  settings: Settings;
  networkUrls: NetworkUrl[];
  /** Приложение для Android и ТСД на этом компьютере; null — ещё не собрано */
  androidApp: AndroidAppInfo | null;
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

/** «Отчёты и настройки»: что видно, решают доступы сотрудника */
export function OwnerView({ products, orders, settings, networkUrls, androidApp, onRefreshAll, onNotify }: OwnerViewProps) {
  const acc = useAccess();
  const canReports = acc.can('reports');
  const canSettings = acc.can('settings');
  const canStaff = acc.can('staff');
  const isPhone = useIsPhone();
  const [tab, setTab] = useState<'reports' | 'settings'>(() => (canReports ? 'reports' : 'settings'));

  const tabs = canReports && (canSettings || canStaff) && (
    <div data-tour="owner-tabs" className="max-w-full max-sm:w-full">
      <SegmentedControl label="Отчёты или настройки" size="md" layout={isPhone ? 'fill' : 'hug'} value={tab} onChange={(v) => setTab(v as 'reports' | 'settings')}>
        <SegmentedControlItem value="reports" label="Отчёты" />
        <SegmentedControlItem value="settings" label="Настройки" />
      </SegmentedControl>
    </div>
  );

  if (tab === 'reports' && canReports) {
    return <ReportsPanel tabs={tabs} products={products} orders={orders} settings={settings} onNotify={onNotify} />;
  }
  return (
    <div className="space-y-4">
      {tabs && <div className="t-toolbar">{tabs}</div>}
      <SettingsPanel
        canSettings={canSettings}
        canStaff={canStaff}
        products={products}
        settings={settings}
        networkUrls={networkUrls}
        androidApp={androidApp}
        onRefreshAll={onRefreshAll}
        onNotify={onNotify}
      />
    </div>
  );
}
