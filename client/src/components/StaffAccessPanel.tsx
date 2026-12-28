import { flushSync } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import { VStack } from '@astryxdesign/core/VStack';
import { Check, ChevronRight, UserPlus } from 'lucide-react';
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
import { FormGroup, FormMore, FormRow, LinkRow, TarmaqModal, useIsPhone } from './ui';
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

const errText = (err: unknown) => (err instanceof Error ? err.message : 'Повторите ещё раз');

const Avatar = ({ name, off = false, online = false }: { name: string; off?: boolean; online?: boolean }) => (
  <span
    className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[15px] font-bold ${
      off ? 'bg-fill text-muted' : 'bg-accent-soft text-accent'
    }`}
  >
    {name.trim().charAt(0).toUpperCase()}
    {online && <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-success ring-2 ring-surface" />}
  </span>
);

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

/** Список ещё не пришёл или не пришёл совсем */
function StaffPending({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return failed ? (
    <div className="t-panel px-4 py-10 text-center text-[15px] text-muted space-y-2">
      <p className="font-semibold text-ink">Не удалось загрузить список сотрудников</p>
      <p className="text-[14px]">Нет ответа от складского компьютера. Проверьте подключение к Wi-Fi и повторите попытку.</p>
      <button type="button" onClick={onRetry} className="t-btn-secondary mt-2">
        Повторить загрузку
      </button>
    </div>
  ) : (
    <div className="form-box">
      <InlineListSkeleton label="Загружаем сотрудников…" rows={4} />
    </div>
  );
}

/**
 * Экраны «Сотрудников» для общего стека настроек: список → карточка → данные или журнал.
 * path — часть адреса после /settings: ['staff'], ['staff','5'], ['staff','5','edit'], ['staff','5','log'], ['staff','log'].
 * Данные общие для всех экранов, поэтому карточка открывается сразу, без повторной загрузки.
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

  // Ответы могут прийти не по порядку: показываем только последний запрошенный
  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    apiFetch<StaffList>(`/api/staff?period=${period}`)
      .then((r) => {
        if (mine !== asked.current) return;
        setData(r);
        setFailed(false);
      })
      // Связь пропала на секунду — список остаётся на экране, а не пустеет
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
          // Следующий вход начинается с настроек, а не с чужой карточки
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

  // Сотрудника нет (старая ссылка) — остаёмся в списке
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
      />
    ) : (
      pending
    )
  });

  if (path[2] === 'log') screens.push(journal(`${cardKey}/log`, Number(path[1])));
  if (path[2] === 'edit') {
    screens.push({
      key: `${cardKey}/edit`,
      title: row?.name ?? 'Сотрудник',
      isDirty: editDirty,
      children:
        row && data ? (
          <StaffEdit
            row={row}
            me={data.me}
            onDirtyChange={setEditDirty}
            onSaved={(title, detail) => {
              popStackScreen(`${cardKey}/edit`);
              onNotify('success', title, detail);
              load();
            }}
          />
        ) : (
          pending
        )
    });
  }
  return screens;
}

/** Кто сейчас на связи, кто что сделал, доступы и журнал */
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
  const active = data.staff.filter((s) => s.active);
  const inactive = data.staff.filter((s) => !s.active);
  const onlineCount = active.filter((s) => s.online).length;
  const total = data.total;
  const when = period === 'day' ? 'сегодня' : `за ${PERIODS.find((p) => p.value === period)!.label}`;
  const other = data.other;

  return (
    <div className="form-stack">
      <section className="form-box" aria-labelledby="team-title">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 px-4 pt-3.5 pb-3">
          <h2 id="team-title" className="text-[17px] font-semibold leading-6 text-ink">
            Сотрудники
            {data.period && <span className="ml-2 text-[13px] font-normal text-muted">на связи {onlineCount} из {active.length}</span>}
          </h2>
          {data.period && (
            <div className="max-sm:w-full">
              <PeriodTabs value={period} onChange={onPeriod} fill={isPhone} />
            </div>
          )}
        </div>
        {failed && (
          <div role="alert" className="form-item !min-h-0 text-[13px] text-warning">
            Нет связи с сервером, список мог устареть
          </div>
        )}
        {active.map((r) => {
          const lines = r.work ? workLines(r.work) : null;
          return (
            <button key={r.id} type="button" onClick={() => onOpenCard(r.id)} className="form-choice" aria-label={`Сотрудник ${r.name}, ${presence(r)}`}>
              <Avatar name={r.name} online={r.online} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 text-[16px] text-ink">
                  <span className="truncate">{r.name}</span>
                  {acc.staff?.id === r.id && <span className="shrink-0 whitespace-pre text-muted"> (вы)</span>}
                </span>
                <span className="block text-[13px] leading-[18px] text-muted">
                  {ACCESS_LABELS[r.access]}
                  <span className="max-sm:hidden">, </span>
                  {r.phone || !r.needs_password ? (
                    <span className={`whitespace-nowrap max-sm:block ${r.online ? 'text-success' : ''}`}>{presence(r)}</span>
                  ) : (
                    <span className="text-warning max-sm:block">вход ещё не задан</span>
                  )}
                </span>
              </span>
              {r.work === null ? (
                <span className="shrink-0 text-right text-[13px] leading-[18px] text-warning">{namesakes(r) ? 'имя повторяется' : 'имя было общим'}</span>
              ) : (
                lines && (
                  <span className="max-w-[46%] shrink-0 text-right tabular-nums">
                    <span className="block text-[15px] font-semibold leading-5 text-ink">{lines.main}</span>
                    {lines.rest.length > 0 && (
                      <span className="block text-[13px] leading-[18px] text-muted">
                        {lines.rest[0]}
                        {/* На телефоне остальное — в карточке сотрудника */}
                        {lines.rest.length > 1 && <span className="max-sm:hidden">, {lines.rest.slice(1).join(', ')}</span>}
                      </span>
                    )}
                  </span>
                )
              )}
              <ChevronRight className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
            </button>
          );
        })}
        {data.me.roles.length > 0 && (
          <button type="button" onClick={() => {
            flushSync(() => setAdding(true));
            document.getElementById('st-name')?.focus({ preventScroll: true });
          }} className="form-more !min-h-[52px] text-accent">
            <span className="flex w-9 shrink-0 justify-center">
              <UserPlus className="h-5 w-5" />
            </span>
            Добавить сотрудника
          </button>
        )}
      </section>

      {total && (
        <FormGroup>
          {other && other.sales > 0 && (
            <div className="form-item">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] text-ink">Остальные продажи</span>
                <span className="block text-[13px] leading-[18px] text-muted">Имя продавца не записано или повторяется</span>
              </span>
              <span className="shrink-0 text-right text-[15px] tabular-nums text-muted">{other.sum !== undefined ? formatTenge(other.sum) : invoices(other.sales)}</span>
            </div>
          )}
          {onOpenReport ? (
            <LinkRow
              label="Все продажи"
              hint={total.sales > 0 ? `${invoices(total.sales)} ${when}` : `Накладных ${when} не было`}
              value={total.sum !== undefined ? <span className="font-semibold text-ink">{formatTenge(total.sum)}</span> : undefined}
              onClick={() => onOpenReport(period)}
            />
          ) : (
            <div className="form-item">
              <span className="flex-1 text-[15px] text-ink">Все продажи</span>
              <span className="text-[15px] tabular-nums text-muted">{invoices(total.sales)}</span>
            </div>
          )}
        </FormGroup>
      )}

      {inactive.length > 0 && (
        <FormMore storageKey="staff-off" label="Отключённые" summary={`${inactive.length} ${plural(inactive.length, 'человек', 'человека', 'человек')}`}>
          {inactive.map((r) => (
            <button key={r.id} type="button" onClick={() => onOpenCard(r.id)} className="form-choice" aria-label={`Отключённый сотрудник ${r.name}`}>
              <Avatar name={r.name} off />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] text-ink">{r.name}</span>
                <span className="block text-[13px] leading-[18px] text-muted">{ACCESS_LABELS[r.access]}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
            </button>
          ))}
        </FormMore>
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
            onNotify('success', title, detail);
            onReload();
          }}
        />
      )}
    </div>
  );
}

/** Карточка сотрудника: связаться, что сделал, последние накладные, что ему открыто */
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
  onSetActive
}: {
  row: StaffRow;
  isSelf: boolean;
  /** Прямо сейчас есть работающий сотрудник с тем же именем */
  hasNamesake: boolean;
  period: Period;
  onPeriod: (p: Period) => void;
  orders: Order[];
  onOpenOrder?: (order: Order) => void;
  onEdit: () => void;
  onHistory: () => void;
  onSetActive: (row: StaffRow, on: boolean) => void;
}) {
  const name = row.work ? row.name : '';
  // За то же время, что и цифры над ними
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
    <div className="form-stack">
      <ScreenNote>{`${ACCESS_LABELS[row.access]}, ${row.active ? presence(row) : 'отключён(а)'}`}</ScreenNote>
      {row.phone && (
        <FormGroup>
          <a href={`tel:+${row.phone}`} className="form-more">
            <span className="flex-1 text-ink">Телефон</span>
            <span className="tabular-nums text-accent">{formatPhone(row.phone)}</span>
          </a>
          {!isSelf && (
            <a href={`https://wa.me/${row.phone}`} target="_blank" rel="noopener noreferrer" className="form-more text-accent">
              Написать в WhatsApp
            </a>
          )}
        </FormGroup>
      )}

      {w && (
        <div className="space-y-3">
          <PeriodTabs value={period} onChange={onPeriod} fill />
          <FormGroup>
            {(has('sales') || w.sales > 0) && (
              <WorkRow label="Продажи" hint={w.sum !== undefined && w.sales > 0 ? invoices(w.sales) : undefined} value={w.sum !== undefined ? formatTenge(w.sum) : invoices(w.sales)} />
            )}
            {(has('warehouse') || w.issued > 0) && <WorkRow label="Выдача со склада" value={invoices(w.issued)} />}
            {(has('receiving') || w.receipts > 0) && <WorkRow label="Приёмка товара" value={receiptsText(w.receipts)} />}
          </FormGroup>
        </div>
      )}
      {w === null && Boolean(row.active) && (
        <div className="rounded-[14px] bg-surface px-4 py-3 text-[14px] leading-5 text-muted">
          {hasNamesake
            ? 'Так же зовут другого сотрудника, поэтому продажи не разделить. Измените одно из имён: прежние продажи останутся общими, а новые программа посчитает отдельно.'
            : 'Недавно так же звали другого сотрудника. Цифры появятся, когда в выбранный срок не войдут дни с общим именем.'}
        </div>
      )}

      {recent.length > 0 && (
        <FormGroup title="Последние накладные">
          {recent.map((o) => {
            const inner = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] text-ink">
                    <span className="font-semibold tabular-nums">{o.order_number}</span> {o.client_name}
                  </span>
                  <span className="block text-[13px] leading-[18px] tabular-nums text-muted">
                    {o.seller_name === row.name ? `продажа ${whenInline(o.created_at)}` : `выдача ${whenInline(o.issued_at)}`}
                  </span>
                </span>
                <span className="max-w-[45%] shrink-0 truncate text-[15px] tabular-nums text-ink">{formatTenge(o.total_amount)}</span>
              </>
            );
            return onOpenOrder ? (
              <button key={o.id} type="button" onClick={() => onOpenOrder(o)} className="form-choice">
                {inner}
                <ChevronRight className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
              </button>
            ) : (
              <div key={o.id} className="form-item">
                {inner}
              </div>
            );
          })}
        </FormGroup>
      )}

      <FormGroup title="Доступы" note={row.can_manage ? undefined : row.cannot_manage_reason}>
        <div className="px-4 py-3 text-[15px] leading-[21px] text-ink">
          {row.access === 'owner' ? 'Открыто всё, без ограничений' : row.perms.length ? row.perms.map((p) => PERM_INFO[p].label).join(', ') : 'Только просмотр товаров'}
        </div>
        {row.can_manage && <LinkRow label="Имя, номер, пароль и доступы" onClick={onEdit} />}
        <LinkRow label="История доступа" onClick={onHistory} />
      </FormGroup>

      {row.can_manage && (Boolean(row.active) || row.phone) && (
        <FormGroup>
          <button type="button" onClick={() => onSetActive(row, !row.active)} className={`form-more ${row.active ? 'text-danger' : 'text-accent'}`}>
            {row.active ? 'Отключить сотрудника' : 'Включить снова'}
          </button>
        </FormGroup>
      )}
    </div>
  );
}

const WorkRow = ({ label, hint, value }: { label: string; hint?: string; value: string }) => (
  <div className="form-item">
    <span className="min-w-0 flex-1">
      <span className="block text-[15px] text-ink">{label}</span>
      {hint && <span className="block text-[13px] leading-[18px] tabular-nums text-muted">{hint}</span>}
    </span>
    <span className="shrink-0 text-right text-[15px] font-semibold tabular-nums text-ink">{value}</span>
  </div>
);

/** Первая настройка: владелец задаёт свой номер и пароль — после этого все входят под собой */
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
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  useReportDirty(Boolean(name || phone || pw || pw2), onDirtyChange);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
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
        body: JSON.stringify({ name: name.trim(), phone: `7${phone}`, access: 'owner', password: pw })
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
    <form onSubmit={submit} noValidate>
      <FormGroup
        title="Вход владельца"
        note="Сейчас отчёты и прибыль видит любой, кто откроет приложение. Задайте свой вход, и каждый сотрудник будет входить по своему номеру и паролю. Пароль запомните. Если забудете, на складском компьютере в папке программы есть файл reset-owner.bat: он сбросит вход владельца."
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
        <FormRow label="Телефон" htmlFor="own-phone" note={phoneProblem(phone) || '10 цифр после +7'} noteTone={phoneProblem(phone) ? 'danger' : 'muted'}>
          <PhoneInput id="own-phone" value={phone} onChange={setPhone} />
        </FormRow>
        <FormRow stacked label="Пароль" htmlFor="own-pw" note={passwordGuide(pw).text} noteTone={passwordGuide(pw).tone}>
          <PasswordInput id="own-pw" value={pw} onChange={setPw} autoComplete="new-password" />
        </FormRow>
        <FormRow
          stacked
          label="Повторите пароль"
          htmlFor="own-pw2"
          note={pw2.length > 0 && pw !== pw2 ? 'Пароли не совпадают — введите тот же пароль' : undefined}
          noteTone="danger"
        >
          <PasswordInput id="own-pw2" value={pw2} onChange={setPw2} autoComplete="new-password" placeholder="Тот же пароль" />
        </FormRow>
      </FormGroup>
      <p role="alert" className="min-h-8 px-4 pt-3 text-sm font-medium text-danger">{error}</p>
      <button type="submit" disabled={busy} className="t-btn-primary mt-3 max-sm:w-full">
        {busy ? 'Включаем…' : 'Включить вход по телефону'}
      </button>
    </form>
  );
}

/** Данные сотрудника: имя, номер, роль, доступы поштучно, новый пароль */
function useStaffForm(row: StaffRow | null, me: StaffList['me'], onSaved: (title: string, detail?: string) => void) {
  const isNew = !row;
  const locked = Boolean(row && !row.can_manage);
  const off = Boolean(row && !row.active);
  const roleChoices = me.roles.length ? me.roles : (['warehouse'] as AccessLevel[]);
  const initialRole: AccessLevel = row?.access ?? (roleChoices.includes('warehouse') ? 'warehouse' : roleChoices[0]);
  const [name, setName] = useState(row?.name ?? '');
  const [phone, setPhone] = useState(row?.phone ? row.phone.slice(1) : '');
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

  /** Почему переключатель нельзя трогать, или null */
  const lockReason = (p: Perm): string | null => {
    if (p === 'staff' && role !== 'admin') return 'Только для администратора';
    if (!me.perms.includes(p)) return 'Этого доступа нет у вас';
    if (p === 'chat' && perms.has('manage_partners')) return 'Включается вместе с партнёрами';
    if (p === 'costs' && perms.has('prices')) return 'Включается вместе с ценами';
    return null;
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

  const effective: Perm[] =
    role === 'owner' ? [...ALL_PERMS] : ALL_PERMS.filter((p) => perms.has(p) && (p !== 'staff' || role === 'admin'));
  // С чем открыли форму: сравниваем с этим, а не со строкой списка — она обновляется сама
  const [initial] = useState(() => ({ name, phone, role, perms: effective.join() }));
  const isDirty =
    Boolean(pw) || name !== initial.name || phone !== initial.phone || role !== initial.role || effective.join() !== initial.perms;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || locked) return;
    if (!name.trim()) return setError('Введите имя');
    if (phone.length !== 10) return setError('В номере нужно 10 цифр после +7');
    if (isNew || pw) {
      const problem = passwordProblem(pw) || (pw ? null : 'придумайте пароль для сотрудника');
      if (problem) return setError(`Пароль: ${problem.toLowerCase()}`);
    }
    setBusy(true);
    setError('');
    const body = { name: name.trim(), phone: `7${phone}`, access: role, perms: effective, ...(pw ? { password: pw } : {}) };
    try {
      if (isNew) {
        await apiFetch('/api/staff', { method: 'POST', body: JSON.stringify(body) });
        onSaved('Сотрудник добавлен', `${name.trim()} входит по номеру ${formatPhone(`7${phone}`)}. Пароль сообщите лично`);
      } else {
        await apiFetch(`/api/staff/${row.id}`, { method: 'PUT', body: JSON.stringify({ ...body, ...(off ? { active: true } : {}) }) });
        const accessChanged = role !== row.access || effective.join() !== row.perms.join();
        onSaved(
          'Сотрудник сохранён',
          pw || accessChanged || `7${phone}` !== row.phone ? `${name.trim()} должен войти заново на своих устройствах` : name.trim()
        );
      }
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const form = (
    <form id="staff-form" noValidate onSubmit={save} className="form-stack">
      {locked && (
        <div className="rounded-[14px] bg-surface px-4 py-3 text-[14px] text-muted">{row?.cannot_manage_reason || 'Менять этого сотрудника вам нельзя'}</div>
      )}
      <fieldset disabled={locked} className="form-stack min-w-0">
        <FormGroup note={isNew ? 'По этому номеру и паролю сотрудник будет входить.' : row.needs_password && !pw ? 'Сейчас входит по старому PIN. Задайте пароль, или сотрудник задаст его сам при входе.' : undefined}>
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
          <FormRow label="Телефон" htmlFor="st-phone" note={phoneProblem(phone) || '10 цифр после +7'} noteTone={phoneProblem(phone) ? 'danger' : 'muted'}>
            <PhoneInput id="st-phone" value={phone} onChange={setPhone} />
          </FormRow>
          {!locked && (
            <FormRow
              label={isNew ? 'Пароль' : 'Новый пароль'}
              htmlFor="st-pw"
              note={passwordGuide(pw, !isNew).text}
              noteTone={passwordGuide(pw, !isNew).tone}
            >
              <PasswordInput id="st-pw" value={pw} onChange={setPw} autoComplete="new-password" placeholder={isNew ? 'От 6 символов' : 'Не менять'} />
            </FormRow>
          )}
        </FormGroup>

        <section className="form-group" role="radiogroup" aria-label="Роль">
          <h4 className="form-group-title">Роль</h4>
          <div className="form-box">
            {roles.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={role === r} onClick={() => pickRole(r)} className="form-choice">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] text-ink">{ACCESS_LABELS[r]}</span>
                  <span className="block text-[13px] leading-[18px] text-muted">{ACCESS_HINTS[r]}</span>
                </span>
                <Check className="form-choice-check h-5 w-5" strokeWidth={2.5} />
              </button>
            ))}
          </div>
        </section>

        {role !== 'owner' && (
          <FormGroup title={`Что открыто: ${effective.length} из ${ALL_PERMS.length}`}>
            {ALL_PERMS.map((p) => {
              const lock = lockReason(p);
              return (
                <FormRow key={p} label={PERM_INFO[p].label} note={lock || PERM_INFO[p].hint}>
                  <Switch label={PERM_INFO[p].label} isLabelHidden value={effective.includes(p)} isDisabled={locked || Boolean(lock)} onChange={() => togglePerm(p)} />
                </FormRow>
              );
            })}
          </FormGroup>
        )}
      </fieldset>

      <p role="alert" className="min-h-5 px-4 text-sm font-medium text-danger">{error}</p>
    </form>
  );
  const submitLabel = busy ? 'Сохраняем…' : isNew ? 'Добавить сотрудника' : off ? 'Включить и сохранить' : 'Сохранить';
  return { form, busy, locked, isDirty, submitLabel };
}

/** «Новый сотрудник» — короткая форма, остаётся шторкой поверх списка */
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
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button type="submit" form="staff-form" disabled={busy} className="t-btn-primary">
            {submitLabel}
          </button>
        </>
      }
    >
      {form}
    </TarmaqModal>
  );
}

/** «Имя, номер, пароль и доступы» — экран поверх карточки */
function StaffEdit({
  row,
  me,
  onDirtyChange,
  onSaved
}: {
  row: StaffRow;
  me: StaffList['me'];
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (title: string, detail?: string) => void;
}) {
  const { form, busy, locked, isDirty, submitLabel } = useStaffForm(row, me, onSaved);
  useReportDirty(isDirty, onDirtyChange);
  return (
    <VStack gap={4}>
      <ScreenNote>{`Добавлен ${whenInline(row.created_at)}${row.created_by_name ? `, ${row.created_by_name}` : ''}`}</ScreenNote>
      {form}
      {!locked && (
        <HStack hAlign="end">
          <button type="submit" form="staff-form" disabled={busy} className="t-btn-primary w-full sm:w-auto">
            {submitLabel}
          </button>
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

/** «Android», «Windows», «iPhone» — по строке браузера, чтобы было понятно, с какого устройства */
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
    <div className="form-stack">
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
        <div className="form-box px-4 py-4 text-center space-y-2" role="alert">
          <div className="text-[15px] font-semibold text-ink">Не удалось загрузить журнал действий</div>
          <div className="text-[13px] text-muted">Проверьте подключение к Wi-Fi склада и обновите страницу.</div>
        </div>
      )}
      {!entries && !failed && (
        <div className="form-box">
          <InlineListSkeleton label="Загружаем журнал событий…" rows={4} />
        </div>
      )}
      {entries && entries.length === 0 && (
        <div className="form-box px-4 py-6 text-center space-y-1">
          <div className="text-[15px] font-semibold text-ink">Записей по выбранному фильтру пока нет</div>
          <div className="text-[13px] text-muted">Выберите «Все сотрудники» или включите показ входов выше.</div>
        </div>
      )}
      {days.map((d) => (
        <FormGroup key={`${d.title}-${d.items[0].id}`} title={d.title}>
          {d.items.map((e) => (
            <AuditItem key={e.id} e={e} />
          ))}
        </FormGroup>
      ))}
      {hasMore && (
        <button type="button" onClick={more} className="t-btn-secondary self-center !bg-surface">
          Показать ещё
        </button>
      )}
    </div>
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
    <div className="form-item !items-start">
      <div className="min-w-0 flex-1 space-y-1">
        <div className={`text-[15px] leading-5 ${DANGER_ACTIONS.has(e.action) ? 'text-danger' : 'text-ink'}`}>
          <span className="font-semibold">{target}</span>: {ACTION_TITLE[e.action] || e.action}
        </div>
        {(e.action === 'created' || e.action === 'setup_owner') && e.after && (
          <div className="text-[13px] leading-[18px] text-muted">
            {[e.after.role ? ACCESS_LABELS[e.after.role] : '', e.after.phone ? formatPhone(e.after.phone) : ''].filter(Boolean).join(', ')}
            {e.after.perms && e.after.role !== 'owner' && (
              <span className="block">Открыто: {e.after.perms.length ? e.after.perms.map((p) => PERM_INFO[p]?.label || p).join(', ') : 'только просмотр товаров'}</span>
            )}
          </div>
        )}
        {e.action === 'access_changed' && (
          <div className="text-[13px] leading-[18px] text-muted">
            {roleChanged && (
              <span className="block">
                Роль была «{ACCESS_LABELS[e.before!.role!]}», стала «{ACCESS_LABELS[e.after!.role!]}»
              </span>
            )}
            {added.length > 0 && <span className="block text-success">Открыто: {added.map((p) => PERM_INFO[p]?.label || p).join(', ')}</span>}
            {removed.length > 0 && <span className="block text-danger">Закрыто: {removed.map((p) => PERM_INFO[p]?.label || p).join(', ')}</span>}
          </div>
        )}
        {profile && (
          <div className="text-[13px] leading-[18px] tabular-nums text-muted">
            {e.before!.name !== undefined && e.before!.name !== e.after!.name && (
              <span className="block">
                Имя было «{e.before!.name}», стало «{e.after!.name}»
              </span>
            )}
            {e.before!.phone !== e.after!.phone && (
              <span className="block">
                {e.before!.phone ? `Был номер ${formatPhone(e.before!.phone)}, стал ${formatPhone(e.after!.phone)}` : `Номер ${formatPhone(e.after!.phone)}`}
              </span>
            )}
          </div>
        )}
        {foot && <div className="break-words text-[13px] leading-[18px] text-muted">{foot}</div>}
      </div>
      <span className="shrink-0 text-[13px] leading-5 tabular-nums text-muted" title={new Date(e.at).toLocaleString('ru-RU')}>
        {formatShortTime(e.at)}
      </span>
    </div>
  );
}
