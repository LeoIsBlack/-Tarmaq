import { useCallback, useEffect, useMemo, useState } from 'react';
import { Switch } from '@astryxdesign/core/Switch';
import { Check, UserPlus } from 'lucide-react';
import { apiFetch, formatDay, formatShortTime, plural, whenInline } from '../lib/api';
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
import { Select } from './Select';
import { confirmDialog } from './ConfirmDialog';
import { PasswordInput, PhoneInput, passwordProblem, phoneProblem } from './CredentialsForm';
import { FormGroup, FormMore, FormRow, LinkRow, TarmaqModal } from './ui';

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
  can_manage: boolean;
  cannot_manage_reason: string | null;
}

interface StaffList {
  enabled: boolean;
  staff: StaffRow[];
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

const Avatar = ({ name, off = false }: { name: string; off?: boolean }) => (
  <span
    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[15px] font-bold ${
      off ? 'bg-fill text-muted' : 'bg-accent-soft text-accent'
    }`}
  >
    {name.trim().charAt(0).toUpperCase()}
  </span>
);

/** Сотрудники: кто входит, что кому можно, и журнал — кто кому выдал доступ */
export function StaffAccessPanel({ onNotify }: { onNotify: Notify }) {
  const acc = useAccess();
  const auth = useAuthActions();
  const [data, setData] = useState<StaffList | null>(null);
  const [editing, setEditing] = useState<StaffRow | 'new' | null>(null);
  const [journal, setJournal] = useState<{ staffId: number } | null>(null);

  const load = useCallback(() => {
    apiFetch<StaffList>('/api/staff')
      .then(setData)
      .catch(() => setData({ enabled: acc.enabled, staff: [], me: { id: null, perms: [], roles: [] } }));
  }, [acc.enabled]);

  useEffect(() => {
    load();
  }, [load]);

  const enabled = data?.enabled ?? acc.enabled;
  const active = (data?.staff || []).filter((s) => s.active);
  const inactive = (data?.staff || []).filter((s) => !s.active);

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
        confirmLabel: 'Отключить',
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
          auth.recheck();
          return;
        }
      }
      setEditing(null);
      onNotify('success', on ? 'Сотрудник снова может войти' : 'Сотрудник отключён', row.name);
      load();
    } catch (err) {
      onNotify('error', on ? 'Не удалось включить' : 'Не удалось отключить', errText(err));
    }
  };

  if (!data) return null;
  if (!enabled) return <OwnerSetup onNotify={onNotify} onDone={auth.login} />;

  return (
    <div data-tour="settings-staff" className="form-stack">
      <FormGroup title="Сотрудники" note="Каждый входит по своему номеру телефона и паролю и видит только то, что ему открыли.">
        {active.map((r) => (
          <button key={r.id} type="button" onClick={() => setEditing(r)} className="form-choice" aria-label={`Сотрудник ${r.name}`}>
            <Avatar name={r.name} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px] text-ink">
                {r.name}
                {acc.staff?.id === r.id && <span className="text-muted"> (вы)</span>}
              </span>
              <span className="block text-[13px] leading-[18px] text-muted">
                {ACCESS_LABELS[r.access]}
                {r.phone ? <span className="whitespace-nowrap tabular-nums">, {formatPhone(r.phone)}</span> : <span className="text-warning">, вход ещё не задан</span>}
              </span>
            </span>
            <span className="shrink-0 text-right text-[13px] leading-[18px] tabular-nums text-muted max-sm:hidden">
              {r.last_login_at ? `вход ${whenInline(r.last_login_at)}` : 'входа ещё не было'}
            </span>
          </button>
        ))}
        {data.me.roles.length > 0 && (
          <button type="button" onClick={() => setEditing('new')} className="form-more text-accent">
            <span className="flex w-9 shrink-0 justify-center">
              <UserPlus className="h-5 w-5" />
            </span>
            Добавить сотрудника
          </button>
        )}
      </FormGroup>

      {inactive.length > 0 && (
        <FormMore storageKey="staff-off" label="Отключённые" summary={`${inactive.length} ${plural(inactive.length, 'человек', 'человека', 'человек')}`}>
          {inactive.map((r) => (
            <button key={r.id} type="button" onClick={() => setEditing(r)} className="form-choice" aria-label={`Отключённый сотрудник ${r.name}`}>
              <Avatar name={r.name} off />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] text-ink">{r.name}</span>
                <span className="block text-[13px] leading-[18px] text-muted">{ACCESS_LABELS[r.access]}</span>
              </span>
            </button>
          ))}
        </FormMore>
      )}

      <FormGroup
        note={
          <>
            Забыли пароль владельца? На складском компьютере запустите <span className="whitespace-nowrap font-medium text-ink">node server/reset-access.js</span>, и
            вход можно будет задать заново.
          </>
        }
      >
        <LinkRow label="Журнал доступа" hint="Кто, кому и когда выдал или забрал доступ" onClick={() => setJournal({ staffId: 0 })} />
      </FormGroup>

      {editing && (
        <StaffSheet
          row={editing === 'new' ? null : editing}
          me={data.me}
          onClose={() => setEditing(null)}
          onSaved={(title, detail) => {
            setEditing(null);
            onNotify('success', title, detail);
            load();
          }}
          onSetActive={setActive}
          onHistory={(id) => {
            setEditing(null);
            setJournal({ staffId: id });
          }}
        />
      )}
      {journal && <AuditSheet staff={data.staff} startWith={journal.staffId} onClose={() => setJournal(null)} />}
    </div>
  );
}

/** Первая настройка: владелец задаёт свой номер и пароль — после этого все входят под собой */
function OwnerSetup({ onNotify, onDone }: { onNotify: Notify; onDone: (token: string, staff: StaffMember) => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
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
    <form onSubmit={submit} noValidate data-tour="settings-staff">
      <FormGroup
        title="Вход владельца"
        note="Сейчас отчёты и прибыль видит любой, кто откроет приложение. Задайте свой вход, и каждый сотрудник будет входить по своему номеру и паролю. Пароль запомните: без него в отчёты не попасть."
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
        <FormRow label="Телефон" htmlFor="own-phone" note={phoneProblem(phone)} noteTone="danger">
          <PhoneInput id="own-phone" value={phone} onChange={setPhone} />
        </FormRow>
        <FormRow label="Пароль" htmlFor="own-pw" note={passwordProblem(pw)}>
          <PasswordInput id="own-pw" value={pw} onChange={setPw} autoComplete="new-password" />
        </FormRow>
        <FormRow label="Ещё раз" htmlFor="own-pw2">
          <PasswordInput id="own-pw2" value={pw2} onChange={setPw2} autoComplete="new-password" placeholder="Тот же пароль" />
        </FormRow>
      </FormGroup>
      {error && (
        <div className="px-4 pt-3 text-[14px] font-medium text-danger" role="alert">
          {error}
        </div>
      )}
      <button type="submit" disabled={busy} className="t-btn-primary mt-3 max-sm:w-full">
        {busy ? 'Включаем…' : 'Включить вход по телефону'}
      </button>
    </form>
  );
}

/** Карточка сотрудника: имя, номер, роль, доступы поштучно, новый пароль */
function StaffSheet({
  row,
  me,
  onClose,
  onSaved,
  onSetActive,
  onHistory
}: {
  row: StaffRow | null;
  me: StaffList['me'];
  onClose: () => void;
  onSaved: (title: string, detail?: string) => void;
  onSetActive: (row: StaffRow, on: boolean) => void;
  onHistory: (id: number) => void;
}) {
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
      }
      return next;
    });
  };

  const effective: Perm[] =
    role === 'owner' ? [...ALL_PERMS] : ALL_PERMS.filter((p) => perms.has(p) && (p !== 'staff' || role === 'admin'));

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

  return (
    <TarmaqModal
      open
      grouped
      onClose={onClose}
      title={isNew ? 'Новый сотрудник' : row.name}
      subtitle={isNew ? undefined : `Добавлен ${whenInline(row.created_at)}${row.created_by_name ? `, ${row.created_by_name}` : ''}`}
      maxWidthClass="max-w-lg"
      dirty={!isNew && (role !== row.access || effective.join() !== row.perms.join())}
      footer={
        locked ? undefined : (
          <>
            <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
              Отмена
            </button>
            <button type="submit" form="staff-form" disabled={busy} className="t-btn-primary">
              {busy ? 'Сохраняем…' : isNew ? 'Добавить сотрудника' : off ? 'Включить и сохранить' : 'Сохранить'}
            </button>
          </>
        )
      }
    >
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
                autoFocus={isNew}
              />
            </FormRow>
            <FormRow label="Телефон" htmlFor="st-phone" note={phoneProblem(phone)} noteTone="danger">
              <PhoneInput id="st-phone" value={phone} onChange={setPhone} />
            </FormRow>
            {!locked && (
              <FormRow label={isNew ? 'Пароль' : 'Новый пароль'} htmlFor="st-pw" note={passwordProblem(pw)}>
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

        {row && (
          <FormGroup>
            <LinkRow label="История доступа" onClick={() => onHistory(row.id)} />
            {row.can_manage && !off && (
              <button type="button" onClick={() => onSetActive(row, false)} className="form-more text-danger">
                Отключить сотрудника
              </button>
            )}
            {row.can_manage && off && row.phone && (
              <button type="button" onClick={() => onSetActive(row, true)} className="form-more text-accent">
                Включить снова
              </button>
            )}
          </FormGroup>
        )}
        {error && (
          <div className="px-4 text-[14px] font-medium text-danger" role="alert">
            {error}
          </div>
        )}
      </form>
    </TarmaqModal>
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

function AuditSheet({ staff, startWith, onClose }: { staff: StaffRow[]; startWith: number; onClose: () => void }) {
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
    <TarmaqModal open grouped onClose={onClose} title="Журнал доступа" subtitle="Записи нельзя изменить или удалить" maxWidthClass="max-w-xl">
      <div className="form-stack">
        <FormGroup>
          <FormRow label="Сотрудник">
            <Select ariaLabel="Чей журнал" title="Сотрудник" value={staffId} options={options} onChange={setStaffId} className="w-full" />
          </FormRow>
          <FormRow label="Показывать входы">
            <Switch label="Показывать входы" isLabelHidden value={withLogins} onChange={setWithLogins} />
          </FormRow>
        </FormGroup>
        {failed && (
          <div className="px-4 text-[14px] text-danger" role="alert">
            Журнал не загрузился: нет связи с сервером
          </div>
        )}
        {!entries && !failed && <div className="px-4 text-[14px] text-muted">Загружаем…</div>}
        {entries && entries.length === 0 && <div className="px-4 py-6 text-center text-[15px] text-muted">Записей пока нет</div>}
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
    </TarmaqModal>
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
