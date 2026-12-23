import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ACCESS_LABELS, type StaffMember } from '../lib/auth';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { TarmaqLogo } from './TarmaqLogo';
import { SmartLoadBar, TopLoadBar } from './StoreSkeleton';
import { PasswordInput, PhoneInput, phoneProblem } from './CredentialsForm';
import { FormGroup, FormRow } from './ui';

interface LoginScreenProps {
  onLoggedIn: (token: string, staff: StaffMember) => void;
  /** Сервер ещё не ответил — возможно, нет сети */
  offlineHint?: boolean;
}

const PHONE_KEY = 'tarmaq.lastPhone';

const readLastPhone = () => {
  try {
    return localStorage.getItem(PHONE_KEY) || '';
  } catch {
    return '';
  }
};

/**
 * Вход сотрудника: номер телефона и пароль. Номер запоминается на устройстве — на своём ТСД остаётся только пароль.
 * Пока кому-то не задали пароль, внизу есть старый вход по PIN — сразу после него сотрудник задаст номер и пароль.
 */
export function LoginScreen({ onLoggedIn }: LoginScreenProps) {
  const [companyName, setCompanyName] = useState('');
  const [legacy, setLegacy] = useState<StaffMember[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [phone, setPhone] = useState(readLastPhone);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [mode, setMode] = useState<'phone' | 'pin'>('phone');
  const [pinStaff, setPinStaff] = useState<StaffMember | null>(null);
  const [pin, setPin] = useState('');
  const passwordRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(() => {
    setLoadError(false);
    apiFetch<{ legacy: StaffMember[]; company_name?: string }>('/api/auth/staff')
      .then((r) => {
        setLegacy(r.legacy || []);
        setCompanyName(r.company_name || '');
        setLoaded(true);
      })
      .catch(() => setLoadError(true));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (loaded && phone.length === 10) passwordRef.current?.focus();
    // Только при первой загрузке: номер запомнен — сразу к паролю
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const fail = (err: unknown) => {
    setShake((n) => n + 1);
    setError(err instanceof Error ? err.message : 'Войти не получилось. Повторите ещё раз');
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (phone.length !== 10) return setError('В номере нужно 10 цифр после +7');
    if (!password) {
      passwordRef.current?.focus();
      return setError('Введите пароль');
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ token: string; staff: StaffMember }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone: `7${phone}`, password })
      });
      try {
        localStorage.setItem(PHONE_KEY, phone);
      } catch {
        /* ignore */
      }
      onLoggedIn(res.token, res.staff);
    } catch (err) {
      setPassword('');
      passwordRef.current?.focus();
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const submitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinStaff || busy) return;
    if (pin.length < 4) return setError('В PIN не меньше 4 цифр');
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ token: string; staff: StaffMember }>('/api/auth/login-pin', {
        method: 'POST',
        body: JSON.stringify({ staff_id: pinStaff.id, pin })
      });
      onLoggedIn(res.token, res.staff);
    } catch (err) {
      setPin('');
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  // Сканер ТСД «печатает» штрихкод очередью быстрее 35 мс на символ и жмёт Enter.
  // Такой ввод в поле пароля — не попытка входа: иначе случайные сканы заблокировали бы номер.
  const lastKeyAt = useRef(0);
  const burst = useRef(0);
  const onPasswordKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const now = performance.now();
    const fast = now - lastKeyAt.current < 35;
    lastKeyAt.current = now;
    if (e.key === 'Enter') {
      if (burst.current >= 4) {
        e.preventDefault();
        burst.current = 0;
        setPassword('');
        setError('Это скан штрихкода, а не пароль. Введите пароль вручную');
      }
      return;
    }
    if (e.key.length === 1) burst.current = fast ? burst.current + 1 : 0;
  };

  const errorLine = (
    <div key={shake} className={`min-h-5 px-4 text-center text-[14px] font-medium text-danger ${shake ? 'pin-shake' : ''}`} role="alert">
      {error}
    </div>
  );

  return (
    <div className="min-h-screen bg-fill flex flex-col items-center justify-center px-4 py-8 safe-top safe-bottom">
      <TopLoadBar active={!loaded && !loadError} />
      <div className="w-full max-w-sm">
        <div className="mb-7 flex flex-col items-center gap-2 text-center">
          <TarmaqLogo variant="light" height={44} />
          {companyName && <div className="text-[15px] text-muted">{companyName}</div>}
          <h1 className="sr-only">Вход в Tarmaq</h1>
        </div>

        {!loaded && !loadError && (
          <div className="t-panel p-4 space-y-3.5" aria-busy="true">
            <SmartLoadBar label="Подключаемся к магазину…" />
            <div className="space-y-2.5 pt-1">
              <Skeleton width="100%" height={46} radius={2} />
              <Skeleton width="100%" height={46} radius={2} />
              <Skeleton width="100%" height={46} radius={3} />
            </div>
          </div>
        )}

        {loadError && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <div className="text-[17px] font-semibold text-ink">Нет связи с Tarmaq</div>
            <div className="text-[15px] text-muted">Включите Wi-Fi: устройство должно быть в одной сети со складским компьютером.</div>
            <button type="button" onClick={load} className="t-btn-primary">
              Повторить
            </button>
          </div>
        )}

        {loaded && mode === 'phone' && (
          <form onSubmit={submit} noValidate>
            <FormGroup>
              <FormRow label="Телефон" htmlFor="login-phone" note={phoneProblem(phone)} noteTone="danger">
                <PhoneInput
                  id="login-phone"
                  value={phone}
                  onChange={(v) => {
                    setPhone(v);
                    setError('');
                  }}
                  autoFocus={phone.length !== 10}
                  onEnter={() => passwordRef.current?.focus()}
                />
              </FormRow>
              <FormRow label="Пароль" htmlFor="login-password">
                <PasswordInput
                  id="login-password"
                  inputRef={passwordRef}
                  value={password}
                  onChange={(v) => {
                    setPassword(v);
                    setError('');
                  }}
                  onKeyDown={onPasswordKey}
                  placeholder="Ваш пароль"
                />
              </FormRow>
            </FormGroup>
            <div className="py-2">{errorLine}</div>
            <button type="submit" disabled={busy} className="t-btn-primary !h-12 w-full !text-[17px]">
              {busy ? 'Входим…' : 'Войти'}
            </button>
            {legacy.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMode('pin');
                  setError('');
                  setPinStaff(legacy.length === 1 ? legacy[0] : null);
                }}
                className="mt-2 min-h-11 w-full cursor-pointer text-center text-[15px] font-medium text-accent"
              >
                Войти по старому PIN
              </button>
            )}
            <div className="mt-4 px-4 text-center text-[13px] text-muted text-balance">
              Забыли пароль? Новый задаст владелец или администратор.
            </div>
          </form>
        )}

        {loaded && mode === 'pin' && (
          <div className="form-stack">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (pinStaff && legacy.length > 1) setPinStaff(null);
                  else setMode('phone');
                  setPin('');
                  setError('');
                }}
                className="bar-btn shrink-0"
                aria-label="Назад"
              >
                <ChevronLeft className="h-6 w-6 -translate-x-px" />
              </button>
              <div className="min-w-0">
                <div className="truncate text-[20px] font-bold leading-tight text-ink">{pinStaff ? pinStaff.name : 'Вход по PIN'}</div>
                <div className="text-[14px] text-muted">{pinStaff ? ACCESS_LABELS[pinStaff.access] : 'Последний раз: потом зададите пароль'}</div>
              </div>
            </div>

            {!pinStaff && (
              <FormGroup>
                {legacy.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setPinStaff(s);
                      setPin('');
                      setError('');
                    }}
                    className="form-choice"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[15px] font-bold text-accent">
                      {s.name.trim().charAt(0).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] text-ink">{s.name}</span>
                      <span className="block text-[13px] text-muted">{ACCESS_LABELS[s.access] || s.access_label}</span>
                    </span>
                  </button>
                ))}
              </FormGroup>
            )}

            {pinStaff && (
              <form onSubmit={submitPin}>
                <label htmlFor="login-pin" className="t-label text-center">
                  Персональный PIN-код сотрудника
                </label>
                <input
                  id="login-pin"
                  autoFocus
                  value={pin}
                  onChange={(e) => {
                    setPin(e.target.value.replace(/\D/g, '').slice(0, 8));
                    setError('');
                  }}
                  inputMode="numeric"
                  type="password"
                  autoComplete="off"
                  placeholder="••••"
                  className="t-input !h-14 w-full !bg-surface text-center !text-[24px] tabular-nums tracking-[0.4em]"
                />
                <div className="py-2">{errorLine}</div>
                <button type="submit" disabled={busy || pin.length < 4} className="t-btn-primary !h-12 w-full !text-[17px]">
                  {busy ? 'Входим…' : 'Войти'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
