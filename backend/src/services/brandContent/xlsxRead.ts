// eslint-disable-next-line @typescript-eslint/no-require-imports -- adm-zip ships no types; only the parts used here are declared
const AdmZip = require('adm-zip') as new (file: Buffer) => ZipFile;
interface ZipEntry { entryName: string; header: { size: number }; getData(): Buffer }
interface ZipFile { getEntry(name: string): ZipEntry | null; getEntries(): ZipEntry[] }

/**
 * Reads a small .xlsx into rows of text (BE7.3). Only what LinkedIn's analytics export needs: cell values, shared strings
 * and inline strings. No formulas, no styles. Uses adm-zip, which the backend already ships; no new dependency.
 *
 * UNTRUSTED INPUT. The file is uploaded, so every part is bounded before it is unpacked (a zip can claim to be tiny and
 * unpack to gigabytes), the sheet count and cell count are capped, and only the two known folders are read. A file that is
 * not a workbook, or goes over a cap, throws WorkbookError with words Ali can act on.
 */
export class WorkbookError extends Error {
  constructor(message: string) { super(message); this.name = 'WorkbookError'; }
}

export const PART_MAX_BYTES = 8 * 1024 * 1024;
export const SHEETS_MAX = 20;
export const ROWS_MAX = 5000;
export const COLS_MAX = 60;

export type Sheet = string[][];

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string): string => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
  if (!e.startsWith('#')) return ENTITIES[e.toLowerCase()] ?? all;
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});

/** All the text runs inside one element, joined. */
const textOf = (xml: string): string => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?t>/g)].map((m) => unescapeXml(m[1])).join('');

const columnOf = (ref: string): number => {
  let n = 0;
  for (const c of ref.replace(/\d+$/, '')) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
};

function sheetRows(xml: string, shared: readonly string[]): Sheet {
  const rows: Sheet = [];
  for (const r of xml.matchAll(/<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    if (rows.length >= ROWS_MAX) throw new WorkbookError(`That spreadsheet has more than ${ROWS_MAX} rows.`);
    const row: string[] = [];
    for (const c of (r[1] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = /\br="([A-Z]{1,3}\d+)"/.exec(c[1]);
      const at = ref ? columnOf(ref[1]) : row.length;
      if (at >= COLS_MAX) continue;
      const type = /\bt="(\w+)"/.exec(c[1])?.[1];
      const inner = c[2] ?? '';
      const value = /<(?:\w+:)?v(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?v>/.exec(inner)?.[1] ?? '';
      const text = type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? textOf(inner) : unescapeXml(value);
      while (row.length < at) row.push('');
      row[at] = text.trim();
    }
    rows.push(row);
  }
  return rows;
}

export function readWorkbook(file: Buffer): Sheet[] {
  let zip: ZipFile;
  try { zip = new AdmZip(file); } catch { throw new WorkbookError('That file is not a spreadsheet LinkedIn exports (.xlsx).'); }
  const part = (name: string): string | null => {
    const e = zip.getEntry(name);
    if (!e) return null;
    // The size in the header is the file's own claim; the unpacked length is checked as well.
    if (e.header.size > PART_MAX_BYTES) throw new WorkbookError('That spreadsheet is too large to be a LinkedIn export.');
    let data: Buffer;
    try { data = e.getData(); } catch { throw new WorkbookError('That spreadsheet could not be opened. Export it from LinkedIn again.'); }
    if (data.length > PART_MAX_BYTES) throw new WorkbookError('That spreadsheet is too large to be a LinkedIn export.');
    return data.toString('utf8');
  };
  const names = zip.getEntries().map((e) => e.entryName).filter((n) => /^xl\/worksheets\/[\w-]+\.xml$/.test(n)).sort();
  if (names.length === 0) throw new WorkbookError('That file is not a spreadsheet LinkedIn exports (.xlsx).');
  if (names.length > SHEETS_MAX) throw new WorkbookError(`That spreadsheet has more than ${SHEETS_MAX} sheets.`);
  const sharedXml = part('xl/sharedStrings.xml') ?? '';
  const shared = [...sharedXml.matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => textOf(m[1] ?? ''));
  return names.map((n) => sheetRows(part(n) ?? '', shared));
}
