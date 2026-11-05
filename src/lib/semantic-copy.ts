// Every string of the semantic-index status (03-UI-SPEC "Copywriting Contract"), as pure functions so the copy is
// unit-testable and the components stay presentational. Numbers use Intl.NumberFormat and Intl.PluralRules.
import { MODELS, SHIPPED_MODEL } from '@/embed/config';
import { FAILURE_REASON, type FailureKind } from '@/embed/failure';

/** After the first full build, catch-up shows progress only when more than this many items are waiting. */
export const SEMANTIC_PROGRESS_MIN = 50;

/** Short human name of the shipped model (never the org-prefixed Hugging Face id). */
export const MODEL_LABEL = MODELS[SHIPPED_MODEL].label;

export type SemanticBackend = 'webgpu' | 'wasm';

const numbers = new Intl.NumberFormat('en');
const plurals = new Intl.PluralRules('en');

const fmt = (value: number): string => numbers.format(value);

export function backendLabel(backend: SemanticBackend): string {
  return backend === 'webgpu' ? 'WebGPU' : 'WASM';
}

export const LOADING_TEXT = 'Getting meaning search ready…';

/** What the status line shows for meaning search. `undefined` (no view) means: nothing semantic renders. */
export type SemanticView =
  | { kind: 'loading' }
  | { kind: 'unavailable'; reason: FailureKind }
  | { kind: 'building'; n: number; m: number; backend: SemanticBackend | null }
  | { kind: 'ready'; m: number; k: number; backend: SemanticBackend | null };

/** The two halves of the progress segment: the second one hides at the narrow breakpoint. */
export function progressParts(n: number, m: number, backend: SemanticBackend | null): { head: string; tail: string } {
  return {
    head: `Semantic index ${fmt(n)} / ${fmt(m)}`,
    tail: backend === null ? '' : ` · on-device (${backendLabel(backend)})`,
  };
}

/** The whole semantic segment as one string (the loading and building states). */
export function segmentText(view: { state: 'loading' } | { state: 'building'; n: number; m: number; backend: SemanticBackend | null }): string {
  if (view.state === 'loading') return LOADING_TEXT;
  const { head, tail } = progressParts(view.n, view.m, view.backend);
  return `${head}${tail}`;
}

/**
 * The sentence for a failed model. `{reason}` comes from the closed set only: item text and raw error messages
 * are never shown, so a value outside the set falls back to the catch-all (T-03-19).
 */
export function unavailableText(kind: FailureKind): string {
  const reason = Object.hasOwn(FAILURE_REASON, kind) ? FAILURE_REASON[kind] : FAILURE_REASON.other;
  return `Meaning search unavailable: ${reason}. Keyword search still works.`;
}

/** Accessible name of the info trigger. */
export function infoLabel(args: { label: string; backend: SemanticBackend | null; m: number }): string {
  const where = args.backend === null ? '' : `, on-device (${backendLabel(args.backend)})`;
  return `Meaning search: ${args.label}${where}, ${fmt(args.m)} ${plurals.select(args.m) === 'one' ? 'item' : 'items'} indexed`;
}

/** The info tooltip, one string per line. Data-driven so Phase 6 edits data, not markup. */
export function tooltipLines(args: { backend: SemanticBackend | null; m: number; k: number; label: string }): string[] {
  const where = args.backend === null ? '' : ` running on-device (${backendLabel(args.backend)})`;
  const lines = [`Meaning search is on,${where || ' running on-device'} with ${args.label}.`];
  // Placed after line 1: WebGPU is the fast path, so its absence is worth one plain sentence.
  if (args.backend === 'wasm') lines.push("WebGPU isn't available here, so indexing is slower.");
  const items = plurals.select(args.m) === 'one' ? 'item' : 'items';
  let count = `${fmt(args.m)} ${items} searchable by meaning.`;
  if (args.k > 0) count += ` ${fmt(args.k)} ${plurals.select(args.k) === 'one' ? 'has' : 'have'} no text to match.`;
  lines.push(count, 'No item text leaves this device.');
  return lines;
}

/** Progress as a whole percent, rounded down so 100 only ever means done. */
export function percent(n: number, m: number): number {
  return m <= 0 ? 0 : Math.floor((100 * Math.min(n, m)) / m);
}

const MILESTONES = [25, 50, 75] as const;

/**
 * The screen-reader announcement for a change in build progress, or null when there is nothing new to say.
 * Percentages are whole numbers, `null` means "no visible build", and 100 means done. Start, 25/50/75 % and done
 * are each spoken once; a big jump reports the highest milestone it crossed.
 */
export function milestone(prev: number | null, next: number | null): string | null {
  if (next === null) return null;
  if (next >= 100) return prev === null || prev < 100 ? 'Meaning search is ready' : null;
  if (prev === null || prev >= 100) return 'Semantic index building';
  const crossed = MILESTONES.filter((step) => prev < step && next >= step).at(-1);
  return crossed === undefined ? null : `Semantic index ${crossed}% built`;
}

/** What the page learns from the offscreen document (`embed.status`). */
export interface SemanticSnapshot {
  state: 'off' | 'loading' | 'building' | 'ready' | 'unavailable';
  n: number;
  m: number;
  k: number;
  backend: SemanticBackend | null;
  reason?: FailureKind;
  /** Eligible items that still wait for a vector. */
  waiting: number;
}

/**
 * Turns a snapshot into the view the status line renders. `builtOnce` is true after a full build was seen: from
 * then on, catch-up shows progress only above {@link SEMANTIC_PROGRESS_MIN} waiting items (D-14).
 */
export function deriveView(snapshot: SemanticSnapshot, builtOnce: boolean): SemanticView | undefined {
  switch (snapshot.state) {
    case 'off':
      return undefined;
    case 'unavailable':
      return { kind: 'unavailable', reason: snapshot.reason ?? 'other' };
    case 'loading':
      return { kind: 'loading' };
    case 'ready':
      return snapshot.m === 0 ? undefined : { kind: 'ready', m: snapshot.m, k: snapshot.k, backend: snapshot.backend };
    case 'building':
      if (snapshot.m === 0) return undefined;
      if (snapshot.n >= snapshot.m) return { kind: 'ready', m: snapshot.m, k: snapshot.k, backend: snapshot.backend };
      if (builtOnce && snapshot.waiting <= SEMANTIC_PROGRESS_MIN) {
        return { kind: 'ready', m: snapshot.n, k: snapshot.k, backend: snapshot.backend };
      }
      return { kind: 'building', n: snapshot.n, m: snapshot.m, backend: snapshot.backend };
  }
}
