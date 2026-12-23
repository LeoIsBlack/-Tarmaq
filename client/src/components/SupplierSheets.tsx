import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { Supplier, SupplierTransaction } from '../types';
import { apiFetch, formatTenge, formatWhen, paymentMethodLabel, whenInline } from '../lib/api';
import { formatPhone } from '../lib/auth';
import { cleanPhoneInput, phoneError } from '../lib/limits';
import { PayIcon, payIconModeOfMethod } from './PayIcon';
import { FormGroup, FormRow, TarmaqModal } from './ui';
import { InlineListSkeleton } from './StoreSkeleton';

type Notify = (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;

export type SupplierPayMethod = 'cash' | 'kaspi' | 'card' | 'transfer';

const PAY_METHODS: { id: SupplierPayMethod; label: string }[] = [
  { id: 'cash', label: 'Наличные' },
  { id: 'kaspi', label: 'Kaspi' },
  { id: 'card', label: 'Карта' },
  { id: 'transfer', label: 'Перевод со счёта' }
];

const TX_LABELS: Record<SupplierTransaction['type'], string> = {
  receipt: 'Приёмка товара',
  payment: 'Оплата поставщику',
  adjustment: 'Долг на начало работы'
};

/** Чем платим поставщику: при проведении приёмки и при оплате долга — один список */
export function PayMethodGroup({ value, onChange }: { value: SupplierPayMethod; onChange: (m: SupplierPayMethod) => void }) {
  return (
    <div role="radiogroup" aria-label="Чем платим">
      <FormGroup title="Чем платим">
        {PAY_METHODS.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={value === m.id}
            onClick={() => onChange(m.id)}
            className="form-choice"
          >
            <PayIcon mode={m.id} className="h-5 w-5 shrink-0" />
            <span className="flex-1 text-[15px] text-ink">{m.label}</span>
            <Check className="form-choice-check h-5 w-5" strokeWidth={2.5} />
          </button>
        ))}
      </FormGroup>
    </div>
  );
}

const toDraft = (s: Supplier | null) => ({
  name: s?.name || '',
  phone: s?.phone || '',
  bin: s?.bin || '',
  city: s?.city || '',
  notes: s?.notes || '',
  debt: ''
});

/** Новый поставщик или правка: supplier = null — новый */
export function SupplierFormSheet({
  open,
  supplier,
  onClose,
  onSaved,
  onNotify
}: {
  open: boolean;
  supplier: Supplier | null;
  onClose: () => void;
  onSaved: (supplier: Supplier) => Promise<void> | void;
  onNotify: Notify;
}) {
  const [draft, setDraft] = useState(() => toDraft(supplier));
  const [saving, setSaving] = useState(false);
  // Ошибку показываем, когда из поля ушли, а не на первой цифре
  const [left, setLeft] = useState<{ phone?: boolean; bin?: boolean }>({});
  const patch = (p: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...p }));

  const id = supplier?.id;
  useEffect(() => {
    if (!open) return;
    setDraft(toDraft(supplier));
    setLeft({});
    // Список обновился, пока форма открыта, — введённое не трогаем
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  const phoneProblem = phoneError(draft.phone);
  const binProblem = draft.bin && draft.bin.length !== 12 ? `Нужно 12 цифр, сейчас ${draft.bin.length}` : null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim() || saving) return;
    if (phoneProblem || binProblem) {
      setLeft({ phone: true, bin: true });
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: draft.name.trim(),
        phone: draft.phone.trim(),
        bin: draft.bin,
        city: draft.city.trim(),
        notes: draft.notes.trim()
      };
      if (!supplier && Number(draft.debt) > 0) payload.debt = Number(draft.debt);
      const res = await apiFetch<{ supplier: Supplier }>(supplier ? `/api/suppliers/${supplier.id}` : '/api/suppliers', {
        method: supplier ? 'PUT' : 'POST',
        body: JSON.stringify(payload)
      });
      await onSaved(res.supplier);
      onNotify('success', supplier ? 'Поставщик сохранён' : 'Поставщик добавлен', res.supplier.name);
      onClose();
    } catch (err) {
      onNotify('error', 'Поставщик не сохранился', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      grouped
      title={supplier ? 'Поставщик' : 'Новый поставщик'}
      maxWidthClass="max-w-md"
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button type="submit" form="supplier-form" disabled={saving || !draft.name.trim()} className="t-btn-primary">
            {saving ? 'Сохраняем…' : supplier ? 'Сохранить' : 'Добавить поставщика'}
          </button>
        </>
      }
    >
      <form id="supplier-form" noValidate onSubmit={save} className="form-stack">
        <FormGroup>
          <FormRow label="Название" htmlFor="sf-name">
            <input
              id="sf-name"
              autoFocus={!supplier}
              value={draft.name}
              maxLength={120}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder="ТОО «Снаб»"
              className="t-input w-full"
            />
          </FormRow>
          <FormRow
            label="Телефон"
            htmlFor="sf-phone"
            note={left.phone && phoneProblem ? phoneProblem : undefined}
            noteTone="danger"
          >
            <input
              id="sf-phone"
              type="tel"
              value={draft.phone}
              onChange={(e) => patch({ phone: cleanPhoneInput(e.target.value) })}
              onBlur={() => setLeft((l) => ({ ...l, phone: true }))}
              placeholder="+7 707 123 45 67"
              className="t-input w-full tabular-nums"
            />
          </FormRow>
          <FormRow label="Город" htmlFor="sf-city">
            <input
              id="sf-city"
              value={draft.city}
              maxLength={80}
              onChange={(e) => patch({ city: e.target.value })}
              placeholder="Алматы"
              className="t-input w-full"
            />
          </FormRow>
          <FormRow label="БИН или ИИН" htmlFor="sf-bin" note={left.bin && binProblem ? binProblem : undefined} noteTone="danger">
            <input
              id="sf-bin"
              inputMode="numeric"
              maxLength={12}
              value={draft.bin}
              onChange={(e) => patch({ bin: e.target.value.replace(/\D/g, '').slice(0, 12) })}
              onBlur={() => setLeft((l) => ({ ...l, bin: true }))}
              placeholder="12 цифр"
              className="t-input w-full tabular-nums"
            />
          </FormRow>
          <FormRow label="Примечание" htmlFor="sf-notes">
            <input
              id="sf-notes"
              value={draft.notes}
              maxLength={500}
              onChange={(e) => patch({ notes: e.target.value })}
              placeholder="Необязательно"
              className="t-input w-full"
            />
          </FormRow>
        </FormGroup>
        {!supplier && (
          <FormGroup note="Если уже должны поставщику за прошлые поставки.">
            <FormRow label="Долг на начало, ₸" htmlFor="sf-debt">
              <input
                id="sf-debt"
                type="number"
                inputMode="numeric"
                min={0}
                value={draft.debt}
                onChange={(e) => patch({ debt: e.target.value })}
                placeholder="0"
                className="t-input w-full tabular-nums"
              />
            </FormRow>
          </FormGroup>
        )}
      </form>
    </TarmaqModal>
  );
}

/** Карточка поставщика: долг, телефон, история. Отсюда же платим и правим */
export function SupplierCard({
  supplier,
  canEdit,
  onClose,
  onEdit,
  onPay,
  onOpenReceipt,
  hidden = false,
  onNotify
}: {
  supplier: Supplier | null;
  canEdit: boolean;
  onClose: () => void;
  onEdit: (s: Supplier) => void;
  onPay: (s: Supplier) => void;
  onOpenReceipt: (id: number) => void;
  /** Поверх открыта оплата или правка */
  hidden?: boolean;
  onNotify: Notify;
}) {
  const [rows, setRows] = useState<SupplierTransaction[] | null>(null);
  const id = supplier?.id;
  const debt = supplier?.debt;
  useEffect(() => {
    if (!id) return;
    let stale = false;
    apiFetch<{ transactions: SupplierTransaction[] }>(`/api/suppliers/${id}/ledger`)
      .then((r) => {
        if (!stale) setRows(r.transactions);
      })
      .catch((err) => {
        if (stale) return;
        setRows([]);
        onNotify('error', 'История не загрузилась', err instanceof Error ? err.message : undefined);
      });
    return () => {
      stale = true;
    };
    // Долг изменился (оплатили, провели приёмку) — перечитываем историю
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, debt]);
  useEffect(() => setRows(null), [id]);

  return (
    <TarmaqModal
      open={Boolean(supplier) && !hidden}
      onClose={onClose}
      grouped
      title={supplier?.name ?? ''}
      subtitle={supplier?.city || undefined}
      maxWidthClass="max-w-lg"
      footer={
        supplier &&
        supplier.debt > 0 && (
          <button type="button" onClick={() => onPay(supplier)} className="t-btn-primary">
            Оплатить долг
          </button>
        )
      }
    >
      {supplier && (
        <div className="form-stack">
          <FormGroup note={supplier.notes || undefined}>
            <div className="px-4 pt-3.5 pb-3">
              <div className="text-[13px] text-muted">Мы должны</div>
              <div
                className={`text-[30px] font-bold leading-9 tracking-tight tabular-nums ${supplier.debt > 0 ? 'text-danger' : 'text-ink'}`}
              >
                {supplier.debt > 0 ? formatTenge(supplier.debt) : 'Долга нет'}
              </div>
            </div>
            {supplier.phone && (
              <a href={`tel:${supplier.phone.replace(/[^+\d]/g, '')}`} className="form-more">
                <span className="text-ink">Телефон</span>
                <span className="ml-auto tabular-nums text-accent">{formatPhone(supplier.phone)}</span>
              </a>
            )}
            {supplier.bin && (
              <FormRow label="БИН или ИИН">
                <span className="text-[15px] text-muted tabular-nums">{supplier.bin}</span>
              </FormRow>
            )}
            {canEdit && (
              <button type="button" onClick={() => onEdit(supplier)} className="form-more font-medium text-accent">
                Изменить данные
              </button>
            )}
          </FormGroup>

          <FormGroup title="Приёмки и оплаты">
            {rows === null ? (
              <InlineListSkeleton label="Загружаем приёмки и оплаты…" rows={3} />
            ) : rows.length === 0 ? (
              <div className="px-4 py-8 text-center text-[15px] text-muted">Приёмок от этого поставщика ещё не было</div>
            ) : (
              rows.map((tx) => {
                const body = (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] text-ink">{tx.note || TX_LABELS[tx.type]}</span>
                      <span className="flex items-center gap-1.5 text-[13px] text-muted tabular-nums">
                        {tx.payment_method && (
                          <PayIcon mode={payIconModeOfMethod(tx.payment_method)} className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate">
                          {tx.payment_method
                            ? `${paymentMethodLabel(tx.payment_method)}, ${whenInline(tx.created_at)}`
                            : formatWhen(tx.created_at)}
                        </span>
                      </span>
                    </span>
                    <span
                      className={`shrink-0 text-[15px] font-semibold tabular-nums ${tx.type === 'payment' ? 'text-success' : 'text-danger'}`}
                    >
                      {tx.type === 'payment' ? '−' : '+'}
                      {formatTenge(tx.amount)}
                    </span>
                  </>
                );
                const receiptId = tx.receipt_id;
                return receiptId ? (
                  <button key={tx.id} type="button" onClick={() => onOpenReceipt(receiptId)} className="form-choice">
                    {body}
                  </button>
                ) : (
                  <div key={tx.id} className="form-item">
                    {body}
                  </div>
                );
              })
            )}
          </FormGroup>
        </div>
      )}
    </TarmaqModal>
  );
}

/** Оплата долга поставщику */
export function SupplierPaySheet({
  supplier,
  onClose,
  onPaid,
  onNotify
}: {
  supplier: Supplier | null;
  onClose: () => void;
  onPaid: () => Promise<void>;
  onNotify: Notify;
}) {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<SupplierPayMethod>('cash');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const id = supplier?.id;
  useEffect(() => {
    if (!supplier) return;
    setAmount(String(Math.round(supplier.debt)));
    setMethod('cash');
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const debt = supplier?.debt ?? 0;
  const sum = Number(amount) || 0;
  const tooMuch = sum > Math.ceil(debt);
  const pay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplier || saving || sum <= 0 || tooMuch) return;
    setSaving(true);
    try {
      await apiFetch(`/api/suppliers/${supplier.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ amount: Math.min(sum, debt), payment_method: method, note: note.trim() || 'Оплата поставщику' })
      });
      await onPaid();
      onNotify('success', `Оплатили ${formatTenge(sum)}`, supplier.name);
      onClose();
    } catch (err) {
      onNotify('error', 'Оплата не записалась', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <TarmaqModal
      open={Boolean(supplier)}
      onClose={onClose}
      grouped
      title="Оплата поставщику"
      subtitle={supplier?.name}
      maxWidthClass="max-w-md"
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button type="submit" form="supplier-pay-form" disabled={saving || sum <= 0 || tooMuch} className="t-btn-primary">
            {saving ? 'Записываем…' : sum > 0 ? `Оплатить ${formatTenge(sum)}` : 'Оплатить'}
          </button>
        </>
      }
    >
      <form id="supplier-pay-form" noValidate onSubmit={pay} className="form-stack">
        <FormGroup
          note={
            tooMuch ? (
              <span className="font-medium text-danger">Это больше долга.</span>
            ) : sum > 0 ? (
              Math.round(debt - sum) > 0 ? (
                `Останется долг ${formatTenge(debt - sum)}.`
              ) : (
                'Долг закроется полностью.'
              )
            ) : undefined
          }
        >
          <FormRow label="Долг сейчас">
            <span className="text-[15px] font-semibold text-danger tabular-nums">{formatTenge(debt)}</span>
          </FormRow>
          <FormRow label="Платим, ₸" htmlFor="sp-amount">
            <input
              id="sp-amount"
              type="number"
              inputMode="numeric"
              min={1}
              autoFocus
              value={amount}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setAmount(e.target.value)}
              className="t-input w-full tabular-nums !font-semibold"
            />
          </FormRow>
        </FormGroup>
        <PayMethodGroup value={method} onChange={setMethod} />
        <FormGroup>
          <FormRow label="Комментарий" htmlFor="sp-note">
            <input
              id="sp-note"
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Необязательно"
              className="t-input w-full"
            />
          </FormRow>
        </FormGroup>
      </form>
    </TarmaqModal>
  );
}
