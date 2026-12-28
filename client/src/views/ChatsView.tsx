import { SectionSearch } from '../components/SectionSearch';
import { SectionHero, SectionEmptyArt } from '../components/SectionHero';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Layout, LayoutContent, LayoutPanel } from '@astryxdesign/core/Layout';
import { Button } from '@astryxdesign/core/Button';
import { Badge } from '@astryxdesign/core/Badge';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { BadgeCheck, ChevronRight, MessagesSquare, Search, UserRoundPlus } from 'lucide-react';
import { useAccess } from '../lib/auth';
import { useShellPage } from '../lib/back';
import { captureIosPage } from '../lib/iosNavigation';
import {
  chatApi,
  chatError,
  chatRefresh,
  dayOf,
  timeOf,
  type Company,
  type Partner,
  type Room,
  type ChatStatus
} from '../lib/chat';
import type { Settings } from '../types';
import { confirmDialog } from '../components/ConfirmDialog';
import { Conversation } from '../components/chat/Conversation';

type Props = { status: ChatStatus; settings: Settings; profile: boolean };
const busyText = 'Подключаем чаты…';
function Profile({ status, settings, close }: Omit<Props, 'profile'> & { close: () => void }) {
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
  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (sms) await chatApi('company/verify', { code });
      else await chatApi('company/register', { name, phone, city, bin_iin: bin.trim() });
      setEdit(false);
      setCode('');
      chatRefresh();
    } catch (e) {
      setError(chatError(e));
    } finally {
      setBusy(false);
    }
  }
  if (!status.info?.configured) {
    return (
      <section className="h-full overflow-y-auto px-3 pb-4">
        <article className="mx-auto max-w-xl">
          <SectionHero
            title="Чаты не настроены"
            subtitle="Tarmaq Chat"
            illustration={{ src: '/brand/messages.webp', width: 720, height: 480 }}
            footer={<p className="py-1 text-sm">Укажите адрес сервера Tarmaq Chat на компьютере магазина.</p>}
          />
        </article>
      </section>
    );
  }
  return (
    <section className="h-full overflow-y-auto px-3 pb-4">
      <form
        className="mx-auto flex max-w-md flex-col gap-4 rounded-hero bg-surface p-5"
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
            <Button variant="primary" label="Открыть чаты" onClick={close} />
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
    </section>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <b
      aria-hidden
      className="grid size-12 shrink-0 place-items-center rounded-full bg-accent-soft text-lg text-accent"
    >
      {name
        .replace(/^(ТОО|ИП)\s*|[«"]/gi, '')
        .trim()
        .slice(0, 2)
        .toUpperCase()}
    </b>
  );
}

function Partners({
  list,
  me,
  open,
  refresh
}: {
  list: Partner[];
  me: string;
  open: (id: string) => void;
  refresh: () => void;
}) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Company | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: string, id?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (action === 'search') {
        const response = await chatApi<{ company: Company | null }>('companies/search', { query });
        setResult(response.company);
      } else {
        if (
          action === 'block' &&
          !(await confirmDialog({
            title: 'Заблокировать партнёра?',
            message: 'История сохранится, обмен сообщениями остановится.',
            confirmLabel: 'Заблокировать',
            danger: true
          }))
        )
          return;
        if (action === 'request') await chatApi('partnerships', { company_id: id });
        else await chatApi(`partnerships/${id}/${action}`, {});
        setResult(undefined);
        setQuery('');
        refresh();
        chatRefresh();
      }
    } catch (e) {
      setError(chatError(e));
    } finally {
      setBusy(false);
    }
  }
  const act = (label: string, action: string, id: string, primary = false) => (
    <Button
      size="sm"
      label={label}
      isDisabled={busy}
      variant={primary ? 'primary' : 'secondary'}
      onClick={() => void run(action, id)}
    />
  );
  return (
    <section className="px-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run('search');
        }}
        className="flex items-center gap-2 py-3"
      >
        <TextInput
          label="БИН, ИИН или телефон"
          isLabelHidden
          placeholder="БИН, ИИН или телефон"
          value={query}
          containerClassName="min-w-0 flex-1"
          onChange={(v) => {
            setQuery(v);
            setResult(undefined);
          }}
          isDisabled={busy}
        />
        <Button label="Найти" type="submit" isIconOnly icon={<Search />} isDisabled={busy || !query.trim()} />
      </form>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {result === null && <p className="text-muted">Компания не найдена. Проверьте номер или БИН / ИИН.</p>}
      {result && (
        <article className="space-y-2 rounded-xl bg-accent-soft p-3">
          <strong>{result.name}</strong>
          <p>{result.city}</p>
          {list.some((x) => x.partner_id === result.id) ? (
            <p>Уже в списке партнёров</p>
          ) : (
            act('Отправить заявку', 'request', result.id, true)
          )}
        </article>
      )}
      {list.length === 0 && result === undefined && (
        <p className="py-4 text-muted">
          Введите полный номер телефона или 12 цифр БИН / ИИН, чтобы найти первого партнёра.
        </p>
      )}
      <ul className="divide-y divide-line">
        {list.map((p) => (
          <li className="space-y-2 py-4" key={p.id}>
            <strong className="block break-words">{p.name}</strong>
            <p className="text-sm text-muted">
              {p.city} ·{' '}
              {p.status === 'active'
                ? 'Партнёр'
                : p.status === 'blocked'
                  ? 'Обмен остановлен'
                  : p.requested_by === me
                    ? 'Заявка отправлена'
                    : 'Входящая заявка'}
            </p>
            <footer className="flex flex-wrap gap-2">
              {p.room_id && <Button size="sm" label="Переписка" variant="primary" onClick={() => open(p.room_id!)} />}
              {p.status === 'pending' &&
                (p.requested_by === me ? (
                  act('Отменить заявку', 'cancel', p.id)
                ) : (
                  <>
                    {act('Принять', 'accept', p.id, true)}
                    {act('Отклонить', 'reject', p.id)}
                  </>
                ))}
              {p.status === 'blocked'
                ? p.blocked_by === me && act('Разблокировать', 'unblock', p.id)
                : (p.status === 'active' || p.requested_by !== me) && act('Заблокировать', 'block', p.id)}
            </footer>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ChatsView({ status, settings, profile }: Props) {
  const [showProfile, setShowProfile] = useState(profile);
  if (!status.info)
    return (
      <section className="m-auto p-5 text-center">
        {status.error || busyText}
        {status.error && <Button label="Повторить" onClick={chatRefresh} />}
      </section>
    );
  const company = status.info.company;
  if (showProfile || company?.verification_status !== 'verified')
    return (
      <Profile
        key={company?.verification_status}
        status={status}
        settings={settings}
        close={() => setShowProfile(false)}
      />
    );
  return <Inbox company={company} staffId={status.info.staffId!} />;
}

function Inbox({ company, staffId }: { company: Company; staffId: string }) {
  const wide = useMediaQuery('(min-width: 64rem)');
  const manager = useAccess().can('manage_partners');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [links, setLinks] = useState<Partner[]>([]);
  const [selected, select] = useState('');
  const [tab, setTab] = useState('Все');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const version = useRef(0);
  const reload = useCallback(async () => {
    const n = ++version.current;
    try {
      const [threads, partners] = await Promise.all([
        chatApi<{ rooms: Room[] }>('rooms'),
        manager ? chatApi<{ partnerships: Partner[] }>('partnerships') : null
      ]);
      if (n !== version.current) return;
      setRooms(threads.rooms);
      setLinks(partners?.partnerships || []);
      setError('');
    } catch (e) {
      if (n === version.current) setError(chatError(e));
    } finally {
      if (n === version.current) setLoading(false);
    }
  }, [manager]);
  useEffect(() => {
    void reload();
    let timer = 0;
    const sync = () => {
      if (!timer)
        timer = window.setTimeout(() => {
          timer = 0;
          void reload();
        }, 70);
    };
    window.addEventListener('tarmaq:chat', sync);
    return () => {
      version.current++;
      clearTimeout(timer);
      window.removeEventListener('tarmaq:chat', sync);
    };
  }, [reload]);
  const current = rooms.find((r) => r.id === selected);
  const pending = links.filter((x) => x.status === 'pending' && x.requested_by !== company.id).length;
  const filtered = rooms.filter(
    (r) =>
      (tab !== 'Непрочитанные' || r.unread > 0 || r.id === selected) &&
      r.name.toLowerCase().includes(query.toLowerCase().trim())
  );
  const open = (id: string) => {
    if (!wide) captureIosPage('chats');
    select(id);
  };
  useShellPage(!wide && current ? current.name : null, () => select(''));
  const list = (
    <section className="flex h-full min-h-0 flex-col bg-surface">
      <header className="space-y-3 px-4 pt-4 pb-2">
        {tab !== 'Партнёры' && (
          <section className="flex items-center gap-2">
            <SectionSearch
              label="Поиск чатов"
              placeholder="Поиск чатов"
              value={query}
              onChange={setQuery}
              className=""
              inputClassName="bg-fill!"
            />
            {manager && (
              <Button
                label="Новый партнёр"
                isIconOnly
                variant="ghost"
                icon={<UserRoundPlus />}
                onClick={() => setTab('Партнёры')}
              />
            )}
          </section>
        )}
        <nav aria-label="Фильтры переписки" className="flex gap-3 overflow-x-auto">
          {(manager ? ['Все', 'Непрочитанные', 'Партнёры'] : ['Все', 'Непрочитанные']).map((x) => (
            <button
              type="button"
              key={x}
              aria-pressed={tab === x}
              onClick={() => setTab(x)}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1 border-b-2 pb-2 text-sm font-semibold ${tab === x ? 'border-accent text-accent' : 'border-transparent text-muted'}`}
            >
              {x}
              {x === 'Партнёры' && pending > 0 && <Badge label={pending} />}
            </button>
          ))}
        </nav>
      </header>
      <section className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {error && (
          <p role="alert" className="p-3 text-danger">
            {error} <Button label="Повторить" onClick={reload} />
          </p>
        )}
        {tab === 'Партнёры' ? (
          <Partners list={links} me={company.id} open={open} refresh={reload} />
        ) : (
          <ul className="pb-3">
            {filtered.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => open(r.id)}
                  aria-current={selected === r.id}
                  className={`flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left ${selected === r.id ? 'bg-accent-soft' : 'hover:bg-fill'}`}
                >
                  <Avatar name={r.name} />
                  <strong className="flex min-w-0 flex-1 flex-col gap-1 font-medium">
                    <b className="truncate text-ink">{r.name}</b>
                    <small className="truncate text-sm text-muted">
                      {r.status === 'blocked'
                        ? 'Переписка заблокирована'
                        : !r.last_sequence
                          ? 'Начните переписку'
                          : (r.sender_company_id === company.id ? 'Вы: ' : '') +
                            (r.type === 'image' ? (r.preview ? 'Фото · ' : 'Фото') : '') +
                            (r.preview || '')}
                    </small>
                  </strong>
                  <small className="flex flex-col items-end gap-1 text-muted">
                    {r.last_message_at && (
                      <time>
                        {dayOf(r.last_message_at) === dayOf(new Date().toISOString())
                          ? timeOf(r.last_message_at)
                          : dayOf(r.last_message_at)}
                      </time>
                    )}
                    {r.unread > 0 && <Badge label={r.unread} />}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {tab !== 'Партнёры' && !filtered.length && !error && (
          <section className="space-y-3 p-5 text-center text-muted">
            {!wide && !loading && !query && <SectionEmptyArt messages />}
            <p>
              {loading
                ? 'Загружаем переписку…'
                : query
                  ? 'Нет совпадений'
                  : tab === 'Непрочитанные'
                    ? 'Все сообщения прочитаны'
                    : 'Здесь появятся чаты с подтверждёнными партнёрами.'}
            </p>
            {!loading && manager && !rooms.length && (
              <Button variant="primary" label="Найти партнёра" onClick={() => setTab('Партнёры')} />
            )}
          </section>
        )}
      </section>
    </section>
  );
  return (
    <section className="h-full overflow-hidden rounded-hero bg-surface text-ink lg:t-ring">
      <Layout
        height="fill"
        start={
          wide ? (
            <LayoutPanel width="34%" padding={0} hasDivider isScrollable={false}>
              {list}
            </LayoutPanel>
          ) : undefined
        }
        content={
          <LayoutContent padding={0} isScrollable={false}>
            {current ? (
              <Conversation
                key={current.id}
                offline={Boolean(error)}
                room={current}
                company={company.id}
                staffId={staffId}
              />
            ) : wide ? (
              <section className="flex h-full flex-col items-center justify-center gap-3 bg-fill text-muted">
                <SectionEmptyArt messages />
                <h2 className="text-lg font-semibold text-ink">{company.name}</h2>
                <p>{rooms.length ? 'Выберите чат слева' : 'Добавьте партнёра, чтобы начать переписку'}</p>
                {manager && !rooms.length && (
                  <Button label="К партнёрам" onClick={() => setTab('Партнёры')} icon={<ChevronRight />} />
                )}
              </section>
            ) : (
              list
            )}
          </LayoutContent>
        }
      />
    </section>
  );
}
