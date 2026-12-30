import { ScreenSkeleton } from '../StoreSkeleton';
import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { BadgeCheck, MessagesSquare } from 'lucide-react';
import { useReportDirty } from '../../hooks/useReportDirty';
import { useAccess } from '../../lib/auth';
import { chatApi, chatError, chatRefresh, type ChatStatus } from '../../lib/chat';
import type { Settings } from '../../types';
import { SectionHero } from '../SectionHero';

interface ChatProfileProps {
  status: ChatStatus;
  settings: Settings;
  /** Профиль открыт из настроек: отсюда можно перейти в сами чаты */
  onOpenChats?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

/** Профиль компании в чатах: экран в настройках и первый вход в раздел «Чаты» */
export function ChatProfile(props: ChatProfileProps) {
  const { info, error } = props.status;
  if (!info && !error) return <ScreenSkeleton label="Подключаем чаты…" />;
  if (!info)
    return (
      <section className="m-auto p-5 text-center">
        {error}
        {error && <Button label="Повторить" onClick={chatRefresh} />}
      </section>
    );
  return <ProfileForm key={info.company?.verification_status} {...props} />;
}

function ProfileForm({ status, settings, onOpenChats, onDirtyChange }: ChatProfileProps) {
  const owner = useAccess().access === 'owner';
  const c = status.info?.company;
  const [name, setName] = useState(c?.name || settings.company_name);
  const [phone, setPhone] = useState(c?.phone || settings.phone);
  const [city, setCity] = useState(c?.city || settings.city);
  const [bin, setBin] = useState(c?.bin_iin || settings.bin);
  const [code, setCode] = useState('');
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const state = c?.verification_status;
  const sms = state === 'sms' && !edit;
  // С чем открыли форму: пришедшие с сервера данные — ещё не правка человека
  const [initial] = useState({ name, phone, city, bin });
  const hasForm = owner && state !== 'verified' && state !== 'review' && Boolean(status.info?.configured);
  useReportDirty(
    hasForm &&
      (Boolean(code) || name !== initial.name || phone !== initial.phone || city !== initial.city || bin !== initial.bin),
    onDirtyChange
  );
  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (sms) await chatApi('company/verify', { code });
      else await chatApi('company/register', { name, phone, city, bin_iin: bin.trim() });
      setEdit(false);
      setCode('');
      onDirtyChange?.(false);
      chatRefresh();
    } catch (e) {
      setError(chatError(e));
    } finally {
      setBusy(false);
    }
  }
  if (!status.info?.configured) {
    return (
      <article className="mx-auto w-full max-w-xl">
        <SectionHero
          title="Чаты не настроены"
          subtitle="Tarmaq Chat"
          illustration={{ src: '/brand/messages.webp', width: 720, height: 480 }}
          footer={<p className="py-1 text-sm">Укажите адрес сервера Tarmaq Chat на компьютере магазина.</p>}
        />
      </article>
    );
  }
  return (
    <form
      className="mx-auto flex w-full max-w-md flex-col gap-4 rounded-hero bg-surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void submit();
      }}
    >
      <MessagesSquare className="size-9 text-accent" />
      <h2 className="text-xl font-bold text-ink">Профиль компании</h2>
      {state === 'verified' ? (
        <>
          <strong className="flex items-center gap-2">
            {c?.name}
            <BadgeCheck className="text-accent" />
          </strong>
          <p>
            {c?.city} · {c?.phone}
          </p>
          <p>БИН / ИИН {c?.bin_iin}</p>
          {onOpenChats && <Button variant="primary" label="Открыть чаты" onClick={onOpenChats} />}
        </>
      ) : !owner ? (
        <p>Подключить компанию к чатам может владелец.</p>
      ) : state === 'review' ? (
        <>
          <p>
            Телефон подтверждён. Заявка компании «{c?.name}» на проверке. После одобрения появится поиск партнёров.
          </p>
          <Button label="Проверить статус" onClick={chatRefresh} />
        </>
      ) : sms ? (
        <>
          <p>Код отправлен на +{c?.phone}. Он действует 5 минут.</p>
          <TextInput label="Код из SMS" value={code} onChange={setCode} inputMode="numeric" />
          <Button
            type="submit"
            variant="primary"
            label="Подтвердить телефон"
            isDisabled={busy || code.length !== 6}
          />
          <Button label="Изменить данные или запросить код снова" variant="ghost" onClick={() => setEdit(true)} />
        </>
      ) : (
        <>
          {state === 'rejected' && (
            <p className="text-danger">
              Не удалось подтвердить компанию. Проверьте реквизиты и подайте заявку снова.
            </p>
          )}
          <p className="text-muted">
            Партнёры смогут найти компанию по БИН, ИИН или телефону. В поиске видны только название и город.
          </p>
          <TextInput label="Название компании" value={name} onChange={setName} />
          <TextInput label="Город" value={city} onChange={setCity} />
          <TextInput label="БИН / ИИН" value={bin} onChange={setBin} inputMode="numeric" />
          <TextInput label="Телефон компании" value={phone} onChange={setPhone} inputMode="tel" />
          <Button
            type="submit"
            variant="primary"
            label={busy ? 'Отправка…' : 'Получить код по SMS'}
            isDisabled={busy}
          />
        </>
      )}
      {(error || status.error) && (
        <p role="alert" className="text-danger">
          {error || status.error}
        </p>
      )}
    </form>
  );
}
