import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { ACCESS_LABELS, maskPhone10, phoneDigits, type StaffMember } from '../lib/auth';
import { TarmaqLogo } from './TarmaqLogo';

interface PhoneInputProps {
  /** 10 цифр после +7 */
  value: string;
  onChange: (digits: string) => void;
  id?: string;
  autoFocus?: boolean;
  className?: string;
  onEnter?: () => void;
}

/** Номер телефона: «+7» стоит отдельно, вводятся 10 цифр. Вставка «8 707…» или «+7 707…» тоже понимается */
export function PhoneInput({ value, onChange, id, autoFocus, className = '', onEnter }: PhoneInputProps) {
  const wrong = value.length > 0 && value[0] !== '7';
  return (
    <span className={`relative flex items-center ${className}`}>
      <span className="absolute left-3 text-[15px] font-semibold text-muted tabular-nums pointer-events-none">+7</span>
      <input
        id={id}
        value={maskPhone10(value)}
        onChange={(e) => onChange(phoneDigits(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
        type="tel"
        inputMode="numeric"
        autoComplete="username"
        autoFocus={autoFocus}
        placeholder="707 123 45 67"
        aria-invalid={wrong || undefined}
        className="t-input w-full !pl-10 tabular-nums tracking-wide"
      />
      {wrong && (
        <span className="absolute -bottom-5 left-0 text-[11px] text-warning whitespace-nowrap">Номер в Казахстане начинается с 7</span>
      )}
    </span>
  );
}

interface PasswordInputProps {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  placeholder?: string;
  autoComplete?: 'current-password' | 'new-password' | 'off';
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  ariaLabel?: string;
}

/** Пароль с кнопкой «показать»: на ТСД без неё легко ошибиться */
export function PasswordInput({
  value,
  onChange,
  id,
  placeholder = 'Не короче 6 символов',
  autoComplete = 'current-password',
  autoFocus,
  inputRef,
  onKeyDown,
  ariaLabel
}: PasswordInputProps) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative flex items-center">
      <input
        id={id}
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value.slice(0, 64))}
        onKeyDown={onKeyDown}
        type={shown ? 'text' : 'password'}
        autoComplete={autoComplete}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="t-input w-full !pr-11"
      />
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? 'Скрыть пароль' : 'Показать пароль'}
        className="absolute right-1 h-9 w-9 rounded-full flex items-center justify-center text-muted hover:bg-fill cursor-pointer"
        tabIndex={-1}
      >
        {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </span>
  );
}

/** Подсказка о силе пароля — без лишней строгости, только чтобы не ставили «123456» */
export function passwordProblem(pw: string): string | null {
  const len = [...pw].length;
  if (len === 0) return null;
  if (len < 6) return `Ещё ${6 - len} ${6 - len === 1 ? 'символ' : 6 - len < 5 ? 'символа' : 'символов'}`;
  if (!pw.trim()) return 'Только пробелы — так нельзя';
  if (/^(.)\1+$/u.test(pw) || '01234567890'.includes(pw) || '09876543210'.includes(pw)) return 'Слишком простой';
  return null;
}

interface CredentialsFieldsProps {
  staff: StaffMember;
  /** true — первый раз после старого PIN: текущий пароль не нужен */
  first: boolean;
  onDone: (token: string, staff: StaffMember) => void;
  onCancel?: () => void;
  cancelLabel?: string;
}

function CredentialsFields({ staff, first, onDone, onCancel, cancelLabel = 'Отмена' }: CredentialsFieldsProps) {
  const [phone, setPhone] = useState(() => (staff.phone ? staff.phone.slice(1) : ''));
  const [current, setCurrent] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (phone.length !== 10) return setError('Номер телефона: 10 цифр после +7');
    if (!first && !current) return setError('Введите текущий пароль');
    const problem = passwordProblem(pw) || (pw.length === 0 ? 'Придумайте пароль' : null);
    if (problem) return setError(`Новый пароль: ${problem.toLowerCase()}`);
    if (pw !== pw2) return setError('Пароли не совпадают');
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ token: string; staff: StaffMember }>('/api/auth/credentials', {
        method: 'POST',
        body: JSON.stringify({ phone: `7${phone}`, password: pw, ...(first ? {} : { current_password: current }) })
      });
      onDone(res.token, res.staff);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Нет связи с сервером');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block">
        <span className="t-label">Номер телефона — это ваш логин</span>
        <PhoneInput value={phone} onChange={setPhone} autoFocus={first && !phone} />
      </label>
      {!first && (
        <label className="block pt-1">
          <span className="t-label">Текущий пароль</span>
          <PasswordInput value={current} onChange={setCurrent} autoFocus />
        </label>
      )}
      <label className="block pt-1">
        <span className="t-label">Новый пароль</span>
        <PasswordInput value={pw} onChange={setPw} autoComplete="new-password" />
        {passwordProblem(pw) && <span className="block mt-1 text-[12px] text-warning">{passwordProblem(pw)}</span>}
      </label>
      <label className="block">
        <span className="t-label">Ещё раз</span>
        <PasswordInput value={pw2} onChange={setPw2} autoComplete="new-password" placeholder="Повторите пароль" />
      </label>
      <div className="min-h-5 text-[13px] font-medium text-danger" role="alert">
        {error}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="t-btn-primary flex-1">
          <KeyRound className="h-4 w-4" />
          {busy ? 'Сохраняем…' : 'Сохранить'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="t-btn-secondary">
            {cancelLabel}
          </button>
        )}
      </div>
    </form>
  );
}

/** После старого входа по PIN: сотрудник сам задаёт номер и пароль, без этого дальше не пустит и сервер */
export function CredentialsScreen({
  staff,
  onDone,
  onCancel
}: {
  staff: StaffMember;
  onDone: (token: string, staff: StaffMember) => void;
  onCancel: () => void;
}) {
  return (
    <div className="min-h-screen bg-fill flex flex-col items-center justify-center px-4 py-8 safe-top safe-bottom">
      <div className="w-full max-w-sm">
        <div className="flex justify-center mb-6">
          <TarmaqLogo variant="light" height={40} />
        </div>
        <div className="t-panel p-4 sm:p-5 space-y-4">
          <div className="flex items-start gap-3">
            <span className="h-10 w-10 rounded-full bg-accent-soft text-accent flex items-center justify-center shrink-0">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-[18px] font-bold text-ink leading-tight">{staff.name}, задайте вход</h1>
              <div className="text-[13px] text-muted">
                {ACCESS_LABELS[staff.access]} · вход по PIN заменён: теперь вы входите по своему номеру и паролю
              </div>
            </div>
          </div>
          <CredentialsFields staff={staff} first onDone={onDone} onCancel={onCancel} cancelLabel="Выйти" />
        </div>
        <div className="mt-4 flex items-center justify-center gap-1.5 text-[12px] text-muted text-center">
          <LogOut className="h-3.5 w-3.5 shrink-0" />
          PIN больше не работает — после сохранения войти можно только по номеру и паролю
        </div>
      </div>
    </div>
  );
}

/** «Сменить пароль» из меню сотрудника */
export function PasswordModal({
  open,
  staff,
  onClose,
  onDone
}: {
  open: boolean;
  staff: StaffMember;
  onClose: () => void;
  onDone: (token: string, staff: StaffMember) => void;
}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/35 sm:backdrop-blur-[2px] sm:p-6 ios-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Сменить пароль"
        className="ios-sheet w-full sm:max-w-[420px] rounded-t-[22px] sm:rounded-[18px] bg-white p-5 shadow-[0_20px_60px_rgba(0,0,0,0.25)] safe-bottom max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-[17px] font-semibold text-ink">Сменить пароль</div>
        <div className="text-[13px] text-muted mb-4">
          На этом устройстве вы останетесь, на остальных потребуется войти заново
        </div>
        <CredentialsFields staff={staff} first={false} onDone={onDone} onCancel={onClose} />
      </div>
    </div>
  );
}
