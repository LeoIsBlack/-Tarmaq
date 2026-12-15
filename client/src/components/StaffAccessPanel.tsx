import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  History,
  KeyRound,
  Lock,
  LockOpen,
  Pencil,
  ShieldCheck,
  UserMinus,
  UserPlus,
  UserRoundCheck
} from 'lucide-react';
import { ApiError, apiFetch, formatWhen } from '../lib/api';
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
import { PasswordInput, PhoneInput, passwordProblem } from './CredentialsForm';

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

interface StaffAccessPanelProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const ROLE_ORDER: AccessLevel[] = ['warehouse', 'office', 'admin', 'owner'];

const errText = (err: unknown) => (err instanceof ApiError ? err.message : 'Нет связи с сервером');

/** «Сотрудники и доступ»: вход по телефону, доступы поштучно и журнал — кто кому что выдал */
export function StaffAccessPanel({ onNotify }: StaffAccessPanelProps) {
  const acc = useAccess();
  const auth = useAuthActions();
  const [data, setData] = useState<StaffList | null>(null);
  const [editing, setEditing] = useState<StaffRow | 'new' | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [journalFor, setJournalFor] = useState<{ id: number; name: string } | null>(null);
  const [journalNonce, setJournalNonce] = useState(0);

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

  const showHistory = (r: StaffRow) => {
    setJournalFor({ id: r.id, name: r.name });
    document.getElementById('staff-audit')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const afterChange = () => {
    load();
    setJournalNonce((n) => n + 1);
  };

  const toggleActive = async (row: StaffRow, on: boolean) => {
    const isSelf = acc.staff?.id === row.id;
    const lastOwner = row.access === 'owner' && active.filter((r) => r.access === 'owner').length <= 1;
    if (!on) {
      const ok = await confirmDialog({
        title: lastOwner && active.length === 1 ? 'Выключить вход сотрудников?' : `Отключить «${row.name}»?`,
        message:
          lastOwner && active.length === 1
            ? 'Вы единственный сотрудник. После этого приложение снова откроется всем без входа.'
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
      onNotify('success', on ? 'Сотрудник снова может войти' : 'Сотрудник отключён', row.name);
      afterChange();
    } catch (err) {
      onNotify('error', 'Не получилось', errText(err));
    }
  };

  return (
    <section className="lg:col-span-12 t-panel p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="section-title">Сотрудники и доступ</h2>
          <div className="text-[13px] text-muted">
            Каждый входит по своему номеру телефона и паролю. Кто кому выдал доступ — записано в журнале ниже
          </div>
        </div>
        <span className={`t-badge ${enabled ? 'badge-success' : 'badge-warning'} !py-1`}>
          {enabled ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
          {enabled ? 'Вход по телефону включён' : 'Открыто всем'}
        </span>
      </div>

      {!enabled && data !== null && <OwnerSetup onNotify={onNotify} onDone={auth.login} />}

      {enabled && data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
            {ROLE_ORDER.map((a) => (
              <div key={a} className="rounded-[12px] bg-fill px-3.5 py-3">
                <div className="text-[14px] font-semibold text-ink">{ACCESS_LABELS[a]}</div>
                <div className="text-[12px] text-muted mt-0.5">{ACCESS_HINTS[a]}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[14px] font-semibold text-ink">
              Работают сейчас <span className="text-muted font-normal tabular-nums">· {active.length}</span>
            </div>
            {data.me.roles.length > 0 && (
              <button type="button" onClick={() => setEditing('new')} className="t-btn-primary t-btn-sm">
                <UserPlus className="h-4 w-4" />
                Добавить сотрудника
              </button>
            )}
          </div>

          <div className="overflow-x-auto -mx-1 px-1">
            <table className="t-table">
              <thead>
                <tr>
                  <th className="text-left">Сотрудник</th>
                  <th className="text-left">Роль и доступы</th>
                  <th className="text-left max-lg:hidden">Кто добавил</th>
                  <th className="text-left max-md:hidden">Последний вход</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {active.map((r) => (
                  <StaffTableRow
                    key={r.id}
                    row={r}
                    isSelf={acc.staff?.id === r.id}
                    onEdit={() => setEditing(r)}
                    onHistory={() => showHistory(r)}
                    onDisable={() => void toggleActive(r, false)}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {inactive.length > 0 && (
            <div className="rounded-[12px] border border-line">
              <button
                type="button"
                onClick={() => setShowInactive((v) => !v)}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-[13px] font-medium text-muted hover:text-ink cursor-pointer"
              >
                <span>Отключённые · {inactive.length}</span>
                <span className="text-accent">{showInactive ? 'Скрыть' : 'Показать'}</span>
              </button>
              {showInactive && (
                <ul className="border-t border-line divide-y divide-line">
                  {inactive.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <div className="text-[14px] font-medium text-ink truncate">{r.name}</div>
                        <div className="text-[12px] text-muted tabular-nums">
                          {ACCESS_LABELS[r.access]}
                          {r.phone ? ` · ${formatPhone(r.phone)}` : ' · номер не задан'}
                        </div>
                      </div>
                      <span className="inline-flex gap-1">
                        <button
                          type="button"
                          onClick={() => showHistory(r)}
                          className="t-btn-secondary t-btn-sm"
                        >
                          <History className="h-3.5 w-3.5" />
                          История
                        </button>
                        {r.can_manage && (
                          <button
                            type="button"
                            onClick={() => (r.phone ? void toggleActive(r, true) : setEditing(r))}
                            className="t-btn-secondary t-btn-sm"
                          >
                            <UserRoundCheck className="h-3.5 w-3.5" />
                            Включить
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <AuditJournal
            key={journalNonce}
            filter={journalFor}
            onFilter={setJournalFor}
            staff={data.staff}
          />
        </>
      )}

      {editing && data && (
        <StaffEditor
          row={editing === 'new' ? null : editing}
          me={data.me}
          onClose={() => setEditing(null)}
          onSaved={(title, detail) => {
            setEditing(null);
            onNotify('success', title, detail);
            afterChange();
          }}
          onError={(err) => onNotify('error', 'Не удалось сохранить', errText(err))}
        />
      )}

      <div className="text-[12px] text-muted">
        Забыли пароль владельца — на складском компьютере запустите <span className="font-mono">node server/reset-access.js</span>:
        вход выключится, и вы зададите новый. Сброс тоже попадёт в журнал.
      </div>
    </section>
  );
}

function StaffTableRow({
  row: r,
  isSelf,
  onEdit,
  onHistory,
  onDisable
}: {
  row: StaffRow;
  isSelf: boolean;
  onEdit: () => void;
  onHistory: () => void;
  onDisable: () => void;
}) {
  const count = r.access === 'owner' ? ALL_PERMS.length : r.perms.length;
  return (
    <tr>
      <td className="min-w-[170px]">
        <div className="flex items-center gap-2.5">
          <span className="h-8 w-8 rounded-full bg-accent-soft text-accent font-bold text-[14px] flex items-center justify-center shrink-0">
            {r.name.trim().charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="font-medium text-ink truncate max-w-[16rem]">
              {r.name}
              {isSelf && <span className="ml-1.5 text-[11px] font-semibold text-accent">это вы</span>}
            </div>
            <div className="text-[12px] text-muted tabular-nums whitespace-nowrap">
              {r.phone ? formatPhone(r.phone) : <span className="text-warning">номер не задан · вход по PIN</span>}
            </div>
          </div>
        </div>
      </td>
      <td className="min-w-[200px]">
        <div className="text-[14px] font-medium text-ink">{ACCESS_LABELS[r.access]}</div>
        <div className="text-[12px] text-muted">
          {r.access === 'owner' ? 'Все доступы' : count === 0 ? 'Только просмотр товаров' : <PermSummary perms={r.perms} />}
        </div>
      </td>
      <td className="text-[13px] text-muted max-lg:hidden whitespace-nowrap">
        {r.created_by_name || '—'}
        <div className="text-[11px]">{formatWhen(r.created_at)}</div>
      </td>
      <td className="text-[13px] text-muted whitespace-nowrap max-md:hidden">
        {r.last_login_at ? formatWhen(r.last_login_at) : 'входа ещё не было'}
      </td>
      <td className="text-right whitespace-nowrap">
        <span className="inline-flex items-center gap-1">
          <button type="button" onClick={onHistory} className="t-btn-secondary t-btn-sm" title="История доступа этого сотрудника">
            <History className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">История</span>
          </button>
          {r.can_manage ? (
            <>
              <button type="button" onClick={onEdit} className="t-btn-secondary t-btn-sm">
                <Pencil className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Изменить</span>
              </button>
              <button
                type="button"
                onClick={onDisable}
                aria-label={`Отключить: ${r.name}`}
                title="Отключить — история останется"
                className="h-9 w-9 rounded-full inline-flex items-center justify-center text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
              >
                <UserMinus className="h-4 w-4" />
              </button>
            </>
          ) : (
            <span
              className="h-9 w-9 inline-flex items-center justify-center text-muted"
              title={r.cannot_manage_reason || ''}
              aria-label={r.cannot_manage_reason || 'Нет прав менять'}
            >
              <Lock className="h-4 w-4" />
            </span>
          )}
        </span>
      </td>
    </tr>
  );
}

/** «Продажа и заказы, Приёмка и ещё 3» — коротко, полный список во всплывающей подсказке */
function PermSummary({ perms }: { perms: Perm[] }) {
  const labels = perms.map((p) => PERM_INFO[p].label);
  const shown = labels.slice(0, 2).join(', ');
  return <span title={labels.join(', ')}>{labels.length > 2 ? `${shown} и ещё ${labels.length - 2}` : shown}</span>;
}

/** Первая настройка: владелец задаёт свой номер и пароль — после этого все входят под собой */
function OwnerSetup({
  onNotify,
  onDone
}: {
  onNotify: StaffAccessPanelProps['onNotify'];
  onDone: (token: string, staff: StaffMember) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return onNotify('warning', 'Введите ваше имя');
    if (phone.length !== 10) return onNotify('warning', 'Номер телефона: 10 цифр после +7');
    const problem = passwordProblem(pw) || (pw ? null : 'придумайте пароль');
    if (problem) return onNotify('warning', 'Пароль', problem);
    if (pw !== pw2) return onNotify('warning', 'Пароли не совпадают', 'Введите один и тот же пароль дважды');
    setBusy(true);
    try {
      const res = await apiFetch<{ staff: StaffMember; token?: string }>('/api/staff', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), phone: `7${phone}`, access: 'owner', password: pw })
      });
      onNotify('success', 'Вход по телефону включён', 'Теперь добавьте сотрудников');
      if (res.token) onDone(res.token, res.staff);
    } catch (err) {
      onNotify('error', 'Не удалось включить вход', errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-[14px] border border-accent/25 p-4 space-y-3" noValidate>
      <div className="flex items-start gap-3">
        <span className="h-9 w-9 rounded-full bg-accent-soft text-accent flex items-center justify-center shrink-0">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold text-ink">Сначала задайте свой вход владельца</div>
          <div className="text-[13px] text-muted">
            Сейчас любой, кто откроет приложение, видит отчёты и прибыль. После этого шага каждый сотрудник входит по своему
            номеру и паролю. Запомните пароль: без него в отчёты не попасть.
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <label className="block">
          <span className="t-label">Ваше имя</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 60))}
            placeholder="Например: Айдар"
            className="t-input w-full"
            autoComplete="name"
          />
        </label>
        <label className="block">
          <span className="t-label">Номер телефона</span>
          <PhoneInput value={phone} onChange={setPhone} />
        </label>
        <label className="block">
          <span className="t-label">Пароль</span>
          <PasswordInput value={pw} onChange={setPw} autoComplete="new-password" />
        </label>
        <label className="block">
          <span className="t-label">Ещё раз</span>
          <PasswordInput value={pw2} onChange={setPw2} autoComplete="new-password" placeholder="Повторите пароль" />
        </label>
      </div>
      <button type="submit" disabled={busy} className="t-btn-primary">
        <Lock className="h-4 w-4" />
        Включить вход по телефону
      </button>
    </form>
  );
}

/** Карточка сотрудника: имя, номер, роль, доступы поштучно, новый пароль */
function StaffEditor({
  row,
  me,
  onClose,
  onSaved,
  onError
}: {
  row: StaffRow | null;
  me: StaffList['me'];
  onClose: () => void;
  onSaved: (title: string, detail?: string) => void;
  onError: (err: unknown) => void;
}) {
  const isNew = !row;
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const roleOptions = useMemo(
    () =>
      ROLE_ORDER.filter((r) => roleChoices.includes(r) || r === row?.access).map((r) => ({
        value: r,
        label: ACCESS_LABELS[r],
        hint: ACCESS_HINTS[r]
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me.roles, row?.access]
  );

  const pickRole = (r: AccessLevel) => {
    setRole(r);
    setPerms(new Set(ROLE_PRESETS[r].filter((p) => me.perms.includes(p))));
  };

  /** Почему галочку нельзя трогать, или null */
  const lockReason = (p: Perm): string | null => {
    if (role === 'owner') return 'У владельца есть всё';
    if (p === 'staff' && role !== 'admin') return 'Только для администратора';
    if (!me.perms.includes(p)) return 'Этого доступа нет у вас';
    if (p === 'costs' && perms.has('prices')) return 'Нужен для «Цен»';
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
    if (busy) return;
    if (!name.trim()) return setError('Введите имя');
    if (phone.length !== 10) return setError('Номер телефона: 10 цифр после +7');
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
        onSaved('Сотрудник добавлен', `${name.trim()} · ${ACCESS_LABELS[role]}. Логин — ${formatPhone(`7${phone}`)}, пароль сообщите лично`);
      } else {
        await apiFetch(`/api/staff/${row.id}`, { method: 'PUT', body: JSON.stringify(body) });
        const accessChanged = role !== row.access || effective.join() !== row.perms.join();
        onSaved(
          'Сохранено',
          pw || accessChanged || `7${phone}` !== row.phone ? `${name.trim()} войдёт заново — старые входы закрыты` : name.trim()
        );
      }
    } catch (err) {
      setError(errText(err));
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/35 sm:backdrop-blur-[2px] sm:p-6 ios-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={isNew ? 'Новый сотрудник' : `Сотрудник: ${row.name}`}
        onSubmit={save}
        noValidate
        className="ios-sheet w-full sm:max-w-[560px] rounded-t-[22px] sm:rounded-[18px] bg-white shadow-[0_20px_60px_rgba(0,0,0,0.25)] safe-bottom max-h-[94vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-3 border-b border-line">
          <div className="text-[17px] font-semibold text-ink truncate">{isNew ? 'Новый сотрудник' : row.name}</div>
          <div className="text-[13px] text-muted">
            {isNew
              ? 'Логин — номер телефона. Каждое изменение доступа записывается в журнал с вашим именем'
              : `Добавил(а): ${row.created_by_name || '—'} · ${formatWhen(row.created_at)}`}
          </div>
        </div>

        <div className="px-5 py-4 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="t-label">Имя</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, 60))}
                placeholder="Например: Ерлан"
                className="t-input w-full"
                autoComplete="off"
                autoFocus={isNew}
              />
            </label>
            <label className="block">
              <span className="t-label">Номер телефона — логин</span>
              <PhoneInput value={phone} onChange={setPhone} />
            </label>
          </div>

          <label className="block pt-1">
            <span className="t-label">Роль</span>
            <Select
              ariaLabel="Роль сотрудника"
              title="Роль"
              value={role}
              options={roleOptions}
              onChange={pickRole}
              className="w-full"
            />
          </label>

          <fieldset>
            <legend className="t-label">Доступы {role !== 'owner' && <span className="text-muted">· {effective.length} из {ALL_PERMS.length}</span>}</legend>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {ALL_PERMS.map((p) => {
                const on = role === 'owner' || (perms.has(p) && (p !== 'staff' || role === 'admin'));
                const lock = lockReason(p);
                return (
                  <li key={p}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      disabled={Boolean(lock)}
                      onClick={() => togglePerm(p)}
                      title={lock || PERM_INFO[p].hint}
                      className={`w-full h-full text-left rounded-[12px] px-3 py-2.5 flex items-start gap-2.5 transition-colors ${
                        on ? 'bg-accent-soft' : 'bg-fill'
                      } ${lock ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:ring-1 hover:ring-accent/30'}`}
                    >
                      <span
                        className={`mt-0.5 h-5 w-5 rounded-[6px] flex items-center justify-center shrink-0 ${
                          on ? 'bg-accent text-white' : 'bg-white border border-line'
                        }`}
                      >
                        {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[14px] font-medium text-ink">{PERM_INFO[p].label}</span>
                        <span className="block text-[12px] text-muted leading-snug">{lock && lock !== 'У владельца есть всё' ? lock : PERM_INFO[p].hint}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </fieldset>

          <label className="block">
            <span className="t-label">{isNew ? 'Пароль' : 'Новый пароль'}</span>
            <PasswordInput
              value={pw}
              onChange={setPw}
              autoComplete="new-password"
              placeholder={isNew ? 'Не короче 6 символов' : 'Оставьте пустым, чтобы не менять'}
            />
            {passwordProblem(pw) && <span className="block mt-1 text-[12px] text-warning">{passwordProblem(pw)}</span>}
            {!isNew && row.needs_password && !pw && (
              <span className="block mt-1 text-[12px] text-muted">
                Сейчас входит по старому PIN. Задайте пароль — или сотрудник задаст его сам при следующем входе
              </span>
            )}
          </label>
        </div>

        <div className="px-5 py-3 border-t border-line flex flex-wrap items-center gap-2">
          <div className="min-h-5 basis-full text-[13px] font-medium text-danger" role="alert">
            {error}
          </div>
          <button type="submit" disabled={busy} className="t-btn-primary flex-1 sm:flex-none">
            <KeyRound className="h-4 w-4" />
            {busy ? 'Сохраняем…' : isNew ? 'Добавить' : 'Сохранить'}
          </button>
          <button type="button" onClick={onClose} className="t-btn-secondary">
            Отмена
          </button>
        </div>
      </form>
    </div>
  );
}

// ---- Журнал доступа ----

const ACTION_TITLE: Record<string, string> = {
  setup_owner: 'Включён вход по телефону',
  created: 'Добавлен сотрудник',
  access_changed: 'Изменены доступы',
  profile_changed: 'Изменены имя или номер',
  password_reset: 'Задан новый пароль',
  password_changed_self: 'Сменил(а) свой пароль',
  credentials_set: 'Перешёл(ла) с PIN на телефон и пароль',
  deactivated: 'Сотрудник отключён',
  activated: 'Сотрудник снова включён',
  login: 'Вход',
  login_failed: 'Неудачная попытка входа'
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

function AuditJournal({
  filter,
  onFilter,
  staff
}: {
  filter: { id: number; name: string } | null;
  onFilter: (f: { id: number; name: string } | null) => void;
  staff: StaffRow[];
}) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [withLogins, setWithLogins] = useState(false);
  const [failed, setFailed] = useState(false);

  const query = useCallback(
    (before?: number) => {
      const qs = new URLSearchParams({ limit: '50' });
      if (before) qs.set('before', String(before));
      if (filter) qs.set('target_id', String(filter.id));
      if (withLogins) qs.set('logins', '1');
      return apiFetch<{ entries: AuditEntry[]; has_more: boolean }>(`/api/staff/audit?${qs.toString()}`);
    },
    [filter, withLogins]
  );

  useEffect(() => {
    let alive = true;
    setEntries(null);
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

  const filterOptions = useMemo(
    () => [{ value: 0, label: 'Все сотрудники' }, ...staff.map((s) => ({ value: s.id, label: s.active ? s.name : `${s.name} (отключён)` }))],
    [staff]
  );

  return (
    <div className="space-y-2 pt-2" id="staff-audit">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[15px] font-semibold text-ink flex items-center gap-2">
            <History className="h-4 w-4 text-accent" />
            Журнал доступа
          </div>
          <div className="text-[12px] text-muted">Кто, кому, что выдал или забрал и когда. Записи нельзя изменить или удалить</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            ariaLabel="Чей журнал"
            title="Сотрудник"
            value={filter?.id ?? 0}
            options={filterOptions}
            onChange={(v) => {
              const s = staff.find((x) => x.id === v);
              onFilter(s ? { id: s.id, name: s.name } : null);
            }}
            className="w-[200px]"
            searchable={staff.length > 8}
          />
          <label className="inline-flex items-center gap-2 text-[13px] text-ink cursor-pointer select-none">
            <input type="checkbox" checked={withLogins} onChange={(e) => setWithLogins(e.target.checked)} className="h-4 w-4 accent-accent" />
            Показывать входы
          </label>
        </div>
      </div>

      {failed && <div className="text-[13px] text-danger">Не удалось загрузить журнал</div>}
      {!entries && !failed && <div className="text-[13px] text-muted py-3">Загрузка…</div>}
      {entries && entries.length === 0 && (
        <div className="rounded-[12px] bg-fill px-4 py-6 text-center text-[13px] text-muted">
          {filter ? `По сотруднику «${filter.name}» записей пока нет` : 'Записей пока нет'}
        </div>
      )}
      {entries && entries.length > 0 && (
        <ul className="rounded-[12px] border border-line divide-y divide-line">
          {entries.map((e) => (
            <AuditItem key={e.id} e={e} />
          ))}
        </ul>
      )}
      {hasMore && (
        <button type="button" onClick={more} className="t-btn-secondary t-btn-sm">
          Показать ещё
        </button>
      )}
    </div>
  );
}

function AuditItem({ e }: { e: AuditEntry }) {
  const selfAction = e.actor_id !== null && e.actor_id === e.target_id;
  const who = e.actor_name ? `${e.actor_name}${e.actor_role ? ` (${ACCESS_LABELS[e.actor_role] || e.actor_role})` : ''}` : null;
  const target = e.target_name || (e.target_phone ? formatPhone(e.target_phone) : '—');
  const device = deviceName(e.device);

  const added = (e.after?.perms || []).filter((p) => !(e.before?.perms || []).includes(p));
  const removed = (e.before?.perms || []).filter((p) => !(e.after?.perms || []).includes(p));
  const roleChanged = e.before?.role && e.after?.role && e.before.role !== e.after.role;

  return (
    <li className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3">
      <div className="sm:w-[120px] shrink-0 text-[12px] text-muted tabular-nums" title={new Date(e.at).toLocaleString('ru-RU')}>
        {formatWhen(e.at)}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className={`text-[14px] font-semibold ${DANGER_ACTIONS.has(e.action) ? 'text-danger' : 'text-ink'}`}>
          {ACTION_TITLE[e.action] || e.action}
          <span className="font-normal text-ink"> · {target}</span>
        </div>

        {(e.action === 'created' || e.action === 'setup_owner') && e.after && (
          <div className="text-[13px] text-muted">
            {e.after.role ? ACCESS_LABELS[e.after.role] : ''}
            {e.after.phone ? ` · ${formatPhone(e.after.phone)}` : ''}
            {e.after.perms && e.after.role !== 'owner' && (
              <span className="block">
                Доступы: {e.after.perms.length ? e.after.perms.map((p) => PERM_INFO[p]?.label || p).join(', ') : 'нет'}
              </span>
            )}
          </div>
        )}

        {e.action === 'access_changed' && (
          <div className="flex flex-wrap gap-1">
            {roleChanged && (
              <span className="t-badge !py-0.5">
                Роль: {ACCESS_LABELS[e.before!.role!]} → {ACCESS_LABELS[e.after!.role!]}
              </span>
            )}
            {added.map((p) => (
              <span key={`+${p}`} className="t-badge badge-success !py-0.5">
                + {PERM_INFO[p]?.label || p}
              </span>
            ))}
            {removed.map((p) => (
              <span key={`-${p}`} className="t-badge badge-danger !py-0.5">
                − {PERM_INFO[p]?.label || p}
              </span>
            ))}
          </div>
        )}

        {(e.action === 'profile_changed' || e.action === 'credentials_set' || e.action === 'password_changed_self') &&
          e.before &&
          e.after && (
            <div className="text-[13px] text-muted">
              {e.before.name !== undefined && e.before.name !== e.after.name && (
                <span className="block">
                  Имя: {e.before.name} → {e.after.name}
                </span>
              )}
              {e.before.phone !== e.after.phone && (
                <span className="block tabular-nums">
                  Номер: {e.before.phone ? formatPhone(e.before.phone) : 'не был задан'} → {formatPhone(e.after.phone)}
                </span>
              )}
            </div>
          )}

        <div className="text-[12px] text-muted">
          {who && !selfAction && <>Кто: {who}</>}
          {!who && e.action !== 'login_failed' && <>Кто: —</>}
          {e.note && <>{who && !selfAction ? ' · ' : ''}{e.note}</>}
          {(device || e.ip) && (
            <span className="whitespace-nowrap">
              {' · '}
              {[device, e.ip].filter(Boolean).join(', ')}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}
