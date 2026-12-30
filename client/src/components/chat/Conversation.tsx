import { InlineListSkeleton } from '../StoreSkeleton';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import { ArrowDown, Check, CheckCheck, Clock3, ImagePlus, Send, X } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { getStaffToken, useAccess } from '../../lib/auth';
import {
  chatApi,
  chatError,
  chatRefresh,
  dayOf,
  newMessageId,
  timeOf,
  type Message,
  type Room
} from '../../lib/chat';
import { compressImageFile } from '../../lib/photo';

function Photo({ message: m }: { message: Message }) {
  const [url, setUrl] = useState(m.preview);
  const [attempt, retry] = useState(0);
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!m.attachment_id || m.preview) return;
    let live = true;
    let src: string | undefined;
    fetch('/api/chat/attachments/' + m.attachment_id, {
      headers: { 'X-Tarmaq-Token': getStaffToken() },
      cache: 'no-store'
    })
      .then(async (response) => {
        if (!response.ok || !response.headers.get('Content-Type')?.startsWith('image/jpeg')) throw Error();
        const file = await response.blob();
        if (live) {
          src = URL.createObjectURL(file);
          setUrl(src);
        }
      })
      .catch(() => {
        if (live) setUrl('');
      });
    return () => {
      live = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [m.attachment_id, m.preview, attempt]);
  if (url === '') return <Button label="Загрузить фото повторно" onClick={() => retry((n) => n + 1)} />;
  if (!url) return <p className="flex h-36 w-44 items-center justify-center text-sm">Загрузка фото…</p>;
  return (
    <>
      <button className="block cursor-zoom-in" type="button" onClick={() => modal.current?.showModal()}>
        <img className="max-h-72 w-full max-w-sm rounded-xl object-contain" src={url} alt="Открыть фото" />
      </button>
      <dialog
        role="dialog"
        aria-label="Фото"
        ref={modal}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            modal.current?.close();
          }
        }}
        className="m-auto max-h-dvh max-w-full rounded-2xl bg-navy p-2 backdrop:bg-navy/80"
      >
        <button
          aria-label="Закрыть фото"
          type="button"
          className="ml-auto grid size-10 place-items-center text-white"
          onClick={() => modal.current?.close()}
        >
          <X />
        </button>
        <img className="max-h-full w-full object-contain" src={url} alt="Фотография в переписке" />
      </dialog>
    </>
  );
}

function merge(old: Message[], batch: Message[]) {
  const known = new Map(old.map((m) => [m.id, m]));
  for (const m of batch) known.set(m.id, m);
  return [...known.values()].sort((a, b) => a.sequence - b.sequence);
}

export function Conversation({
  room,
  company,
  staffId,
  offline
}: {
  room: Room;
  company: string;
  staffId: string;
  offline: boolean;
}) {
  const acc = useAccess();
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState('');
  const [loading, setLoading] = useState(true);
  const [compressing, setCompressing] = useState(false);
  const [error, setError] = useState('');
  const [attempt, reload] = useState(0);
  const [bottom, setBottom] = useState(false);
  const list = useRef<VirtuosoHandle>(null);
  const entry = useRef<HTMLInputElement>(null);
  const loadingOlder = useRef(false);
  const lastFetched = useRef(0);
  const path = 'rooms/' + room.id;
  const sent = messages.at(-1)?.sequence || 0;
  const first = messages[0]?.sequence || 1;
  const items = messages.concat(
    pending.filter(
      (p) => !messages.some((m) => m.sender_staff_id === staffId && m.client_message_id === p.client_message_id)
    )
  );
  const viewport = useRef<HTMLElement>(null);
  const latest = items.at(-1)?.client_message_id;
  const previous = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const animate = previous.current && previous.current !== latest && bottom;
    previous.current = latest;
    if (!animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const frame = requestAnimationFrame(() => {
      const row = viewport.current?.querySelector('[data-newest]');
      row?.animate(
        [
          { opacity: 0.65, transform: 'translate3d(0,12%,0)' },
          { opacity: 1, transform: 'none' }
        ],
        { duration: 160, easing: 'cubic-bezier(.2,.8,.2,1)' }
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [latest, bottom]);

  const older = useCallback(async () => {
    if (first <= 1 || loadingOlder.current) return;
    loadingOlder.current = true;
    try {
      const batch = await chatApi<{ messages: Message[] }>(path + '/messages?before=' + first);
      setMessages((prev) => merge(prev, batch.messages));
    } catch (e) {
      setError(chatError(e));
    } finally {
      loadingOlder.current = false;
    }
  }, [first, path]);

  useEffect(() => {
    let live = true;
    const sync = async () => {
      let before = 0;
      const batch: Message[] = [];
      // После обрыва могло прийти больше одной страницы.
      do {
        const result = await chatApi<{ messages: Message[] }>(
          path + '/messages' + (before ? '?before=' + before : '')
        );
        if (!live) return;
        before = result.messages[0]?.sequence || 0;
        batch.push(...result.messages);
      } while (lastFetched.current && before > lastFetched.current + 1);
      lastFetched.current = batch.reduce((max, m) => Math.max(max, m.sequence), 0);
      setMessages((prev) => merge(prev, batch));
      setPending((prev) =>
        prev.filter(
          (p) => !batch.some((m) => m.sender_staff_id === staffId && m.client_message_id === p.client_message_id)
        )
      );
      setLoading(false);
    };
    sync().catch((e) => {
      if (live) {
        setError(chatError(e));
        setLoading(false);
      }
    });
    return () => {
      live = false;
    };
  }, [path, room.last_sequence, attempt, staffId]);

  useEffect(() => {
    if (!bottom || !sent || room.seen >= sent || !room.unread) return;
    const mark = () => {
      if (document.visibilityState === 'visible')
        void chatApi(path + '/read', { sequence: sent })
          .then(chatRefresh)
          .catch((e) => setError(chatError(e)));
    };
    const timer = window.setTimeout(mark, 180);
    document.addEventListener('visibilitychange', mark);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', mark);
    };
  }, [bottom, path, sent, room.seen, room.unread, attempt]);

  const toLatest = () => list.current?.scrollToIndex({ index: 'LAST', align: 'end' });
  const sending = useRef(new Set<string>());
  async function deliver(m: Message) {
    if (sending.current.has(m.id)) return;
    sending.current.add(m.id);
    setPending((prev) => prev.map((x) => (x.id === m.id ? { ...x, pending: 'sending' } : x)));
    let attachment = m.attachment_id;
    try {
      if (m.preview && !attachment) {
        const upload = await chatApi<{ id: string }>('attachments', { room_id: room.id, data: m.preview });
        attachment = upload.id;
      }
      const { message } = await chatApi<{ message: Message }>(path + '/messages', {
        type: m.type,
        text: m.text,
        client_message_id: m.client_message_id,
        attachment_id: attachment
      });
      setMessages((prev) => merge(prev, [message]));
      setPending((prev) => prev.filter((x) => x.id !== m.id));
      chatRefresh();
    } catch (e) {
      setError(chatError(e));
      setPending((prev) =>
        prev.map((x) => (x.id === m.id ? { ...x, attachment_id: attachment, pending: 'failed' } : x))
      );
    } finally {
      sending.current.delete(m.id);
    }
  }
  function send() {
    if (compressing || (!text.trim() && !photo)) return;
    const id = newMessageId();
    const message: Message = {
      id,
      client_message_id: id,
      sequence: 0,
      type: photo ? 'image' : 'text',
      text: text.trim(),
      preview: photo,
      pending: 'sending',
      sender_name: acc.staff!.name,
      sender_company_id: company,
      sender_staff_id: staffId,
      created_at: new Date().toISOString()
    };
    setText('');
    setPhoto('');
    setError('');
    setPending((prev) => [...prev, message]);
    void deliver(message);
    requestAnimationFrame(toLatest);
  }
  async function attach(file: File) {
    setCompressing(true);
    try {
      if (file.size > 20000000) throw Error('Выберите фотографию до 20 МБ');
      setPhoto(await compressImageFile(file));
    } catch (e) {
      setError(chatError(e));
    } finally {
      setCompressing(false);
    }
  }

  return (
    <article className="flex h-full min-h-0 flex-col bg-fill">
      <header className="hidden items-center gap-3 border-b border-line bg-surface p-4 lg:flex">
        <b className="grid size-11 place-items-center rounded-full bg-accent-soft text-accent">
          {room.name.charAt(0)}
        </b>
        <h2 className="min-w-0 truncate font-bold">
          {room.name}
          <small className="block font-normal text-muted">{room.city}</small>
        </h2>
      </header>
      <section ref={viewport} className="relative min-h-0 flex-1">
        {!items.length ? (
          loading ? <InlineListSkeleton label="Загружаем переписку…" rows={5} className="p-3" /> :
            <p className="grid h-full place-items-center text-center text-sm text-muted">Здесь пока нет сообщений</p>
        ) : (
          <Virtuoso
            data-chat-scroll=""
            ref={list}
            data={items}
            firstItemIndex={first}
            initialTopMostItemIndex={{ index: 'LAST', align: 'end' }}
            alignToBottom
            followOutput={(atEnd) => (atEnd ? 'auto' : false)}
            startReached={older}
            atBottomStateChange={setBottom}
            atBottomThreshold={32}
            computeItemKey={(_, m) => m.sender_staff_id + '-' + m.client_message_id}
            itemContent={(index, m) => {
              const mine = m.sender_company_id === company;
              const previous = items[index - first - 1];
              const read = room.partner_seen >= m.sequence;
              const delivered = room.partner_received >= m.sequence;
              return (
                <section className="px-3 pb-2 lg:px-6">
                  {(!previous || dayOf(previous.created_at) !== dayOf(m.created_at)) && (
                    <p className="py-3 text-center text-xs font-medium text-muted">
                      {dayOf(m.created_at) === dayOf(new Date().toISOString()) ? 'Сегодня' : dayOf(m.created_at)}
                    </p>
                  )}
                  <article
                    data-newest={latest === m.client_message_id || undefined}
                    className={`w-fit max-w-5/6 rounded-2xl px-3 py-2 shadow-sm lg:max-w-2/3 ${mine ? 'ml-auto rounded-br-sm bg-accent-soft' : 'rounded-bl-sm bg-surface'}`}
                  >
                    <p className="mb-1 text-xs font-semibold text-accent">
                      {m.sender_staff_id === staffId ? 'Вы' : m.sender_name}
                    </p>
                    {m.type === 'image' && <Photo message={m} />}
                    {m.text && <p className="whitespace-pre-wrap wrap-anywhere leading-snug">{m.text}</p>}
                    <footer className="mt-1 flex items-center justify-end gap-1 text-xs text-muted">
                      <time dateTime={m.created_at}>{timeOf(m.created_at)}</time>
                      {mine &&
                        (m.pending === 'failed' ? (
                          <button
                            type="button"
                            className="text-danger"
                            onClick={() => {
                              setError('');
                              void deliver(m);
                            }}
                          >
                            Повторить
                          </button>
                        ) : m.pending ? (
                          <Clock3 aria-label="Отправляется" className="size-4" />
                        ) : delivered ? (
                          <CheckCheck
                            aria-label={read ? 'Прочитано' : 'Доставлено'}
                            className={read ? 'size-4 text-accent' : 'size-4'}
                          />
                        ) : (
                          <Check aria-label="Отправлено" className="size-4" />
                        ))}
                    </footer>
                  </article>
                </section>
              );
            }}
          />
        )}
        {!bottom && items.length > 0 && (
          <button
            aria-label="К последним сообщениям"
            type="button"
            onClick={toLatest}
            className="absolute bottom-3 right-3 grid size-10 place-items-center rounded-full bg-surface text-accent shadow"
          >
            <ArrowDown />
          </button>
        )}
      </section>
      {offline && !error && (
        <p role="status" className="bg-surface p-2 text-center text-sm text-danger">
          Нет связи с сервером чатов
        </p>
      )}
      {error && (
        <button
          role="alert"
          type="button"
          className="bg-surface p-2 text-sm text-danger"
          onClick={() => {
            setError('');
            reload((i) => i + 1);
            chatRefresh();
          }}
        >
          {error} · Обновить
        </button>
      )}
      {room.status === 'blocked' ? (
        <p className="bg-surface p-4 text-center text-muted">Обмен сообщениями остановлен</p>
      ) : (
        <form
          className="border-t border-line bg-surface p-2 lg:p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          {photo && (
            <section className="mb-2 flex gap-2">
              <img src={photo} className="size-20 rounded-xl object-cover" alt="Выбранное фото" />
              <Button variant="ghost" label="Убрать фото" isIconOnly icon={<X />} onClick={() => setPhoto('')} />
            </section>
          )}
          <section className="flex items-end gap-2">
            <input
              ref={entry}
              type="file"
              hidden
              accept="image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void attach(file);
              }}
            />
            <button
              type="button"
              className="grid size-11 shrink-0 cursor-pointer place-items-center text-accent"
              aria-label="Прикрепить фото"
              disabled={compressing}
              onClick={() => entry.current?.click()}
            >
              <ImagePlus />
            </button>
            <textarea
              aria-label="Сообщение"
              value={text}
              rows={1}
              maxLength={4000}
              placeholder={compressing ? 'Готовим фото…' : photo ? 'Подпись' : 'Сообщение'}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  window.matchMedia('(pointer:fine)').matches
                ) {
                  e.preventDefault();
                  send();
                }
              }}
              className="field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-3xl bg-fill px-4 py-2.5 text-base focus:outline-accent"
            />
            <button
              type="submit"
              aria-label="Отправить"
              disabled={compressing || (!text.trim() && !photo)}
              className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-accent text-white transition-transform active:opacity-90 disabled:opacity-50"
            >
              <Send className="size-5" />
            </button>
          </section>
        </form>
      )}
    </article>
  );
}
