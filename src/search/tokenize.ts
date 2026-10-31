/** MiniSearch's default separator class: whitespace, line breaks and punctuation. */
export const SPLIT = /[\n\r\p{Z}\p{P}]+/u;

/** Case- and accent-insensitive form of a token. */
export function fold(t: string): string {
  return t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
