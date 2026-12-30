import { bindEdgeSwipe } from '../lib/edgeSwipe';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, KeyRound, LoaderCircle, WifiOff } from 'lucide-react';
import { apiFetch, hasPhysicalKeyboard } from '../lib/api';
import { ACCESS_LABELS, type StaffMember } from '../lib/auth';
import { TarmaqLogo } from './TarmaqLogo';
import { BootSplash, TopLoadBar } from './StoreSkeleton';
import { PasswordInput, PhoneInput, phoneProblem } from './CredentialsForm';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Switch } from '@astryxdesign/core/Switch';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { FormGroup, TarmaqModal } from './ui';
import { WarehouseArt } from './WarehouseArt';

interface LoginScreenProps {
  onLoggedIn: (token: string, staff: StaffMember) => void;
  retryConnection?: () => void;
}

const PHONE_KEY = 'tarmaq.lastPhone';
const REMEMBER_KEY = 'tarmaq.rememberPhone';

function rememberPhone() {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== 'off';
  } catch {
    return false;
  }
}

function readLastPhone() {
  try {
    const saved = rememberPhone() && localStorage.getItem(PHONE_KEY);
    return saved && /^\d{10}$/.test(saved) ? saved : '';
  } catch {
    return '';
  }
}

/**
 * Вход сотрудника: номер телефона и пароль. Номер запоминается на устройстве — на своём ТСД остаётся только пароль.
 * Пока кому-то не задали пароль, внизу есть старый вход по PIN — сразу после него сотрудник задаст номер и пароль.
 */
export function LoginScreen({ onLoggedIn, retryConnection }: LoginScreenProps) {
  const [companyName, setCompanyName] = useState('');
  const [legacy, setLegacy] = useState<StaffMember[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(Boolean(retryConnection));
  const [artFailed, setArtFailed] = useState(false);
  const [help, setHelp] = useState(false);
  const [remember, setRemember] = useState(rememberPhone);
  const changeRemember = (next: boolean) => {
    setRemember(next);
    try {
      localStorage.setItem(REMEMBER_KEY, next ? 'on' : 'off');
      if (!next) localStorage.removeItem(PHONE_KEY);
    } catch {
      // Хранилище недоступно в приватном режиме.
    }
  };
  const [phone, setPhone] = useState(readLastPhone);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [mode, setMode] = useState<'phone' | 'pin'>('phone');
  const [pinStaff, setPinStaff] = useState<StaffMember | null>(null);
  const [pin, setPin] = useState('');
  const sheetRef = useRef<HTMLElement>(null);
  const backFromPin = useCallback(() => {
    if (pinStaff && legacy.length > 1) setPinStaff(null);
    else setMode('phone');
    setPin('');
    setError('');
  }, [pinStaff, legacy.length]);

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || mode !== 'pin' || busy || help) return;
    return bindEdgeSwipe(sheet, () => ({
      top: sheet,
      valid: () => sheet.isConnected && !sheet.inert,
      commit: backFromPin
    })).dispose;
  }, [mode, busy, help, backFromPin]);

  const passwordRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(() => {
    setLoadError(false);
    apiFetch<{ legacy: StaffMember[]; company_name?: string }>('/api/auth/staff', { signal: AbortSignal.timeout?.(10000) })
      .then((r) => {
        setLegacy(r.legacy || []);
        setCompanyName(r.company_name || '');
        setLoaded(true);
      })
      .catch(() => setLoadError(true));
  }, []);

  useEffect(() => {
    if (!retryConnection) load();
  }, [load, retryConnection]);

  useEffect(() => {
    if (!loadError) return;
    const retry = retryConnection ?? load;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [loadError, retryConnection, load]);

  useEffect(() => {
    if (loaded && phone.length === 10 && hasPhysicalKeyboard()) passwordRef.current?.focus({ preventScroll: true });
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
    if (phone.length !== 10) {
      document.getElementById('login-phone')?.focus({ preventScroll: true });
      return setError('В номере нужно 10 цифр после +7');
    }
    if (!password) {
      passwordRef.current?.focus({ preventScroll: true });
      return setError('Введите пароль');
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ token: string; staff: StaffMember }>('/api/auth/login', {
        signal: AbortSignal.timeout?.(15000),
        method: 'POST',
        body: JSON.stringify({ phone: `7${phone}`, password })
      });
      try {
        if (remember && rememberPhone()) localStorage.setItem(PHONE_KEY, phone);
      } catch {
        /* ignore */
      }
      onLoggedIn(res.token, res.staff);
    } catch (err) {
      setPassword('');
      passwordRef.current?.focus({ preventScroll: true });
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
        signal: AbortSignal.timeout?.(15000),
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

  if (!loaded && !loadError) return <BootSplash />;

  const phoneError = phoneProblem(phone);
  const errorLine = (
    <p key={shake} className={`text-sm font-medium text-danger min-h-5 ${shake ? 'pin-shake' : ''}`} role="alert">
      {error}
    </p>
  );

  return (
    <main className="login-screen">
      <TopLoadBar />
      <aside className="login-scene" aria-hidden="true">
        {artFailed ? <WarehouseArt /> : (
          <img src="/brand/warehouse.webp" alt="" fetchPriority="high" onError={() => setArtFailed(true)} />
        )}
      </aside>
      <section ref={sheetRef} className="login-sheet" inert={help}>
        <VStack gap={8} className="login-content w-full">
          <HStack className="login-brand"><TarmaqLogo variant="light" height={36} /></HStack>
          {loaded && mode === 'phone' && (
            <VStack gap={2}>
              <Heading level={1} weight="bold" className="login-title tracking-tight">Вход в систему</Heading>
              {companyName && <Text color="secondary" size="base" className="break-words">{companyName}</Text>}
            </VStack>
          )}

          {loadError && (
            <VStack gap={4} role="alert">
              <WifiOff aria-hidden className="size-8 text-muted" />
              <Heading level={1} weight="bold">Нет связи с Tarmaq</Heading>
              <Text color="secondary">Проверьте, что устройство и складской компьютер подключены к одной сети Wi-Fi.</Text>
              <Button variant="primary" size="lg" onClick={retryConnection ?? load} label="Повторить" />
            </VStack>
          )}

          {loaded && mode === 'phone' && (
            <form onSubmit={submit} noValidate className="login-form">
              <VStack gap={5}>
                <VStack gap={2}>
                  <label htmlFor="login-phone" className="text-sm font-semibold">Номер телефона</label>
                  <PhoneInput
                    id="login-phone"
                    value={phone}
                    onChange={(v) => {
                      setPhone(v);
                      setError('');
                    }}
                    withIcon
                    invalid={Boolean(error && phone.length !== 10)}
                    onEnter={() => passwordRef.current?.focus({ preventScroll: true })}
                  />
                  {phoneError && <Text size="sm" className="text-danger">{phoneError}</Text>}
                </VStack>
                <VStack gap={2}>
                  <label htmlFor="login-password" className="text-sm font-semibold">Пароль</label>
                  <PasswordInput
                    id="login-password"
                    withIcon
                    inputRef={passwordRef}
                    value={password}
                    onChange={(v) => {
                      setPassword(v);
                      setError('');
                    }}
                    onKeyDown={onPasswordKey}
                    placeholder="Введите пароль"
                  />
                </VStack>
                <HStack gap={2} vAlign="center" hAlign="between" className="login-options flex-wrap">
                  <Switch label="Запомнить номер" value={remember} onChange={changeRemember} size="sm" isDisabled={busy} />
                  <button type="button" onClick={() => setHelp(true)} className="login-link">Забыли пароль?</button>
                </HStack>
                {errorLine}
                <button type="submit" disabled={busy} className="t-btn-primary login-submit">
                  {busy ? 'Входим…' : 'Войти'}
                  {busy ? <LoaderCircle aria-hidden className="size-5 motion-safe:animate-spin" /> : <ArrowRight aria-hidden className="size-5" />}
                </button>
              </VStack>
              {legacy.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('pin');
                    setError('');
                    setPinStaff(legacy.length === 1 ? legacy[0] : null);
                  }}
                  disabled={busy}
                  className="login-link mt-2 w-full text-center"
                >
                  Войти по старому PIN
                </button>
              )}
            </form>
          )}

          {loaded && mode === 'pin' && (
            <VStack gap={5}>
              <HStack vAlign="center" gap={3}>
                <button
                  type="button"
                  onClick={backFromPin}
                  disabled={busy}
                  aria-label="Назад"
                >
                  <ChevronLeft className="size-6" />
                </button>
                <VStack className="min-w-0">
                  <Heading level={1} className="truncate text-xl">{pinStaff ? pinStaff.name : 'Вход по PIN'}</Heading>
                  <Text size="sm" color="secondary">{pinStaff ? ACCESS_LABELS[pinStaff.access] : 'После входа задайте новый пароль'}</Text>
                </VStack>
              </HStack>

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
                      <Text weight="bold" color="accent" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft">
                        {s.name.trim().charAt(0).toUpperCase()}
                      </Text>
                      <VStack as="span" className="min-w-0 flex-1">
                        <Text size="base" maxLines={1}>{s.name}</Text>
                        <Text size="sm" color="secondary">{ACCESS_LABELS[s.access] || s.access_label}</Text>
                      </VStack>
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
                    value={pin}
                    onChange={(e) => {
                      setPin(e.target.value.replace(/\D/g, '').slice(0, 8));
                      setError('');
                    }}
                    inputMode="numeric"
                    type="password"
                    autoComplete="off"
                    placeholder="••••"
                    className="t-input h-14 w-full text-center text-2xl tabular-nums tracking-widest"
                  />
                  <VStack className="py-2">{errorLine}</VStack>
                  <button type="submit" disabled={busy || pin.length < 4} className="t-btn-primary login-submit">
                    {busy ? 'Входим…' : 'Войти'}
                  </button>
                </form>
              )}
            </VStack>
          )}
        </VStack>
      </section>
      <TarmaqModal open={help} title="Как восстановить доступ" icon={<KeyRound aria-hidden className="size-5" />}
        onClose={() => setHelp(false)} maxWidthClass="max-w-md">
        <VStack gap={4}>
          <Text size="base">Попросите владельца или администратора магазина задать вам новый пароль в разделе «Сотрудники».</Text>
          <Text color="secondary">После входа откройте меню профиля и выберите «Сменить пароль».</Text>
          <Button label="Вернуться ко входу" variant="primary" size="lg" onClick={() => setHelp(false)} />
        </VStack>
      </TarmaqModal>
    </main>
  );
}
