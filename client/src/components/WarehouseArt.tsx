import { memo } from 'react';
import { useMediaQuery } from '@astryxdesign/core/hooks';

// Изометрия. Координаты на полу идут вдоль стеллажа и вдоль конвейера.
const at = (x: number, y: number, z = 0) => `translate(${x - y} ${(x + y) / 2 - z})`;
const floor = 'matrix(1 .5 -1 .5 0 0)';
const front = 'matrix(1 .5 0 1 0 0)';
const side = 'matrix(-1 .5 0 1 0 0)';
const steel = ['fill-accent-soft-2', 'fill-steel', 'fill-steel-dark'];
const blue = ['fill-sky-brand', 'fill-accent', 'fill-accent-hover'];
const kraft = ['fill-kraft-light', 'fill-kraft', 'fill-kraft-dark'];
const graphite = ['fill-muted', 'fill-navy-2', 'fill-navy'];

function Block({ w, d, h, paint = blue }: { w: number; d: number; h: number; paint?: string[] }) {
  return (
    <g transform={at(0, 0, h)}>
      <rect transform={floor} width={w} height={d} className={paint[0]} />
      <rect transform={`${at(0, d)} ${front}`} width={w} height={h} className={paint[1]} />
      <rect transform={`${at(w, 0)} ${side}`} width={d} height={h} className={paint[2]} />
    </g>
  );
}

function Parcel({ w = 54, d = 52, h = 44, branded = false }) {
  return (
    <g>
      <Block w={w} d={d} h={h} paint={kraft} />
      <g transform={at(0, 0, h)}>
        <rect transform={floor} x={w / 2 - 5} width="10" height={d} className={branded ? 'fill-sky-brand' : 'fill-kraft'} />
        <g transform={`${at(0, d)} ${front}`}>
          <path d={`M${w / 2 - 5} 0h10v12l-3 -2 -2 2 -2 -2 -3 2z`} className={branded ? 'fill-accent' : 'fill-kraft-dark'} />
          <g transform={`translate(5 ${h - 15})`}>
            <rect width="17" height="10" rx="1" className="fill-white" />
            <path d="M2 2v4m2-4v4m1-4v4m2-4v4m3-4v4m1-4v4m2-4v4m2-4v4M2 8h7" className="stroke-navy" strokeWidth=".8" />
          </g>
          <path d={`M${w - 12} ${h - 7}v-7m-2 3 2-3 2 3m3 4v-7m-2 3 2-3 2 3m-10 6h10`} className="stroke-navy" fill="none" />
        </g>
        {branded && (
          <g transform={`${at(w, 0)} ${side}`}>
            <rect width={d} height={h} className="fill-accent-hover" />
            <image href="/brand/tarmaq-symbol-white.svg" transform="scale(-1 1)" x={-d / 2 - 14} y={h / 2 - 14} width="28" height="28" />
          </g>
        )}
      </g>
    </g>
  );
}

function Rack() {
  return (
    <g>
      {[0, 140, 280].map(x => <g key={x} transform={at(x, 0)}><Block w={8} d={8} h={228} /></g>)}
      {[12, 92, 172].map((z, i) => (
        <g key={z} transform={at(0, 0, z)}>
          <Block w={288} d={78} h={9} paint={steel} />
          <g transform={at(0, 73)}><Block w={288} d={6} h={9} paint={graphite} /></g>
          <g transform={`${at(0, 79, 8)} ${front}`} className="fill-white">
            <rect x="18" width="18" height="6" rx="1" />
            <rect x="158" width="18" height="6" rx="1" />
          </g>
          <g transform={at(15, 11, 9)}><Parcel w={i === 1 ? 118 : 58} h={i === 1 ? 49 : 56} /></g>
          {i !== 1 && <g transform={at(77, 11, 9)}><Parcel w={56} h={i ? 38 : 56} /></g>}
          <g transform={at(155, 11, 9)}><Parcel w={56} h={i === 1 ? 57 : 44} /></g>
          <g transform={at(215, 11, 9)}><Parcel w={56} h={i === 1 ? 57 : 44} branded={i === 2} /></g>
        </g>
      ))}
      {[0, 140, 280].map(x => (
        <g key={x} transform={at(x, 74)}>
          <Block w={8} d={8} h={228} />
          <path d="M-4 -220V-24" strokeWidth="2" strokeDasharray="3 6" className="stroke-navy/40" />
          <g transform={at(-2, -2)}><Block w={12} d={12} h={23} paint={kraft} /></g>
        </g>
      ))}
      <path transform={`${at(289, 6, 172)} ${side}`} d="m0 0 68 73-68 80m68-153L0 73l68 80" fill="none" className="stroke-accent-hover" strokeWidth="4" />
    </g>
  );
}

function Conveyor() {
  return (
    <g transform={at(224, 116)}>
      {[10, 144, 278].map(y => [4, 82].map(x => (
        <g key={x} transform={at(x, y)}><Block w={8} d={8} h={46} paint={graphite} /></g>
      )))}
      <g transform={at(0, 0, 46)}>
        <Block w={94} d={300} h={14} />
        <g transform={`${at(4, 4, 14)} ${floor}`}>
          <rect width="86" height="292" className="fill-navy" />
          {Array.from({ length: 29 }, (_, i) => (
            <g key={i} transform={`translate(0 ${i * 10 + 1})`}>
              <rect width="86" height="9" rx="3" className="fill-steel" />
              <rect y="2" width="86" height="3" className="fill-white" />
            </g>
          ))}
        </g>
        <path transform={`${at(94, 0, 7)} ${side}`} d="M10 0h280" strokeDasharray="2 10" strokeWidth="2" className="stroke-accent-soft" />
        <g transform={at(20, 18, 14)}><Parcel /></g>
        <g transform={at(3, 120, 14)}><Block w={7} d={20} h={80} paint={graphite} /></g>
        <g transform={at(15, 113, 14)}><Parcel w={64} d={64} h={56} branded /></g>
        <g transform={at(84, 120, 14)}><Block w={7} d={20} h={80} paint={graphite} /></g>
        <g transform={at(2, 119, 94)}><Block w={90} d={22} h={12} /></g>
        <g transform={at(18, 231, 14)}><Parcel w={58} h={50} /></g>
      </g>
    </g>
  );
}

/** Иллюстрация на странице входа. На телефоне всё место остаётся для формы. */
export const WarehouseArt = memo(function WarehouseArt() {
  const isDesktop = useMediaQuery('(min-width: 64rem)');
  if (!isDesktop) return null;
  return (
    <svg viewBox="-360 -300 720 720" aria-hidden="true" className="absolute size-full max-w-3xl">
      <defs>
        <pattern id="floor-grid" width="96" height="48" patternUnits="userSpaceOnUse">
          <path d="M0 24 48 0 96 24 48 48Z" fill="none" className="stroke-accent/15" />
        </pattern>
        <radialGradient id="fade"><stop offset=".55" stopColor="white" /><stop offset="1" stopColor="white" stopOpacity="0" /></radialGradient>
        <mask id="floor-mask"><ellipse cy="100" rx="360" ry="320" fill="url(#fade)" /></mask>
      </defs>
      <rect x="-360" y="-240" width="720" height="660" fill="url(#floor-grid)" mask="url(#floor-mask)" />
      <g transform={floor}>
        <path d="M-18 10h306v84H-18zM205 120h110v300H205zM-12 195h122v114H-12z" className="fill-accent/15" />
        <path d="M-12 123H164V380" fill="none" strokeDasharray="16 9" strokeWidth="5" className="stroke-accent/40" />
      </g>
      <Rack />
      <g transform={at(0, 200)}>
        {[0, 48, 96].map(x => <g transform={at(x, 0)} key={x}><Block w={14} d={108} h={10} paint={graphite} /></g>)}
        <g transform={at(0, 0, 10)}><Block w={110} d={108} h={6} /></g>
        {[4, 55].map(y => [4, 57].map(x => (
          <g key={x} transform={at(x, y, 16)}><Parcel w={49} d={48} h={44} /></g>
        )))}
        <g transform={at(27, 29, 60)}><Parcel branded /></g>
      </g>
      <Conveyor />
    </svg>
  );
});
