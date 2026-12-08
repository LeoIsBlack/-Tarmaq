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

  // Родитель передаёт новую функцию при каждой перерисовке — камера от этого перезапускаться не должна
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  useEffect(() => {
    if (!open) return;
    setManualCode('');
    setCameraError(null);
    setCameraActive(false);

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Камера в браузере работает только по защищённому адресу (https). Здесь введите код вручную или сканером ТСД.'
      );
      return;
    }

    let cancelled = false;
    let detected = false;
    const scanner = new Html5Qrcode(regionId);
    const release = () => {
      scanner
        .stop()
        .catch(() => undefined)
        .finally(() => {
          try {
            scanner.clear();
          } catch {
            // камера уже освобождена
          }
        });
    };

    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 180 } },
        (decodedText) => {
          if (detected) return;
          detected = true;
          scanner
            .stop()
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
        if (!cancelled) setCameraError('Камера не включилась. Разрешите доступ к камере или введите код вручную.');
      });

    return () => {
      cancelled = true;
      release();
      setCameraActive(false);
    };
  }, [open, regionId]);

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualCode.trim();
    if (trimmed) onDetectedRef.current(trimmed);
  };

  return (
    <TarmaqModal open={open} title={title} icon={<Camera className="h-5 w-5" />} maxWidthClass="max-w-md" onClose={onClose}>
      <div className="space-y-3">
        <p className="text-[14px] text-muted">{hint}</p>

        {cameraError ? (
          <div className="rounded-[12px] bg-warning-soft px-3.5 py-3 text-[14px] text-ink">{cameraError}</div>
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
            placeholder="Или введите код вручную"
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
