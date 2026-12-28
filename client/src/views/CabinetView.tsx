import { useCallback, useEffect, useMemo, useState } from 'react';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { AndroidAppInfo, NetworkUrl, Order, Product, ReportPeriod, SectionStart, Settings } from '../types';
import {
  AndroidAppGroup,
  BarcodeBase,
  CompanyScreen,
  ConnectDevices,
  useSampleOrder
} from '../components/SettingsPanel';
import { ReceiptDesigner } from '../components/ReceiptDesigner';
import { RowTile } from '../components/RowTile';
import { ScreenStack, type StackScreenItem } from '../components/ScreenStack';
import { SectionHero } from '../components/SectionHero';
import { StaffAccessPanel } from '../components/StaffAccessPanel';
import { FormGroup, LinkRow, TarmaqModal } from '../components/ui';
import { publicOrigin } from '../lib/api';
import { ACCESS_LABELS, formatPhone, useAccess, useAuthActions } from '../lib/auth';
import { useShellPage } from '../lib/back';
import { isNativeApp, openAppSettings } from '../lib/native';
import { popStackPath, pushStackPath, useRoute } from '../lib/router';

interface CabinetViewProps {
  isActive?: boolean;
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

/** Раздел «Настройки» в стиле Telegram: профиль сверху, группы разделов и полноэкранный стек ScreenStack */
export function CabinetView({
  isActive = true,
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
  const route = useRoute();
  const me = acc.staff;
  const canSettings = acc.can('settings');
  const canStaff = acc.can('staff');
  const sample = useSampleOrder(products);
  const noBin = !/^\d{12}$/.test(settings.bin || '');

  const [companyDirty, setCompanyDirty] = useState(false);

  // Остальные разделы переводим на ScreenStack на следующем шаге после проверки «Реквизитов»
  const [subPage, setSubPage] = useState<'staff' | 'profile' | null>(() =>
    start?.view === 'staff' && canStaff ? 'staff' : null
  );
  const [modal, setModal] = useState<'receipt' | 'devices' | 'names' | null>(null);
  const closeModal = () => setModal(null);

  useEffect(() => {
    if (start?.view === 'staff' && canStaff) setSubPage('staff');
  }, [start?.view, canStaff]);

  useShellPage(
    isActive && subPage ? (subPage === 'staff' ? 'Сотрудники и доступы' : 'Мой профиль') : null,
    () => setSubPage(null)
  );

  const openCompanyScreen = useCallback(() => {
    pushStackPath('cabinet', ['company']);
  }, []);

  const closeTopStackScreen = useCallback((opts?: { afterSwipe?: boolean }) => {
    popStackPath(opts);
  }, []);

  // Стек полноэкранных разделов «Кабинета» (на шаге 2 — «Реквизиты» по адресу /settings/company)
  const stackScreens = useMemo<StackScreenItem[]>(() => {
    if (!isActive || route.role !== 'cabinet' || route.stack.length === 0) return [];
    const items: StackScreenItem[] = [];
    if (route.stack[0] === 'company' && canSettings) {
      items.push({
        key: 'company',
        title: 'Реквизиты',
        isDirty: companyDirty,
        children: (
          <CompanyScreen
            settings={settings}
            onDirtyChange={setCompanyDirty}
            onSaved={() => popStackPath()}
            onRefreshAll={onRefreshAll}
            onNotify={onNotify}
          />
        )
      });
    }
    return items;
  }, [isActive, route.role, route.stack, canSettings, companyDirty, settings, onRefreshAll, onNotify]);

  if (subPage === 'staff' && canStaff) {
    return (
      <VStack className="mx-auto w-full max-w-3xl">
        <StaffAccessPanel
          orders={orders}
          refreshKey={staffKey}
          onOpenReport={onOpenReport}
          onOpenOrder={onOpenOrder}
          onNotify={onNotify}
        />
      </VStack>
    );
  }

  if (subPage === 'profile' && me) {
    return (
      <VStack gap={4} className="mx-auto w-full max-w-xl">
        <SectionHero
          title={me.name}
          subtitle={ACCESS_LABELS[acc.access]}
          illustration={{ src: '/brand/cabinet.webp', width: 720, height: 480 }}
          footer={
            <Text color="inherit" weight="medium" hasTabularNumbers className="wrap-anywhere">
              {me.phone ? formatPhone(me.phone) : settings.company_name}
            </Text>
          }
        />
        <FormGroup>
          {onChatProfile && <LinkRow icon={<RowTile name="chat" />} label="Профиль компании в чатах" onClick={onChatProfile} />}
          <LinkRow icon={<RowTile name="password" />} label="Сменить пароль" onClick={onChangePassword} />
        </FormGroup>
        <FormGroup>
          <button type="button" onClick={auth.logout} className="form-more justify-center font-semibold text-danger">
            Сменить сотрудника
          </button>
        </FormGroup>
      </VStack>
    );
  }

  const avatarLetter = (me?.name || settings.company_name || 'T').trim().charAt(0).toUpperCase();
  const profileSubtitle = me
    ? [ACCESS_LABELS[acc.access], me.phone && formatPhone(me.phone)].filter(Boolean).join(' · ')
    : settings.city || 'Все разделы открыты';

  return (
    <VStack gap={4} className="mx-auto w-full max-w-xl">
      {/* Шапка профиля по центру, как в Telegram */}
      <VStack hAlign="center" gap={2} className="px-2 pt-2 pb-1 text-center">
        <VStack
          vAlign="center"
          hAlign="center"
          className="size-[72px] rounded-full bg-accent text-white text-[28px] font-bold shadow-[0_8px_24px_rgba(47,107,234,0.24)]"
        >
          {avatarLetter}
        </VStack>
        <VStack hAlign="center" gap={0.5} className="min-w-0 max-w-full">
          <Text as="h2" size="lg" weight="bold" className="truncate max-w-full text-ink">
            {me ? me.name : settings.company_name}
          </Text>
          <Text size="sm" hasTabularNumbers className="truncate max-w-full text-muted">
            {profileSubtitle}
          </Text>
        </VStack>
      </VStack>

      {me && (
        <FormGroup>
          <LinkRow
            icon={<RowTile name="profile" />}
            label="Мой профиль"
            value={ACCESS_LABELS[acc.access]}
            onClick={() => setSubPage('profile')}
          />
        </FormGroup>
      )}

      <FormGroup title="Магазин и команда">
        {canSettings && (
          <LinkRow
            icon={<RowTile name="company" />}
            label="Реквизиты магазина"
            value={noBin ? 'Нет БИН' : settings.company_name}
            onClick={openCompanyScreen}
          />
        )}
        {canStaff && (
          <LinkRow
            icon={<RowTile name="staff" />}
            label="Сотрудники и доступы"
            value={me ? 'Команда' : 'Настроить'}
            onClick={() => setSubPage('staff')}
          />
        )}
        <LinkRow
          icon={<RowTile name="devices" />}
          label="Устройства и ТСД"
          value="QR-код"
          onClick={() => setModal('devices')}
        />
        {canSettings && (
          <LinkRow
            icon={<RowTile name="receipt" />}
            label="Вид чека и логотип"
            value="58 / 80 / A4"
            onClick={() => setModal('receipt')}
          />
        )}
      </FormGroup>

      <FormGroup title="Каталог и приложение">
        <LinkRow
          icon={<RowTile name="names" />}
          label="Названия по штрихкоду"
          value="База"
          onClick={() => setModal('names')}
        />
        {onChatProfile && (
          <LinkRow
            icon={<RowTile name="chat" />}
            label="Профиль в чатах"
            onClick={onChatProfile}
          />
        )}
        {me && (
          <LinkRow
            icon={<RowTile name="password" />}
            label="Сменить пароль"
            onClick={onChangePassword}
          />
        )}
        {isNativeApp() && (
          <LinkRow
            icon={<RowTile name="app" />}
            label="Настройки приложения"
            onClick={openAppSettings}
          />
        )}
      </FormGroup>

      {me && (
        <FormGroup>
          <button type="button" onClick={auth.logout} className="form-more justify-center font-semibold text-danger">
            Сменить сотрудника
          </button>
        </FormGroup>
      )}

      <ScreenStack screens={stackScreens} onPop={closeTopStackScreen} />

      <TarmaqModal open={modal === 'devices'} grouped title="Устройства и ТСД" onClose={closeModal} maxWidthClass="max-w-lg">
        <VStack gap={4}>
          <ConnectDevices networkUrls={networkUrls} />
          <AndroidAppGroup app={androidApp} origin={publicOrigin()} />
        </VStack>
      </TarmaqModal>
      <TarmaqModal open={modal === 'names'} grouped title="Названия по штрихкоду" onClose={closeModal} maxWidthClass="max-w-lg">
        <BarcodeBase />
      </TarmaqModal>
      {canSettings && (
        <ReceiptDesigner
          open={modal === 'receipt'}
          order={sample.order}
          items={sample.items}
          client={null}
          settings={settings}
          testPrint
          onClose={closeModal}
          onNotify={(title, detail) => onNotify('error', title, detail)}
        />
      )}
    </VStack>
  );
}
