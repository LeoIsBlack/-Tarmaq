import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Lock, LockOpen, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { ApiError, apiFetch, formatWhen } from '../lib/api';
import {
  ACCESS_HINTS,
  ACCESS_LABELS,
  useAccess,
  useAuthActions,
  type AccessLevel,
  type StaffMember
} from '../lib/auth';
import { Select } from './Select';
import { confirmDialog } from './ConfirmDialog';

interface StaffRow {
  id: number;
  name: string;
  access: AccessLevel;
  active: number;
  last_login_at: string | null;
}

interface StaffAccessPanelProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const ROLE_OPTIONS: { value: AccessLevel; label: string; hint: string }[] = (['warehouse', 'office', 'owner'] as AccessLevel[]).map(
  (a) => ({ value: a, label: ACCESS_LABELS[a], hint: ACCESS_HINTS[a] })
);

const digitsOnly = (v: string) => v.replace(/\D/g, '').slice(0, 8);

/** «Сотрудники и доступ»: владелец включает вход по PIN и решает, кто что видит */
export function StaffAccessPanel({ onNotify }: StaffAccessPanelProps) {
  const acc = useAccess();
  const auth = useAuthActions();
  const [rows, setRows] = useState<StaffRow[] | null>(null);
  const [enabled, setEnabled] = useState(acc.enabled);

  // Первая настройка: PIN владельца
  const [ownerName, setOwnerName] = useState('');
  const [ownerPin, setOwnerPin] = useState('');
  const [ownerPin2, setOwnerPin2] = useState('');

  // Новый сотрудник
  const [newName, setNewName] = useState('');
  const [newAccess, setNewAccess] = useState<AccessLevel>('warehouse');
  const [newPin, setNewPin] = useState('');

  const [pinEdit, setPinEdit] = useState<{ id: number; pin: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiFetch<{ enabled: boolean; staff: StaffRow[] }>('/api/staff')
      .then((r) => {
        setRows(r.staff.filter((s) => s.active));
        setEnabled(r.enabled);
      })
      .catch(() => setRows([]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const fail = (title: string, err: unknown) =>
    onNotify('error', title, err instanceof ApiError ? err.message : 'Нет связи с сервером');

  const enableAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerName.trim()) return onNotify('warning', 'Введите ваше имя');
    if (ownerPin.length < 4) return onNotify('warning', 'PIN — от 4 до 8 цифр');
    if (ownerPin !== ownerPin2) return onNotify('warning', 'PIN не совпадает', 'Введите один и тот же PIN дважды');
    setBusy(true);
    try {
      const res = await apiFetch<{ staff: StaffMember; token?: string }>('/api/staff', {
        method: 'POST',
        body: JSON.stringify({ name: ownerName.trim(), access: 'owner', pin: ownerPin })
      });
      onNotify('success', 'Вход по PIN включён', 'Теперь добавьте сотрудников склада');
      if (res.token) auth.login(res.token, res.staff);
      else load();
    } catch (err) {
      fail('Не удалось включить вход', err);
    } finally {
      setBusy(false);
    }
  };

  const addStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return onNotify('warning', 'Введите имя сотрудника');
    if (newPin.length < 4) return onNotify('warning', 'PIN — от 4 до 8 цифр');
    setBusy(true);
    try {
      await apiFetch('/api/staff', {
        method: 'POST',
        body: JSON.stringify({ name: newName.trim(), access: newAccess, pin: newPin })
      });
      onNotify('success', 'Сотрудник добавлен', `${newName.trim()} · ${ACCESS_LABELS[newAccess]}. Сообщите PIN лично`);
      setNewName('');
      setNewPin('');
      load();
    } catch (err) {
      fail('Не удалось добавить', err);
    } finally {
      setBusy(false);
    }
  };

  const updateStaff = async (row: StaffRow, patch: Partial<{ access: AccessLevel; pin: string }>, okTitle: string) => {
    try {
      await apiFetch(`/api/staff/${row.id}`, { method: 'PUT', body: JSON.stringify(patch) });
      onNotify('success', okTitle, row.name);
      setPinEdit(null);
      load();
    } catch (err) {
      fail('Не удалось сохранить', err);
    }
  };

  const removeStaff = async (row: StaffRow) => {
    const isSelf = acc.staff?.id === row.id;
    const lastOwner = row.access === 'owner' && (rows || []).filter((r) => r.access === 'owner').length <= 1;
    const ok = await confirmDialog({
      title: lastOwner ? 'Выключить вход по PIN?' : `Удалить «${row.name}»?`,
      message: lastOwner
        ? 'Вы единственный владелец. После удаления приложение снова откроется всем без PIN.'
        : 'Сотрудник больше не сможет войти. Прошлые операции в журналах останутся.',
      confirmLabel: lastOwner ? 'Выключить' : 'Удалить',
      danger: true
    });
    if (!ok) return;
    try {
      const res = await apiFetch<{ enabled: boolean }>(`/api/staff/${row.id}`, { method: 'DELETE' });
      onNotify('success', lastOwner ? 'Вход по PIN выключен' : 'Сотрудник удалён', lastOwner ? undefined : row.name);
      if (!res.enabled || isSelf) auth.recheck();
      else load();
    } catch (err) {
      fail('Не удалось удалить', err);
    }
  };

  return (
    <section className="lg:col-span-12 t-panel p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="section-title">Сотрудники и доступ</h2>
          <div className="text-[13px] text-muted">Кто что видит: склад работает с товаром, а прибыль и отчёты — только у владельца</div>
        </div>
        <span className={`t-badge ${enabled ? 'badge-success' : 'badge-warning'} !py-1`}>
          {enabled ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
          {enabled ? 'Вход по PIN включён' : 'Открыто всем'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {(['warehouse', 'office', 'owner'] as AccessLevel[]).map((a) => (
          <div key={a} className="rounded-[12px] bg-fill px-3.5 py-3">
            <div className="text-[14px] font-semibold text-ink">{ACCESS_LABELS[a]}</div>
            <div className="text-[12px] text-muted mt-0.5">{ACCESS_HINTS[a]}</div>
          </div>
        ))}
      </div>

      {!enabled && rows !== null && (
        <form onSubmit={enableAccess} className="rounded-[14px] border border-accent/25 p-4 space-y-3">
          <div className="flex items-start gap-3">
            <span className="h-9 w-9 rounded-full bg-accent-soft text-accent flex items-center justify-center shrink-0">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-ink">Сначала задайте свой PIN владельца</div>
              <div className="text-[13px] text-muted">
                Сейчас любой, кто откроет приложение, видит отчёты и прибыль. После этого шага каждое устройство будет
                входить под сотрудником. Запомните PIN: без него в отчёты не попасть.
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block">
              <span className="t-label">Ваше имя</span>
              <input
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value.slice(0, 60))}
                placeholder="Например: Айдар"
                className="t-input w-full"
                autoComplete="off"
              />
            </label>
            <label className="block">
              <span className="t-label">PIN, 4–8 цифр</span>
              <input
                value={ownerPin}
                onChange={(e) => setOwnerPin(digitsOnly(e.target.value))}
                inputMode="numeric"
                type="password"
                autoComplete="new-password"
                placeholder="••••"
                className="t-input w-full tabular-nums tracking-widest"
              />
            </label>
            <label className="block">
              <span className="t-label">Ещё раз</span>
              <input
                value={ownerPin2}
                onChange={(e) => setOwnerPin2(digitsOnly(e.target.value))}
                inputMode="numeric"
                type="password"
                autoComplete="new-password"
                placeholder="••••"
                className="t-input w-full tabular-nums tracking-widest"
              />
            </label>
          </div>
          <button type="submit" disabled={busy} className="t-btn-primary">
            <Lock className="h-4 w-4" />
            Включить вход по PIN
          </button>
        </form>
      )}

      {enabled && (
        <>
          <div className="overflow-x-auto">
            <table className="t-table">
              <thead>
                <tr>
                  <th className="text-left">Сотрудник</th>
                  <th className="text-left">Доступ</th>
                  <th className="text-left max-md:hidden">Последний вход</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {(rows || []).map((r) => (
                  <tr key={r.id}>
                    <td className="min-w-[140px]">
                      <div className="flex items-center gap-2.5">
                        <span className="h-8 w-8 rounded-full bg-accent-soft text-accent font-bold text-[14px] flex items-center justify-center shrink-0">
                          {r.name.trim().charAt(0).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="font-medium text-ink truncate">{r.name}</div>
                          {acc.staff?.id === r.id && <div className="text-[11px] text-accent">это вы</div>}
                        </div>
                      </div>
                    </td>
                    <td className="min-w-[170px]">
                      <Select
                        ariaLabel={`Доступ: ${r.name}`}
                        title={`Доступ: ${r.name}`}
                        value={r.access}
                        options={ROLE_OPTIONS}
                        onChange={(v) => {
                          if (v !== r.access) void updateStaff(r, { access: v }, `Доступ: ${ACCESS_LABELS[v]}`);
                        }}
                        className="w-full sm:w-[190px]"
                      />
                    </td>
                    <td className="text-[13px] text-muted whitespace-nowrap max-md:hidden">
                      {r.last_login_at ? formatWhen(r.last_login_at) : 'входа ещё не было'}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      {pinEdit?.id === r.id ? (
                        <span className="inline-flex items-center gap-1.5">
                          <input
                            autoFocus
                            value={pinEdit.pin}
                            onChange={(e) => setPinEdit({ id: r.id, pin: digitsOnly(e.target.value) })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && pinEdit.pin.length >= 4) void updateStaff(r, { pin: pinEdit.pin }, 'PIN изменён');
                              if (e.key === 'Escape') setPinEdit(null);
                            }}
                            inputMode="numeric"
                            type="password"
                            autoComplete="new-password"
                            placeholder="Новый PIN"
                            aria-label={`Новый PIN: ${r.name}`}
                            className="t-input w-28 tabular-nums tracking-widest"
                          />
                          <button
                            type="button"
                            disabled={pinEdit.pin.length < 4}
                            onClick={() => void updateStaff(r, { pin: pinEdit.pin }, 'PIN изменён')}
                            className="t-btn-primary t-btn-sm"
                          >
                            OK
                          </button>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPinEdit({ id: r.id, pin: '' })}
                            className="t-btn-secondary t-btn-sm"
                            title="Сменить PIN — старые входы этого сотрудника закроются"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">PIN</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeStaff(r)}
                            aria-label={`Удалить: ${r.name}`}
                            className="h-9 w-9 rounded-full inline-flex items-center justify-center text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={addStaff} className="rounded-[14px] bg-fill p-3.5 space-y-3">
            <div className="text-[14px] font-semibold text-ink flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-accent" />
              Новый сотрудник
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_200px_140px_auto] gap-2 items-end">
              <label className="block">
                <span className="t-label">Имя</span>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value.slice(0, 60))}
                  placeholder="Например: Ерлан (склад)"
                  className="t-input w-full !bg-white"
                  autoComplete="off"
                />
              </label>
              <label className="block">
                <span className="t-label">Доступ</span>
                <Select
                  ariaLabel="Доступ нового сотрудника"
                  title="Доступ"
                  value={newAccess}
                  options={ROLE_OPTIONS}
                  onChange={setNewAccess}
                  className="w-full"
                />
              </label>
              <label className="block">
                <span className="t-label">PIN</span>
                <input
                  value={newPin}
                  onChange={(e) => setNewPin(digitsOnly(e.target.value))}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="4–8 цифр"
                  className="t-input w-full !bg-white tabular-nums tracking-widest"
                />
              </label>
              <button type="submit" disabled={busy} className="t-btn-primary">
                Добавить
              </button>
            </div>
          </form>
          <div className="text-[12px] text-muted">
            Забыли PIN владельца — на складском компьютере запустите <span className="font-mono">node server/reset-access.js</span>:
            вход по PIN выключится, и вы зададите новый.
          </div>
        </>
      )}
    </section>
  );
}
