import { useEffect, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import type { Receipt, ReceiptDetails, Supplier } from '../types';
import { ApiError, apiFetch, formatTenge } from '../lib/api';
import { useAccess } from '../lib/auth';
import { confirmDialog } from './ConfirmDialog';
import { Select } from './Select';
import { PayMethodGroup, SupplierFormSheet, type SupplierPayMethod } from './SupplierSheets';
import { FormGroup, FormRow, TarmaqModal } from './ui';

type Notify = (type: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;

/** Поставщик, накладная и комментарий: новая приёмка (receipt = null) или правка открытой */
export function ReceiptFormSheet({
  open,
  receipt,
  suppliers,
  staffName,
  onStaffName,
  onClose,
  onSaved,
  onRefresh,
  onNotify
}: {
  open: boolean;
  receipt: Receipt | null;
  suppliers: Supplier[];
  staffName: string;
  onStaffName: (name: string) => void;
  onClose: () => void;
  onSaved: (details: ReceiptDetails, created: boolean) => Promise<void> | void;
  onRefresh: () => Promise<void>;
  onNotify: Notify;
}) {
  const acc = useAccess();
  const [supplierId, setSupplierId] = useState('');
  const [doc, setDoc] = useState('');
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [newSupplier, setNewSupplier] = useState(false);
  // Поставщика только что добавили: он появится в списке через мгновение, а выбрать его нужно сразу
  const [added, setAdded] = useState<Supplier | null>(null);

  const id = receipt?.id;
  useEffect(() => {
    if (!open) return;
    // Единственного поставщика ставим сами; из нескольких выбирает человек — иначе долг запишется не тому
    setSupplierId(receipt ? String(receipt.supplier_id ?? '') : suppliers.length === 1 ? String(suppliers[0].id) : '');
    setDoc(receipt?.supplier_doc || '');
    setComment(receipt?.comment || '');
    setAdded(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await apiFetch<ReceiptDetails>(receipt ? `/api/receipts/${receipt.id}` : '/api/receipts', {
        method: receipt ? 'PUT' : 'POST',
        body: JSON.stringify({
          supplier_id: supplierId ? Number(supplierId) : null,
          supplier_doc: doc.trim(),
          comment: comment.trim(),
          user_name: staffName.trim()
        })
      });
      onClose();
      await onSaved(res, !receipt);
    } catch (err) {
      onNotify('error', receipt ? 'Не сохранилось' : 'Приёмка не открылась', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const list = added && !suppliers.some((s) => s.id === added.id) ? [...suppliers, added] : suppliers;

  return (
    <>
      <TarmaqModal
        open={open}
        onClose={onClose}
        grouped
        title={receipt ? `Приёмка ${receipt.receipt_number}` : 'Новая приёмка'}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
              Отмена
            </button>
            <button type="submit" form="receipt-form" disabled={saving} className="t-btn-primary">
              {saving ? 'Сохраняем…' : receipt ? 'Сохранить' : 'Начать приёмку'}
            </button>
          </>
        }
      >
        <form id="receipt-form" noValidate onSubmit={save} className="form-stack">
          <FormGroup note={supplierId ? undefined : 'Без поставщика вносят остатки на начало работы. Долг тогда не запишется.'}>
            <FormRow label="Поставщик" htmlFor="rf-supplier">
              <Select
                id="rf-supplier"
                title="Поставщик"
                value={supplierId}
                onChange={setSupplierId}
                options={[{ value: '', label: 'Без поставщика' }, ...list.map((s) => ({ value: String(s.id), label: s.name, hint: s.city || undefined }))]}
              />
            </FormRow>
            <button type="button" onClick={() => setNewSupplier(true)} className="form-more font-medium text-accent">
              Новый поставщик
            </button>
          </FormGroup>
          <FormGroup>
            <FormRow label="№ накладной" htmlFor="rf-doc">
              <input
                id="rf-doc"
                value={doc}
                maxLength={60}
                onChange={(e) => setDoc(e.target.value)}
                placeholder="Необязательно"
                className="t-input w-full"
              />
            </FormRow>
            <FormRow label="Комментарий" htmlFor="rf-comment">
              <input
                id="rf-comment"
                value={comment}
                maxLength={300}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Необязательно"
                className="t-input w-full"
              />
            </FormRow>
            {/* Кто вошёл, известно по входу; спрашиваем, только если вход сотрудников выключен */}
            {!acc.staff && (
              <FormRow label="Кто принимает" htmlFor="rf-staff">
                <input
                  id="rf-staff"
                  value={staffName}
                  maxLength={40}
                  onChange={(e) => onStaffName(e.target.value)}
                  placeholder="Имя"
                  className="t-input w-full"
                />
              </FormRow>
            )}
          </FormGroup>
        </form>
      </TarmaqModal>

      <SupplierFormSheet
        open={open && newSupplier}
        supplier={null}
        onClose={() => setNewSupplier(false)}
        onSaved={(s) => {
          setAdded(s);
          setSupplierId(String(s.id));
          void onRefresh();
        }}
        onNotify={onNotify}
      />
    </>
  );
}

type PayMode = 'debt' | 'full' | 'partial';

/** Проведение: остатки вырастут, долг или оплата запишутся поставщику */
export function ReceiptPostSheet({
  open,
  receipt,
  summary,
  staffName,
  onClose,
  onPosted,
  onSetSupplier,
  onNotify
}: {
  open: boolean;
  receipt: Receipt;
  /** «3 товара, 120 шт» */
  summary: string;
  staffName: string;
  onClose: () => void;
  onPosted: (details: ReceiptDetails) => Promise<void>;
  onSetSupplier: () => void;
  onNotify: Notify;
}) {
  const [mode, setMode] = useState<PayMode>('debt');
  const [paidNow, setPaidNow] = useState('');
  const [method, setMethod] = useState<SupplierPayMethod>('cash');
  const [posting, setPosting] = useState(false);
  const total = receipt.total_cost || 0;
  const hasSupplier = Boolean(receipt.supplier_id);

  useEffect(() => {
    if (!open) return;
    setMode(hasSupplier ? 'debt' : 'full');
    setPaidNow('');
    setMethod('cash');
  }, [open, hasSupplier]);

  const partial = Math.max(0, Number(paidNow) || 0);
  const paid = mode === 'full' ? total : mode === 'partial' ? partial : 0;
  const tooMuch = mode === 'partial' && partial > total;

  const post = async (allowZeroCost = false): Promise<void> => {
    if (posting || tooMuch) return;
    setPosting(true);
    try {
      const res = await apiFetch<ReceiptDetails>(`/api/receipts/${receipt.id}/post`, {
        method: 'POST',
        body: JSON.stringify({ user_name: staffName.trim(), paid_amount: paid, payment_method: method, allow_zero_cost: allowZeroCost })
      });
      onClose();
      await onPosted(res);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ZERO_COST' && !allowZeroCost) {
        setPosting(false);
        const ok = await confirmDialog({
          title: 'Не везде указан закуп',
          message: `${err.message}. Провести приёмку с нулевым закупом?`,
          confirmLabel: 'Провести всё равно',
          cancelLabel: 'Указать цены'
        });
        if (ok) await post(true);
        else onClose();
        return;
      }
      onNotify('error', 'Приёмка не проведена', err instanceof Error ? err.message : undefined);
    } finally {
      setPosting(false);
    }
  };

  return (
    <TarmaqModal
      open={open}
      onClose={onClose}
      grouped
      title={`Провести ${receipt.receipt_number}`}
      subtitle={receipt.supplier_name || 'Без поставщика'}
      maxWidthClass="max-w-md"
      footer={
        <>
          <button type="button" onClick={onClose} className="t-btn-secondary !bg-fill-2 max-sm:hidden">
            Отмена
          </button>
          <button type="button" disabled={posting || tooMuch} onClick={() => void post(false)} className="t-btn-primary">
            {posting ? 'Проводим…' : 'Провести приёмку'}
          </button>
        </>
      }
    >
      <div className="form-stack">
        <FormGroup
          title="Расчёт с поставщиком"
          note={
            !hasSupplier
              ? 'Долг и частичная оплата: только с поставщиком.'
              : tooMuch
              ? undefined
              : paid < total
              ? `Поставщику запишется долг ${formatTenge(total - paid)}.`
              : 'Долга не останется.'
          }
        >
          <div className="px-4 pt-3.5 pb-4">
            <div className="text-[30px] font-bold leading-9 tracking-tight tabular-nums text-ink">{formatTenge(total)}</div>
            <div className="text-[13px] text-muted tabular-nums">{summary}</div>
            <div className="mt-3">
              <SegmentedControl label="Расчёт с поставщиком" layout="fill" value={mode} onChange={(v) => setMode(v as PayMode)}>
                <SegmentedControlItem value="debt" label="В долг" isDisabled={!hasSupplier} />
                <SegmentedControlItem value="partial" label="Частично" isDisabled={!hasSupplier} />
                <SegmentedControlItem value="full" label="Оплачено" />
              </SegmentedControl>
            </div>
          </div>
          {mode === 'partial' && (
            <FormRow
              label="Оплатили сейчас, ₸"
              htmlFor="rp-paid"
              note={tooMuch ? 'Это больше суммы приёмки' : undefined}
              noteTone="danger"
            >
              <input
                id="rp-paid"
                type="number"
                inputMode="numeric"
                min={0}
                autoFocus
                value={paidNow}
                onChange={(e) => setPaidNow(e.target.value)}
                placeholder="0"
                className="t-input w-full tabular-nums !font-semibold"
              />
            </FormRow>
          )}
          {!hasSupplier && (
            <button type="button" onClick={onSetSupplier} className="form-more font-medium text-accent">
              Указать поставщика
            </button>
          )}
        </FormGroup>
        {mode !== 'debt' && <PayMethodGroup value={method} onChange={setMethod} />}
      </div>
    </TarmaqModal>
  );
}
