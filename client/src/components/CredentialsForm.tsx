import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, LockKeyhole, Phone } from 'lucide-react';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { useReportDirty } from '../hooks/useReportDirty';
import { apiFetch } from '../lib/api';
import { maskPhone10, phoneDigits, type StaffMember } from '../lib/auth';
import { TarmaqLogo } from './TarmaqLogo';
import { FormGroup, FormRow, TarmaqModal } from './ui';

interface PhoneInputProps {
  /** 10 цифр после +7 */
  value: string;
  onChange: (digits: string) => void;
  id?: string;
  onEnter?: () => void;
  withIcon?: boolean;
  invalid?: boolean;
}

/** Номер телефона: «+7» стоит отдельно, вводятся 10 цифр. Вставка «8 707…» или «+7 707…» тоже понимается */
export function PhoneInput({ value, onChange, id, onEnter, withIcon, invalid }: PhoneInputProps) {
  return (
    <HStack as="span" className="phone-field" vAlign="center">
      {withIcon && <Phone aria-hidden className="login-icon" />}
      <Text color="inherit" type="inherit" className="phone-prefix">+7</Text>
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
        enterKeyHint={onEnter ? 'next' : undefined}
        autoComplete="username"
        placeholder="707 123 45 67"
        aria-invalid={invalid || phoneProblem(value) !== null || undefined}
        className="t-input tabular-nums"
      />
    </HStack>
  );
}

/** Подсказка под номером, пока его набирают */
export const phoneProblem = (digits: string) =>
  digits.length > 0 && digits[0] !== '7' ? 'Номер в Казахстане начинается с 7 — проверьте первую цифру' : null;

interface PasswordInputProps {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  placeholder?: string;
  autoComplete?: 'current-password' | 'new-password' | 'off';
  inputRef?: React.Ref<HTMLInputElement>;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  ariaLabel?: string;
  withIcon?: boolean;
}

/** Пароль с кнопкой «показать»: на ТСД без неё легко ошибиться */
export function PasswordInput({
  value,
  onChange,
  id,
  placeholder = 'От 6 символов',
  autoComplete = 'current-password',
  inputRef,
  onKeyDown,
  ariaLabel,
  withIcon
}: PasswordInputProps) {
  const [shown, setShown] = useState(false);
  return (
    <HStack as="span" className="relative w-full" vAlign="center">
      {withIcon && <LockKeyhole aria-hidden className="login-icon" />}
      <input
        id={id}
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value.slice(0, 64))}
        onKeyDown={onKeyDown}
        type={shown ? 'text' : 'password'}
        autoComplete={autoComplete}
        enterKeyHint={autoComplete === 'current-password' ? 'go' : undefined}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="t-input has-eye w-full"
      />
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? 'Скрыть пароль' : 'Показать пароль'}
        className="pw-eye"
        aria-pressed={shown}
        onMouseDown={(event) => event.preventDefault()}
      >
        {shown ? <EyeOff aria-hidden className="size-5" /> : <Eye aria-hidden className="size-5" />}
      </button>
    </HStack>
  );
}

/** Подсказка о силе пароля — без лишней строгости, только чтобы не ставили «123456» */
export function passwordProblem(pw: string): string | null {
  const len = [...pw].length;
  if (len === 0) return null;
  if (len < 6) return `Ещё ${6 - len} ${6 - len === 1 ? 'символ' : 6 - len < 5 ? 'символа' : 'символов'} (нужно минимум 6)`;
  if (!pw.trim()) return 'Одних пробелов недостаточно — добавьте буквы или цифры';
  if (/^(.)\1+$/u.test(pw) || '01234567890'.includes(pw) || '09876543210'.includes(pw)) {
    return 'Слишком простой пароль — не используйте 123456 или одинаковые символы';
  }
  return null;
}

/** Требования к паролю видны сразу до ввода, а не только после ошибки */
export function passwordGuide(pw: string, optional = false): { text: string; tone: 'muted' | 'danger' } {
  if (pw.length === 0) {
    return {
      text: optional
        ? 'Оставьте пустым, чтобы не менять. Для нового: от 6 символов (буквы или цифры, не 123456)'
        : 'Минимум 6 символов: буквы или цифры, не подряд (не 123456 и не 111111)',
      tone: 'muted'
    };
  }
  const problem = passwordProblem(pw);
  if (problem) return { text: problem, tone: 'danger' };
  return { text: 'Пароль подходит по требованиям', tone: 'muted' };
}

/** Номер и новый пароль: одни и те же строки в окне «Сменить пароль» и на экране первого входа */
function useCredentials(staff: StaffMember, first: boolean, onDone: (token: string, staff: StaffMember) => void) {
  const [phone, setPhone] = useState(() => (staff.phone ? staff.phone.slice(1) : ''));
  const [current, setCurrent] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (phone.length !== 10) return setError('Укажите полный номер телефона: 10 цифр после +7 (например, 707 123 45 67)');
    if (!first && !current) return setError('Введите текущий пароль, чтобы подтвердить смену');
    const problem = passwordProblem(pw) || (pw.length === 0 ? 'введите новый пароль от 6 символов' : null);
    if (problem) return setError(`Новый пароль: ${problem.toLowerCase()}`);
    if (pw !== pw2) return setError('Пароли не совпадают — проверьте оба поля');
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ token: string; staff: StaffMember }>('/api/auth/credentials', {
        method: 'POST',
        body: JSON.stringify({ phone: `7${phone}`, password: pw, ...(first ? {} : { current_password: current }) })
      });
      onDone(res.token, res.staff);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить пароль. Проверьте связь с сервером и попробуйте ещё раз');
    } finally {
      setBusy(false);
    }
  };

  const pwGuide = passwordGuide(pw);
  const repeatMismatch = pw2.length > 0 && pw !== pw2 ? 'Пароли не совпадают — введите тот же пароль ещё раз' : undefined;
  const canSubmit =
    !busy &&
    phone.length === 10 &&
    (first || current.length > 0) &&
    pw.length > 0 &&
    passwordProblem(pw) === null &&
    pw === pw2;

  const fields = (
    <>
      <FormGroup note={first ? 'По этому номеру и паролю вы будете входить. PIN больше не нужен.' : undefined}>
        <FormRow
          label="Телефон"
          htmlFor="cr-phone"
          note={phoneProblem(phone) || undefined}
          noteTone={phoneProblem(phone) ? 'danger' : 'muted'}
        >
          <PhoneInput id="cr-phone" value={phone} onChange={setPhone} />
        </FormRow>
        {!first && (
          <FormRow label="Текущий" htmlFor="cr-current">
            <PasswordInput id="cr-current" value={current} onChange={setCurrent} placeholder="Ваш пароль" />
          </FormRow>
        )}
      </FormGroup>

      <FormGroup
        note={
          <>
            <span className="block">
              {first
                ? 'Используйте этот пароль для входа в Tarmaq.'
                : 'После смены пароля на других устройствах нужно будет войти заново.'}
            </span>
            <span className={`mt-1.5 block ${pwGuide.tone === 'danger' ? 'text-danger' : ''}`}>{pwGuide.text}</span>
            {repeatMismatch && <span className="mt-1 block text-danger">{repeatMismatch}</span>}
          </>
        }
      >
        <FormRow label="Новый" htmlFor="cr-pw">
          <PasswordInput id="cr-pw" value={pw} onChange={setPw} autoComplete="new-password" placeholder="От 6 символов" />
        </FormRow>
        <FormRow label="Ещё раз" htmlFor="cr-pw2">
          <PasswordInput id="cr-pw2" value={pw2} onChange={setPw2} autoComplete="new-password" placeholder="Повторите" />
        </FormRow>
      </FormGroup>

      {error && (
        <p role="alert" className="px-4 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </>
  );
  const isDirty = Boolean(current || pw || pw2) || phone !== (staff.phone ? staff.phone.slice(1) : '');
  return { fields, submit, busy, isDirty, canSubmit };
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
  const { fields, submit, busy } = useCredentials(staff, true, onDone);
  return (
    <div className="min-h-full bg-fill flex flex-col items-center justify-center px-4 py-8 safe-top safe-bottom">
      <form onSubmit={submit} noValidate className="form-stack w-full max-w-sm">
        <div className="flex flex-col items-center gap-3 text-center">
          <TarmaqLogo variant="light" height={40} />
          <h1 className="text-[20px] font-bold leading-tight text-ink">{staff.name}, задайте свой вход</h1>
        </div>
        {fields}
        <div className="flex flex-col gap-2">
          <button type="submit" disabled={busy} className="t-btn-primary !h-12 w-full !text-[16px]">
            {busy ? 'Сохраняем…' : 'Сохранить и войти'}
          </button>
          <button type="button" onClick={onCancel} className="min-h-11 cursor-pointer text-[15px] font-medium text-accent">
            Выйти
          </button>
        </div>
      </form>
    </div>
  );
}

/** Круглая синяя кнопка «Готово» в правом углу шапки, как на iPhone */
export function PasswordSaveButton({
  canSubmit,
  busy
}: {
  canSubmit: boolean;
  busy: boolean;
}) {
  return (
    <button
      type="submit"
      form="password-screen-form"
      disabled={!canSubmit || busy}
      aria-label={busy ? 'Сохраняем пароль' : 'Сохранить пароль'}
      className={`inline-flex size-10 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed ${
        canSubmit && !busy
          ? 'bg-accent text-white shadow-sm active:opacity-85'
          : 'bg-fill-2 text-faint'
      }`}
    >
      <Check className="size-5" strokeWidth={2.5} />
    </button>
  );
}

/** «Сменить пароль» в настройках: полноэкранный раздел в стиле iPhone */
export function PasswordScreen({
  staff,
  onDirtyChange,
  onStateChange,
  onDone
}: {
  staff: StaffMember;
  onDirtyChange: (dirty: boolean) => void;
  onStateChange?: (state: { canSubmit: boolean; busy: boolean }) => void;
  onDone: (token: string, staff: StaffMember) => void;
}) {
  const { fields, submit, busy, isDirty, canSubmit } = useCredentials(staff, false, onDone);
  useReportDirty(isDirty, onDirtyChange);
  useEffect(() => {
    onStateChange?.({ canSubmit, busy });
  }, [canSubmit, busy, onStateChange]);
  return (
    <form id="password-screen-form" onSubmit={submit} noValidate className="form-stack">
      {fields}
    </form>
  );
}

/** «Сменить пароль» из меню сотрудника */
export function PasswordModal(props: {
  open: boolean;
  staff: StaffMember;
  onClose: () => void;
  onDone: (token: string, staff: StaffMember) => void;
}) {
  // Закрыли и открыли снова — поля пустые
  return props.open ? <PasswordSheet {...props} /> : null;
}

function PasswordSheet({
  staff,
  onClose,
  onDone
}: {
  staff: StaffMember;
  onClose: () => void;
  onDone: (token: string, staff: StaffMember) => void;
}) {
  const { fields, submit, busy } = useCredentials(staff, false, onDone);
  return (
    <TarmaqModal
      open
      grouped
      onClose={onClose}
      title="Сменить пароль"
      subtitle="На других устройствах нужно будет войти заново"
      maxWidthClass="max-w-md"
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button type="submit" form="password-form" disabled={busy} className="t-btn-primary">
            {busy ? 'Сохраняем…' : 'Сохранить'}
          </button>
        </>
      }
    >
      <form id="password-form" onSubmit={submit} noValidate className="form-stack">
        {fields}
      </form>
    </TarmaqModal>
  );
}
