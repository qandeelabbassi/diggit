// RED baseline: exports exist so the tests load, behaviour arrives in the GREEN commit.
export function countLabel(_n: number, _mode: 'browse' | 'search', _query?: string): string {
  return '';
}

export function echoQuery(q: string): string {
  return q;
}
