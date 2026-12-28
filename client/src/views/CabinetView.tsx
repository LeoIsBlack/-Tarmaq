import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { AndroidAppInfo, NetworkUrl, Order, Product, ReportPeriod, Settings } from '../types';
import {
  AndroidAppGroup,
  BarcodeBase,
  CompanyScreen,
  ConnectDevices,
  useSampleOrder
} from '../components/SettingsPanel';
import { PasswordScreen } from '../components/CredentialsForm';
import { ReceiptScreen, useReceiptLayout } from '../components/ReceiptDesigner';
import { RowTile } from '../components/RowTile';
import { ScreenStack, type StackScreenItem } from '../components/ScreenStack';
import { SectionHero } from '../components/SectionHero';
import { useStaffScreens } from '../components/StaffAccessPanel';
import { FormGroup, LinkRow } from '../components/ui';
import { publicOrigin } from '../lib/api';
import { ACCESS_LABELS, formatPhone, useAccess, useAuthActions, type StaffMember } from '../lib/auth';
import type { ChatStatus } from '../lib/chat';
import { isNativeApp, openAppSettings } from '../lib/native';
import { popStackPath, popStackScreen, pushStackPath, replaceStackPath, syncRoleUrl, useRoute } from '../lib/router';

const ChatProfile = lazy(() => import('../components/chat/ChatProfile').then((m) => ({ default: m.ChatProfile })));

const NO_PATH: readonly string[] = [];

interface CabinetViewProps {
  isActive?: boolean;
  products: Product[];
  orders: Order[];
  settings: Settings;
  networkUrls: NetworkUrl[];
  /** Приложение для Android и ТСД на этом компьютере; null — ещё не собрано */
  androidApp: AndroidAppInfo | null;
  /** Растёт, когда кто-то из сотрудников открыл или закрыл программу */
  staffKey: number;
  chat: ChatStatus;
  /** Пароль сменили: сервер выдал новый вход */
  onPasswordDone: (token: string, staff: StaffMember) => void;
  onOpenChats: () => void;
  onOpenReport?: (period: ReportPeriod) => void;
  onOpenOrder?: (order: Order) => void;
  onRefreshAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

/** Раздел «Настройки» в стиле Telegram: профиль сверху, группы разделов и полноэкранный стек ScreenStack */
export function CabinetView({
  isActive = true,
  products,
  orders,
  settings,
  networkUrls,
  androidApp,
  staffKey,
  chat,
  onPasswordDone,
  onOpenChats,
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

  const canChatProfile = Boolean(me) && acc.access === 'owner';
  const receiptLayout = useReceiptLayout(settings);

  const [companyDirty, setCompanyDirty] = useState(false);
  const [passwordDirty, setPasswordDirty] = useState(false);
  const [chatDirty, setChatDirty] = useState(false);

  // Всё, что открывается из настроек, — экраны одного стека. Один отрезок адреса — один экран
  const path = isActive && route.role === 'cabinet' ? route.stack : NO_PATH;
  const staffScreens = useStaffScreens({
    path: canStaff ? path : NO_PATH,
    orders,
    refreshKey: staffKey,
    onOpenReport,
    onOpenOrder,
    onNotify
  });

  const open = (...stack: string[]) => pushStackPath('cabinet', stack);
  const closeTopStackScreen = useCallback((opts?: { afterSwipe?: boolean }) => popStackPath(opts), []);
  const logout = () => {
    // Следующий сотрудник начинает с самих настроек, а не с чужого профиля
    syncRoleUrl('cabinet');
    auth.logout();
  };

  const passwordScreen = (key: string): StackScreenItem | null =>
    me && {
      key,
      title: 'Сменить пароль',
      isDirty: passwordDirty,
      children: (
        <PasswordScreen
          staff={me}
          onDirtyChange={setPasswordDirty}
          onDone={(token, staff) => {
            popStackScreen(key);
            onPasswordDone(token, staff);
          }}
        />
      )
    };

  const chatScreen = (key: string, title: string): StackScreenItem | null =>
    canChatProfile
      ? {
          key,
          title,
          isDirty: chatDirty,
          children: (
            <Suspense fallback={<LoadingNote />}>
              <ChatProfile status={chat} settings={settings} onOpenChats={onOpenChats} onDirtyChange={setChatDirty} />
            </Suspense>
          )
        }
      : null;

  const profileScreen: StackScreenItem | null = me && {
    key: 'profile',
    title: 'Мой профиль',
    children: (
      <VStack gap={4}>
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
          {canChatProfile && (
            <LinkRow icon={<RowTile name="chat" />} label="Профиль компании в чатах" onClick={() => open('profile', 'chat-profile')} />
          )}
          <LinkRow icon={<RowTile name="password" />} label="Сменить пароль" onClick={() => open('profile', 'password')} />
        </FormGroup>
        <LogoutGroup onLogout={logout} />
      </VStack>
    )
  };

  const screen = (key: string, title: string, children: ReactNode): StackScreenItem => ({ key, title, children });

  /** Первый экран по адресу; null — такого нет или он закрыт доступом */
  const firstScreen = (): StackScreenItem | null => {
    switch (path[0]) {
      case 'company':
        return canSettings
          ? {
              key: 'company',
              title: 'Реквизиты',
              isDirty: companyDirty,
              children: (
                <CompanyScreen
                  settings={settings}
                  onDirtyChange={setCompanyDirty}
                  onSaved={() => popStackScreen('company')}
                  onRefreshAll={onRefreshAll}
                  onNotify={onNotify}
                />
              )
            }
          : null;
      case 'receipt':
        return canSettings
          ? {
              key: 'receipt',
              title: 'Вид чека и логотип',
              isWide: true,
              children: (
                <ReceiptScreen
                  layout={receiptLayout}
                  order={sample.order}
                  items={sample.items}
                  client={null}
                  settings={settings}
                  onNotify={(title, detail) => onNotify('error', title, detail)}
                />
              )
            }
          : null;
      case 'devices':
        return screen(
          'devices',
          'Устройства и ТСД',
          <VStack gap={4}>
            <ConnectDevices networkUrls={networkUrls} />
            <AndroidAppGroup app={androidApp} origin={publicOrigin()} />
          </VStack>
        );
      case 'names':
        return screen('names', 'Названия по штрихкоду', <BarcodeBase />);
      case 'chat-profile':
        return chatScreen('chat-profile', 'Профиль в чатах');
      case 'password':
        return passwordScreen('password');
      case 'profile':
        return profileScreen;
      default:
        return null;
    }
  };

  const secondScreen = (): StackScreenItem | null => {
    if (path[0] !== 'profile') return null;
    if (path[1] === 'password') return passwordScreen('profile/password');
    if (path[1] === 'chat-profile') return chatScreen('profile/chat-profile', 'Профиль компании в чатах');
    return null;
  };

  const first = path[0] === 'staff' ? null : firstScreen();
  const stackScreens =
    path[0] === 'staff' ? staffScreens : [first, first && secondScreen()].filter((x): x is StackScreenItem => x !== null);

  // Старая ссылка или закрытый доступ: в адресе остаётся только то, что открылось, иначе «Назад» сработал бы впустую
  const shownDepth = stackScreens.length;
  useEffect(() => {
    if (path.length > shownDepth) replaceStackPath('cabinet', path.slice(0, shownDepth));
  }, [path, shownDepth]);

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
            onClick={() => open('profile')}
          />
        </FormGroup>
      )}

      <FormGroup title="Магазин и команда">
        {canSettings && (
          <LinkRow
            icon={<RowTile name="company" />}
            label="Реквизиты магазина"
            value={noBin ? 'Нет БИН' : settings.company_name}
            onClick={() => open('company')}
          />
        )}
        {canStaff && (
          <LinkRow
            icon={<RowTile name="staff" />}
            label="Сотрудники и доступы"
            value={me ? 'Команда' : 'Настроить'}
            onClick={() => open('staff')}
          />
        )}
        <LinkRow
          icon={<RowTile name="devices" />}
          label="Устройства и ТСД"
          value="QR-код"
          onClick={() => open('devices')}
        />
        {canSettings && (
          <LinkRow
            icon={<RowTile name="receipt" />}
            label="Вид чека и логотип"
            value="58 / 80 / A4"
            onClick={() => open('receipt')}
          />
        )}
      </FormGroup>

      <FormGroup title="Каталог и приложение">
        <LinkRow
          icon={<RowTile name="names" />}
          label="Названия по штрихкоду"
          value="База"
          onClick={() => open('names')}
        />
        {canChatProfile && (
          <LinkRow
            icon={<RowTile name="chat" />}
            label="Профиль в чатах"
            onClick={() => open('chat-profile')}
          />
        )}
        {me && (
          <LinkRow
            icon={<RowTile name="password" />}
            label="Сменить пароль"
            onClick={() => open('password')}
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

      {me && <LogoutGroup onLogout={logout} />}

      <ScreenStack screens={stackScreens} onPop={closeTopStackScreen} />
    </VStack>
  );
}

const LoadingNote = () => (
  <Text as="p" className="py-6 text-center text-muted">
    Подключаем чаты…
  </Text>
);

function LogoutGroup({ onLogout }: { onLogout: () => void }) {
  return (
    <FormGroup>
      <button type="button" onClick={onLogout} className="form-more justify-center font-semibold text-danger">
        Сменить сотрудника
      </button>
    </FormGroup>
  );
}
