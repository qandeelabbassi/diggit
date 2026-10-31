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

export interface PickaxeMarkProps {
  size?: PickaxeSize;
  /** Motion variants are added in the motion task; every variant is drawn at rest until then. */
  variant?: 'static' | 'loop' | 'strike' | 'strike-spark';
  className?: string;
}

/** The Diggit pickaxe (UI-SPEC Brand Mark): a thin crescent blade on a straight handle, in `currentColor`. */
export function PickaxeMark({ size = 5.5, className }: PickaxeMarkProps) {
  const w = strokeFor(PX[size]);
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" overflow="visible" className={cn(SIZE_CLASS[size], 'shrink-0', className)}>
      <path d={BLADE} fill="currentColor" />
      <path d={HANDLE} fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" />
      <circle cx="15.9" cy="8.1" r={w * 0.75} fill="currentColor" />
    </svg>
  );
}
