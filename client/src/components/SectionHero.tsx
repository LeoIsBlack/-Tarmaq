import type { ReactNode } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { Check, ChevronRight } from 'lucide-react';

interface HeroMetric {
  label: string;
  value: number | string;
  hint?: string;
  selected?: boolean;
  onClick?: () => void;
}

interface SummaryProps {
  main: HeroMetric;
  stackMetrics?: boolean;
  caption: string;
  metrics: [HeroMetric] | [HeroMetric, HeroMetric];
}

// У профиля и подключения чатов нет числового показателя.
interface IntroProps {
  title: string;
  subtitle: string;
  footer: ReactNode;
}

type SectionHeroProps = (SummaryProps | IntroProps) & {
  illustration: { src: string; width: number; height: number };
};

const format = (value: HeroMetric['value']) => typeof value === 'number' ? value.toLocaleString('ru-RU') : value;

function metricProps(metric: HeroMetric) {
  return metric.onClick
    ? { as: 'button' as const, type: 'button' as const, onClick: metric.onClick, title: metric.hint, 'aria-pressed': metric.selected }
    : {};
}

const interaction = 'cursor-pointer focus-visible:-outline-offset-4 hover:text-accent-hover aria-pressed:text-accent-hover aria-pressed:bg-surface/45';

export function SectionSummary({ children }: { children: ReactNode }) {
  return <VStack gap={3} className="lg:grid lg:grid-cols-2 lg:gap-4">{children}</VStack>;
}

export function SectionEmptyArt({ messages = false }: { messages?: boolean }) {
  return (
    <img
      src={messages ? '/brand/messages.webp' : '/brand/warehouse-empty.webp'}
      width={336}
      height={224}
      alt=""
      decoding="async"
      className="mx-auto w-28 sm:w-32 motion-safe:transition-opacity motion-safe:duration-200 motion-safe:starting:opacity-0"
    />
  );
}

export function SectionHero(props: SectionHeroProps) {
  const intro = 'title' in props;
  const main = intro ? undefined : props.main;
  // Длинная фамилия («Абдрахманов») не должна рваться посреди слова
  const longWord = intro && props.title.split(/[\s-]+/).some(word => word.length > 9);
  const titleSize = longWord ? 'text-base sm:text-lg' : 'text-xl sm:text-2xl';
  return (
    <VStack as="section" aria-label={intro ? props.title : props.main.label} className="min-w-0 shrink-0 overflow-hidden rounded-hero bg-hero text-hero-ink">
      <VStack
        {...(main && metricProps(main))}
        hAlign="start"
        vAlign="center"
        className={`group relative min-h-35 flex-1 px-5 py-4 text-left sm:px-6 lg:min-h-45 ${main?.onClick ? interaction : ''}`}
      >
        {intro ? (
          <VStack gap={1} className="w-1/2">
            <Text color="inherit" size="sm">{props.subtitle}</Text>
            <Text as="h2" color="inherit" weight="bold" className={`leading-tight tracking-tight wrap-anywhere ${titleSize}`}>{props.title}</Text>
          </VStack>
        ) : <MainFigure main={props.main} caption={props.caption} />}
        <img
          {...props.illustration}
          alt=""
          decoding="async"
          className={`pointer-events-none absolute inset-y-0 right-2 my-auto h-full object-contain object-right py-1 sm:right-6 motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:scale-105 ${intro ? 'w-5/12' : 'w-7/12'}`}
        />
      </VStack>
      {intro ? (
        <VStack vAlign="center" className="min-h-13 bg-hero-footer px-5 py-2 sm:px-6 lg:min-h-15">{props.footer}</VStack>
      ) : <SummaryMetrics metrics={props.metrics} stackMetrics={props.stackMetrics} />}
    </VStack>
  );
}

function MainFigure({ main, caption }: Pick<SummaryProps, 'main' | 'caption'>) {
  const figure = format(main.value);
  const figureSize = figure.length > 7 ? 'text-xl sm:text-3xl' : figure.length > 5 ? 'text-2xl sm:text-4xl' : 'text-hero-figure sm:text-5xl';
  const MainIcon = main.selected ? Check : ChevronRight;
  return (
    <>
      <HStack as="span" vAlign="center" gap={1}>
        <Text weight="semibold" color="inherit" className="text-lg">{main.label}</Text>
        {main.onClick && <MainIcon className="size-5" aria-hidden />}
      </HStack>
      <Text color="inherit" hasTabularNumbers weight="bold" className={`mt-2 leading-tight tracking-tight ${figureSize}`}>
        {figure}
      </Text>
      <Text size="sm" color="inherit">{caption}</Text>
    </>
  );
}

export function SummaryMetrics({ metrics, stackMetrics }: Pick<SummaryProps, 'metrics' | 'stackMetrics'>) {
  const stacked = stackMetrics || metrics.some(metric => format(metric.value).length > 3);
  const wide = metrics.some(metric => format(metric.value).length > 12);
  return (
    <HStack className={`divide-hero bg-hero-footer ${wide ? 'flex-col divide-y sm:flex-row sm:divide-x sm:divide-y-0' : 'divide-x'}`}>
      {metrics.map(metric => {
        const Icon = metric.selected ? Check : ChevronRight;
        return (
          <HStack
            key={metric.label}
            {...metricProps(metric)}
            gap={1}
            vAlign="center"
            className={`min-h-13 min-w-0 flex-1 px-3 py-1 text-left lg:min-h-15 lg:px-4 ${metric.onClick ? interaction : ''}`}
          >
            <HStack as="span" gap={stacked ? 0 : 1} className={stacked ? 'min-w-0 flex-1 flex-col' : 'min-w-0 flex-1 items-center'}>
              <Text color="inherit" weight="medium" size="sm" className="mr-auto min-w-0 text-balance wrap-anywhere">{metric.label}</Text>
              <Text color="inherit" weight="bold" hasTabularNumbers className={stacked ? 'leading-tight wrap-anywhere' : 'shrink-0'}>{format(metric.value)}</Text>
            </HStack>
            {metric.onClick && <Icon aria-hidden className="size-4 shrink-0" />}
          </HStack>
        );
      })}
    </HStack>
  );
}
