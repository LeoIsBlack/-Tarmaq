import { useEffect, useRef } from 'react';
import type { AndroidAppInfo, NetworkUrl, Order, Product, ReportPeriod, SectionStart, Settings } from '../types';
import { StoreSettings } from '../components/SettingsPanel';
import { StaffAccessPanel } from '../components/StaffAccessPanel';
import { FormGroup, LinkRow } from '../components/ui';
import { ACCESS_LABELS, formatPhone, useAccess, useAuthActions } from '../lib/auth';

interface CabinetViewProps {
  start?: SectionStart | null;
  products: Product[];
  orders: Order[];
  settings: Settings;
  networkUrls: NetworkUrl[];
  /** Приложение для Android и ТСД на этом компьютере; null — ещё не собрано */
  androidApp: AndroidAppInfo | null;
  /** Растёт, когда кто-то из сотрудников открыл или закрыл программу */
  staffKey: number;
  onChangePassword: () => void;
  onChatProfile?: () => void;
  onOpenReport?: (period: ReportPeriod) => void;
  onOpenOrder?: (order: Order) => void;
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

/** Кабинет владельца: свой профиль, все сотрудники и настройки магазина на одном экране */
export function CabinetView({
  start,
  products,
  orders,
  settings,
  networkUrls,
  androidApp,
  staffKey,
  onChangePassword,
  onChatProfile,
  onOpenReport,
  onOpenOrder,
  onRefreshAll,
  onNotify
}: CabinetViewProps) {
  const acc = useAccess();
  const auth = useAuthActions();
  const me = acc.staff;
  const canStaff = acc.can('staff');
  const teamRef = useRef<HTMLDivElement>(null);

  // Пришли за сотрудниками: на телефоне список сразу под шапкой, а не под профилем
  const toTeam = start?.view === 'staff';
  useEffect(() => {
    if (!toTeam) return;
    // Смена раздела сама прокручивает наверх — встаём на место после неё
    const t = window.setTimeout(() => teamRef.current?.scrollIntoView({ block: 'start' }), 60);
    return () => window.clearTimeout(t);
  }, [toTeam]);

  return (
    <div className="flex flex-col gap-5 lg:grid lg:grid-cols-12 lg:items-start lg:gap-4">
      {/* На телефоне порядок другой: профиль, сотрудники, магазин */}
      <div className="contents lg:col-span-5 lg:flex lg:flex-col lg:gap-5 xl:col-span-4">
        {me && (
          <div className="order-1">
            <FormGroup>
              <div className="flex items-center gap-3.5 px-4 py-4">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-navy text-[22px] font-bold text-white">
                  {me.name.trim().charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 break-words text-[20px] font-bold leading-6 tracking-[-0.01em] text-ink">{me.name}</div>
                  <div className="mt-0.5 text-[14px] leading-5 text-muted">
                    {ACCESS_LABELS[acc.access]}
                    {me.phone && <span className="whitespace-nowrap tabular-nums">, {formatPhone(me.phone)}</span>}
                  </div>
                </div>
              </div>
              {onChatProfile && <LinkRow label="Профиль компании в чатах" onClick={onChatProfile} />}
              <LinkRow label="Сменить пароль" onClick={onChangePassword} />
              <button type="button" onClick={auth.logout} className="form-more text-accent">
                Сменить сотрудника
              </button>
            </FormGroup>
          </div>
        )}
        <div className="order-3">
          <StoreSettings
            canSettings={acc.can('settings')}
            products={products}
            settings={settings}
            networkUrls={networkUrls}
            androidApp={androidApp}
            onRefreshAll={onRefreshAll}
            onNotify={onNotify}
          />
        </div>
      </div>

      {canStaff && (
        <div ref={teamRef} className="order-2 min-w-0 scroll-mt-[calc(60px+env(safe-area-inset-top,0px))] lg:col-span-7 xl:col-span-8">
          <StaffAccessPanel orders={orders} refreshKey={staffKey} onOpenReport={onOpenReport} onOpenOrder={onOpenOrder} onNotify={onNotify} />
        </div>
      )}
    </div>
  );
}
