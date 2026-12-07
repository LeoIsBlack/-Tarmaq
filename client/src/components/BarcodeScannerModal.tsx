import { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, Keyboard, ShieldAlert } from 'lucide-react';
import { TarmaqModal } from './ui';

interface QuickSample {
  label: string;
  code: string;
}

interface BarcodeScannerModalProps {
  open: boolean;
  title: string;
  hint?: string;
  quickSamples?: QuickSample[];
  onDetected: (code: string) => void;
  onClose: () => void;
}

export function BarcodeScannerModal({
  open,
  title,
  hint = 'Наведите камеру на штрихкод или QR-код, либо введите код вручную / со сканера ТСД',
  quickSamples = [],
  onDetected,
  onClose
}: BarcodeScannerModalProps) {
  const regionId = useId().replace(/:/g, '_');
  const [manualCode, setManualCode] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const detectedRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    detectedRef.current = false;
    setManualCode('');
    setCameraError(null);

    const isSecure =
      window.isSecureContext ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    if (!isSecure || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Камера телефона в браузере работает только по HTTPS или localhost. По локальному Wi-Fi (http://192.168...) используйте ручной ввод, Bluetooth-сканер или ТСД.'
      );
      return;
    }

    let cancelled = false;
    const html5Qr = new Html5Qrcode(regionId);
    scannerRef.current = html5Qr;

    html5Qr
      .start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 240, height: 180 }
        },
        (decodedText) => {
          if (detectedRef.current) return;
          detectedRef.current = true;
          html5Qr
            .stop()
            .catch(() => {})
            .finally(() => {
              setCameraActive(false);
              onDetected(decodedText.trim());
            });
        },
        () => {
          // ignore frame misses
        }
      )
      .then(() => {
        if (!cancelled) {
          setCameraActive(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError(
            'Не удалось запустить камеру. Введите код вручную или используйте сканер ТСД.'
          );
        }
      });

    return () => {
      cancelled = true;
      const instance = scannerRef.current;
      scannerRef.current = null;
      if (instance) {
        instance
          .stop()
          .catch(() => {})
          .finally(() => {
            try {
              instance.clear();
            } catch {
              // ignore
            }
          });
      }
      setCameraActive(false);
    };
  }, [open, regionId, onDetected]);

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualCode.trim();
    if (!trimmed) return;
    onDetected(trimmed);
  };

  return (
    <TarmaqModal
      open={open}
      title={title}
      icon={<Camera className="h-4 w-4" />}
      maxWidthClass="max-w-md"
      onClose={onClose}
    >
      <div className="space-y-3">
        <p className="text-xs text-[#6E6E73]">{hint}</p>

        {cameraError ? (
          <div className="rounded-md border p-3 text-xs badge-warning flex gap-2.5">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <div>{cameraError}</div>
          </div>
        ) : (
          <div className="relative overflow-hidden rounded-md bg-slate-950 min-h-[210px] flex items-center justify-center">
            <div id={regionId} className="w-full" />
            {!cameraActive && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-300">
                Включаем камеру...
              </div>
            )}
          </div>
        )}

        <form onSubmit={submitManual} className="space-y-1.5">
          <label className="t-label flex items-center gap-1.5">
            <Keyboard className="h-3.5 w-3.5" />
            Ручной ввод или сканер ТСД / Bluetooth
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              autoFocus
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Штрихкод, QR или № накладной (TM-1002)"
              className="t-input flex-1"
            />
            <button type="submit" className="t-btn-primary">
              OK
            </button>
          </div>
        </form>

        {quickSamples.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-[#E5E5EA]">
            <div className="text-[11px] font-semibold text-[#6E6E73]">
              Быстрая проверка (демо-скан)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {quickSamples.map((s) => (
                <button
                  key={s.code}
                  type="button"
                  onClick={() => onDetected(s.code)}
                  className="t-btn-secondary t-btn-sm"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </TarmaqModal>
  );
}
