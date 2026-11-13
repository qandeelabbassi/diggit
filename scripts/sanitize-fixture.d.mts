export const PLATFORMS: readonly ['youtube', 'x', 'linkedin'];

export interface PlatformSanitizer {
  sanitize(json: unknown): unknown;
  assertClean(output: unknown): void;
}

export function createSanitizer(platform: string, options?: { seed?: number }): PlatformSanitizer;
export function sanitize(platform: string, json: unknown, options?: { seed?: number }): unknown;
export function sanitizeFile(
  platform: string,
  input: string,
  output: string,
  options?: { seed?: number; rawRoot?: string; fixturesRoot?: string },
): string[];
