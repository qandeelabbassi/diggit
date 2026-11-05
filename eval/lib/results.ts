// eval/RESULTS.md writer (D-04, T-03-15). The file is committed, so only numbers and a few enumerated labels
// may cross into it: never a query, an item id or item text. The row type is a closed whitelist, and the
// serialiser refuses any key outside it at runtime as well.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { MODELS, type ModelKey } from '@/embed/config';
import { formatMrr, formatPct } from '@/eval/metrics';

export interface ResultsRow {
  /** YYYY-MM-DD */
  date: string;
  modelKey: ModelKey;
  dtype: 'q8' | 'fp16';
  positives: number;
  negatives: number;
  /** Shares 0..1 */
  top3: number;
  top10: number;
  mrr: number;
  fpRate: number;
  queryMsP50: number;
  packageMb: number;
  wKeyword: number;
  wMeaning: number;
  floor: number;
  keywordMode: 'and' | 'or-fallback';
  rerank: 'on' | 'off';
}

export const RESULTS_PATH = path.resolve(process.cwd(), 'eval', 'RESULTS.md');

type Column = { key: keyof ResultsRow; header: string; format: (row: ResultsRow) => string };

const num = (value: number, digits = 0): string => {
  if (!Number.isFinite(value)) throw new Error('Results rows hold finite numbers only');
  return value.toFixed(digits);
};

const COLUMNS: Column[] = [
  { key: 'date', header: 'Date', format: (r) => r.date },
  { key: 'modelKey', header: 'Model', format: (r) => r.modelKey },
  { key: 'dtype', header: 'dtype', format: (r) => r.dtype },
  { key: 'positives', header: 'Positives', format: (r) => num(r.positives) },
  { key: 'negatives', header: 'Negatives', format: (r) => num(r.negatives) },
  { key: 'top3', header: 'top-3', format: (r) => formatPct(r.top3) },
  { key: 'top10', header: 'top-10', format: (r) => formatPct(r.top10) },
  { key: 'mrr', header: 'MRR', format: (r) => formatMrr(r.mrr) },
  { key: 'fpRate', header: 'False-positive rate', format: (r) => formatPct(r.fpRate) },
  { key: 'queryMsP50', header: 'Query ms (p50)', format: (r) => num(r.queryMsP50) },
  { key: 'packageMb', header: 'Package MB', format: (r) => num(r.packageMb, 1) },
  { key: 'wKeyword', header: 'w keyword', format: (r) => num(r.wKeyword, 2) },
  { key: 'wMeaning', header: 'w meaning', format: (r) => num(r.wMeaning, 2) },
  { key: 'floor', header: 'Floor', format: (r) => num(r.floor, 2) },
  { key: 'keywordMode', header: 'Keyword mode', format: (r) => r.keywordMode },
  { key: 'rerank', header: 'Re-rank', format: (r) => r.rerank },
];

export const RESULTS_TABLE_HEADER = `| ${COLUMNS.map((c) => c.header).join(' | ')} |\n| ${COLUMNS.map(() => '---').join(' | ')} |`;

const ALLOWED_KEYS = new Set<string>(COLUMNS.map((c) => c.key));

/** One markdown table row. Throws on a key outside the whitelist or a label outside its enumeration. */
export function formatResultsRow(row: ResultsRow): string {
  for (const key of Object.keys(row)) {
    if (!ALLOWED_KEYS.has(key)) throw new Error(`Results rows may only hold whitelisted numeric fields; refused key "${key}"`);
  }
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`Results row field "${key}" must be a finite number`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) throw new Error('Results row date must be YYYY-MM-DD');
  if (!(row.modelKey in MODELS)) throw new Error('Results row model must be a known model key');
  if (row.dtype !== 'q8' && row.dtype !== 'fp16') throw new Error('Results row dtype must be q8 or fp16');
  if (row.keywordMode !== 'and' && row.keywordMode !== 'or-fallback') throw new Error('Results row keywordMode is invalid');
  if (row.rerank !== 'on' && row.rerank !== 'off') throw new Error('Results row rerank must be on or off');
  return `| ${COLUMNS.map((c) => c.format(row)).join(' | ')} |`;
}

/** Appends one row to eval/RESULTS.md (or `file`). Writes the header first if the file is absent. */
export function writeResultsRow(row: ResultsRow, file = RESULTS_PATH): string {
  const line = formatResultsRow(row);
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `${RESULTS_TABLE_HEADER}\n`;
  const separator = existing.endsWith('\n') ? '' : '\n';
  fs.writeFileSync(file, `${existing}${separator}${line}\n`);
  return line;
}
