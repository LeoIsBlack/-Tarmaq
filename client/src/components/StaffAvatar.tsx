import { PressButton } from './PressButton';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Camera, Check, ChevronUp, ImagePlus, Trash2 } from 'lucide-react';
import { Grid } from '@astryxdesign/core/Grid';
import { useSwipeSheet } from '../hooks/useSwipeSheet';
import { avatarCollection, prepareAvatars } from '../lib/avatarArt';
import { TarmaqModal } from './ui';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { AccessLevel } from '../lib/auth';
import { confirmDialog } from './ConfirmDialog';
import { drawAvatar } from '../lib/photo';

export type AvatarSize = 'sm' | 'md' | 'lg';

const SIZE_CLASS: Record<AvatarSize, string> = {
  sm: 'size-8 text-xs',
  md: 'size-11 text-sm',
  lg: 'size-20 text-2xl'
};

const DOT_CLASS: Record<AvatarSize, string> = {
  sm: 'size-2.5 -bottom-0.5 -right-0.5',
  md: 'size-3 bottom-0 right-0',
  lg: 'size-4 bottom-0.5 right-0.5'
};

const ROLE_BG: Record<AccessLevel, string> = {
  owner: 'bg-accent text-white',
  admin: 'bg-navy text-white',
  office: 'bg-success text-white',
  warehouse: 'bg-warning text-white'
};

export function staffInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'T';
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
}

export function StaffAvatar({
  name,
  photo,
  role = 'owner',
  size = 'md',
  off = false,
  online = false,
  className = ''
}: {
  name: string;
  photo?: string | null;
  role?: AccessLevel;
  size?: AvatarSize;
  off?: boolean;
  online?: boolean;
  className?: string;
}) {
  const [broken, setBroken] = useState<string>();
  const showPhoto = photo && photo !== broken;
  const tone = off ? 'bg-fill-2 text-muted' : ROLE_BG[role] || 'bg-accent text-white';

  return (
    <HStack as="span" className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold select-none ${SIZE_CLASS[size]} ${tone} ${className}`}>
      {showPhoto ? (
        <img
          src={photo!}
          alt={name}
          onError={() => setBroken(photo)}
          className={`size-full rounded-full object-cover ${off ? 'opacity-60 grayscale' : ''}`}
        />
      ) : (
        staffInitials(name)
      )}
      {online && !off && (
        <HStack as="span"
          aria-hidden="true"
          className={`absolute rounded-full bg-success ring-2 ring-surface ${DOT_CLASS[size]}`}
        />
      )}
    </HStack>
  );
}

/** Галерея и загрузка фото используют один формат аватара — квадратный JPEG. */
export function StaffPhotoPicker({
  name,
  photo,
  role = 'warehouse',
  off = false,
  onPreparing,
  disabled = false,
  busy = false,
  onPick,
  onRemove,
  onError
}: {
  name: string;
  photo?: string | null;
  role?: AccessLevel;
  off?: boolean;
  onPreparing?: (value: boolean) => void;
  disabled?: boolean;
  busy?: boolean;
  onPick: (dataUrl: string) => void | Promise<void>;
  onRemove?: () => void | Promise<void>;
  onError?: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const loading = busy || reading;

  useEffect(prepareAvatars, []);

  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement>();
  const [position, setPosition] = useState(50);

  useLayoutEffect(() => {
    if (!image || !canvas.current) return;
    try {
      drawAvatar(canvas.current, image, position / 100);
    } catch {
      setImage(undefined);
      onError?.('Не удалось обработать фото');
    }
  }, [image, position, onError]);

  const handleFile = async (file?: File) => {
    if (!file) return;
    setReading(true);
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      setPosition(50);
      setSelected(undefined);
      setImage(img);
    } catch {
      onError?.('Не удалось открыть фото. Выберите JPG, PNG или WebP');
    } finally {
      URL.revokeObjectURL(url);
      setReading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const openPicker = () => {
    setOpen(true);
    onPreparing?.(true);
  };

  const closePicker = () => {
    setOpen(false);
    setSelected(undefined);
    setImage(undefined);
    onPreparing?.(false);
  };

  const swipe = useSwipeSheet(open, openPicker, closePicker, loading || disabled);

  const apply = async () => {
    if (loading || disabled) return;
    const src = image ? canvas.current?.toDataURL('image/jpeg', 0.9) : selected;
    if (!src) return;
    setReading(true);
    try {
      await onPick(src);
      swipe.dismiss();
    } catch {
      onError?.('Не удалось сохранить аватар');
    } finally {
      setReading(false);
    }
  };

  const removePhoto = async () => {
    if (await confirmDialog({
      title: 'Убрать аватар?',
      message: 'Вместо изображения будут видны инициалы.',
      confirmLabel: 'Убрать аватар',
      danger: true
    })) {
      await onRemove?.();
      swipe.dismiss();
    }
  };

  const label = photo ? 'Изменить аватар' : 'Выбрать аватар';
  return (
    <VStack hAlign="center" gap={1} className="py-1">
      {disabled ? (
        <StaffAvatar name={name} photo={photo} role={role} size="lg" off={off} />
      ) : (
        <PressButton
          type="button" aria-label={label} aria-haspopup="dialog" disabled={loading}
          {...swipe.trigger} className="avatar-trigger flex flex-col items-center gap-1 rounded-2xl px-3 pt-1"
        >
          <HStack as="span" className="relative">
            <StaffAvatar name={name || 'С'} photo={photo} role={role} off={off} size="lg" />
            <HStack as="span" aria-hidden="true" hAlign="center" vAlign="center"
              className="absolute -right-0.5 -bottom-0.5 size-7 rounded-full bg-accent text-white shadow-sm ring-2 ring-surface">
              <Camera className="size-3.5" strokeWidth={2.2} />
            </HStack>
          </HStack>
          <HStack as="span" vAlign="center" gap={1} className="py-2 text-accent">
            <Text size="sm" color="inherit" weight="medium">{label}</Text>
            <ChevronUp className="size-4 sm:hidden" aria-hidden="true" />
          </HStack>
        </PressButton>
      )}

      <TarmaqModal
        open={open} title="Аватар" maxWidthClass="max-w-sm"
        swipe={swipe} onClose={swipe.dismiss}
        footer={
          <PressButton type="button" disabled={loading || disabled || (!selected && !image)}
            className="t-btn-primary w-full" onClick={apply}>
            {loading ? 'Сохраняем…' : image ? 'Применить фото' : 'Применить аватар'}
          </PressButton>
        }
      >
        {open && (
          <VStack gap={3}>
            {image ? (
              <VStack hAlign="center" gap={3}>
                <canvas ref={canvas} width={320} height={320} className="size-36 rounded-full" aria-label="Предпросмотр фото" />
                {image.naturalHeight !== image.naturalWidth && (
                  <VStack hAlign="center" gap={1}>
                    <Text size="sm" className="text-muted">
                      {image.naturalHeight > image.naturalWidth ? 'Сдвиг по вертикали' : 'Сдвиг по горизонтали'}
                    </Text>
                    <input type="range" aria-label="Положение кадра" className="h-8 w-48 accent-accent"
                      value={position} disabled={loading} onChange={(event) => setPosition(event.target.valueAsNumber)} />
                  </VStack>
                )}
                <PressButton disabled={loading} onClick={() => setImage(undefined)} className="min-h-11 text-sm text-accent">
                  Вернуться к аватарам
                </PressButton>
              </VStack>
            ) : (
              <>
                <HStack hAlign="center" className="py-1">
                  <StaffAvatar name={name || 'С'} photo={selected || photo} role={role} size="lg" className="!size-24" />
                </HStack>
                <Grid columns={4} gap={3} className="p-1">
                  {avatarCollection().map((item) => (
                    <PressButton key={item.name} aria-label={item.name} disabled={loading}
                      aria-pressed={selected === item.src} onClick={() => setSelected(item.src)}
                      className="aspect-square w-full rounded-full aria-pressed:ring-2 aria-pressed:ring-accent aria-pressed:ring-offset-2 ring-offset-surface">
                      <img alt="" draggable={false} src={item.src} className="size-full rounded-full" />
                      {selected === item.src && (
                        <HStack as="span" hAlign="center" vAlign="center" aria-hidden="true"
                          className="absolute right-0 bottom-0 size-5 rounded-full bg-accent text-white ring-2 ring-surface">
                          <Check strokeWidth={3} className="size-3" />
                        </HStack>
                      )}
                    </PressButton>
                  ))}
                </Grid>
              </>
            )}

            <HStack gap={2}>
              <PressButton disabled={loading} onClick={() => inputRef.current?.click()} className="t-btn-secondary flex-1">
                <ImagePlus className="size-4" />
                {image ? 'Другое фото' : 'Загрузить фото'}
              </PressButton>
              {photo && onRemove && !image && (
                <PressButton disabled={loading} onClick={removePhoto} aria-label="Убрать аватар"
                  className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-danger-soft text-danger">
                  <Trash2 className="size-4" />
                </PressButton>
              )}
            </HStack>
            <input ref={inputRef} type="file" accept="image/*" className="hidden"
              onChange={(e) => void handleFile(e.target.files?.[0])} />
          </VStack>
        )}
      </TarmaqModal>
    </VStack>
  );
}
