import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

/**
 * public/palette-host.js is a classic script that `scripting.executeScript` runs in the page. It is run here in a fresh
 * `vm` context holding the smallest fake `document`, `location` and `chrome` that record what the script does, so the
 * toggle, the unsupported pages and the parent choice can be checked in plain Node. Real hostile pages are in
 * e2e/palette-hostile.spec.ts.
 */
const SOURCE = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'public', 'palette-host.js'), 'utf8');

class FakeElement {
  id: string;
  attributes: Record<string, string> = {};
  style = { cssText: '' };
  children: FakeElement[] = [];
  parent: FakeElement | undefined;
  isConnected = false;
  src = '';
  title = '';
  calls: string[] = [];
  focusThrows = false;
  focusArgs: unknown[] = [];

  constructor(
    public tag: string,
    id = '',
  ) {
    this.id = id;
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    child.isConnected = true;
    this.children.push(child);
    return child;
  }
  showPopover(): void {
    this.calls.push('showPopover');
  }
  remove(): void {
    this.calls.push('remove');
    this.isConnected = false;
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
  }
  focus(...args: unknown[]): void {
    this.calls.push('focus');
    this.focusArgs = args;
    if (this.focusThrows) throw new Error('gone');
  }
}

interface World {
  root: FakeElement;
  dialogs: FakeElement[];
  previous: FakeElement | null;
  listeners: Array<(message: unknown) => void>;
  created: FakeElement[];
  run(): unknown;
  /** Delivers a runtime message to every registered listener. */
  send(message: unknown): void;
}

function makeWorld(
  options: { contentType?: string; protocol?: string; dialogs?: FakeElement[]; previous?: FakeElement | null } = {},
): World {
  const root = new FakeElement('html');
  root.isConnected = true;
  const created: FakeElement[] = [];
  const listeners: Array<(message: unknown) => void> = [];
  const dialogs = options.dialogs ?? [];
  const world: World = {
    root,
    dialogs,
    previous: options.previous === undefined ? null : options.previous,
    listeners,
    created,
    run: () => undefined,
    send: (message) => listeners.forEach((listener) => listener(message)),
  };
  const document = {
    contentType: options.contentType ?? 'text/html',
    documentElement: root,
    activeElement: world.previous,
    createElementNS: (_ns: string, tag: string) => {
      const element = new FakeElement(tag);
      created.push(element);
      return element;
    },
    querySelectorAll: (selector: string) => (selector === 'dialog:modal' ? dialogs : []),
  };
  const context = vm.createContext({
    document,
    location: { protocol: options.protocol ?? 'https:' },
    chrome: {
      runtime: {
        getURL: (file: string) => `chrome-extension://abc/${file}`,
        onMessage: { addListener: (listener: (message: unknown) => void) => listeners.push(listener) },
      },
    },
  });
  world.run = () => vm.runInContext(SOURCE, context);
  return world;
}

describe('palette-host.js', () => {
  it('returns unsupported for a PDF and creates nothing', () => {
    const world = makeWorld({ contentType: 'application/pdf' });
    expect(world.run()).toBe('unsupported');
    expect(world.created).toHaveLength(0);
    expect(world.listeners).toHaveLength(0);
  });

  it.each(['file:', 'chrome-extension:', 'chrome:', 'about:'])('returns unsupported on the %s protocol', (protocol) => {
    const world = makeWorld({ protocol });
    expect(world.run()).toBe('unsupported');
    expect(world.created).toHaveLength(0);
  });

  it('opens on a normal page: one titled manual-popover iframe under <html>, shown once, never focused itself', () => {
    const world = makeWorld();
    expect(world.run()).toBe('opened');
    expect(world.created).toHaveLength(1);
    const frame = world.created[0]!;
    expect(frame.tag).toBe('iframe');
    expect(frame.title).toBe('Diggit search');
    expect(frame.src).toBe('chrome-extension://abc/palette.html');
    expect(frame.attributes.popover).toBe('manual');
    expect(frame.parent).toBe(world.root);
    expect(frame.calls.filter((call) => call === 'showPopover')).toHaveLength(1);
    expect(frame.calls).not.toContain('focus');
  });

  it('declares every frame style rule with !important, so a host stylesheet cannot override one', () => {
    const world = makeWorld();
    world.run();
    const declarations = world.created[0]!.style.cssText.split(';').filter((rule) => rule.trim() !== '');
    expect(declarations.length).toBeGreaterThanOrEqual(8);
    for (const rule of declarations) expect(rule).toMatch(/ !important$/);
    expect(world.created[0]!.style.cssText).toContain('all:initial !important');
    expect(world.created[0]!.style.cssText).toContain('position:fixed !important');
  });

  it('declares exactly one color-scheme, light dark, so the frame sees the real browser preference (G-6-7)', () => {
    const world = makeWorld();
    world.run();
    const declarations = world.created[0]!.style.cssText.split(';').filter((rule) => rule.trim() !== '');
    const schemes = declarations.filter((rule) => rule.trim().startsWith('color-scheme:'));
    // A single scheme on the owner element would hide a dark preference from the frame's prefers-color-scheme.
    expect(schemes).toEqual(['color-scheme:light dark !important']);
  });

  it('mounts inside the last of several open modal dialogs', () => {
    const first = new FakeElement('dialog', 'first');
    const second = new FakeElement('dialog', 'second');
    const world = makeWorld({ dialogs: [first, second] });
    expect(world.run()).toBe('opened');
    expect(world.created[0]!.parent).toBe(second);
    expect(first.children).toHaveLength(0);
    expect(world.root.children).toHaveLength(0);
  });

  it('still opens when showPopover throws, as a plain fixed iframe', () => {
    const world = makeWorld();
    // The element is created inside run(), so make every created element throw by patching the prototype for this run.
    const original = FakeElement.prototype.showPopover;
    FakeElement.prototype.showPopover = function () {
      this.calls.push('showPopover');
      throw new Error('InvalidStateError');
    };
    try {
      expect(world.run()).toBe('opened');
    } finally {
      FakeElement.prototype.showPopover = original;
    }
    expect(world.created[0]!.parent).toBe(world.root);
    expect(world.created[0]!.isConnected).toBe(true);
  });

  it('a second run closes: removes the iframe and gives the remembered element focus without scrolling', () => {
    const remembered = new FakeElement('input', 'host-input');
    const world = makeWorld({ previous: remembered });
    expect(world.run()).toBe('opened');
    expect(world.run()).toBe('closed');
    const frame = world.created[0]!;
    expect(frame.isConnected).toBe(false);
    expect(frame.calls).toContain('remove');
    expect(remembered.calls).toEqual(['focus']);
    expect(remembered.focusArgs).toEqual([{ preventScroll: true }]);
    // Closed means the next run opens a fresh frame.
    expect(world.run()).toBe('opened');
    expect(world.created).toHaveLength(2);
  });

  it('closes without throwing when the remembered element cannot take focus, or when nothing was focused', () => {
    const stuck = new FakeElement('input');
    stuck.focusThrows = true;
    const withStuck = makeWorld({ previous: stuck });
    withStuck.run();
    expect(() => withStuck.run()).not.toThrow();

    const withNothing = makeWorld({ previous: null });
    withNothing.run();
    expect(withNothing.run()).toBe('closed');
  });

  it('registers the message listener once across several opens, and only { diggitPalette: close } closes', () => {
    const world = makeWorld();
    world.run();
    world.run(); // closes
    world.run();
    world.run(); // closes
    world.run();
    expect(world.listeners).toHaveLength(1);

    const frame = world.created[world.created.length - 1]!;
    for (const ignored of [undefined, null, 'close', {}, { diggitPalette: 'open' }, { other: 'close' }]) {
      world.send(ignored);
      expect(frame.isConnected).toBe(true);
    }
    world.send({ diggitPalette: 'close' });
    expect(frame.isConnected).toBe(false);
  });
});
