import { useEffect, useState } from 'react';
import { Barcode, Box, FilePlus2, Package, Tag } from 'lucide-react';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { Product } from '../types';
import { formatTenge, lowStockLimit, productLabel } from '../lib/api';
import { ProductImage, TarmaqModal } from './ui';

/** Отсканировали или нашли товар: быстрая проверка цены, остатка и действий */
export function ProductPeek({
  product,
  onClose,
  onSell,
  onOpenCard,
  onPrintLabel
}: {
  product: Product | null;
  onClose: () => void;
  onSell?: (p: Product) => void;
  onOpenCard: (p: Product) => void;
  onPrintLabel?: (p: Product) => void;
}) {
  // Окно уезжает вниз с последним товаром, а не пустым
  const [last, setLast] = useState(product);
  useEffect(() => {
    if (product) setLast(product);
  }, [product]);
  const p = product ?? last;
  if (!p) return null;

  const empty = p.stock <= 0;
  const low = !empty && p.stock <= lowStockLimit(p);
  const hasBulk = p.bulk_price > 0 && p.bulk_price !== p.wholesale_price;
  const hasPack = p.pack_size > 1;
  const statusLabel = empty
    ? 'Нет на складе'
    : low
    ? `Мало: ${p.stock.toLocaleString('ru-RU')} ${p.unit}`
    : `В наличии: ${p.stock.toLocaleString('ru-RU')} ${p.unit}`;
  const statusClass = empty
    ? 'bg-danger-soft text-danger'
    : low
    ? 'bg-warning-soft text-warning'
    : 'bg-success-soft text-success';

  return (
    <TarmaqModal
      open={product !== null}
      title="Проверка цены"
      onClose={onClose}
      maxWidthClass="max-w-md"
      footer={
        <VStack gap={2} className="w-full">
          {onSell && (
            <button
              type="button"
              onClick={() => onSell(p)}
              disabled={empty}
              className="t-btn-primary w-full !h-12 !rounded-2xl !text-base font-semibold"
            >
              <FilePlus2 className="size-5" />
              {empty ? 'Нет на складе' : 'Добавить в накладную'}
            </button>
          )}
          <HStack gap={2} className="w-full">
            <button type="button" onClick={() => onOpenCard(p)} className="t-btn-secondary flex-1 !h-11 !rounded-xl">
              Карточка
            </button>
            {onPrintLabel && (
              <button type="button" onClick={() => onPrintLabel(p)} className="t-btn-secondary flex-1 !h-11 !rounded-xl">
                <Tag className="size-4" />
                Этикетка
              </button>
            )}
          </HStack>
        </VStack>
      }
    >
      <VStack key={p.id} hAlign="center" gap={4} className="ios-section">
        {/* Фото, статус остатка и название */}
        <VStack hAlign="center" gap={3} className="w-full text-center">
          <HStack
            as="span"
            hAlign="center"
            vAlign="center"
            className="size-28 overflow-hidden rounded-3xl bg-fill text-faint ring-1 ring-line"
          >
            <ProductImage src={p.photo} empty={<Package className="size-10" strokeWidth={1.5} />} />
          </HStack>

          <HStack hAlign="center" vAlign="center" gap={2} className="flex-wrap">
            <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold tabular-nums ${statusClass}`}>
              {statusLabel}
            </span>
            {p.shelf && <span className="t-shelf">{p.shelf}</span>}
          </HStack>

          <Text as="h3" weight="bold" className="line-clamp-3 max-w-full break-words text-lg leading-snug text-ink">
            {productLabel(p)}
          </Text>
          {p.category && (
            <Text size="sm" className="text-muted">
              {p.category}
            </Text>
          )}
        </VStack>

        {/* Карточки цен: Опт и Крупный опт */}
        <HStack gap={2} className="w-full">
          <VStack
            hAlign="center"
            gap={1}
            className="flex-1 rounded-2xl bg-accent-soft px-3 py-3.5 text-center"
          >
            <Text size="sm" weight="medium" className="text-accent-hover">
              Опт
            </Text>
            <Text
              weight="bold"
              hasTabularNumbers
              className="max-w-full break-words text-2xl leading-tight tracking-tight text-ink"
            >
              {formatTenge(p.wholesale_price)}
            </Text>
          </VStack>

          {hasBulk && (
            <VStack
              hAlign="center"
              gap={1}
              className="flex-1 rounded-2xl bg-fill px-3 py-3.5 text-center ring-1 ring-line"
            >
              <Text size="sm" weight="medium" className="text-muted">
                Крупный опт
              </Text>
              <Text
                weight="bold"
                hasTabularNumbers
                className="max-w-full break-words text-2xl leading-tight tracking-tight text-ink"
              >
                {formatTenge(p.bulk_price)}
              </Text>
            </VStack>
          )}
        </HStack>

        {/* Короткая сводка по штрихкоду и упаковке */}
        {(p.barcode || hasPack) && (
          <VStack className="form-box w-full ring-1 ring-line">
            {p.barcode && (
              <HStack vAlign="center" hAlign="between" gap={2} className="min-h-11 px-4">
                <HStack vAlign="center" gap={2} className="text-muted">
                  <Barcode className="size-4" aria-hidden />
                  <Text size="sm" color="inherit">
                    Штрихкод
                  </Text>
                </HStack>
                <Text size="sm" weight="semibold" hasTabularNumbers className="text-ink">
                  {p.barcode}
                </Text>
              </HStack>
            )}
            {hasPack && (
              <HStack
                vAlign="center"
                hAlign="between"
                gap={2}
                className={`min-h-11 px-4 ${p.barcode ? 'border-t border-line' : ''}`}
              >
                <HStack vAlign="center" gap={2} className="text-muted">
                  <Box className="size-4" aria-hidden />
                  <Text size="sm" color="inherit">
                    В упаковке
                  </Text>
                </HStack>
                <Text size="sm" weight="semibold" hasTabularNumbers className="text-ink">
                  {p.pack_size} {p.unit}
                </Text>
              </HStack>
            )}
          </VStack>
        )}
      </VStack>
    </TarmaqModal>
  );
}
