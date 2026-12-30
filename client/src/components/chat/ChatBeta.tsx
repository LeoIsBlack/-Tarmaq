import { Token } from '@astryxdesign/core/Token';

export function ChatBeta({ className = '' }: { className?: string }) {
  return (
    <Token
      label="БЕТА"
      color="red"
      size="sm"
      className={`h-5! shrink-0 rounded-md! border-transparent! bg-count! px-1.5! text-white! *:text-xs! *:font-bold! *:tracking-wide! *:text-white! ${className}`}
    />
  );
}
