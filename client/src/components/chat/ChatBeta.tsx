import { Token } from '@astryxdesign/core/Token';

export function ChatBeta({ className = '' }: { className?: string }) {
  return (
    <Token
      label="Бета"
      color="red"
      size="sm"
      className={`chat-beta-glow h-5! shrink-0 rounded-full! px-1.5! *:text-xs! *:font-semibold! *:leading-none! ${className}`}
    />
  );
}
