import type { ReactNode } from 'react';
import { SPLIT, isMatchedToken } from '@/search/tokenize';

// The capturing group keeps the separators, so separators and tokens alternate in the split result.
const CAPTURING_SPLIT = new RegExp(`(${SPLIT.source})`, SPLIT.flags);

/**
 * Wraps the tokens the engine matched in <mark>. Uses the one shared tokenizer (D-13): no second
 * matcher. Built from React elements only, never HTML strings (T-01-09), and a separator is never
 * inside a mark, so two adjacent matched words give two marks.
 */
export function highlight(text: string, terms: Set<string>): ReactNode[] {
  if (terms.size === 0) return [text];
  const parts = text.split(CAPTURING_SPLIT);
  const out: ReactNode[] = [];
  parts.forEach((part, index) => {
    if (part === '') return;
    const isToken = index % 2 === 0;
    if (isToken && isMatchedToken(part, terms)) {
      out.push(
        <mark key={index} className="rounded-sm bg-highlight px-px text-foreground">
          {part}
        </mark>,
      );
    } else {
      out.push(part);
    }
  });
  return out;
}
