import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, Lock, LogIn, RefreshCw } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { ACCESS_LABELS, type StaffMember } from '../lib/auth';
import { TarmaqLogo } from './TarmaqLogo';
import { PasswordInput, PhoneInput } from './CredentialsForm';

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
    setError(err instanceof ApiError ? err.message : 'Нет связи с сервером');
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (phone.length !== 10) return setError('Введите номер телефона: 10 цифр после +7');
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
    if (pin.length < 4) return setError('PIN — минимум 4 цифры');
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

  return (
    <div className="min-h-screen bg-fill flex flex-col items-center justify-center px-4 py-8 safe-top safe-bottom">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center gap-1.5 mb-6">
          <TarmaqLogo variant="light" height={40} />
          {companyName && <div className="text-[13px] text-muted text-center">{companyName}</div>}
        </div>

        <div className="t-panel p-4 sm:p-5">
          {!loaded && !loadError && <div className="py-10 text-center text-[15px] text-muted">Загрузка…</div>}

          {loadError && (
            <div className="py-6 text-center space-y-3">
              <div className="text-[15px] font-semibold text-ink">Нет связи с сервером</div>
              <div className="text-[13px] text-muted">Проверьте Wi-Fi: устройство должно быть в одной сети со складским компьютером.</div>
              <button type="button" onClick={load} className="t-btn-primary">
                <RefreshCw className="h-4 w-4" />
                Повторить
              </button>
            </div>
          )}

          {loaded && mode === 'phone' && (
            <form onSubmit={submit} className="space-y-3" noValidate>
              <div>
                <h1 className="text-[20px] font-bold text-ink">Вход</h1>
                <div className="text-[13px] text-muted">Ваш номер телефона и пароль</div>
              </div>
              <label className="block">
                <span className="t-label">Номер телефона</span>
                <PhoneInput
                  value={phone}
                  onChange={(v) => {
                    setPhone(v);
                    setError('');
                  }}
                  autoFocus={phone.length !== 10}
                  onEnter={() => passwordRef.current?.focus()}
                />
              </label>
              <label className="block pt-1">
                <span className="t-label">Пароль</span>
                <PasswordInput
                  inputRef={passwordRef}
                  value={password}
                  onChange={(v) => {
                    setPassword(v);
                    setError('');
                  }}
                  onKeyDown={onPasswordKey}
                  placeholder="Пароль"
                />
              </label>
              <div key={shake} className={`min-h-5 text-[13px] font-medium text-danger ${shake ? 'pin-shake' : ''}`} role="alert">
                {error}
              </div>
              <button type="submit" disabled={busy} className="t-btn-primary w-full !h-12 !text-[16px]">
                <LogIn className="h-4 w-4" />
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
                  className="w-full text-center text-[13px] font-medium text-accent hover:underline cursor-pointer py-1"
                >
                  Мне ещё не выдали пароль — войти по старому PIN
                </button>
              )}
            </form>
          )}

          {loaded && mode === 'pin' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (pinStaff && legacy.length > 1) setPinStaff(null);
                    else setMode('phone');
                    setPin('');
                    setError('');
                  }}
                  className="h-10 w-10 -ml-1 rounded-full hover:bg-fill flex items-center justify-center cursor-pointer"
                  aria-label="Назад"
                >
                  <ChevronLeft className="h-5 w-5 text-ink" />
                </button>
                <div className="min-w-0">
                  <div className="text-[18px] font-bold text-ink truncate">{pinStaff ? pinStaff.name : 'Старый вход по PIN'}</div>
                  <div className="text-[13px] text-muted">
                    {pinStaff ? ACCESS_LABELS[pinStaff.access] : 'Один раз — потом зададите номер и пароль'}
                  </div>
                </div>
              </div>

              {!pinStaff && (
                <ul className="space-y-1.5">
                  {legacy.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setPinStaff(s);
                          setPin('');
                          setError('');
                        }}
                        className="w-full min-h-14 rounded-[12px] bg-fill hover:bg-fill-2 px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer transition-colors"
                      >
                        <span className="h-10 w-10 rounded-full bg-accent-soft text-accent font-bold text-[16px] flex items-center justify-center shrink-0">
                          {s.name.trim().charAt(0).toUpperCase()}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[16px] font-semibold text-ink truncate">{s.name}</span>
                          <span className="block text-[13px] text-muted">{ACCESS_LABELS[s.access] || s.access_label}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {pinStaff && (
                <form onSubmit={submitPin} className="space-y-3">
                  <input
                    autoFocus
                    value={pin}
                    onChange={(e) => {
                      setPin(e.target.value.replace(/\D/g, '').slice(0, 8));
                      setError('');
                    }}
                    inputMode="numeric"
                    type="password"
                    autoComplete="off"
                    placeholder="PIN"
                    aria-label="PIN"
                    className="t-input w-full text-center text-[22px] tabular-nums tracking-[0.4em]"
                  />
                  <div key={shake} className={`min-h-5 text-center text-[13px] font-medium text-danger ${shake ? 'pin-shake' : ''}`} role="alert">
                    {error}
                  </div>
                  <button type="submit" disabled={busy || pin.length < 4} className="t-btn-primary w-full !h-12">
                    {busy ? 'Входим…' : 'Войти по PIN'}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        <div className="mt-4 flex items-center justify-center gap-1.5 text-[12px] text-muted text-center">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          Забыли пароль — владелец или администратор задаст новый в «Сотрудники и доступ»
        </div>
      </div>
    </div>
  );
}
