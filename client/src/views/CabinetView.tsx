import { ScreenSkeleton } from '../components/StoreSkeleton';
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { ChatBeta } from '../components/chat/ChatBeta';
import type { AndroidAppInfo, NetworkUrl, Order, Product, ReportPeriod, Settings } from '../types';
import {
  AndroidAppGroup,
  BarcodeBase,
  CompanyScreen,
  ConnectDevices,
  useSampleOrder
} from '../components/SettingsPanel';
import { PasswordSaveButton, PasswordScreen } from '../components/CredentialsForm';
import { ReceiptScreen, useReceiptLayout } from '../components/ReceiptDesigner';
import { RowTile } from '../components/RowTile';
import { ScreenStack, type StackScreenItem } from '../components/ScreenStack';
import { StaffAvatar, StaffPhotoPicker } from '../components/StaffAvatar';
import { TarmaqFeatureStories } from '../components/TarmaqFeatureStories';
import { useStaffScreens } from '../components/StaffAccessPanel';
import { FormGroup, LinkRow } from '../components/ui';
import { apiFetch, publicOrigin } from '../lib/api';
import { ACCESS_LABELS, formatPhone, useAccess, useAuthActions, type StaffMember } from '../lib/auth';
import type { ChatStatus } from '../lib/chat';
import { isNativeApp, openAppSettings } from '../lib/native';
import { popStackPath, popStackScreen, pushStackPath, replaceStackPath, syncRoleUrl, useRoute } from '../lib/router';

const ChatProfile = lazy(() => import('../components/chat/ChatProfile').then((m) => ({ default: m.ChatProfile })));

const NO_PATH: readonly string[] = [];
const TARMAQ_SECTIONS = [
  { key: 'help', title: 'Помощь и вопросы Tarmaq' },
  { key: 'features', title: 'Возможности Tarmaq' },
  { key: 'beta', title: 'Бета' }
] as const;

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

  const canChatProfile = Boolean(me) && acc.access === 'owner';
  const receiptLayout = useReceiptLayout(settings);

  const [companyDirty, setCompanyDirty] = useState(false);
  const [passwordDirty, setPasswordDirty] = useState(false);
  const [passwordState, setPasswordState] = useState({ canSubmit: false, busy: false });
  const [chatDirty, setChatDirty] = useState(false);
  const [myPhotoBusy, setMyPhotoBusy] = useState(false);

  const uploadMyPhoto = async (dataUrl: string) => {
    setMyPhotoBusy(true);
    try {
      await apiFetch('/api/auth/photo', { method: 'POST', body: JSON.stringify({ data: dataUrl }) });
      auth.recheck();
      onNotify('success', 'Аватар обновлён');
    } catch (err) {
      onNotify('error', 'Не удалось сохранить аватар', err instanceof Error ? err.message : undefined);
    } finally {
      setMyPhotoBusy(false);
    }
  };

  const removeMyPhoto = async () => {
    setMyPhotoBusy(true);
    try {
      await apiFetch('/api/auth/photo', { method: 'DELETE' });
      auth.recheck();
      onNotify('info', 'Аватар удалён');
    } catch (err) {
      onNotify('error', 'Не удалось удалить аватар', err instanceof Error ? err.message : undefined);
    } finally {
      setMyPhotoBusy(false);
    }
  };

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
      right: <PasswordSaveButton canSubmit={passwordState.canSubmit} busy={passwordState.busy} />,
      children: (
        <PasswordScreen
          staff={me}
          onDirtyChange={setPasswordDirty}
          onStateChange={setPasswordState}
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
            <Suspense fallback={<ScreenSkeleton label="Подключаем чаты…" />}>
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
        <VStack hAlign="center" gap={2} className="t-panel px-4 py-5 text-center">
          <StaffPhotoPicker
            name={me.name}
            photo={me.photo}
            role={acc.access}
            busy={myPhotoBusy}
            onPick={uploadMyPhoto}
            onRemove={removeMyPhoto}
            onError={(msg) => onNotify('error', 'Аватар не выбран', msg)}
          />
          <Text as="h2" size="lg" weight="bold" className="text-ink">
            {me.name}
          </Text>
          <Text size="sm" hasTabularNumbers className="text-muted">
            {[ACCESS_LABELS[acc.access], me.phone ? formatPhone(me.phone) : settings.company_name].filter(Boolean).join(' · ')}
          </Text>
        </VStack>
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
      default: {
        if (path[0] === 'features') return null;
        const section = TARMAQ_SECTIONS.find(({ key }) => key === path[0]);
        return section ? screen(section.key, section.title, <TarmaqInfoScreen section={section.key} />) : null;
      }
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
  const featuresOpen = path[0] === 'features';
  const shownDepth = featuresOpen ? 1 : stackScreens.length;
  useEffect(() => {
    if (path.length > shownDepth) replaceStackPath('cabinet', path.slice(0, shownDepth));
  }, [path, shownDepth]);

  const profileSubtitle = me
    ? [ACCESS_LABELS[acc.access], me.phone && formatPhone(me.phone)].filter(Boolean).join(' · ')
    : settings.city || 'Все разделы открыты';

  return (
    <VStack gap={4} className="mx-auto w-full max-w-xl">
      {/* Шапка профиля по центру, как в Telegram */}
      <VStack hAlign="center" gap={2} className="px-2 pt-2 pb-1 text-center">
        {me ? (
          <StaffPhotoPicker
            name={me.name}
            photo={me.photo}
            role={acc.access}
            busy={myPhotoBusy}
            onPick={uploadMyPhoto}
            onRemove={me.photo ? removeMyPhoto : undefined}
            onError={(msg) => onNotify('error', 'Аватар не выбран', msg)}
          />
        ) : (
          <StaffAvatar name={settings.company_name || 'T'} role="owner" size="lg" />
        )}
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
            onClick={() => open('company')}
          />
        )}
        {canStaff && (
          <LinkRow
            icon={<RowTile name="staff" />}
            label="Сотрудники и доступы"
            onClick={() => open('staff')}
          />
        )}
        <LinkRow
          icon={<RowTile name="devices" />}
          label="Устройства и ТСД"
          onClick={() => open('devices')}
        />
        {canSettings && (
          <LinkRow
            icon={<RowTile name="receipt" />}
            label="Вид чека и логотип"
            onClick={() => open('receipt')}
          />
        )}
      </FormGroup>

      <FormGroup title="Каталог и приложение">
        <LinkRow
          icon={<RowTile name="names" />}
          label="Названия по штрихкоду"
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

      <FormGroup>
        {TARMAQ_SECTIONS.map(({ key, title }) => (
          <LinkRow
            key={key}
            icon={
              <HStack as="span" className="relative inline-flex shrink-0">
                <RowTile name={key} />
                <span className="tile-beta">БЕТА</span>
              </HStack>
            }
            label={title}
            onClick={() => open(key)}
          />
        ))}
      </FormGroup>

      {me && <LogoutGroup onLogout={logout} />}

      <ScreenStack screens={stackScreens} onPop={closeTopStackScreen} />
      <TarmaqFeatureStories open={featuresOpen} onClose={() => popStackScreen('features')} />
    </VStack>
  );
}

function LogoutGroup({ onLogout }: { onLogout: () => void }) {
  return (
    <FormGroup>
      <button type="button" onClick={onLogout} className="form-more justify-center font-semibold text-danger">
        Сменить сотрудника
      </button>
    </FormGroup>
  );
}

type TarmaqSectionKey = (typeof TARMAQ_SECTIONS)[number]['key'];

function InfoRow({ title, body }: { title: string; body: string }) {
  return (
    <VStack gap={1} className="form-item items-start! py-3.5 px-4">
      <Text weight="semibold" className="text-ink">
        {title}
      </Text>
      <Text size="sm" className="text-muted leading-relaxed">
        {body}
      </Text>
    </VStack>
  );
}

function TarmaqInfoScreen({ section }: { section: TarmaqSectionKey }) {
  if (section === 'beta') {
    return (
      <VStack gap={4}>
        <VStack gap={2} className="t-panel p-4">
          <HStack vAlign="center" gap={2}>
            <Text as="h2" size="lg" weight="bold" className="text-ink">
              Tarmaq — оптовая торговля и склад
            </Text>
            <ChatBeta />
          </HStack>
          <Text size="sm" className="text-muted leading-relaxed">
            Приложение создано для оптовых магазинов и складов. Оно объединяет весь путь оптового заказа в одной системе: от сканирования образцов в зале до оплаты, учёта долгов и выдачи товара со склада по QR-коду.
          </Text>
        </VStack>

        <FormGroup title="Что делает приложение">
          <InfoRow
            title="1. Сбор заказа в зале (телефон или ТСД)"
            body="Продавец сканирует штрихкод образца, вводит количество в штуках или коробках и сразу видит актуальные остатки, оптовую цену, крупный опт и спеццену клиента. Заказ собирается мгновенно и работает даже при пропавшем Wi-Fi."
          />
          <InfoRow
            title="2. Офис, касса, накладные и долги"
            body="Оформленные заказы сразу попадают в раздел «Заказы». Здесь печатаются накладные A4 и чеки 58/80 мм с QR-кодом, отмечается оплата (наличные, Kaspi, карта, частично или в долг) и ведётся история взаиморасчётов по каждому клиенту."
          />
          <InfoRow
            title="3. Выдача со склада по QR-коду"
            body="Кладовщик сканирует QR на накладной, видит точный список позиций, отмечает собранное и нажимает «Выдано». Остатки списываются автоматически — клиент не сможет забрать товар дважды по одной накладной."
          />
          <InfoRow
            title="4. Приёмка, каталог, этикетки и ревизия"
            body="Удобная приёмка товара от поставщиков, загрузка и выгрузка каталога из Excel, 1С, МойСклад и UMAG, печать термоэтикеток, быстрая ревизия склада и отчёты по выручке для владельца."
          />
          <InfoRow
            title="5. Команда и B2B-чат"
            body="Гибкие права доступа для продавцов, кассиров и кладовщиков, контроль смен и прямые чаты между оптовиками и покупателями прямо внутри Tarmaq."
          />
        </FormGroup>

        <FormGroup
          title="О бета-версии"
          note="Разделы с красной меткой «БЕТА» активно развиваются и регулярно получают новые функции."
        >
          <InfoRow
            title="Обратная связь и обновления"
            body="Все рабочие процессы — продажи, накладные, склад, приёмка и остатки — уже работают в полном объёме, а разделы с пометкой БЕТА мы улучшаем по вашим замечаниям и задачам реальных оптовых точек."
          />
        </FormGroup>
      </VStack>
    );
  }

  if (section === 'help') {
    return (
      <VStack gap={4}>
        <VStack gap={2} className="t-panel p-4">
          <HStack vAlign="center" gap={2}>
            <Text as="h2" size="lg" weight="bold" className="text-ink">
              Помощь и частые вопросы
            </Text>
            <ChatBeta />
          </HStack>
          <Text size="sm" className="text-muted leading-relaxed">
            Короткие ответы по подключению устройств, печати и работе без интернета.
          </Text>
        </VStack>

        <FormGroup title="Частые вопросы">
          <InfoRow
            title="Как подключить телефон или ТСД?"
            body="Откройте в «Настройках» пункт «Устройства и ТСД» и отсканируйте QR-код с телефона или ТСД в одной Wi-Fi сети со складским компьютером."
          />
          <InfoRow
            title="Что будет, если пропадёт Wi-Fi?"
            body="Каталог и цены хранятся прямо в памяти устройства. Заказ сохранится в очередь и автоматически отправится на сервер, как только связь восстановится."
          />
          <InfoRow
            title="Как настроить логотип и размер чека?"
            body="Перейдите в «Настройки → Вид чека и логотип» — там можно выбрать формат 58 мм, 80 мм или A4, загрузить логотип магазина и переставить блоки."
          />
          <InfoRow
            title="Как перенести товары из другой программы?"
            body="В разделе «Товары» нажмите кнопку «Excel» — поддерживается импорт и выгрузка таблиц из Excel, 1С, МойСклад и UMAG."
          />
        </FormGroup>
      </VStack>
    );
  }

  return (
    <VStack gap={4}>
      <VStack gap={2} className="t-panel p-4">
        <HStack vAlign="center" gap={2}>
          <Text as="h2" size="lg" weight="bold" className="text-ink">
            Возможности Tarmaq
          </Text>
          <ChatBeta />
        </HStack>
        <Text size="sm" className="text-muted leading-relaxed">
          Основные инструменты платформы для оптовой торговли, склада и контроля выручки.
        </Text>
      </VStack>

      <FormGroup title="Ключевые модули">
        <InfoRow
          title="Несколько уровней цен и упаковки"
          body="Опт, крупный опт, персональные спеццены для постоянных клиентов и быстрое добавление целыми коробками по штрихкоду."
        />
        <InfoRow
          title="Офлайн-режим и мгновенный поиск"
          body="Локальная база в IndexedDB ищет по тысячам позиций за миллисекунды и работает без задержек на телефонах и ТСД."
        />
        <InfoRow
          title="Печать накладных A4, чеков и этикеток"
          body="Готовые шаблоны накладных с QR-кодом для склада, настраиваемый чек с логотипом и печать термоэтикеток со штрихкодами."
        />
        <InfoRow
          title="Учёт долгов и отчёты владельца"
          body="Прозрачный журнал погашений по каждому клиенту, сводка оплат за день, неделю и месяц, выгрузка отчётов."
        />
      </FormGroup>
    </VStack>
  );
}
