import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import { getStaffToken } from '../lib/auth';
import { isValidGtin } from '../lib/codes';
import { compressImageFile } from '../lib/photo';
import type { BarcodeLookup, LookupOption } from '../lib/productMatch';

/** Поля нового товара, которые заполняются сами по штрихкоду */
export interface FoundFields {
  name: string;
  brand: string;
  variant: string;
  category: string;
  shelf: string;
  unit: string;
  pack_size: string;
  /** Адрес или data:… */
  photo: string;
}
type FieldKey = keyof FoundFields;

export const EMPTY_FOUND: FoundFields = {
  name: '',
  brand: '',
  variant: '',
  category: '',
  shelf: '',
  unit: 'шт',
  pack_size: '1',
  photo: ''
};

export type LookupStatus = 'idle' | 'loading' | 'found' | 'unknown' | 'offline' | 'check' | 'internal';

export interface BarcodeProduct {
  status: LookupStatus;
  data: BarcodeLookup | null;
  /** Все названия из справочников, первое — самое надёжное */
  choices: LookupOption[];
  /** Какое из них сейчас в поле названия; −1 — человек написал своё */
  chosen: number;
  choose: (index: number) => void;
  /** Справочники расходятся, а человек ещё не сказал, какое название верное */
  needsChoice: boolean;
  /** Поле исправили руками: дальше его не трогаем */
  touch: (field: FieldKey) => void;
  isAuto: (field: FieldKey) => boolean;
  photoLoading: boolean;
  retry: () => void;
}

async function fetchPhoto(url: string): Promise<string | null> {
  const token = getStaffToken();
  const res = await fetch(url, token ? { headers: { 'X-Tarmaq-Token': token } } : undefined);
  if (!res.ok) return null;
  const blob = await res.blob();
  return compressImageFile(new File([blob], 'photo.jpg', { type: blob.type || 'image/jpeg' }));
}

/**
 * Незнакомый штрихкод → название, бренд, категория и фото в пустые поля.
 * Код сменили — всё, что подставилось само и не правилось руками, убирается вместе с ним.
 */
export function useBarcodeProduct({
  code,
  enabled,
  fields,
  onFill
}: {
  code: string;
  enabled: boolean;
  fields: FoundFields;
  onFill: (patch: Partial<FoundFields>) => void;
}): BarcodeProduct {
  const [result, setResult] = useState<{ status: LookupStatus; data: BarcodeLookup | null }>({ status: 'idle', data: null });
  const [auto, setAuto] = useState<ReadonlySet<FieldKey>>(() => new Set());
  const [chosen, setChosen] = useState(-1);
  const [confirmed, setConfirmed] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Ответ и фото приходят позже: смотрим на то, что в полях сейчас, а не когда спросили
  const latest = useRef({ fields, onFill });
  latest.current = { fields, onFill };
  const autoRef = useRef<ReadonlySet<FieldKey>>(auto);
  const session = useRef(0);

  const setAutoKeys = (keys: Iterable<FieldKey>) => {
    autoRef.current = new Set(keys);
    setAuto(autoRef.current);
  };
  const isFree = (key: FieldKey) =>
    autoRef.current.has(key) || latest.current.fields[key].trim() === EMPTY_FOUND[key] || latest.current.fields[key].trim() === '';

  const fill = (values: Partial<FoundFields>, force = false) => {
    const patch: Partial<FoundFields> = {};
    for (const key of Object.keys(values) as FieldKey[]) {
      const v = (values[key] ?? '').trim();
      if (v && (force || isFree(key))) patch[key] = v;
    }
    if (Object.keys(patch).length === 0) return;
    setAutoKeys([...autoRef.current, ...(Object.keys(patch) as FieldKey[])]);
    latest.current.onFill(patch);
  };

  const loadPhoto = async (url: string) => {
    const mine = session.current;
    setPhotoLoading(true);
    try {
      const photo = await fetchPhoto(url);
      if (photo && session.current === mine) fill({ photo });
    } catch {
      /* без фото — не страшно */
    } finally {
      if (session.current === mine) setPhotoLoading(false);
    }
  };

  useEffect(() => {
    session.current += 1;
    const mine = session.current;
    setPhotoLoading(false);
    setChosen(-1);
    setConfirmed(false);
    if (autoRef.current.size > 0) {
      const patch: Partial<FoundFields> = {};
      for (const key of autoRef.current) patch[key] = EMPTY_FOUND[key];
      setAutoKeys([]);
      latest.current.onFill(patch);
    }
    setResult({ status: 'idle', data: null });
    if (!enabled || !/^\d{8,14}$/.test(code)) return;

    // Код целиком — ищем сразу; пока его набирают руками, ждём паузу
    const wait = isValidGtin(code) && code.length > 8 ? 0 : 500;
    const t = window.setTimeout(async () => {
      setResult({ status: 'loading', data: null });
      try {
        const d = await apiFetch<BarcodeLookup>(`/api/barcode-lookup/${code}`);
        if (session.current !== mine) return;
        setResult({ status: d.found ? 'found' : d.reason || 'unknown', data: d });
        if (!d.found) return;
        const own = d.source === 'receipt';
        fill({
          name: d.name,
          brand: d.brand,
          category: d.category,
          ...(own ? { variant: d.variant, shelf: d.shelf, unit: d.unit, pack_size: d.pack_size ? String(d.pack_size) : '' } : {})
        });
        setChosen(autoRef.current.has('name') ? 0 : -1);
        const photo = own ? d.photo : d.image;
        if (photo && isFree('photo')) void loadPhoto(photo);
      } catch {
        if (session.current === mine) setResult({ status: 'offline', data: null });
      }
    }, wait);
    return () => window.clearTimeout(t);
    // Остальное читается через latest и session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, enabled, attempt]);

  const { data } = result;
  const choices: LookupOption[] =
    data?.found && data.source === 'external' && data.name
      ? [
          {
            name: data.name,
            brand: data.brand || '',
            category: data.category || '',
            pack: data.pack || 0,
            image: data.image || '',
            source_label: data.source_label || ''
          },
          ...(data.options || [])
        ]
      : [];

  return {
    ...result,
    choices,
    chosen,
    choose(index) {
      const o = choices[index];
      if (!o) return;
      setChosen(index);
      setConfirmed(true);
      // Вместе с названием меняется всё, что относилось к прежнему товару
      const patch: Partial<FoundFields> = { name: o.name };
      if (isFree('brand')) patch.brand = o.brand;
      if (isFree('category')) patch.category = o.category;
      if (isFree('photo')) patch.photo = '';
      setAutoKeys([...autoRef.current, ...(Object.keys(patch) as FieldKey[])]);
      latest.current.onFill(patch);
      session.current += 1;
      setPhotoLoading(false);
      if (o.image && 'photo' in patch) void loadPhoto(o.image);
    },
    touch(field) {
      if (field === 'name') {
        setChosen(-1);
        setConfirmed(true);
      }
      if (!autoRef.current.has(field)) return;
      setAutoKeys([...autoRef.current].filter((k) => k !== field));
    },
    needsChoice: Boolean(data?.conflict) && !confirmed,
    isAuto: (field) => auto.has(field),
    photoLoading,
    retry: () => setAttempt((n) => n + 1)
  };
}
