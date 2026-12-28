import { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera } from 'lucide-react';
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

  // В приложении Tarmaq для Android камера своя (по http браузер камеру не даёт):
  // окно сразу открывает сканер приложения, а здесь остаётся только ввод вручную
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
      // Следующее открытие начнётся с камеры, без мелькания окна ручного ввода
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
  }, [open, regionId, native]);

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

  if (native) {
    // Пока открыт сканер приложения, окно не рисуем: оно мелькнуло бы под камерой
    if (!open || nativeState === 'scanning') return null;
    return (
      <TarmaqModal open title={title} icon={<Camera className="h-5 w-5" />} maxWidthClass="max-w-md" onClose={onClose}>
        <div className="space-y-3">
          {nativeState === 'denied' && (
            <p role="alert" className="text-[14px] text-muted">
              Нет доступа к камере. Разрешите камеру для Tarmaq в настройках {isIosApp() ? 'iPhone' : 'Android'} или введите код вручную.
            </p>
          )}
          <form onSubmit={submitManual} className="space-y-1.5">
            <label htmlFor={`${regionId}-native-code`} className="t-label">
              Штрихкод товара или номер накладной
            </label>
            <div className="flex gap-2">
              <input
                id={`${regionId}-native-code`}
                type="text"
                ref={manualInput}
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Например: 4870201190024"
                className="t-input flex-1"
              />
              <button type="submit" disabled={!manualCode.trim()} className="t-btn-primary">
                Найти
              </button>
            </div>
          </form>
          <button
            type="button"
            onClick={() => setNativeAttempt((n) => n + 1)}
            className="t-btn-secondary w-full !h-12"
          >
            <Camera className="h-5 w-5" />
            Сканировать камерой
          </button>
        </div>
      </TarmaqModal>
    );
  }

  return (
    <TarmaqModal open={open} title={title} icon={<Camera className="h-5 w-5" />} maxWidthClass="max-w-md" onClose={onClose}>
      <div className="space-y-3">
        {!cameraError && <p className="text-[14px] text-muted">{hint}</p>}

        {cameraError && (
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
        )}
        {/* Место под видео остаётся и после отказа камеры: следующее открытие ищет его сразу */}
        <div className={cameraError ? 'hidden' : 'relative overflow-hidden rounded-[14px] bg-black min-h-[210px] flex items-center justify-center'}>
          <div id={regionId} className="w-full" />
          {!cameraActive && (
            <div className="absolute inset-0 flex items-center justify-center text-[14px] text-white/70">Включаем камеру…</div>
          )}
        </div>

        <form onSubmit={submitManual} className="space-y-1.5">
          <label htmlFor={`${regionId}-manual-code`} className="t-label">
            Код вручную (штрихкод или номер накладной)
          </label>
          <div className="flex gap-2">
            <input
              id={`${regionId}-manual-code`}
              type="text"
              ref={manualInput}
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Например: 4870201190024"
              className="t-input flex-1"
            />
            <button type="submit" disabled={!manualCode.trim()} className="t-btn-primary">
              Найти
            </button>
          </div>
        </form>
      </div>
    </TarmaqModal>
  );
}
