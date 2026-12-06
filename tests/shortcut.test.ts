import { describe, expect, it } from 'vitest';
import { parseShortcut, SHORTCUTS_URL } from '@/lib/shortcut';

describe('parseShortcut', () => {
  it('parses the Mac form in the order Chrome reports it', () => {
    const parsed = parseShortcut('⇧⌘K');
    expect(parsed?.keys).toEqual([
      { label: '⇧', icon: 'shift', spoken: 'Shift' },
      { label: '⌘', icon: 'command', spoken: 'Command' },
      { label: 'K', spoken: 'K' },
    ]);
    expect(parsed?.spoken).toBe('Shift Command K');
  });

  it('parses all four Mac modifiers with their icons, in order', () => {
    const parsed = parseShortcut('⌃⌥⇧⌘P');
    expect(parsed?.keys.map((key) => key.icon)).toEqual(['control', 'option', 'shift', 'command', undefined]);
    expect(parsed?.keys.map((key) => key.label)).toEqual(['⌃', '⌥', '⇧', '⌘', 'P']);
    expect(parsed?.spoken).toBe('Control Option Shift Command P');
  });

  it('parses the word form as text keys and speaks Ctrl as Control', () => {
    const parsed = parseShortcut('Ctrl+Shift+K');
    expect(parsed?.keys).toEqual([
      { label: 'Ctrl', spoken: 'Control' },
      { label: 'Shift', spoken: 'Shift' },
      { label: 'K', spoken: 'K' },
    ]);
    expect(parsed?.spoken).toBe('Control Shift K');
  });

  it('keeps Alt as Alt', () => {
    expect(parseShortcut('Alt+Shift+P')?.spoken).toBe('Alt Shift P');
  });

  it('speaks MacCtrl as Control', () => {
    const parsed = parseShortcut('MacCtrl+Shift+K');
    expect(parsed?.spoken).toBe('Control Shift K');
    expect(parsed?.keys[0]?.label).toBe('MacCtrl');
  });

  it('gives Command in the word form the command icon', () => {
    const parsed = parseShortcut('Command+Shift+K');
    expect(parsed?.keys[0]).toEqual({ label: 'Command', icon: 'command', spoken: 'Command' });
    expect(parsed?.keys[1]?.icon).toBeUndefined();
    expect(parsed?.spoken).toBe('Command Shift K');
  });

  it('keeps a named final key as written', () => {
    expect(parseShortcut('Ctrl+Shift+Comma')?.spoken).toBe('Control Shift Comma');
    expect(parseShortcut('⌘Space')?.spoken).toBe('Command Space');
  });

  it.each(['', '   ', '\n'])('treats %j as unassigned', (raw) => {
    expect(parseShortcut(raw)).toBeNull();
  });

  it('points at Chrome\'s own shortcut settings', () => {
    expect(SHORTCUTS_URL).toBe('chrome://extensions/shortcuts');
  });
});
