import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { COLORS } from '../lib/colors';

interface QrCodeImgProps {
  value: string;
  size?: number;
  className?: string;
  alt?: string;
}

export function QrCodeImg({ value, size = 180, className = '', alt = 'QR код' }: QrCodeImgProps) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    if (!value) {
      setDataUrl('');
      return;
    }
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: COLORS.ink,
        light: COLORS.white
      }
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-[10px] bg-fill ${className}`}
        aria-hidden="true"
      />
    );
  }

  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt={alt}
      className={`block bg-white ${className}`}
    />
  );
}

