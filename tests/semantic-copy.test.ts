import { describe, expect, it } from 'vitest';
import { FAILURE_REASON, type FailureKind } from '@/embed/failure';
import {
  LOADING_TEXT,
  SEMANTIC_PROGRESS_MIN,
  deriveView,
  infoLabel,
  milestone,
  percent,
  segmentText,
  tooltipLines,
  unavailableText,
  type SemanticSnapshot,
} from '@/lib/semantic-copy';

describe('segmentText', () => {
  it('formats progress with Intl numbers and the backend', () => {
    expect(segmentText({ state: 'building', n: 340, m: 1200, backend: 'webgpu' })).toBe(
      'Semantic index 340 / 1,200 · on-device (WebGPU)',
    );
    expect(segmentText({ state: 'building', n: 1, m: 12000, backend: 'wasm' })).toBe(
      'Semantic index 1 / 12,000 · on-device (WASM)',
    );
  });

  it('says the model is getting ready while it loads', () => {
    expect(segmentText({ state: 'loading' })).toBe(LOADING_TEXT);
    expect(LOADING_TEXT).toBe('Getting meaning search ready…');
  });
});

describe('unavailableText', () => {
  it('maps every failure kind to its closed-set reason', () => {
    expect(unavailableText('load')).toBe(
      "Meaning search unavailable: the on-device model didn't load. Keyword search still works.",
    );
    expect(unavailableText('oom')).toBe(
      'Meaning search unavailable: the device ran out of memory. Keyword search still works.',
    );
    expect(unavailableText('lost')).toBe(
      'Meaning search unavailable: the on-device model stopped unexpectedly. Keyword search still works.',
    );
    expect(unavailableText('other')).toBe('Meaning search unavailable: something went wrong. Keyword search still works.');
  });

  it('only ever contains the fixed reason, never anything else', () => {
    for (const kind of Object.keys(FAILURE_REASON) as FailureKind[]) {
      expect(unavailableText(kind)).toBe(`Meaning search unavailable: ${FAILURE_REASON[kind]}. Keyword search still works.`);
    }
    // A value outside the closed set (a raw error string smuggled in) falls back to the catch-all.
    expect(unavailableText('Error: secret item text at /home/x' as FailureKind)).toBe(unavailableText('other'));
  });
});

describe('tooltipLines', () => {
  it('lists three lines on WebGPU, data-driven', () => {
    expect(tooltipLines({ backend: 'webgpu', m: 1200, k: 0, label: 'LEAF' })).toEqual([
      'Meaning search is on, running on-device (WebGPU) with LEAF.',
      '1,200 items searchable by meaning.',
      'No item text leaves this device.',
    ]);
  });

  it('adds the slower-indexing line second on WASM, and the singular forms', () => {
    const lines = tooltipLines({ backend: 'wasm', m: 1, k: 1, label: 'LEAF' });
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe('Meaning search is on, running on-device (WASM) with LEAF.');
    expect(lines[1]).toBe("WebGPU isn't available here, so indexing is slower.");
    expect(lines[2]).toBe('1 item searchable by meaning. 1 has no text to match.');
    expect(lines[3]).toBe('No item text leaves this device.');
  });

  it('uses the plural verb for several items without text', () => {
    expect(tooltipLines({ backend: 'webgpu', m: 38, k: 2, label: 'LEAF' })[1]).toBe(
      '38 items searchable by meaning. 2 have no text to match.',
    );
  });
});

describe('infoLabel', () => {
  it('names the model, backend and count', () => {
    expect(infoLabel({ label: 'LEAF', backend: 'webgpu', m: 40 })).toBe('Meaning search: LEAF, on-device (WebGPU), 40 items indexed');
    expect(infoLabel({ label: 'LEAF', backend: 'wasm', m: 1 })).toBe('Meaning search: LEAF, on-device (WASM), 1 item indexed');
  });
});

describe('milestone', () => {
  it('announces the start, then 25/50/75 percent once each, then done', () => {
    expect(milestone(null, 0)).toBe('Semantic index building');
    expect(milestone(24, 26)).toBe('Semantic index 25% built');
    expect(milestone(26, 49)).toBeNull();
    expect(milestone(49, 51)).toBe('Semantic index 50% built');
    expect(milestone(74, 76)).toBe('Semantic index 75% built');
    expect(milestone(76, 100)).toBe('Meaning search is ready');
  });

  it('never repeats a milestone', () => {
    expect(milestone(25, 25)).toBeNull();
    expect(milestone(26, 30)).toBeNull();
    expect(milestone(100, 100)).toBeNull();
    expect(milestone(null, null)).toBeNull();
  });

  it('reports the highest milestone crossed by a big jump', () => {
    expect(milestone(10, 80)).toBe('Semantic index 75% built');
  });

  it('starts again after a finished build', () => {
    expect(milestone(100, 3)).toBe('Semantic index building');
  });

  it('says only that it is ready when the build finishes at once', () => {
    expect(milestone(null, 100)).toBe('Meaning search is ready');
  });
});

describe('percent', () => {
  it('rounds down so 100 means done', () => {
    expect(percent(0, 0)).toBe(0);
    expect(percent(339, 340)).toBe(99);
    expect(percent(340, 340)).toBe(100);
  });
});

describe('deriveView', () => {
  const base: SemanticSnapshot = { state: 'building', n: 340, m: 1200, k: 3, backend: 'webgpu', waiting: 860 };

  it('shows progress while building', () => {
    expect(deriveView(base, false)).toEqual({ kind: 'building', n: 340, m: 1200, backend: 'webgpu' });
  });

  it('renders nothing when there is nothing to embed or the model is off', () => {
    expect(deriveView({ ...base, state: 'ready', n: 0, m: 0, k: 5, waiting: 0 }, true)).toBeUndefined();
    expect(deriveView({ ...base, state: 'building', n: 0, m: 0, waiting: 0 }, false)).toBeUndefined();
    expect(deriveView({ ...base, state: 'off' }, false)).toBeUndefined();
  });

  it('collapses 1 / 1 to ready', () => {
    expect(deriveView({ ...base, n: 1, m: 1, k: 0, waiting: 0 }, false)).toEqual({
      kind: 'ready',
      m: 1,
      k: 0,
      backend: 'webgpu',
    });
  });

  it('keeps a small catch-up silent after the first build, and shows a big one', () => {
    expect(SEMANTIC_PROGRESS_MIN).toBe(50);
    const small = { ...base, n: 1197, m: 1200, waiting: 3 };
    expect(deriveView(small, true)?.kind).toBe('ready');
    expect(deriveView({ ...small, waiting: 50 }, true)?.kind).toBe('ready');
    expect(deriveView({ ...small, n: 1000, waiting: 51 }, true)?.kind).toBe('building');
    // Before the first full build, even a small gap shows progress.
    expect(deriveView(small, false)?.kind).toBe('building');
  });

  it('maps loading and unavailable', () => {
    expect(deriveView({ ...base, state: 'loading', n: 0, m: 0, backend: null }, false)).toEqual({ kind: 'loading' });
    expect(deriveView({ ...base, state: 'unavailable', reason: 'oom' }, false)).toEqual({ kind: 'unavailable', reason: 'oom' });
    expect(deriveView({ ...base, state: 'unavailable' }, false)).toEqual({ kind: 'unavailable', reason: 'other' });
  });
});
