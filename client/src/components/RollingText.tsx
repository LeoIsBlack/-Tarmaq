import { useEffect, useState } from 'react';
import { prefersReducedMotion } from './ui';

/** Чуть дольше прокрутки .digit-roll в index.css */
const ROLL_MS = 220;

const isDigit = (c?: string) => c !== undefined && c >= '0' && c <= '9';
const amount = (text: string) => Number(text.replace(/\D/g, ''));

/**
 * Число, в котором прокручиваются только изменившиеся цифры, как счётчики в Telegram: выросло — снизу вверх, уменьшилось — сверху вниз.
 * В тексте страницы всегда стоит настоящее число: прежнюю цифру дорисовывает CSS, и она сразу гаснет.
 */
export function RollingText({ text }: { text: string }) {
  const [now, setNow] = useState({ text, from: text, turn: 0 });
  if (now.text !== text) setNow({ text, from: now.text, turn: now.turn + 1 });
  // Прокрутка кончилась — снова обычный текст. По таймеру: в скрытом окне накладной анимация не идёт и сама не закончится
  useEffect(() => {
    if (!now.turn) return;
    const t = window.setTimeout(() => setNow((n) => ({ ...n, from: n.text })), ROLL_MS);
    return () => window.clearTimeout(t);
  }, [now.turn]);
  if (now.from === now.text || prefersReducedMotion()) return <>{text}</>;

  const shift = now.from.length - text.length;
  const isDown = amount(text) < amount(now.from);
  return (
    <>
      {[...text].map((digit, i) => {
        // Сравниваем с правого края: из 990 стало 1 050 — это другие сотни и десятки, а ноль прежний
        const was = now.from[i + shift];
        if (!isDigit(digit) || digit === was) return digit;
        return (
          <span key={`${now.turn}-${i}`} data-was={isDigit(was) ? was : ''} className={`digit-roll ${isDown ? 'is-down' : ''}`}>
            <span>{digit}</span>
          </span>
        );
      })}
    </>
  );
}
