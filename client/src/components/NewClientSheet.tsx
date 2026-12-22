import { useState } from 'react';
import { Check } from 'lucide-react';
import type { Client, PriceTier } from '../types';
import { apiFetch } from '../lib/api';
import { cleanPhoneInput, phoneError } from '../lib/limits';
import { FormGroup, FormRow, TarmaqModal } from './ui';

const TIERS: { value: PriceTier; label: string; hint: string }[] = [
  { value: 'wholesale', label: 'Опт', hint: 'обычная оптовая цена' },
  { value: 'bulk', label: 'Крупный опт', hint: 'цена для больших покупателей' }
];

const EMPTY = { name: '', phone: '', city: '', tier: 'wholesale' as PriceTier };

/** Новый оптовый клиент: в продаже и в «Заказах» одно и то же окно */
export function NewClientSheet({
  open,
  onClose,
  onRefresh,
  onCreated,
  onNotify
}: {
  open: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onCreated?: (client: Client) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}) {
  const [draft, setDraft] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const patch = (p: Partial<typeof EMPTY>) => setDraft((d) => ({ ...d, ...p }));
  // Ошибку в номере показываем, когда из поля ушли, а не на первой цифре
  const [phoneLeft, setPhoneLeft] = useState(false);
  const phoneProblem = phoneError(draft.phone);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim() || saving) return;
    if (phoneProblem) {
      setPhoneLeft(true);
      return;
    }
    setSaving(true);
    try {
      const { client } = await apiFetch<{ client: Client }>('/api/clients', {
        method: 'POST',
        body: JSON.stringify({
          name: draft.name.trim(),
          phone: draft.phone.trim(),
          city: draft.city.trim(),
          price_tier: draft.tier
        })
      });
      await onRefresh();
      onNotify('success', 'Клиент добавлен', client.name);
      setDraft(EMPTY);
      setPhoneLeft(false);
      onCreated?.(client);
      onClose();
    } catch (err) {
      onNotify('error', 'Клиент не добавлен', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      grouped
      title="Новый клиент"
      maxWidthClass="max-w-md"
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button type="submit" form="new-client-form" disabled={!draft.name.trim() || saving} className="t-btn-primary">
            {saving ? 'Добавляем…' : 'Добавить клиента'}
          </button>
        </>
      }
    >
      <form id="new-client-form" noValidate onSubmit={create} className="form-stack">
        <FormGroup>
          <FormRow label="Название" htmlFor="nc-name">
            <input
              id="nc-name"
              autoFocus
              maxLength={120}
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder="ИП «Береке»"
              className="t-input w-full"
            />
          </FormRow>
          <FormRow label="Телефон" htmlFor="nc-phone" note={phoneLeft ? phoneProblem : undefined} noteTone="danger">
            <input
              id="nc-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={draft.phone}
              onChange={(e) => patch({ phone: cleanPhoneInput(e.target.value) })}
              onBlur={() => setPhoneLeft(draft.phone.trim() !== '')}
              placeholder="+7 707 123 45 67"
              aria-invalid={phoneLeft && Boolean(phoneProblem)}
              className="t-input w-full tabular-nums"
            />
          </FormRow>
          <FormRow label="Город" htmlFor="nc-city">
            <input
              id="nc-city"
              maxLength={80}
              value={draft.city}
              onChange={(e) => patch({ city: e.target.value })}
              placeholder="Алматы"
              className="t-input w-full"
            />
          </FormRow>
        </FormGroup>

        <section className="form-group" role="radiogroup" aria-label="По каким ценам продаём">
          <h4 className="form-group-title">По каким ценам продаём</h4>
          <div className="form-box">
            {TIERS.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={draft.tier === t.value}
                onClick={() => patch({ tier: t.value })}
                className="form-choice"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] text-ink">{t.label}</span>
                  <span className="block text-[13px] text-muted">{t.hint}</span>
                </span>
                <Check className="form-choice-check h-5 w-5" strokeWidth={2.5} />
              </button>
            ))}
          </div>
        </section>
      </form>
    </TarmaqModal>
  );
}
