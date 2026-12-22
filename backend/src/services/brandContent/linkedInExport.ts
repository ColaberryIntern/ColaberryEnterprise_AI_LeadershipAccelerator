import { parse } from 'csv-parse/sync';
import { readWorkbook, ROWS_MAX, WorkbookError, type Sheet } from './xlsxRead';
import { addDays } from './zonedTime';

/**
 * LinkedIn's own analytics export, as rows the engine can store (BE7.3, BCE-30). Pure: a file in, rows out.
 *
 * THREE SHAPES, all read by their headings, never by position:
 *   1. The creator export's TOP POSTS sheet: two tables side by side (engagements, then impressions), each starting at a
 *      "Post URL" heading. A post in both becomes one row.
 *   2. One post's export: a label in the first column and its value in the second.
 *   3. A CSV with a "Post URL" column.
 *
 * WHAT A NUMBER COVERS. The creator export covers the dates it names (for example 12/8/2025 - 12/14/2025), so its numbers
 * are stored with that end date and length. A file that names no dates is read as totals on the day it was imported.
 *
 * NEVER FILLED IN. A heading that is missing, or a cell that is not a whole number, is null ("not given"), never 0.
 */
export interface Metrics {
  impressions: number | null; engagements: number | null; reactions: number | null;
  comments: number | null; shares: number | null; clicks: number | null;
}
export interface ExportRow { ref: string; url: string; published_on: string | null; metrics: Metrics }
export interface LinkedInExport { rows: ExportRow[]; unreadable: Array<{ url: string; reason: string }>; captured_on: string | null; period_days: number }

export const NO_METRICS: Metrics = { impressions: null, engagements: null, reactions: null, comments: null, shares: null, clicks: null };

/**
 * "urn:li:activity:123" from a LinkedIn address or a URN, or null. LinkedIn gives one post several ids (activity, ugcPost,
 * share) that are NOT the same number, so the kind stays part of the key and two kinds are never treated as equal.
 */
export function postRef(value: string | null | undefined): string | null {
  if (!value) return null;
  let v = value.trim();
  try { v = decodeURIComponent(v); } catch { /* a stray % in a pasted address: read it as it is */ }
  const m = /urn:li:(activity|ugcPost|share):(\d{6,25})/i.exec(v) ?? /[-_/](activity|ugcPost|share)[-:](\d{6,25})/i.exec(v);
  if (!m) return null;
  const kind = m[1].toLowerCase() === 'ugcpost' ? 'ugcPost' : m[1].toLowerCase();
  return `urn:li:${kind}:${m[2]}`;
}

const HEADINGS: Array<[keyof Metrics, RegExp]> = [
  ['impressions', /^(post )?impressions$/i],
  ['engagements', /^(total )?engagements?$/i],
  ['reactions', /^(reactions|likes)$/i],
  ['comments', /^comments$/i],
  ['shares', /^(reposts|shares)$/i],
  ['clicks', /^(clicks|link clicks|link engagements)$/i],
];
const URL_HEADING = /^(post|update) (url|link)$/i;
const DATE_HEADING = /^(post |update )?(publish(ed)?|created) date$/i;

export function wholeNumber(cell: string | undefined): number | null {
  const v = (cell ?? '').replace(/,/g, '').trim();
  return /^\d{1,12}(\.0+)?$/.test(v) ? Math.trunc(Number(v)) : null;
}

/** 12/8/2025, 2025-12-08 or a spreadsheet's day number, as YYYY-MM-DD. LinkedIn writes US dates. */
export function dateOf(cell: string | undefined): string | null {
  const v = (cell ?? '').trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  const iso = us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}/.exec(v)?.[0] ?? null;
  if (iso) return Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) ? null : iso;
  return /^\d{5}(\.\d+)?$/.test(v) ? addDays('1899-12-30', Math.trunc(Number(v))) : null;
}

const RANGE = /(\d{1,2}\/\d{1,2}\/\d{4})\s*(?:-|to|\u2013)\s*(\d{1,2}\/\d{1,2}\/\d{4})/i;
function periodOf(sheets: readonly Sheet[]): { captured_on: string | null; period_days: number } {
  for (const s of sheets) for (const row of s.slice(0, 10)) for (const cell of row) {
    const m = RANGE.exec(cell);
    const from = m && dateOf(m[1]);
    const to = m && dateOf(m[2]);
    if (from && to && from <= to) return { captured_on: to, period_days: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 };
  }
  return { captured_on: null, period_days: 0 };
}

type Raw = { url: string; published_on: string | null; metrics: Metrics };

/** One table: its heading row, and the columns from its "Post URL" up to the next table's. */
function tableRows(sheet: Sheet, headRow: number, from: number, to: number): Raw[] {
  const head = sheet[headRow];
  const cols = new Map<keyof Metrics, number>();
  let date = -1;
  for (let c = from + 1; c < to; c += 1) {
    const h = (head[c] ?? '').trim();
    const metric = HEADINGS.find(([, re]) => re.test(h))?.[0];
    if (metric && !cols.has(metric)) cols.set(metric, c);
    else if (DATE_HEADING.test(h)) date = c;
  }
  const out: Raw[] = [];
  for (const row of sheet.slice(headRow + 1)) {
    const url = (row[from] ?? '').trim();
    if (!url) continue;
    const metrics = { ...NO_METRICS };
    for (const [k, c] of cols) metrics[k] = wholeNumber(row[c]);
    out.push({ url, published_on: date < 0 ? null : dateOf(row[date]), metrics });
  }
  return out;
}

function sheetTables(sheet: Sheet): Raw[] {
  for (let r = 0; r < sheet.length; r += 1) {
    const at = sheet[r].map((c, i) => (URL_HEADING.test(c.trim()) ? i : -1)).filter((i) => i >= 0);
    if (at.length === 0) continue;
    const first = sheet[r][at[0] + 1] ?? '';
    if (at.length === 1 && /^https?:|^urn:li:/i.test(first)) { // one post: label, value
      const metrics = { ...NO_METRICS };
      let published: string | null = null;
      for (const row of sheet) {
        const label = (row[at[0]] ?? '').trim();
        const metric = HEADINGS.find(([, re]) => re.test(label))?.[0];
        if (metric && metrics[metric] === null) metrics[metric] = wholeNumber(row[at[0] + 1]);
        else if (DATE_HEADING.test(label) || /^post date$/i.test(label)) published = dateOf(row[at[0] + 1]);
      }
      return [{ url: first.trim(), published_on: published, metrics }];
    }
    return at.flatMap((from, i) => tableRows(sheet, r, from, at[i + 1] ?? Math.max(...sheet.map((x) => x.length))));
  }
  return [];
}

export const isEmpty = (m: Metrics): boolean => Object.values(m).every((v) => v === null);

export function readLinkedInExport(file: Buffer): LinkedInExport {
  const isZip = file.length > 3 && file[0] === 0x50 && file[1] === 0x4b;
  let sheets: Sheet[];
  if (isZip) sheets = readWorkbook(file);
  else {
    try {
      sheets = [parse(file.toString('utf8'), { relax_column_count: true, skip_empty_lines: true, bom: true, trim: true, to: ROWS_MAX }) as Sheet];
    } catch { throw new WorkbookError('That file could not be read. Use the .xlsx or .csv that LinkedIn exports.'); }
  }
  const raw = sheets.flatMap(sheetTables);
  if (raw.length === 0) throw new WorkbookError('No posts were found in that file. Use LinkedIn\'s analytics export, which has a "Post URL" column.');

  const rows = new Map<string, ExportRow>();
  const unreadable: LinkedInExport['unreadable'] = [];
  for (const r of raw) {
    const ref = postRef(r.url);
    if (!ref) { unreadable.push({ url: r.url.slice(0, 300), reason: 'This is not the address of a LinkedIn post.' }); continue; }
    const seen = rows.get(ref);
    if (!seen) { rows.set(ref, { ref, url: r.url.slice(0, 500), published_on: r.published_on, metrics: { ...r.metrics } }); continue; }
    for (const k of Object.keys(NO_METRICS) as Array<keyof Metrics>) seen.metrics[k] = seen.metrics[k] ?? r.metrics[k];
    seen.published_on = seen.published_on ?? r.published_on;
  }
  const kept = [...rows.values()].filter((r) => {
    if (!isEmpty(r.metrics)) return true;
    unreadable.push({ url: r.url, reason: 'The file gives no numbers for this post.' });
    return false;
  });
  return { rows: kept, unreadable, ...periodOf(sheets) };
}
