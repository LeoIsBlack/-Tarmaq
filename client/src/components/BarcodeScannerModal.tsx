import { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { ArrowRight, Camera, ScanBarcode, Search } from 'lucide-react';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { TarmaqModal } from './ui';
import { hasPhysicalKeyboard } from '../lib/api';
import { isIosApp, isNativeApp, scanWithNativeCamera } from '../lib/native';

interface BarcodeScannerModalProps {
  open: boolean;
  title: string;
  hint?: string;
  onDetected: (code: string) => void;
  onClose: () => void;
}

export function BarcodeScannerModal({
  open,
  title,
  hint = 'Наведите камеру на штрихкод или QR-код',
  onDetected,
  onClose
}: BarcodeScannerModalProps) {
  const regionId = useId().replace(/:/g, '_');
  const [manualCode, setManualCode] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [photoState, setPhotoState] = useState<'idle' | 'reading' | 'failed'>('idle');
  const manualInput = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Родитель передаёт новую функцию при каждой перерисовке — камера от этого перезапускаться не должна
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // В приложении Tarmaq для Android/iOS камера своя (по http браузер камеру не даёт)
  const native = isNativeApp();
  const [nativeState, setNativeState] = useState<'scanning' | 'manual' | 'denied'>('scanning');
  const [nativeAttempt, setNativeAttempt] = useState(0);
  useEffect(() => {
    if (open && hasPhysicalKeyboard()) manualInput.current?.focus({ preventScroll: true });
  }, [open, nativeState]);

  // Скрытая вкладка или свёрнутое приложение никогда не держит камеру включённой
  useEffect(() => {
    if (!open) return;
    const stopCamera = () => onCloseRef.current();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onCloseRef.current();
    };
    window.addEventListener('tarmaq:tab-change', stopCamera);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('tarmaq:tab-change', stopCamera);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !native) return;
    let alive = true;
    setManualCode('');
    setNativeState('scanning');
    scanWithNativeCamera(title).then((result) => {
      if (!alive) return;
      if (result.status === 'code') onDetectedRef.current(result.code);
      else if (result.status === 'manual') setNativeState('manual');
      else if (result.error === 'camera_denied') setNativeState('denied');
      else onCloseRef.current();
    });
    return () => {
      alive = false;
      setNativeState('scanning');
    };
  }, [open, native, title, nativeAttempt]);

  useEffect(() => {
    if (!open || native) return;
    setManualCode('');
    setPhotoState('idle');
    setCameraError(null);
    setCameraActive(false);

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Живая камера здесь недоступна. Сфотографируйте штрихкод — код распознается с фото.');
      return;
    }

    let cancelled = false;
    let detected = false;
    const scanner = new Html5Qrcode(regionId);
    const clearRegion = () => {
      try {
        scanner.clear();
      } catch {
        // камера уже освобождена
      }
    };
    const release = () => {
      if (!scanner.isScanning) return clearRegion();
      Promise.resolve()
        .then(() => scanner.stop())
        .catch(() => undefined)
        .finally(clearRegion);
    };

    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 180 } },
        (decodedText) => {
          if (detected) return;
          detected = true;
          Promise.resolve()
            .then(() => scanner.stop())
            .catch(() => undefined)
            .finally(() => {
              setCameraActive(false);
              onDetectedRef.current(decodedText.trim());
            });
        },
        () => undefined
      )
      .then(() => {
        if (cancelled) release();
        else setCameraActive(true);
      })
      .catch(() => {
        if (!cancelled) setCameraError('Камера не включилась. Сфотографируйте штрихкод или разрешите доступ.');
      });

    return () => {
      cancelled = true;
      release();
      setCameraActive(false);
    };
  }, [open, regionId, native]);

  const readPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoState('reading');
    const reader = new Html5Qrcode(`${regionId}-photo`);
    try {
      const text = await reader.scanFile(file, false);
      setPhotoState('idle');
      onDetectedRef.current(text.trim());
    } catch {
      setPhotoState('failed');
    } finally {
      try {
        reader.clear();
      } catch {
        // нечего очищать
      }
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualCode.trim();
    if (trimmed) onDetectedRef.current(trimmed);
  };

  const manualForm = (inputId: string) => (
    <form onSubmit={submitManual} className="w-full">
      <label htmlFor={inputId} className="sr-only">
        Штрихкод товара или номер накладной
      </label>
      <HStack
        vAlign="center"
        gap={2}
        className="rounded-2xl bg-surface p-1.5 pl-3.5 ring-1 ring-line transition focus-within:ring-2 focus-within:ring-accent"
      >
        <Search className="size-4 shrink-0 text-muted" aria-hidden />
        <input
          id={inputId}
          type="text"
          ref={manualInput}
          value={manualCode}
          onChange={(e) => setManualCode(e.target.value)}
          placeholder="Штрихкод или номер накладной"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          className="h-10 min-w-0 flex-1 bg-transparent text-base text-ink placeholder:text-faint focus:outline-none"
        />
        <button
          type="submit"
          disabled={!manualCode.trim()}
          aria-label="Найти по коду"
          className={`flex size-10 shrink-0 items-center justify-center rounded-xl transition cursor-pointer disabled:cursor-not-allowed ${
            manualCode.trim()
              ? 'bg-accent text-white active:opacity-85'
              : 'bg-fill text-faint'
          }`}
        >
          <ArrowRight className="size-5" strokeWidth={2.3} />
        </button>
      </HStack>
    </form>
  );

  if (native) {
    if (!open || nativeState === 'scanning') return null;
    return (
      <TarmaqModal
        open
        title={title}
        icon={<ScanBarcode className="size-5" />}
        maxWidthClass="max-w-md"
        onClose={onClose}
      >
        <VStack gap={4}>
          {nativeState === 'denied' && (
            <VStack gap={2} className="rounded-2xl bg-warning-soft p-4 text-center">
              <Text weight="semibold" className="text-ink">
                Нет доступа к камере
              </Text>
              <Text size="sm" className="text-muted">
                Разрешите камеру для Tarmaq в настройках {isIosApp() ? 'iPhone' : 'Android'} или введите код вручную.
              </Text>
            </VStack>
          )}
          <button
            type="button"
            onClick={() => setNativeAttempt((n) => n + 1)}
            className="t-btn-primary w-full !h-13 !rounded-2xl !text-base font-semibold"
          >
            <Camera className="size-5" />
            Открыть сканер камеры
          </button>
          {manualForm(`${regionId}-native-code`)}
        </VStack>
      </TarmaqModal>
    );
  }

  return (
    <TarmaqModal
      open={open}
      title={title}
      icon={<ScanBarcode className="size-5" />}
      maxWidthClass="max-w-md"
      onClose={onClose}
    >
      <VStack gap={4}>
        {cameraError ? (
          <VStack hAlign="center" gap={3} className="rounded-2xl bg-fill p-5 text-center">
            <HStack hAlign="center" vAlign="center" className="size-14 rounded-2xl bg-accent-soft text-accent">
              <Camera className="size-7" strokeWidth={1.9} />
            </HStack>
            <Text size="sm" className="max-w-xs text-muted leading-snug">
              {cameraError}
            </Text>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoState === 'reading'}
              className="t-btn-primary w-full !h-12 !rounded-2xl font-semibold"
            >
              <Camera className="size-5" />
              {photoState === 'reading' ? 'Распознаём код…' : 'Сфотографировать штрихкод'}
            </button>
            {photoState === 'failed' && (
              <Text as="p" role="alert" size="sm" className="text-danger">
                Код на фото не найден. Снимите ближе и ровнее.
              </Text>
            )}
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => readPhoto(e.target.files?.[0])}
            />
            <span id={`${regionId}-photo`} className="hidden" />
          </VStack>
        ) : (
          <VStack className="scanner-stage">
            <span id={regionId} className="w-full" />
            <span aria-hidden="true" className="scanner-reticle">
              <span className="scanner-corner is-tl" />
              <span className="scanner-corner is-tr" />
              <span className="scanner-corner is-bl" />
              <span className="scanner-corner is-br" />
              {cameraActive && <span className="scanner-beam" />}
            </span>
            <HStack
              hAlign="center"
              vAlign="center"
              className="pointer-events-none absolute inset-x-0 bottom-3 px-3"
            >
              <Text
                size="sm"
                weight="medium"
                className="rounded-full bg-navy/80 px-3.5 py-1 text-white"
              >
                {cameraActive ? hint : 'Включаем камеру…'}
              </Text>
            </HStack>
          </VStack>
        )}

        <VStack gap={2}>
          <Text size="sm" weight="medium" className="px-1 text-muted">
            Или введите код вручную
          </Text>
          {manualForm(`${regionId}-manual-code`)}
        </VStack>
      </VStack>
    </TarmaqModal>
  );
}
