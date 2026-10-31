import { SPLIT, isMatchedToken } from '@/search/tokenize';

const CAPTURING_SPLIT = new RegExp(`(${SPLIT.source})`, SPLIT.flags);

/** A match further in than this starts the snippet near the match instead of at the beginning. */
const LATE_MATCH = 64;
/** Characters of context kept before the match. */
const LEAD = 40;
/** Two clamped lines never show more than this; capping keeps the highlighted node count small. */
const MAX_LENGTH = 320;

/**
 * The text a result row shows under its title (UI-SPEC Snippet window): the start of the text
 * unless the first matched token starts beyond character 64, then a window that starts at the
 * word boundary about 40 characters before the match, with a leading `…`.
 */
export function snippet(text: string, terms: Set<string>): string {
  let start = 0;
  if (terms.size > 0) {
    let offset = 0;
    const parts = text.split(CAPTURING_SPLIT);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      // Even indexes are tokens, odd indexes the captured separators.
      if (i % 2 === 0 && part !== '' && isMatchedToken(part, terms)) {
        if (offset > LATE_MATCH) start = text.lastIndexOf(' ', offset - LEAD) + 1;
        break;
      }
      offset += part.length;
    }
  }
  const body = text.slice(start, start + MAX_LENGTH);
  return start > 0 ? `…${body}` : body;
}
