// Failure classification for the on-device model (UI-SPEC closed reason set). Raw error messages are
// inspected here and never returned: an error string can contain item text or paths, and the UI must
// only ever show one of the four fixed reasons below.

export type FailureKind = 'load' | 'oom' | 'lost' | 'other';

/** Closed set of user-facing reasons (03-UI-SPEC). */
export const FAILURE_REASON: Record<FailureKind, string> = {
  load: "the on-device model didn't load",
  oom: 'the device ran out of memory',
  lost: 'the on-device model stopped unexpectedly',
  other: 'something went wrong',
};

/** Thrown by the Embedder when the model could not be loaded on any backend. Carries no raw text. */
export class EmbedderLoadError extends Error {
  readonly kind = 'load' as const;
  constructor() {
    super('embedder load failed');
    this.name = 'EmbedderLoadError';
  }
}

/** Thrown by the Embedder when the GPU backend was lost and the WASM fallback also failed. */
export class EmbedderLostError extends Error {
  readonly kind = 'lost' as const;
  constructor() {
    super('embedder lost');
    this.name = 'EmbedderLostError';
  }
}

const OOM = /out of memory|aborted\(oom\)|\boom\b|allocation failed|failed to allocate|memory access out of bounds/i;
const LOST = /device (was )?lost|context lost|gpu.*(lost|destroyed)|webgpu.*(lost|destroyed)/i;

export function classifyFailure(error: unknown): FailureKind {
  if (error instanceof EmbedderLoadError) return 'load';
  if (error instanceof EmbedderLostError) return 'lost';
  const text = error instanceof Error ? `${error.name} ${error.message}` : typeof error === 'string' ? error : '';
  if (error instanceof RangeError || OOM.test(text)) return 'oom';
  if (LOST.test(text)) return 'lost';
  return 'other';
}

export function failureReason(error: unknown): string {
  return FAILURE_REASON[classifyFailure(error)];
}
