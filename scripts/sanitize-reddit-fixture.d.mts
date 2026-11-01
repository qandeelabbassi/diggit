export interface Sanitizer {
  sanitize(json: unknown): unknown;
  fullname<T>(value: T): T | string;
  scrubText(text: string): string;
}

export function createSanitizer(options?: { seed?: number }): Sanitizer;
export function sanitize(json: unknown, options?: { seed?: number }): unknown;
export function sanitizeDirectory(rawDir: string, outDir: string, options?: { seed?: number }): string[];
