import { PressButton, PressLink } from './PressButton';
import { flushSync } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import {
  Banknote, Barcode, Boxes, ChartColumn, Check, Handshake, PackageCheck, Settings,
  ShoppingCart, Tags, Users, Warehouse, type LucideIcon,
  ChevronRight,
  LockKeyhole,
  Info,
  CheckCheck,
  RotateCcw,
  ChevronUp,
  ChevronDown,
  History,
  MessageCircle,
  Phone,
  Search,
  SlidersHorizontal,
  UserPlus,
  X
} from 'lucide-react';
import type { Order, ReportPeriod } from '../types';
import { useReportDirty } from '../hooks/useReportDirty';
import { apiFetch, formatDay, formatShortTime, formatTenge, plural, whenInline } from '../lib/api';
import {
  ACCESS_HINTS,
  ACCESS_LABELS,
  ALL_PERMS,
  PERM_INFO,
  ROLE_PRESETS,
  formatPhone,
  useAccess,
  useAuthActions,
  type AccessLevel,
  type Perm,
  type StaffMember
} from '../lib/auth';
import { popStackScreen, pushStackPath, syncRoleUrl } from '../lib/router';
import { ScreenNote, type StackScreenItem } from './ScreenStack';
import { Select } from './Select';
import { confirmDialog } from './ConfirmDialog';
import { PasswordInput, PhoneInput, passwordGuide, passwordProblem, phoneProblem } from './CredentialsForm';
import { StaffAvatar, StaffPhotoPicker } from './StaffAvatar';
import { FormGroup, FormRow, LinkRow, TarmaqModal, useIsPhone } from './ui';
import { InlineListSkeleton } from './StoreSkeleton';

/** Что сделано за период. sum приходит только тому, кому открыты отчёты */
interface Work {
  sales: number;
  sum?: number;
  issued: number;
  receipts: number;
}

interface StaffRow {
  id: number;
  name: string;
  phone: string | null;
  photo?: string;
  access: AccessLevel;
  perms: Perm[];
  active: number;
  needs_password: boolean;
  created_at: string;
  created_by_name: string | null;
  last_login_at: string | null;
  /** Программа открыта и на связи прямо сейчас */
  online?: boolean;
  last_seen_at?: string | null;
  /** null — есть тёзка: чьи это продажи, по имени не понять */
  work?: Work | null;
  can_manage: boolean;
  cannot_manage_reason: string | null;
}

interface StaffList {
  enabled: boolean;
  staff: StaffRow[];
  period?: string;
  total?: { sales: number; sum?: number };
  /** Накладные, где имя продавца не совпало ни с одним сотрудником */
  other?: { sales: number; sum?: number };
  me: { id: number | null; perms: Perm[]; roles: AccessLevel[] };
}

interface AuditEntry {
  id: number;
  at: string;
  action: string;
  actor_id: number | null;
  actor_name: string | null;
  actor_role: AccessLevel | null;
  target_id: number | null;
  target_name: string | null;
  target_phone: string | null;
  before: { role?: AccessLevel; perms?: Perm[]; name?: string; phone?: string | null } | null;
  after: { role?: AccessLevel; perms?: Perm[]; name?: string; phone?: string | null; active?: number } | null;
  note: string | null;
  ip: string | null;
  device: string | null;
}

type Notify = (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;

const ROLE_ORDER: AccessLevel[] = ['warehouse', 'office', 'admin', 'owner'];

const ROLE_BADGE_CLASS: Record<AccessLevel, string> = {
  owner: 'bg-accent-soft text-accent-hover',
  admin: 'bg-fill-2 text-ink',
  office: 'bg-success-soft text-success',
  warehouse: 'bg-warning-soft text-warning'
};

const PERMISSION_ICONS: Record<Perm, [LucideIcon, string]> = {
  sales: [ShoppingCart, 'text-accent'],
  warehouse: [Warehouse, 'text-warning'],
  receiving: [PackageCheck, 'text-success'],
  catalog: [Boxes, 'text-accent'],
  labels: [Barcode, 'text-muted'],
  prices: [Tags, 'text-warning'],
  costs: [Banknote, 'text-success'],
  reports: [ChartColumn, 'text-accent'],
  chat: [MessageCircle, 'text-success'],
  manage_partners: [Handshake, 'text-accent'],
  settings: [Settings, 'text-muted'],
  staff: [Users, 'text-warning']
};

function PermissionRow({ perm, checked, reason, dependency, showHint, onToggle }: {
  perm: Perm;
  checked: boolean;
  reason: string | null;
  dependency?: string;
  showHint: boolean;
  onToggle: () => void;
}) {
  const [Icon, tone] = PERMISSION_ICONS[perm];
  const { label, hint } = PERM_INFO[perm];
  const disabled = Boolean(reason || dependency);
  // При блокировке связанного права меняется только значок, высота строки остаётся прежней.
  const caption = reason || (showHint ? hint : PERMISSION_NOTES[perm]);
  return (
    <PressButton type="button" role="switch" aria-checked={checked} aria-label={label}
      aria-describedby={`permission-${perm}`} disabled={disabled}
      className="form-choice disabled:cursor-default" onClick={onToggle}>
      <HStack as="span" hAlign="center" vAlign="center" aria-hidden="true"
        className={`size-7 shrink-0 rounded-lg bg-fill ${tone}`}>
        {disabled ? <LockKeyhole className="size-4 text-muted" /> : <Icon className="size-4.5" />}
      </HStack>
      <VStack as="span" gap={0.5} className="min-w-0 flex-1">
        <Text className="text-base leading-snug text-ink">{label}</Text>
        {caption && <Text size="sm" className="text-xs leading-snug text-muted">{caption}</Text>}
        <Text id={`permission-${perm}`} className="sr-only">{reason || dependency || hint}</Text>
      </VStack>
      <HStack as="span" aria-hidden="true" vAlign="center"
        className={`staff-toggle h-7 w-14 shrink-0 rounded-full p-0.5 ${disabled ? 'opacity-45' : ''}`}>
        <HStack as="span" className={`h-6 w-8 rounded-full bg-white shadow-sm ${checked ? 'translate-x-5' : ''}`} />
      </HStack>
    </PressButton>
  );
}

const PERMISSION_NOTES: Partial<Record<Perm, string>> = {
  prices: 'Приёмки и ревизии. Включает закупки и прибыль',
  manage_partners: 'Включает чаты'
};

const PERM_GROUPS: { title: string; perms: Perm[] }[] = [
  {
    title: 'Торговля и склад',
    perms: ['sales', 'warehouse', 'receiving', 'catalog', 'labels']
  },
  {
    title: 'Финансы и учёт',
    perms: ['prices', 'costs', 'reports']
  },
  {
    title: 'Общение',
    perms: ['manage_partners', 'chat']
  },
  {
    title: 'Управление',
    perms: ['settings', 'staff']
  }
];

const errText = (err: unknown) => (err instanceof Error ? err.message : 'Повторите ещё раз');

const PERIODS = [
  { value: 'day', label: 'Сегодня' },
  { value: 'week', label: '7 дней' },
  { value: 'month', label: '30 дней' }
] as const;
type Period = ReportPeriod;

const invoices = (n: number) => `${n.toLocaleString('ru-RU')} ${plural(n, 'накладная', 'накладные', 'накладных')}`;
const receiptsText = (n: number) => `${n.toLocaleString('ru-RU')} ${plural(n, 'приёмка', 'приёмки', 'приёмок')}`;

/** На связи прямо сейчас или когда в последний раз открывал программу */
const presence = (r: StaffRow): string => {
  if (r.online) return 'сейчас на связи';
  const at = r.last_seen_at || r.last_login_at;
  return at ? `был(а) ${whenInline(at)}` : 'ещё не входил(а)';
};

/** Крупно — главное, что человек сделал, мелко — остальное */
function workLines(w: Work): { main: string; rest: string[] } | null {
  const parts = [
    w.sales > 0 && (w.sum !== undefined ? formatTenge(w.sum) : invoices(w.sales)),
    w.sales > 0 && w.sum !== undefined && invoices(w.sales),
    w.issued > 0 && `выдано ${w.issued.toLocaleString('ru-RU')}`,
    w.receipts > 0 && receiptsText(w.receipts)
  ].filter((x): x is string => Boolean(x));
  if (parts.length === 0) return null;
  return { main: parts[0].charAt(0).toUpperCase() + parts[0].slice(1), rest: parts.slice(1) };
}

const PeriodTabs = ({ value, onChange, fill }: { value: Period; onChange: (p: Period) => void; fill: boolean }) => (
  <SegmentedControl label="За какое время" size="sm" layout={fill ? 'fill' : 'hug'} value={value} onChange={(v) => onChange(v as Period)}>
    {PERIODS.map((p) => (
      <SegmentedControlItem key={p.value} value={p.value} label={p.label} />
    ))}
  </SegmentedControl>
);

/** Круглая кнопка «Сохранить» в правом углу шапки, как на iPhone */
function StaffSaveHeaderButton({ disabled }: { disabled: boolean }) {
  return (
    <PressButton
      type="submit"
      form="staff-form"
      disabled={disabled}
      aria-label="Сохранить сотрудника"
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed ${
        !disabled ? 'bg-accent text-white shadow-sm' : 'bg-fill-2 text-faint'
      }`}
    >
      <Check className="size-5" strokeWidth={2.5} />
    </PressButton>
  );
}

/** Список ещё не пришёл или не пришёл совсем */
function StaffPending({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return failed ? (
    <VStack hAlign="center" gap={2} className="t-panel px-4 py-10 text-center text-muted">
      <Text weight="semibold" className="text-ink">
        Не удалось загрузить список сотрудников
      </Text>
      <Text size="sm">Нет ответа от складского компьютера. Проверьте подключение к Wi-Fi и повторите попытку.</Text>
      <PressButton type="button" onClick={onRetry} className="t-btn-secondary mt-2">
        Повторить загрузку
      </PressButton>
    </VStack>
  ) : (
    <VStack className="form-box">
      <InlineListSkeleton label="Загружаем сотрудников…" rows={4} />
    </VStack>
  );
}

/**
 * Экраны «Сотрудников» для общего стека настроек: список → карточка → данные или журнал.
 */
export function useStaffScreens({
  path,
  orders,
  refreshKey,
  onOpenReport,
  onOpenOrder,
  onNotify
}: {
  path: readonly string[];
  orders: Order[];
  /** Растёт, когда кто-то открыл или закрыл программу */
  refreshKey: number;
  onOpenReport?: (period: Period) => void;
  onOpenOrder?: (order: Order) => void;
  onNotify: Notify;
}): StackScreenItem[] {
  const acc = useAccess();
  const auth = useAuthActions();
  const isOpen = path[0] === 'staff';
  const [period, setPeriod] = useState<Period>('day');
  const [data, setData] = useState<StaffList | null>(null);
  const [failed, setFailed] = useState(false);
  const [ownerDirty, setOwnerDirty] = useState(false);
  const [editDirty, setEditDirty] = useState(false);
  const [editBusy, setEditBusy] = useState(false);

  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    apiFetch<StaffList>(`/api/staff?period=${period}`)
      .then((r) => {
        if (mine !== asked.current) return;
        setData(r);
        setFailed(false);
      })
      .catch(() => mine === asked.current && setFailed(true));
  }, [period]);

  useEffect(() => {
    if (!isOpen) return;
    load();
    return () => {
      asked.current += 1;
    };
  }, [isOpen, load, orders, refreshKey]);

  const all = data?.staff || [];
  const active = all.filter((s) => s.active);
  const namesakes = (r: StaffRow) => active.some((s) => s.id !== r.id && s.name === r.name);

  const setActive = async (row: StaffRow, on: boolean) => {
    const isSelf = acc.staff?.id === row.id;
    const lastOwner = row.access === 'owner' && active.filter((r) => r.access === 'owner').length <= 1;
    if (!on) {
      const alone = lastOwner && active.length === 1;
      const ok = await confirmDialog({
        title: alone ? 'Выключить вход сотрудников?' : `Отключить «${row.name}»?`,
        message: alone
          ? 'Вы единственный сотрудник. Приложение снова откроется всем без входа.'
          : 'Сотрудник сразу выйдет на всех устройствах и не сможет войти. Его история в журнале останется.',
        confirmLabel: alone ? 'Выключить вход' : 'Отключить сотрудника',
        danger: true
      });
      if (!ok) return;
    }
    try {
      if (on) {
        await apiFetch(`/api/staff/${row.id}`, { method: 'PUT', body: JSON.stringify({ active: true }) });
      } else {
        const res = await apiFetch<{ enabled: boolean }>(`/api/staff/${row.id}`, { method: 'DELETE' });
        if (!res.enabled || isSelf) {
          syncRoleUrl('cabinet');
          auth.recheck();
          return;
        }
      }
      popStackScreen(`staff/${row.id}`);
      onNotify('success', on ? 'Сотрудник снова может войти' : 'Сотрудник отключён', row.name);
      load();
    } catch (err) {
      onNotify('error', on ? 'Не удалось включить' : 'Не удалось отключить', errText(err));
    }
  };

  if (!isOpen) return [];
  const go = (...tail: string[]) => pushStackPath('cabinet', ['staff', ...tail]);
  const pending = <StaffPending failed={failed} onRetry={load} />;

  const screens: StackScreenItem[] = [
    {
      key: 'staff',
      title: 'Сотрудники и доступы',
      isDirty: ownerDirty,
      children: !data ? (
        pending
      ) : !data.enabled ? (
        <OwnerSetup onNotify={onNotify} onDone={auth.login} onDirtyChange={setOwnerDirty} />
      ) : (
        <StaffTeam
          data={data}
          failed={failed}
          period={period}
          onPeriod={setPeriod}
          namesakes={namesakes}
          onOpenCard={(id) => go(String(id))}
          onOpenJournal={() => go('log')}
          onOpenReport={onOpenReport}
          onNotify={onNotify}
          onReload={load}
        />
      )
    }
  ];
  if (path.length < 2 || (data && !data.enabled)) return screens;

  const journal = (key: string, staffId: number): StackScreenItem => ({
    key,
    title: 'Журнал доступа',
    children: data ? <AuditJournal staff={data.staff} startWith={staffId} /> : pending
  });
  if (path[1] === 'log') return [...screens, journal('staff/log', 0)];

  const row = all.find((s) => String(s.id) === path[1]);
  if (data && !row) return screens;
  const cardKey = `staff/${path[1]}`;
  screens.push({
    key: cardKey,
    title: row?.name ?? 'Сотрудник',
    children: row ? (
      <StaffCard
        row={row}
        isSelf={acc.staff?.id === row.id}
        hasNamesake={namesakes(row)}
        period={period}
        onPeriod={setPeriod}
        orders={orders}
        onOpenOrder={onOpenOrder}
        onEdit={() => go(path[1], 'edit')}
        onHistory={() => go(path[1], 'log')}
        onSetActive={(r, on) => void setActive(r, on)}
        onPhotoUpdated={() => {
          load();
          if (acc.staff?.id === row.id) auth.recheck();
        }}
        onNotify={onNotify}
      />
    ) : (
      pending
    )
  });

  if (path[2] === 'log') screens.push(journal(`${cardKey}/log`, Number(path[1])));
  if (path[2] === 'edit') {
    const canSaveEdit = Boolean(row && row.can_manage && !editBusy && (editDirty || !row.active));
    screens.push({
      key: `${cardKey}/edit`,
      title: 'Настройка доступа',
      isDirty: editDirty,
      right: row?.can_manage ? <StaffSaveHeaderButton disabled={!canSaveEdit} /> : undefined,
      children:
        row && data ? (
          <StaffEdit
            row={row}
            me={data.me}
            onDirtyChange={setEditDirty}
            onBusyChange={setEditBusy}
            onPhotoChanged={() => {
              load();
              if (acc.staff?.id === row.id) auth.recheck();
            }}
            onNotify={onNotify}
            onSaved={(title, detail) => {
              popStackScreen(`${cardKey}/edit`);
              onNotify('success', title, detail);
              load();
              if (acc.staff?.id === row.id) auth.recheck();
            }}
          />
        ) : (
          pending
        )
    });
  }
  return screens;
}

/** Список команды: аватарки с фото и статусом в сети, быстрый поиск/фильтр и добавление */
function StaffTeam({
  data,
  failed,
  period,
  onPeriod,
  namesakes,
  onOpenCard,
  onOpenJournal,
  onOpenReport,
  onNotify,
  onReload
}: {
  data: StaffList;
  failed: boolean;
  period: Period;
  onPeriod: (p: Period) => void;
  namesakes: (r: StaffRow) => boolean;
  onOpenCard: (id: number) => void;
  onOpenJournal: () => void;
  onOpenReport?: (period: Period) => void;
  onNotify: Notify;
  onReload: () => void;
}) {
  const acc = useAccess();
  const isPhone = useIsPhone();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<AccessLevel | 'all'>('all');

  const [status, setStatus] = useState('active');
  const active = data.staff.filter((r) => r.active);
  const online = active.filter((r) => r.online);
  const inactive = data.staff.filter((r) => !r.active);
  const group = status === 'inactive' ? inactive : status === 'online' ? online : active;
  const total = data.total;
  const when = period === 'day' ? 'сегодня' : `за ${PERIODS.find((p) => p.value === period)!.label}`;
  const other = data.other;

  const query = search.trim().toLowerCase();
  const digits = /^[+()\s\d-]+$/.test(query) ? query.replace(/\D/g, '').replace(/^8(?=\d{10}$)/, '7') : '';
  const matches = group.filter((r) =>
    r.name.toLowerCase().includes(query) ||
    ACCESS_LABELS[r.access].toLowerCase().includes(query) ||
    (digits && r.phone?.includes(digits))
  );
  const presentRoles = [...ROLE_ORDER].reverse().filter((role) =>
    role === roleFilter || group.some((r) => r.access === role)
  );
  const visible = matches.filter((r) => roleFilter === 'all' || r.access === roleFilter);
  const resetFilters = () => {
    setSearch('');
    setRoleFilter('all');
    setStatus('active');
  };

  const openAdd = () => {
    flushSync(() => setAdding(true));
    document.getElementById('st-name')?.focus({ preventScroll: true });
  };

  return (
    <VStack gap={4} className="form-stack">
      {/* Верхняя сводка команды + быстрая кнопка «Добавить» */}
      <VStack gap={3} className="t-panel p-4">
        <HStack vAlign="center" hAlign="between" gap={3}>
          <VStack gap={0.5}>
            <Text as="h2" size="lg" weight="bold" className="text-ink">
              Команда
            </Text>
          </VStack>
          {data.me.roles.length > 0 && (
            <PressButton type="button" onClick={openAdd} className="t-btn-primary !h-10 !rounded-full !px-3.5 text-sm">
              <UserPlus className="size-4" />
              Добавить
            </PressButton>
          )}
        </HStack>

        <SegmentedControl label="Статус сотрудника" size="sm" layout="fill" value={status}
          onChange={(value) => { setStatus(value); setRoleFilter('all'); }}>
          <SegmentedControlItem value="active" label={`Активные · ${active.length}`} />
          <SegmentedControlItem value="online" label={`В сети · ${online.length}`} />
          <SegmentedControlItem value="inactive" label={`Откл. · ${inactive.length}`} />
        </SegmentedControl>

          <HStack
            vAlign="center"
            gap={2}
            className="h-10 rounded-xl bg-fill px-3 ring-1 ring-transparent focus-within:bg-surface focus-within:ring-accent"
          >
            <Search className="size-4 shrink-0 text-muted" aria-hidden />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Имя, телефон или роль"
              aria-label="Поиск сотрудника"
              className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-faint focus:outline-none"
            />
            {search && (
              <PressButton
                type="button"
                onClick={() => setSearch('')}
                aria-label="Очистить поиск"
                className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted"
              >
                <X className="size-4" />
              </PressButton>
            )}
          </HStack>

        {(presentRoles.length > 1 || roleFilter !== 'all') && (
          <HStack gap={1.5} className="t-chips overflow-x-auto no-scrollbar">
            <PressButton
              type="button"
              aria-pressed={roleFilter === 'all'} onClick={() => setRoleFilter('all')}
              className={`min-h-10 shrink-0 rounded-full px-3 text-xs font-medium cursor-pointer transition-colors ${
                roleFilter === 'all' ? 'bg-accent text-white' : 'bg-fill text-muted'
              }`}
            >
              Все роли ({matches.length})
            </PressButton>
            {presentRoles.map((r) => {
              const count = matches.filter((s) => s.access === r).length;
              return (
                <PressButton
                  key={r}
                  type="button"
                  aria-pressed={roleFilter === r} onClick={() => setRoleFilter(roleFilter === r ? 'all' : r)}
                  className={`min-h-10 shrink-0 rounded-full px-3 text-xs font-medium cursor-pointer transition-colors ${
                    roleFilter === r ? 'bg-accent text-white' : 'bg-fill text-muted'
                  }`}
                >
                  {ACCESS_LABELS[r]} ({count})
                </PressButton>
              );
            })}
          </HStack>
        )}
      </VStack>

      {data.period && status !== 'inactive' && (
        <HStack hAlign="between" vAlign="center" gap={2} className="flex-wrap">
          <Text size="sm" weight="medium" className="text-muted">Работа за период</Text>
          <PeriodTabs value={period} onChange={onPeriod} fill={isPhone} />
        </HStack>
      )}
      <section className="form-box" aria-label="Сотрудники">
        {failed && (
          <HStack role="alert" className="form-item !min-h-0 text-xs text-warning">
            Нет связи с сервером, список мог устареть
          </HStack>
        )}

        {visible.length === 0 ? (
          <VStack hAlign="center" gap={2} className="px-4 py-8 text-center">
            <Text weight="medium" className="text-ink">
              {group.length ? 'Никого не найдено' : status === 'online' ? 'Сейчас никто не в сети' : 'Нет сотрудников в этой группе'}
            </Text>
            <PressButton type="button" className="t-btn-secondary" onClick={resetFilters}>Показать всех активных</PressButton>
          </VStack>
        ) : (
          visible.map((r) => {
            const lines = r.active && r.work ? workLines(r.work) : null;
            return (
              <PressButton
                key={r.id}
                type="button"
                onClick={() => onOpenCard(r.id)}
                className="form-choice !py-2.5"
                aria-label={`Сотрудник ${r.name}, ${ACCESS_LABELS[r.access]}, ${r.active ? presence(r) : 'отключён'}`}
              >
                <StaffAvatar name={r.name} photo={r.photo} role={r.access} online={r.online} off={!r.active} size="md" />

                <VStack as="span" gap={0.5} className="min-w-0 flex-1">
                  <HStack as="span" vAlign="center" gap={1.5} className="min-w-0">
                    <Text weight="medium" className="truncate text-base text-ink">{r.name}</Text>
                    {acc.staff?.id === r.id && <Text size="sm" className="shrink-0 text-xs text-muted">(вы)</Text>}
                  </HStack>
                  <HStack as="span" vAlign="center" gap={1.5} className="flex-wrap text-xs text-muted">
                    <Text size="sm" weight="medium" className={`rounded-md px-1.5 py-0.5 text-xs ${ROLE_BADGE_CLASS[r.access]}`}>
                      {ACCESS_LABELS[r.access]}
                    </Text>
                    {!r.active ? 'Доступ отключён' : r.phone || !r.needs_password ? (
                      <Text size="sm" className={r.online ? 'text-xs text-success font-medium' : 'text-xs text-muted'}>{presence(r)}</Text>
                    ) : (
                      <Text size="sm" className="text-xs text-warning">Вход не задан</Text>
                    )}
                  </HStack>
                </VStack>

                {r.active && r.work === null ? (
                  <Text size="sm" className="shrink-0 text-right text-xs text-warning">
                    {namesakes(r) ? 'тёзка' : 'общее имя'}
                  </Text>
                ) : lines && (
                  <VStack as="span" gap={0} className="max-w-2/5 shrink-0 text-right tabular-nums">
                    <Text size="sm" weight="semibold" className="text-ink">{lines.main}</Text>
                    {lines.rest.length > 0 && <Text size="sm" className="truncate text-xs text-muted">{lines.rest[0]}</Text>}
                  </VStack>
                )}
                <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden="true" />
              </PressButton>
            );
          })
        )}

      </section>

      {total && status !== 'inactive' && (
        <FormGroup>
          {other && other.sales > 0 && (
            <HStack vAlign="center" className="form-item">
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-ink">Остальные продажи</span>
                <span className="block text-xs text-muted">Имя продавца не записано или повторяется</span>
              </span>
              <span className="shrink-0 text-right text-sm tabular-nums text-muted">
                {other.sum !== undefined ? formatTenge(other.sum) : invoices(other.sales)}
              </span>
            </HStack>
          )}
          {onOpenReport ? (
            <LinkRow
              label="Все продажи команды"
              hint={total.sales > 0 ? `${invoices(total.sales)} ${when}` : `Накладных ${when} не было`}
              value={total.sum !== undefined ? <span className="font-semibold text-ink">{formatTenge(total.sum)}</span> : undefined}
              onClick={() => onOpenReport(period)}
            />
          ) : (
            <HStack vAlign="center" className="form-item">
              <span className="flex-1 text-sm text-ink">Все продажи команды</span>
              <span className="text-sm tabular-nums text-muted">{invoices(total.sales)}</span>
            </HStack>
          )}
        </FormGroup>
      )}

      <FormGroup>
        <LinkRow label="Журнал доступа" hint="Кто, кому и когда выдал или забрал доступ" onClick={onOpenJournal} />
      </FormGroup>

      {adding && (
        <NewStaffSheet
          me={data.me}
          onClose={() => setAdding(false)}
          onSaved={(title, detail) => {
            setAdding(false);
            resetFilters();
            onNotify('success', title, detail);
            onReload();
          }}
        />
      )}
    </VStack>
  );
}

/** Карточка сотрудника: крупное фото с заменой в 1 касание, быстрые кнопки, наглядные доступы и работа */
function StaffCard({
  row,
  isSelf,
  hasNamesake,
  period,
  onPeriod,
  orders,
  onOpenOrder,
  onEdit,
  onHistory,
  onSetActive,
  onPhotoUpdated,
  onNotify
}: {
  row: StaffRow;
  isSelf: boolean;
  hasNamesake: boolean;
  period: Period;
  onPeriod: (p: Period) => void;
  orders: Order[];
  onOpenOrder?: (order: Order) => void;
  onEdit: () => void;
  onHistory: () => void;
  onSetActive: (row: StaffRow, on: boolean) => void;
  onPhotoUpdated: () => void;
  onNotify: Notify;
}) {
  const [photoBusy, setPhotoBusy] = useState(false);
  const canEditPhoto = row.can_manage || isSelf;

  const uploadCardPhoto = async (dataUrl: string) => {
    setPhotoBusy(true);
    try {
      await apiFetch(`/api/staff/${row.id}/photo`, {
        method: 'POST',
        body: JSON.stringify({ data: dataUrl })
      });
      onNotify('success', 'Аватар сотрудника обновлён', row.name);
      onPhotoUpdated();
    } catch (err) {
      onNotify('error', 'Не удалось загрузить аватар', errText(err));
    } finally {
      setPhotoBusy(false);
    }
  };

  const removeCardPhoto = async () => {
    setPhotoBusy(true);
    try {
      await apiFetch(`/api/staff/${row.id}/photo`, { method: 'DELETE' });
      onNotify('info', 'Аватар удалён', row.name);
      onPhotoUpdated();
    } catch (err) {
      onNotify('error', 'Не удалось удалить аватар', errText(err));
    } finally {
      setPhotoBusy(false);
    }
  };

  const name = row.work ? row.name : '';
  const recent = useMemo(() => {
    if (!name) return [];
    const from = period === 'day' ? new Date().setHours(0, 0, 0, 0) : Date.now() - (period === 'week' ? 7 : 30) * 86_400_000;
    const inPeriod = (iso: string | null) => Boolean(iso) && Date.parse(iso!) >= from;
    return orders
      .filter((o) => o.status !== 'cancelled' && ((o.seller_name === name && inPeriod(o.created_at)) || (o.issued_by === name && inPeriod(o.issued_at))))
      .slice(0, 5);
  }, [orders, name, period]);

  const w = row.work;
  const has = (p: Perm) => row.perms.includes(p);

  return (
    <VStack gap={4} className="form-stack">
      {/* Шапка-профиль сотрудника в стиле Telegram / iOS */}
      <VStack hAlign="center" gap={3} className="t-panel px-4 pt-5 pb-4 text-center">
        <StaffPhotoPicker
          name={row.name}
          photo={row.photo}
          role={row.access}
          off={!row.active}
          disabled={!canEditPhoto}
          busy={photoBusy}
          onPick={uploadCardPhoto}
          onRemove={removeCardPhoto}
          onError={(message) => onNotify('error', message)}
        />

        <VStack hAlign="center" gap={1} className="max-w-full">
          <Text as="h2" size="lg" weight="bold" className="max-w-full truncate text-ink">
            {row.name}
            {isSelf ? ' (вы)' : ''}
          </Text>
          <HStack hAlign="center" vAlign="center" gap={2} className="flex-wrap">
            <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${ROLE_BADGE_CLASS[row.access]}`}>
              {ACCESS_LABELS[row.access]}
            </span>
            <Text size="sm" className={row.online && row.active ? 'text-success font-medium' : 'text-muted'}>
              {row.active ? presence(row) : 'отключён(а)'}
            </Text>
          </HStack>
          {row.phone && (
            <Text size="sm" hasTabularNumbers className="text-muted">
              {formatPhone(row.phone)}
            </Text>
          )}
        </VStack>

        {/* Быстрые действия в 1 нажатие, как в контактах iPhone */}
        <HStack hAlign="center" gap={2} className="w-full flex-wrap pt-1">
          {row.phone && (
            <PressLink
              href={`tel:+${row.phone}`}
              className="flex min-h-12 min-w-30 flex-1 basis-2/5 items-center justify-center gap-2 rounded-2xl bg-fill px-2 py-2 text-sm font-medium text-accent"
            >
              <Phone className="size-4" />
              Позвонить
            </PressLink>
          )}
          {row.phone && !isSelf && (
            <PressLink
              href={`https://wa.me/${row.phone}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-12 min-w-30 flex-1 basis-2/5 items-center justify-center gap-2 rounded-2xl bg-fill px-2 py-2 text-sm font-medium text-success"
            >
              <MessageCircle className="size-4" />
              WhatsApp
            </PressLink>
          )}
          {row.can_manage && (
            <PressButton
              type="button"
              onClick={onEdit}
              className="flex min-h-12 min-w-30 flex-1 basis-2/5 items-center justify-center gap-2 rounded-2xl bg-fill px-2 py-2 text-sm font-medium text-accent"
            >
              <SlidersHorizontal className="size-4" />
              Доступы
            </PressButton>
          )}
          <PressButton
            type="button"
            onClick={onHistory}
            className="flex min-h-12 min-w-30 flex-1 basis-2/5 items-center justify-center gap-2 rounded-2xl bg-fill px-2 py-2 text-sm font-medium text-ink"
          >
            <History className="size-4" />
            Журнал
          </PressButton>
        </HStack>
      </VStack>

      {/* Наглядные чипы открытых доступов */}
      <FormGroup title="Права доступа" note={row.can_manage ? undefined : row.cannot_manage_reason}>
        <VStack gap={2} className="px-4 py-3.5">
          {row.access === 'owner' ? (
            <Text size="sm" className="text-ink">
              Полный доступ владельца ко всем разделам, ценам, отчётам и настройкам.
            </Text>
          ) : row.perms.length > 0 ? (
            <HStack gap={1.5} className="flex-wrap">
              {row.perms.map((p) => (
                <span
                  key={p}
                  className="inline-flex items-center rounded-lg bg-fill px-2.5 py-1 text-xs font-medium text-ink"
                >
                  {PERM_INFO[p].label}
                </span>
              ))}
            </HStack>
          ) : (
            <Text size="sm" className="text-muted">
              Открыт только просмотр каталога товаров
            </Text>
          )}
        </VStack>
        {row.can_manage && <LinkRow label="Изменить профиль и права" onClick={onEdit} />}
        <LinkRow label="История изменений доступа" onClick={onHistory} />
      </FormGroup>

      {w && (
        <VStack gap={3}>
          <PeriodTabs value={period} onChange={onPeriod} fill />
          <FormGroup title="Работа за период">
            {(has('sales') || w.sales > 0) && (
              <WorkRow
                label="Продажи"
                hint={w.sum !== undefined && w.sales > 0 ? invoices(w.sales) : undefined}
                value={w.sum !== undefined ? formatTenge(w.sum) : invoices(w.sales)}
              />
            )}
            {(has('warehouse') || w.issued > 0) && <WorkRow label="Выдача со склада" value={invoices(w.issued)} />}
            {(has('receiving') || w.receipts > 0) && <WorkRow label="Приёмка товара" value={receiptsText(w.receipts)} />}
          </FormGroup>
        </VStack>
      )}

      {w === null && Boolean(row.active) && (
        <VStack className="rounded-2xl bg-surface px-4 py-3 text-sm text-muted">
          {hasNamesake
            ? 'Так же зовут другого сотрудника, поэтому продажи не разделить. Измените одно из имён: прежние продажи останутся общими, а новые программа посчитает отдельно.'
            : 'Недавно так же звали другого сотрудника. Цифры появятся, когда в выбранный срок не войдут дни с общим именем.'}
        </VStack>
      )}

      {recent.length > 0 && (
        <FormGroup title="Последние накладные">
          {recent.map((o) => {
            const inner = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">
                    <span className="font-semibold tabular-nums">{o.order_number}</span> {o.client_name}
                  </span>
                  <span className="block text-xs tabular-nums text-muted">
                    {o.seller_name === row.name ? `продажа ${whenInline(o.created_at)}` : `выдача ${whenInline(o.issued_at)}`}
                  </span>
                </span>
                <span className="max-w-[45%] shrink-0 truncate text-sm tabular-nums text-ink">
                  {formatTenge(o.total_amount)}
                </span>
              </>
            );
            return onOpenOrder ? (
              <PressButton key={o.id} type="button" onClick={() => onOpenOrder(o)} className="form-choice">
                {inner}
                <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden="true" />
              </PressButton>
            ) : (
              <HStack key={o.id} vAlign="center" className="form-item">
                {inner}
              </HStack>
            );
          })}
        </FormGroup>
      )}

      {row.can_manage && (Boolean(row.active) || row.phone) && (
        <FormGroup>
          <PressButton
            type="button"
            onClick={() => onSetActive(row, !row.active)}
            className={`form-more justify-center font-medium ${row.active ? 'text-danger' : 'text-accent'}`}
          >
            {row.active ? 'Отключить сотрудника' : 'Включить сотрудника снова'}
          </PressButton>
        </FormGroup>
      )}
    </VStack>
  );
}

const WorkRow = ({ label, hint, value }: { label: string; hint?: string; value: string }) => (
  <HStack vAlign="center" className="form-item">
    <span className="min-w-0 flex-1">
      <span className="block text-sm text-ink">{label}</span>
      {hint && <span className="block text-xs tabular-nums text-muted">{hint}</span>}
    </span>
    <span className="shrink-0 text-right text-sm font-semibold tabular-nums text-ink">{value}</span>
  </HStack>
);

/** Первая настройка: владелец задаёт свой номер, фото и пароль */
function OwnerSetup({
  onNotify,
  onDone,
  onDirtyChange
}: {
  onNotify: Notify;
  onDone: (token: string, staff: StaffMember) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [photo, setPhoto] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  useReportDirty(Boolean(name || phone || pw || pw2 || photo), onDirtyChange);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || preparing) return;
    if (!name.trim()) return setError('Введите ваше имя');
    if (phone.length !== 10) return setError('В номере нужно 10 цифр после +7');
    const problem = passwordProblem(pw) || (pw ? null : 'придумайте пароль');
    if (problem) return setError(`Пароль: ${problem.toLowerCase()}`);
    if (pw !== pw2) return setError('Пароли не совпадают');
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ staff: StaffMember; token?: string }>('/api/staff', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          phone: `7${phone}`,
          access: 'owner',
          password: pw,
          ...(photo ? { photo } : {})
        })
      });
      onNotify('success', 'Вход по телефону включён', 'Теперь добавьте сотрудников');
      if (res.token) onDone(res.token, res.staff);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="form-stack">
      <StaffPhotoPicker
        name={name || 'В'}
        photo={photo}
        role="owner"
        onPreparing={setPreparing}
        busy={busy}
        onPick={setPhoto}
        onRemove={() => setPhoto('')}
        onError={(msg) => onNotify('error', 'Аватар не выбран', msg)}
      />

      <FormGroup
        title="Вход владельца"
        note="Задайте свой вход — и каждый сотрудник будет заходить по своему номеру и паролю со своими доступами."
      >
        <FormRow label="Ваше имя" htmlFor="own-name">
          <input
            id="own-name"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 60))}
            placeholder="Айдар"
            className="t-input w-full"
            autoComplete="name"
          />
        </FormRow>
        <FormRow label="Телефон" htmlFor="own-phone" note={phoneProblem(phone) || undefined} noteTone={phoneProblem(phone) ? 'danger' : 'muted'}>
          <PhoneInput id="own-phone" value={phone} onChange={setPhone} />
        </FormRow>
        <FormRow label="Пароль" htmlFor="own-pw" note={passwordGuide(pw).text} noteTone={passwordGuide(pw).tone}>
          <PasswordInput id="own-pw" value={pw} onChange={setPw} autoComplete="new-password" />
        </FormRow>
        <FormRow
          label="Ещё раз"
          htmlFor="own-pw2"
          note={pw2.length > 0 && pw !== pw2 ? 'Пароли не совпадают' : undefined}
          noteTone="danger"
        >
          <PasswordInput id="own-pw2" value={pw2} onChange={setPw2} autoComplete="new-password" placeholder="Повторите" />
        </FormRow>
      </FormGroup>

      {error && (
        <p role="alert" className="px-4 text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <PressButton type="submit" disabled={busy || preparing} className="t-btn-primary w-full sm:w-auto">
        {busy ? 'Включаем…' : 'Включить вход по телефону'}
      </PressButton>
    </form>
  );
}

/** Данные сотрудника: фото, имя, номер, роль, сгруппированные доступы, новый пароль */
function useStaffForm(
  row: StaffRow | null,
  me: StaffList['me'],
  onSaved: (title: string, detail?: string) => void,
  opts?: { onPhotoChanged?: () => void; onNotify?: Notify }
) {
  const isNew = !row;
  const locked = Boolean(row && !row.can_manage);
  const off = Boolean(row && !row.active);
  const [showHints, setShowHints] = useState(false);
  const [review, setReview] = useState(false);
  const [profileOpen, setProfileOpen] = useState(true);
  const roleChoices = me.roles.length ? me.roles : (['warehouse'] as AccessLevel[]);
  const initialRole: AccessLevel = row?.access ?? (roleChoices.includes('warehouse') ? 'warehouse' : roleChoices[0]);

  const [name, setName] = useState(row?.name ?? '');
  const [phone, setPhone] = useState(row?.phone ? row.phone.slice(1) : '');
  const [preparing, setPreparing] = useState(false);
  const [photo, setPhoto] = useState(row?.photo ?? '');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [role, setRole] = useState<AccessLevel>(initialRole);
  const [perms, setPerms] = useState<Set<Perm>>(
    () => new Set(row ? row.perms : ROLE_PRESETS[initialRole].filter((p) => me.perms.includes(p)))
  );
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const roles = ROLE_ORDER.filter((r) => roleChoices.includes(r) || r === row?.access);

  const pickRole = (r: AccessLevel) => {
    if (r === role) return;
    setRole(r);
    setPerms(new Set(ROLE_PRESETS[r].filter((p) => me.perms.includes(p))));
  };

  const lockReason = (p: Perm): string | null => {
    if (p === 'staff' && role !== 'admin') return 'Только для администратора';
    if (!me.perms.includes(p)) return 'У вас нет этого права';
    return null;
  };

  const dependencies: Partial<Record<Perm, string>> = {
    chat: perms.has('manage_partners') ? 'Сначала отключите управление партнёрами' : undefined,
    costs: perms.has('prices') ? 'Сначала отключите право «Цены и учёт»' : undefined
  };

  const togglePerm = (p: Perm) => {
    setPerms((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else {
        next.add(p);
        if (p === 'prices') next.add('costs');
        if (p === 'manage_partners') next.add('chat');
      }
      return next;
    });
  };

  const selectAllAvailable = () => {
    const allAllowed = ALL_PERMS.filter((p) => me.perms.includes(p) && (p !== 'staff' || role === 'admin'));
    setPerms(new Set(allAllowed));
  };

  const resetRolePreset = () => {
    setPerms(new Set(ROLE_PRESETS[role].filter((p) => me.perms.includes(p))));
  };

  const handlePickPhoto = async (dataUrl: string) => {
    if (isNew) {
      setPhoto(dataUrl);
      return;
    }
    setPhotoBusy(true);
    try {
      const res = await apiFetch<{ staff: StaffMember }>(`/api/staff/${row.id}/photo`, {
        method: 'POST',
        body: JSON.stringify({ data: dataUrl })
      });
      setPhoto(res.staff.photo || dataUrl);
      opts?.onPhotoChanged?.();
      opts?.onNotify?.('success', 'Аватар сохранён', row.name);
    } catch (err) {
      opts?.onNotify?.('error', 'Не удалось сохранить аватар', errText(err));
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleRemovePhoto = async () => {
    if (isNew) {
      setPhoto('');
      return;
    }
    setPhotoBusy(true);
    try {
      await apiFetch(`/api/staff/${row.id}/photo`, { method: 'DELETE' });
      setPhoto('');
      opts?.onPhotoChanged?.();
      opts?.onNotify?.('info', 'Аватар удалён', row.name);
    } catch (err) {
      opts?.onNotify?.('error', 'Не удалось удалить аватар', errText(err));
    } finally {
      setPhotoBusy(false);
    }
  };

  const effective: Perm[] =
    role === 'owner' ? [...ALL_PERMS] : ALL_PERMS.filter((p) => perms.has(p) && (p !== 'staff' || role === 'admin'));
  const [initial] = useState(() => ({ name, phone, role, perms: effective }));
  const granted = effective.filter((p) => !initial.perms.includes(p));
  const revoked = initial.perms.filter((p) => !effective.includes(p));
  const changeCount = granted.length + revoked.length + Number(role !== initial.role);
  const accessChanged = changeCount > 0;
  const isDirty =
    Boolean(pw) ||
    (isNew && Boolean(photo)) ||
    name !== initial.name ||
    phone !== initial.phone ||
    accessChanged;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || locked || photoBusy || preparing) return;
    if (!name.trim() || phone.length !== 10 || (pw && passwordProblem(pw))) setProfileOpen(true);
    if (!name.trim()) return setError('Введите имя сотрудника');
    if (phone.length !== 10) return setError('В номере нужно 10 цифр после +7');
    if (isNew || pw) {
      const problem = passwordProblem(pw) || (pw ? null : 'придумайте пароль для сотрудника');
      if (problem) return setError(`Пароль: ${problem.toLowerCase()}`);
    }
    setBusy(true);
    setError('');
    const body = {
      name: name.trim(),
      phone: `7${phone}`,
      access: role,
      perms: effective,
      ...(pw ? { password: pw } : {}),
      ...(isNew && photo ? { photo } : {})
    };
    try {
      if (isNew) {
        await apiFetch('/api/staff', { method: 'POST', body: JSON.stringify(body) });
        onSaved('Сотрудник добавлен', `${name.trim()} входит по номеру ${formatPhone(`7${phone}`)}. Пароль сообщите лично`);
      } else {
        await apiFetch(`/api/staff/${row.id}`, {
          method: 'PUT',
          body: JSON.stringify({ ...body, ...(off ? { active: true } : {}) })
        });
        onSaved(
          'Сотрудник сохранён',
          pw || accessChanged || `7${phone}` !== row.phone
            ? `${name.trim()} должен войти заново на своих устройствах`
            : name.trim()
        );
      }
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const pwInfo = passwordGuide(pw, !isNew);
  const profile = (
    <VStack gap={3} id="staff-profile" hidden={!profileOpen}>
      <StaffPhotoPicker
        name={name || 'С'}
        photo={photo}
        role={role}
        disabled={locked}
        busy={photoBusy || busy}
        onPreparing={setPreparing}
        onPick={handlePickPhoto}
        onRemove={handleRemovePhoto}
        onError={setError}
      />

      <FormGroup
        title={isNew ? "Профиль и вход" : undefined}
        note={row?.needs_password && !pw
          ? 'Сотрудник входит по PIN. Задайте пароль, чтобы заменить PIN.'
          : pw ? pwInfo.text : isNew ? 'Для входа нужны номер телефона и пароль от 6 символов.' : undefined}
      >
        <FormRow label="Имя" htmlFor="st-name">
          <input
            id="st-name"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 60))}
            placeholder="Ерлан"
            className="t-input w-full"
            autoComplete="off"
          />
        </FormRow>
        <FormRow label="Телефон" htmlFor="st-phone" note={phoneProblem(phone) || undefined} noteTone={phoneProblem(phone) ? 'danger' : 'muted'}>
          <PhoneInput id="st-phone" value={phone} onChange={setPhone} />
        </FormRow>
        {!locked && (
          <FormRow label="Пароль" htmlFor="st-pw">
            <PasswordInput
              id="st-pw"
              value={pw}
              onChange={setPw}
              autoComplete="new-password"
              placeholder={isNew ? 'От 6 символов' : 'Не менять'}
            />
          </FormRow>
        )}
      </FormGroup>
      {row && <ScreenNote>{`Добавлен ${whenInline(row.created_at)}${row.created_by_name ? `, ${row.created_by_name}` : ''}`}</ScreenNote>}
    </VStack>
  );

  const form = (
    <form id="staff-form" noValidate onSubmit={save} className="form-stack">
      {locked && (
        <VStack className="rounded-2xl bg-surface px-4 py-3 text-sm text-muted">
          {row?.cannot_manage_reason || 'Менять этого сотрудника вам нельзя'}
        </VStack>
      )}

      <fieldset disabled={locked} className="form-stack min-w-0">
        {row && (
          <PressButton type="button" disabled={preparing || photoBusy} aria-expanded={profileOpen} aria-controls="staff-profile"
            onClick={() => setProfileOpen(!profileOpen)}
            className="form-choice form-box !gap-2">
            {!profileOpen && <StaffAvatar name={name || row.name} photo={photo} role={role} />}
            <VStack as="span" gap={0.5} className="min-w-0 flex-1">
              <Text weight="semibold" className="break-words text-base text-ink">{name || row.name}</Text>
              <Text size="sm" className="text-xs text-muted">{profileOpen ? ACCESS_LABELS[role] : phone ? formatPhone(`7${phone}`) : 'Укажите телефон'}</Text>
            </VStack>
            <HStack as="span" gap={1} vAlign="center" className="shrink-0 text-sm text-accent">
              {profileOpen ? 'Свернуть' : 'Профиль'}
              {profileOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </HStack>
          </PressButton>
        )}
        {profile}

        <FormGroup note={role === 'owner' ? ACCESS_HINTS.owner : undefined}>
          <FormRow label="Роль" htmlFor="staff-role">
            <Select id="staff-role" ariaLabel="Роль" title="Роль сотрудника"
              value={role} onChange={pickRole} className="w-full"
              options={roles.map((r) => ({ value: r, label: ACCESS_LABELS[r], hint: ACCESS_HINTS[r] }))} />
          </FormRow>
        </FormGroup>

        {role !== 'owner' && (
          <VStack gap={4}>
            <HStack vAlign="center" hAlign="between" gap={2} className="px-1">
              <Text as="h3" weight="semibold" className="text-lg text-ink">Права доступа</Text>
              <PressButton type="button" aria-pressed={showHints} onClick={() => setShowHints(!showHints)}
                className="flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-surface px-3 text-sm text-accent aria-pressed:bg-accent aria-pressed:text-white">
                {showHints ? <Check className="size-4" /> : <Info className="size-4" />} Пояснения
              </PressButton>
            </HStack>

            {PERM_GROUPS.map((group) => (
              <FormGroup key={group.title} title={group.title} className="staff-permissions">
                {group.perms.map((p) => (
                  <PermissionRow key={p} perm={p} checked={effective.includes(p)} reason={lockReason(p)} dependency={dependencies[p]}
                    showHint={showHints} onToggle={() => togglePerm(p)} />
                ))}
              </FormGroup>
            ))}
            {!locked && (
              <HStack gap={2}>
                <PressButton type="button" onClick={resetRolePreset}
                  aria-label="Восстановить права по роли"
                  className="flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-surface px-2 text-sm font-medium text-ink">
                  <RotateCcw className="size-4 shrink-0" />
                  По роли
                </PressButton>
                <PressButton type="button" onClick={selectAllAvailable}
                  aria-label="Включить все доступные права"
                  className="flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-surface px-2 text-sm font-medium text-accent">
                  <CheckCheck className="size-4 shrink-0" />
                  Включить все
                </PressButton>
              </HStack>
            )}
          </VStack>
        )}
        {row && !locked && (
          <PressButton type="button" className="form-box form-choice disabled:cursor-default"
            disabled={!accessChanged} onClick={() => setReview(true)}>
            <Text className="flex-1 text-ink">Изменения прав</Text>
            <Text hasTabularNumbers className={accessChanged ? 'text-accent' : 'text-muted'}>
              {accessChanged ? changeCount : 'Нет'}
            </Text>
            <ChevronRight className="size-4 text-muted" />
          </PressButton>
        )}
      </fieldset>

      {review && (
        <TarmaqModal open grouped title="Изменения прав" subtitle={name} onClose={() => setReview(false)}
          footer={
            <>
              <PressButton type="button" className="t-btn-secondary" onClick={() => {
                setRole(initial.role);
                setPerms(new Set(initial.perms));
                setReview(false);
              }}>Отменить изменения</PressButton>
              <PressButton type="button" className="t-btn-primary" onClick={() => setReview(false)}>К настройкам</PressButton>
            </>
          }>
          <VStack gap={4} className="staff-review">
            {role !== initial.role && (
              <FormGroup title="Роль">
                <Text className="block px-4 py-3 text-ink">{ACCESS_LABELS[initial.role]} → {ACCESS_LABELS[role]}</Text>
              </FormGroup>
            )}
            {[{ title: 'Получит доступ', list: granted }, { title: 'Потеряет доступ', list: revoked }].map(({ title, list }) =>
              list.length > 0 && (
                <FormGroup key={title} title={title}>
                  {list.map((p) => <Text key={p} className="form-item text-ink">{PERM_INFO[p].label}</Text>)}
                </FormGroup>
              )
            )}
          </VStack>
        </TarmaqModal>
      )}

      {error && (
        <p role="alert" className="px-4 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </form>
  );

  const submitLabel = busy ? 'Сохраняем…' : isNew ? 'Добавить сотрудника' : off ? 'Включить и сохранить' : 'Сохранить изменения';
  return { form, busy: busy || photoBusy || preparing, locked, isDirty, submitLabel };
}

/** «Новый сотрудник» — удобная шторка с фото, ролью и доступами */
function NewStaffSheet({
  me,
  onClose,
  onSaved
}: {
  me: StaffList['me'];
  onClose: () => void;
  onSaved: (title: string, detail?: string) => void;
}) {
  const { form, busy, submitLabel } = useStaffForm(null, me, onSaved);
  return (
    <TarmaqModal
      open
      grouped
      onClose={onClose}
      title="Новый сотрудник"
      maxWidthClass="max-w-lg"
      footer={
        <>
          <PressButton type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </PressButton>
          <PressButton type="submit" form="staff-form" disabled={busy} className="t-btn-primary">
            {submitLabel}
          </PressButton>
        </>
      }
    >
      {form}
    </TarmaqModal>
  );
}

/** «Настройка доступа» — полноэкранный экран с фото и галочкой сохранения в шапке */
function StaffEdit({
  row,
  me,
  onDirtyChange,
  onBusyChange,
  onPhotoChanged,
  onNotify,
  onSaved
}: {
  row: StaffRow;
  me: StaffList['me'];
  onDirtyChange: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  onPhotoChanged: () => void;
  onNotify: Notify;
  onSaved: (title: string, detail?: string) => void;
}) {
  const { form, busy, locked, isDirty, submitLabel } = useStaffForm(row, me, onSaved, {
    onPhotoChanged,
    onNotify
  });
  useReportDirty(isDirty, onDirtyChange);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  return (
    <VStack gap={4}>
      {form}
      {!locked && (
        <HStack hAlign="end">
          <PressButton type="submit" form="staff-form" disabled={busy || (!isDirty && Boolean(row.active))} className="t-btn-primary t-btn-lg w-full sm:w-auto">
            {!busy && <Check className="size-5" />}
            {submitLabel}
          </PressButton>
        </HStack>
      )}
    </VStack>
  );
}

/* ───── Журнал доступа ───── */

const ACTION_TITLE: Record<string, string> = {
  setup_owner: 'включён вход по телефону',
  created: 'добавлен',
  access_changed: 'изменены доступы',
  profile_changed: 'изменены имя или номер',
  password_reset: 'задан новый пароль',
  password_changed_self: 'сменил(а) свой пароль',
  credentials_set: 'перешёл(ла) с PIN на телефон и пароль',
  deactivated: 'отключён',
  activated: 'снова включён',
  login: 'вход',
  login_failed: 'неудачная попытка входа'
};

const DANGER_ACTIONS = new Set(['deactivated', 'login_failed']);

function deviceName(ua: string | null): string {
  if (!ua) return '';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Mac OS/i.test(ua)) return 'Mac';
  if (/Linux/i.test(ua)) return 'Linux';
  if (/node/i.test(ua)) return '';
  return 'другое устройство';
}

const dayTitle = (iso: string) => {
  const when = whenInline(iso).split(',')[0];
  if (when === 'сегодня') return 'Сегодня';
  if (when === 'вчера') return 'Вчера';
  const d = new Date(iso);
  return formatDay(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
};

function AuditJournal({ staff, startWith }: { staff: StaffRow[]; startWith: number }) {
  const [staffId, setStaffId] = useState(startWith);
  const [withLogins, setWithLogins] = useState(false);
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [failed, setFailed] = useState(false);

  const query = useCallback(
    (before?: number) => {
      const qs = new URLSearchParams({ limit: '50' });
      if (before) qs.set('before', String(before));
      if (staffId) qs.set('target_id', String(staffId));
      if (withLogins) qs.set('logins', '1');
      return apiFetch<{ entries: AuditEntry[]; has_more: boolean }>(`/api/staff/audit?${qs.toString()}`);
    },
    [staffId, withLogins]
  );

  useEffect(() => {
    let alive = true;
    setFailed(false);
    query()
      .then((r) => {
        if (!alive) return;
        setEntries(r.entries);
        setHasMore(r.has_more);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [query]);

  const more = () => {
    const last = entries?.[entries.length - 1];
    if (!last) return;
    query(last.id)
      .then((r) => {
        setEntries((prev) => [...(prev || []), ...r.entries]);
        setHasMore(r.has_more);
      })
      .catch(() => setFailed(true));
  };

  const options = useMemo(
    () => [{ value: 0, label: 'Все сотрудники' }, ...staff.map((s) => ({ value: s.id, label: s.active ? s.name : `${s.name} (отключён)` }))],
    [staff]
  );

  const days: { title: string; items: AuditEntry[] }[] = [];
  for (const e of entries || []) {
    const title = dayTitle(e.at);
    const last = days[days.length - 1];
    if (last?.title === title) last.items.push(e);
    else days.push({ title, items: [e] });
  }

  return (
    <VStack gap={4} className="form-stack">
      <ScreenNote>Записи нельзя изменить или удалить</ScreenNote>
      <FormGroup>
        <FormRow label="Сотрудник">
          <Select ariaLabel="Чей журнал" title="Сотрудник" value={staffId} options={options} onChange={setStaffId} className="w-full" />
        </FormRow>
        <FormRow label="Показывать входы">
          <Switch label="Показывать входы" isLabelHidden value={withLogins} onChange={setWithLogins} />
        </FormRow>
      </FormGroup>
      {failed && (
        <VStack className="form-box px-4 py-4 text-center" gap={1} role="alert">
          <Text weight="semibold" className="text-ink">
            Не удалось загрузить журнал действий
          </Text>
          <Text size="sm" className="text-muted">
            Проверьте подключение к Wi-Fi склада и обновите страницу.
          </Text>
        </VStack>
      )}
      {!entries && !failed && (
        <VStack className="form-box">
          <InlineListSkeleton label="Загружаем журнал событий…" rows={4} />
        </VStack>
      )}
      {entries && entries.length === 0 && (
        <VStack className="form-box px-4 py-6 text-center" gap={1}>
          <Text weight="semibold" className="text-ink">
            Записей по выбранному фильтру пока нет
          </Text>
          <Text size="sm" className="text-muted">
            Выберите «Все сотрудники» или включите показ входов выше.
          </Text>
        </VStack>
      )}
      {days.map((d) => (
        <FormGroup key={`${d.title}-${d.items[0].id}`} title={d.title}>
          {d.items.map((e) => (
            <AuditItem key={e.id} e={e} />
          ))}
        </FormGroup>
      ))}
      {hasMore && (
        <PressButton type="button" onClick={more} className="t-btn-secondary self-center !bg-surface">
          Показать ещё
        </PressButton>
      )}
    </VStack>
  );
}

function AuditItem({ e }: { e: AuditEntry }) {
  const selfAction = e.actor_id !== null && e.actor_id === e.target_id;
  const target = e.target_name || (e.target_phone ? formatPhone(e.target_phone) : 'Сотрудник');
  const added = (e.after?.perms || []).filter((p) => !(e.before?.perms || []).includes(p));
  const removed = (e.before?.perms || []).filter((p) => !(e.after?.perms || []).includes(p));
  const roleChanged = e.before?.role && e.after?.role && e.before.role !== e.after.role;
  const profile = ['profile_changed', 'credentials_set', 'password_changed_self'].includes(e.action) && e.before && e.after;
  const by = !selfAction && e.actor_name ? e.actor_name : '';
  const foot = [by, e.note, deviceName(e.device), e.ip].filter(Boolean).join(', ');

  return (
    <HStack vAlign="start" className="form-item !items-start">
      <VStack gap={1} className="min-w-0 flex-1">
        <Text size="sm" className={DANGER_ACTIONS.has(e.action) ? 'text-danger' : 'text-ink'}>
          <span className="font-semibold">{target}</span>: {ACTION_TITLE[e.action] || e.action}
        </Text>
        {(e.action === 'created' || e.action === 'setup_owner') && e.after && (
          <Text size="sm" className="text-xs text-muted">
            {[e.after.role ? ACCESS_LABELS[e.after.role] : '', e.after.phone ? formatPhone(e.after.phone) : ''].filter(Boolean).join(', ')}
            {e.after.perms && e.after.role !== 'owner' && (
              <span className="block">
                Открыто: {e.after.perms.length ? e.after.perms.map((p) => PERM_INFO[p]?.label || p).join(', ') : 'только просмотр товаров'}
              </span>
            )}
          </Text>
        )}
        {e.action === 'access_changed' && (
          <Text size="sm" className="text-xs text-muted">
            {roleChanged && (
              <span className="block">
                Роль была «{ACCESS_LABELS[e.before!.role!]}», стала «{ACCESS_LABELS[e.after!.role!]}»
              </span>
            )}
            {added.length > 0 && (
              <span className="block text-success">Открыто: {added.map((p) => PERM_INFO[p]?.label || p).join(', ')}</span>
            )}
            {removed.length > 0 && (
              <span className="block text-danger">Закрыто: {removed.map((p) => PERM_INFO[p]?.label || p).join(', ')}</span>
            )}
          </Text>
        )}
        {profile && (
          <Text size="sm" hasTabularNumbers className="text-xs text-muted">
            {e.before!.name !== undefined && e.before!.name !== e.after!.name && (
              <span className="block">
                Имя было «{e.before!.name}», стало «{e.after!.name}»
              </span>
            )}
            {e.before!.phone !== e.after!.phone && (
              <span className="block">
                {e.before!.phone
                  ? `Был номер ${formatPhone(e.before!.phone)}, стал ${formatPhone(e.after!.phone)}`
                  : `Номер ${formatPhone(e.after!.phone)}`}
              </span>
            )}
          </Text>
        )}
        {foot && <Text size="sm" className="break-words text-xs text-muted">{foot}</Text>}
      </VStack>
      <span className="shrink-0 text-xs tabular-nums text-muted" title={new Date(e.at).toLocaleString('ru-RU')}>
        {formatShortTime(e.at)}
      </span>
    </HStack>
  );
}
