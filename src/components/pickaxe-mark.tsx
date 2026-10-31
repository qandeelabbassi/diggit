import { cn } from '@/lib/utils';

export type PickaxeSize = 4 | 5.5 | 8 | 12 | 32;

/** Token size classes only: the lint bans arbitrary values. */
const SIZE_CLASS: Record<PickaxeSize, string> = {
  4: 'size-4',
  5.5: 'size-5.5',
  8: 'size-8',
  12: 'size-12',
  32: 'size-32',
};

/** Pixel size of each token, for the stroke-width rule (2.4 at 20px and below, 2 up to 32px, 1.6 above). */
const PX: Record<PickaxeSize, number> = { 4: 16, 5.5: 22, 8: 32, 12: 48, 32: 128 };

const BLADE = 'M8.6 2.6Q19.4 4.6 21.4 15.4Q17.3 6.7 8.6 2.6Z';
const HANDLE = 'M4.2 19.8 15.6 8.4';

export function strokeFor(px: number): number {
  if (px <= 20) return 2.4;
  if (px <= 32) return 2;
  return 1.6;
}

export type PickaxeVariant = 'static' | 'loop' | 'strike' | 'strike-spark';

export interface PickaxeMarkProps {
  size?: PickaxeSize;
  /**
   * `loop`: continuous swing with a ground line and a chip burst (loading).
   * `strike`: one strike, no chips (first run). `strike-spark`: one strike with the chip burst (no match).
   */
  variant?: PickaxeVariant;
  className?: string;
}

const CHIPS = ['chip-1', 'chip-2', 'chip-3'] as const;

/** The Diggit pickaxe (UI-SPEC Brand Mark): a thin crescent blade on a straight handle, in `currentColor`. */
export function PickaxeMark({ size = 5.5, variant = 'static', className }: PickaxeMarkProps) {
  const px = PX[size];
  const w = strokeFor(px);
  const loop = variant === 'loop';
  const spark = variant === 'strike-spark';
  const swing = loop ? 'animate-pickaxe-swing' : variant === 'static' ? '' : 'animate-pickaxe-strike';
  const chipMotion = loop ? 'animate-chip' : 'animate-chip-once';
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" overflow="visible" className={cn(SIZE_CLASS[size], 'shrink-0', className)}>
      {loop && <line x1="14.2" y1="17" x2="23.7" y2="17" stroke="currentColor" strokeWidth="1" className="opacity-35 motion-reduce:hidden" />}
      <g className={cn('pickaxe-pivot', swing)}>
        <path d={BLADE} fill="currentColor" />
        <path d={HANDLE} fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" />
        <circle cx="15.9" cy="8.1" r={w * 0.75} fill="currentColor" />
      </g>
      {(loop || spark) &&
        CHIPS.map((chip) => (
          <circle
            key={chip}
            cx="21.2"
            cy="15.6"
            r={px <= 40 ? 1.1 : 0.9}
            fill="currentColor"
            className={cn('pickaxe-chip', chip, chipMotion, 'motion-reduce:hidden')}
          />
        ))}
    </svg>
  );
}
