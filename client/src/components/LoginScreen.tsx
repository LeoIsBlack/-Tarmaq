import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, Delete, Lock, RefreshCw } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { ACCESS_LABELS, type StaffMember } from '../lib/auth';
import { TarmaqLogo } from './TarmaqLogo';

interface LoginScreenProps {
  onLoggedIn: (token: string, staff: StaffMember) => void;
  /** Сервер ещё не ответил — возможно, нет сети */
  offlineHint?: boolean;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** Вход сотрудника: выбрать себя и набрать PIN. Крупные кнопки — под палец на ТСД и телефоне. */
export function LoginScreen({ onLoggedIn }: LoginScreenProps) {
  const [companyName, setCompanyName] = useState('');
  const [staff, setStaff] = useState<StaffMember[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [picked, setPicked] = useState<StaffMember | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const pinRef = useRef(pin);
  pinRef.current = pin;

  const load = useCallback(() => {
    setLoadError(false);
    apiFetch<{ staff: StaffMember[]; company_name?: string }>('/api/auth/staff')
      .then((r) => {
        setStaff(r.staff);
        setCompanyName(r.company_name || '');
        // Один сотрудник — сразу к PIN
        if (r.staff.length === 1) setPicked(r.staff[0]);
      })
      .catch(() => setLoadError(true));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const submit = useCallback(
    async (value: string) => {
      if (!picked || busy) return;
      if (value.length < 4) {
        setError('PIN — минимум 4 цифры');
        return;
      }
      setBusy(true);
      setError('');
      try {
        const res = await apiFetch<{ token: string; staff: StaffMember }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ staff_id: picked.id, pin: value })
        });
        onLoggedIn(res.token, res.staff);
      } catch (err) {
        setPin('');
        setShake((n) => n + 1);
        setError(err instanceof ApiError ? err.message : 'Нет связи с сервером');
      } finally {
        setBusy(false);
      }
    },
    [picked, busy, onLoggedIn]
  );

  const press = useCallback(
    (d: string) => {
      setError('');
      setPin((p) => (p.length >= 8 ? p : p + d));
    },
    []
  );

  // Физическая клавиатура ТСД и ПК: цифры, Backspace, Enter.
  // Сканер «печатает» штрихкод очередью быстрее 35 мс на цифру — такой ввод не считаем попыткой PIN,
  // иначе случайные сканы за 5 раз заблокировали бы сотрудника.
  const lastKeyAt = useRef(0);
  const burst = useRef(false);
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => {
      const now = performance.now();
      const fast = now - lastKeyAt.current < 35;
      lastKeyAt.current = now;
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        // Пауза после скана — дальше снова ручной ввод
        burst.current = fast;
        if (burst.current) {
          setPin('');
          return;
        }
        press(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setPin((p) => p.slice(0, -1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (burst.current) {
          burst.current = false;
          setPin('');
          setError('Это скан штрихкода. Введите PIN на кнопках');
          return;
        }
        void submit(pinRef.current);
      } else if (e.key === 'Escape' && staff && staff.length > 1) {
        setPicked(null);
        setPin('');
        setError('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked, press, submit, staff]);

  return (
    <div className="min-h-screen bg-fill flex flex-col items-center justify-center px-4 py-8 safe-top safe-bottom">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center gap-1.5 mb-6">
          <TarmaqLogo variant="light" />
          {companyName && <div className="text-[13px] text-muted text-center">{companyName}</div>}
        </div>

        <div className="t-panel p-4 sm:p-5">
          {!staff && !loadError && <div className="py-10 text-center text-[15px] text-muted">Загрузка…</div>}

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

          {staff && !picked && (
            <>
              <h1 className="text-[20px] font-bold text-ink">Кто работает?</h1>
              <div className="text-[13px] text-muted mb-3">Выберите себя и введите PIN</div>
              <ul className="space-y-1.5">
                {staff.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setPicked(s);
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
            </>
          )}

          {picked && (
            <>
              <div className="flex items-center gap-2 mb-4">
                {staff && staff.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPicked(null);
                      setPin('');
                      setError('');
                    }}
                    className="h-10 w-10 -ml-1 rounded-full hover:bg-fill flex items-center justify-center cursor-pointer"
                    aria-label="Выбрать другого сотрудника"
                  >
                    <ChevronLeft className="h-5 w-5 text-ink" />
                  </button>
                )}
                <div className="min-w-0">
                  <div className="text-[18px] font-bold text-ink truncate">{picked.name}</div>
                  <div className="text-[13px] text-muted">{ACCESS_LABELS[picked.access] || picked.access_label}</div>
                </div>
              </div>

              <div
                key={shake}
                className={`flex justify-center gap-3 h-6 items-center ${shake ? 'pin-shake' : ''}`}
                aria-label={`Введено цифр: ${pin.length}`}
              >
                {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
                  <span
                    key={i}
                    className={`h-3.5 w-3.5 rounded-full transition-colors ${i < pin.length ? 'bg-ink' : 'bg-line'}`}
                  />
                ))}
              </div>
              <div className="h-6 mt-1 text-center text-[13px] font-medium text-danger" role="alert">
                {error}
              </div>

              <div className="grid grid-cols-3 gap-2 mt-1">
                {KEYS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={busy}
                    onClick={() => press(k)}
                    className="h-14 rounded-[12px] bg-fill hover:bg-fill-2 active:scale-[0.97] text-[22px] font-semibold text-ink tabular-nums cursor-pointer transition"
                  >
                    {k}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={busy || pin.length === 0}
                  onClick={() => setPin((p) => p.slice(0, -1))}
                  className="h-14 rounded-[12px] hover:bg-fill flex items-center justify-center text-muted cursor-pointer disabled:opacity-40"
                  aria-label="Стереть цифру"
                >
                  <Delete className="h-6 w-6" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => press('0')}
                  className="h-14 rounded-[12px] bg-fill hover:bg-fill-2 active:scale-[0.97] text-[22px] font-semibold text-ink tabular-nums cursor-pointer transition"
                >
                  0
                </button>
                <button
                  type="button"
                  disabled={busy || pin.length < 4}
                  onClick={() => void submit(pin)}
                  className="h-14 rounded-[12px] bg-accent text-white text-[16px] font-semibold cursor-pointer disabled:opacity-40 active:scale-[0.97] transition"
                >
                  {busy ? '…' : 'Войти'}
                </button>
              </div>
            </>
          )}
        </div>

        <div className="mt-4 flex items-center justify-center gap-1.5 text-[12px] text-muted text-center">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          Забыли PIN — попросите владельца сменить его в «Сотрудники и доступ»
        </div>
      </div>
    </div>
  );
}
