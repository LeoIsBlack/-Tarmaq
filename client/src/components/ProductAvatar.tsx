import { HStack } from '@astryxdesign/core/HStack';
import type { Product } from '../types';
import { ProductImage } from './ui';

/** Первые буквы двух первых слов: «Масло подсолнечное» — «МП» */
function initials(name: string) {
  const words = name.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
}

export function ProductAvatar({ product }: { product: Product }) {
  return (
    <HStack as="span" hAlign="center" vAlign="center" aria-hidden className="size-12 shrink-0 overflow-hidden rounded-2xl bg-icon-surface text-base font-semibold text-accent-hover">
      <ProductImage src={product.photo} empty={initials(product.name)} isLazy />
    </HStack>
  );
}
