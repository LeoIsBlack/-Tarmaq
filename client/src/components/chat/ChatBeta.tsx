import { Token } from '@astryxdesign/core/Token';

export function ChatBeta({ className = '' }: { className?: string }) {
  return (
    <Token
      label="Бета"
      color="blue"
      size="sm"
      className={`h-5! shrink-0 rounded-md! px-1.5! *:text-xs! *:font-medium! ${className}`}
    />
  );
}
