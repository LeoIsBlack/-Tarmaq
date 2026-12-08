import { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera } from 'lucide-react';
import { TarmaqModal } from './ui';
import { hasPhysicalKeyboard } from '../lib/api';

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
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Родитель передаёт новую функцию при каждой перерисовке — камера от этого перезапускаться не должна
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  useEffect(() => {
    if (!open) return;
    setManualCode('');
    setPhotoState('idle');
    setCameraError(null);
    setCameraActive(false);

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Живая камера здесь недоступна. Сфотографируйте штрихкод, и код распознается с фото.');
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
    // stop() бросает ошибку сразу, если камера так и не запустилась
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
        // окно закрыли, пока камера включалась — сразу выключаем её
        if (cancelled) release();
        else setCameraActive(true);
      })
      .catch(() => {
        if (!cancelled) setCameraError('Камера не включилась. Сфотографируйте штрихкод или разрешите доступ к камере.');
      });

    return () => {
      cancelled = true;
      release();
      setCameraActive(false);
    };
  }, [open, regionId]);

  // Фото с камеры телефона работает и по обычному http: распознаём код с картинки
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

  return (
    <TarmaqModal open={open} title={title} icon={<Camera className="h-5 w-5" />} maxWidthClass="max-w-md" onClose={onClose}>
      <div className="space-y-3">
        {!cameraError && <p className="text-[14px] text-muted">{hint}</p>}

        {cameraError ? (
          <div className="space-y-2.5">
            <p className="text-[14px] text-muted">{cameraError}</p>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoState === 'reading'}
              className="t-btn-primary w-full !h-12"
            >
              <Camera className="h-5 w-5" />
              {photoState === 'reading' ? 'Распознаём…' : 'Сфотографировать штрихкод'}
            </button>
            {photoState === 'failed' && (
              <p role="alert" className="text-[13px] text-danger">
                Код на фото не найден. Снимите ближе, чтобы штрихкод занял почти весь кадр.
              </p>
            )}
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => readPhoto(e.target.files?.[0])}
            />
            <div id={`${regionId}-photo`} className="hidden" />
          </div>
        ) : (
          <div className="relative overflow-hidden rounded-[14px] bg-black min-h-[210px] flex items-center justify-center">
            <div id={regionId} className="w-full" />
            {!cameraActive && (
              <div className="absolute inset-0 flex items-center justify-center text-[14px] text-white/70">
                Включаем камеру…
              </div>
            )}
          </div>
        )}

        <form onSubmit={submitManual} className="flex gap-2">
          <input
            type="text"
            autoFocus={Boolean(cameraError) || hasPhysicalKeyboard()}
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            aria-label="Код вручную"
            placeholder="Или введите код"
            className="t-input flex-1"
          />
          <button type="submit" disabled={!manualCode.trim()} className="t-btn-primary">
            Найти
          </button>
        </form>
      </div>
    </TarmaqModal>
  );
}
