import type { ComponentPropsWithoutRef } from 'react';

export function PressButton({ className = '', ...props }: ComponentPropsWithoutRef<'button'>) {
  return <button type="button" {...props} className={`press-control ${className}`} />;
}

export function PressLink({ className = '', ...props }: ComponentPropsWithoutRef<'a'>) {
  return <a {...props} draggable={false} className={`press-control ${className}`} />;
}
