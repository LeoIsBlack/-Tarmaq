import { useEffect, useState } from 'react';
import { apiFetch } from './api';

export interface Company {
  id: string;
  name: string;
  city: string;
  bin_iin?: string;
  phone?: string;
  verification_status: 'sms' | 'review' | 'rejected' | 'verified';
}

export interface Partner {
  id: string;
  partner_id: string;
  room_id: string | null;
  name: string;
  city: string;
  requested_by: string;
  blocked_by: string | null;
  status: 'pending' | 'active' | 'blocked';
}

export interface Room {
  id: string;
  name: string;
  city: string;
  status: 'active' | 'blocked';
  preview: string | null;
  type: string | null;
  unread: number;
  last_sequence: number;
  last_message_at: string | null;
  partner_seen: number;
  partner_received: number;
  sender_company_id: string;
  seen: number;
}

export interface Message {
  id: string;
  type: 'text' | 'image';
  text: string;
  attachment_id?: string;
  payload?: { width?: number; height?: number };
  sequence: number;
  sender_name: string;
  sender_company_id: string;
  sender_staff_id: string;
  client_message_id: string;
  created_at: string;
  pending?: 'sending' | 'failed';
  preview?: string;
}

interface Profile {
  configured: boolean;
  company: Company | null;
  staffId?: string;
}
interface Summary {
  total: number;
  requests: number;
  deliveries: { id: string; sequence: number }[];
}
export const chatApi = <T = { ok: boolean }>(route: string, body?: unknown) =>
  apiFetch<T>('/api/chat/' + route, {
    silent: true,
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
  });
export const chatRefresh = () => window.dispatchEvent(new Event('tarmaq:chat'));
export const chatError = (e: unknown) => (e instanceof Error ? e.message : 'Не удалось обновить чаты');

export function useChatStatus(enabled: boolean) {
  const [info, setInfo] = useState<Profile>();
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let done = false,
      version = 0,
      timer = 0;
    let profile: Profile | undefined;
    async function update() {
      const n = ++version;
      try {
        if (profile?.company?.verification_status !== 'verified') {
          const next = await chatApi<Profile>('company');
          if (done || n !== version) return;
          profile = next;
          setInfo(next);
        }
        if (profile.company?.verification_status === 'verified') {
          const result = await chatApi<Summary>('unread');
          if (done || n !== version) return;
          setUnread(result.total + result.requests);
          for (const { id, sequence } of result.deliveries) {
            void chatApi('rooms/' + id + '/delivered', { sequence }).catch(() => {});
          }
        }
        setError('');
      } catch (e) {
        if (!done && n === version) setError(chatError(e));
      }
    }
    const schedule = () => {
      if (!timer)
        timer = window.setTimeout(() => {
          timer = 0;
          void update();
        }, 80);
    };
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible' && profile?.configured !== false) chatRefresh();
    }, 30000);
    window.addEventListener('tarmaq:chat', schedule);
    document.addEventListener('visibilitychange', chatRefresh);
    schedule();
    return () => {
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      window.removeEventListener('tarmaq:chat', schedule);
      document.removeEventListener('visibilitychange', chatRefresh);
    };
  }, [enabled]);
  return { info, error, unread };
}

export type ChatStatus = ReturnType<typeof useChatStatus>;
export const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
export const dayOf = (iso: string) =>
  new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });

// HTTP в локальной сети не всегда поддерживает crypto.randomUUID.
export function newMessageId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
