/**
 * The TFC export, as Taiwo uploads it (AO6.4, M0 Q5 A). PURE: text in, validated accounts or row-numbered errors out.
 * Row numbers are the file's own line numbers as a spreadsheet shows them: the header is row 1, the first account row 2.
 *
 * Columns (header names are case-insensitive; spaces and dashes count as underscores):
 *   required  student, contract_status, initiated_by, reason, academic_status, payment_history, withdrawal_request,
 *             previously_extended
 *   optional  account_id, email, charge_off, tfc_confirmed_on
 * charge_off is only ever CONFIRMED when tfc_confirmed_on (the date TFC confirmed it in writing) is set; a charge_off
 * value without that date is kept but shown as not confirmed. A confirmation date with no charge_off is rejected.
 *
 * Failure modes handled: a missing or duplicated column, an unknown value, an unreal date, an unterminated quote, a file
 * over the size or row limit, an empty file. Not handled: a file in another encoding than UTF-8 (it is read as text).
 */
import { createHash } from 'crypto';

export const REQUIRED_COLUMNS = ['student', 'contract_status', 'initiated_by', 'reason', 'academic_status', 'payment_history', 'withdrawal_request', 'previously_extended'] as const;
export const OPTIONAL_COLUMNS = ['account_id', 'email', 'charge_off', 'tfc_confirmed_on'] as const;
export const CONTRACT_STATUSES = ['active', 'cancelled', 'withdrawn', 'completed'] as const;
export const PARTIES = ['tfc', 'colaberry', 'student', 'not_applicable'] as const;
export const ACADEMIC_STATUSES = ['active_in_ipbc', 'active', 'suspended', 'withdrawn', 'completed'] as const;
export const MAX_CHARS = 1_000_000;
export const MAX_ROWS = 2_000;
const MAX_ERRORS = 50;

export type ContractStatus = typeof CONTRACT_STATUSES[number];
export type Party = typeof PARTIES[number];
export type AcademicStatus = typeof ACADEMIC_STATUSES[number];
export interface TfcAccount {
  row: number; account_id: string | null; student: string; email: string | null; contract_status: ContractStatus; initiated_by: Party;
  reason: string; academic_status: AcademicStatus; payment_history: string; withdrawal_request: boolean; previously_extended: boolean;
  charge_off: string | null; tfc_confirmed_on: string | null;
}
/** row null = the file as a whole (too large, too many rows), not one line of it. */
export interface CsvError { row: number | null; column: string | null; message: string }
export type ParseResult = { ok: true; accounts: TfcAccount[]; content_hash: string } | { ok: false; errors: CsvError[]; total_errors: number };

/** The file as compared for "the same file": line endings unified, trailing blank lines and a BOM dropped. */
export const normalize = (text: string) => text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
export const contentHash = (text: string) => createHash('sha256').update(normalize(text)).digest('hex');

/** RFC 4180 records: quoted fields may hold commas, newlines and doubled quotes. Each record keeps its starting line. */
export function splitRecords(text: string): { records: Array<{ line: number; fields: string[] }> } | { error: CsvError } {
  const records: Array<{ line: number; fields: string[] }> = [];
  let field = ''; let fields: string[] = []; let quoted = false; let line = 1; let start = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else { if (c === '\n') line++; field += c; }
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === ',') { fields.push(field); field = ''; }
    else if (c === '\n') { fields.push(field); records.push({ line: start, fields }); fields = []; field = ''; line++; start = line; }
    else field += c;
  }
  if (quoted) return { error: { row: start, column: null, message: 'A quote opened on this row is never closed.' } };
  fields.push(field); records.push({ line: start, fields });
  return { records: records.filter((r) => r.fields.some((f) => f.trim() !== '')) };
}

const key = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, '_');
const token = (v: string) => v.trim().toLowerCase().replace(/[\s-]+/g, '_');
const realDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const YES = new Set(['yes', 'y', 'true']); const NO = new Set(['no', 'n', 'false']);

export function parseTfcCsv(text: string): ParseResult {
  const errors: CsvError[] = [];
  const fail = (): ParseResult => ({ ok: false, errors: errors.slice(0, MAX_ERRORS), total_errors: errors.length });
  if (text.length > MAX_CHARS) { errors.push({ row: null, column: null, message: `The file is over ${MAX_CHARS.toLocaleString('en-US')} characters.` }); return fail(); }
  const split = splitRecords(normalize(text));
  if ('error' in split) { errors.push(split.error); return fail(); }
  const [header, ...body] = split.records;
  if (!header) { errors.push({ row: 1, column: null, message: 'The file is empty.' }); return fail(); }
  const cols = header.fields.map(key);
  const known = new Set<string>([...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS]);
  for (const c of REQUIRED_COLUMNS) if (!cols.includes(c)) errors.push({ row: 1, column: c, message: `Missing the ${c} column.` });
  cols.forEach((c, i) => { if (cols.indexOf(c) !== i) errors.push({ row: 1, column: c, message: `The ${c} column appears twice.` }); });
  cols.forEach((c) => { if (c && !known.has(c)) errors.push({ row: 1, column: c, message: `Unknown column ${c}.` }); });
  if (errors.length) return fail();
  if (!body.length) { errors.push({ row: 2, column: null, message: 'The file has a header but no accounts.' }); return fail(); }
  if (body.length > MAX_ROWS) { errors.push({ row: null, column: null, message: `The file has ${body.length} accounts; the limit is ${MAX_ROWS}.` }); return fail(); }

  const accounts: TfcAccount[] = [];
  for (const rec of body) {
    const row = rec.line;
    if (rec.fields.length !== cols.length) { errors.push({ row, column: null, message: `Expected ${cols.length} values, found ${rec.fields.length}.` }); continue; }
    const v = (c: string) => (rec.fields[cols.indexOf(c)] ?? '').trim();
    const bad = (column: string, message: string) => errors.push({ row, column, message });
    const oneOf = <T extends string>(c: string, allowed: readonly T[]): T | null => {
      const t = token(v(c)) === 'n/a' ? 'not_applicable' : token(v(c));
      if ((allowed as readonly string[]).includes(t)) return t as T;
      bad(c, `"${v(c)}" is not one of: ${allowed.join(', ')}.`); return null;
    };
    const flag = (c: string): boolean | null => { const t = token(v(c)); if (YES.has(t)) return true; if (NO.has(t)) return false; bad(c, `"${v(c)}" is not yes or no.`); return null; };
    const str = (c: string, max: number, required: boolean): string | null => {
      const t = v(c); if (!t) { if (required) bad(c, `${c} is empty.`); return null; }
      if (t.length > max) { bad(c, `${c} is over ${max} characters.`); return null; } return t;
    };
    const before = errors.length;
    const student = str('student', 200, true); const reason = str('reason', 200, true); const payment_history = str('payment_history', 200, true);
    const contract_status = oneOf('contract_status', CONTRACT_STATUSES); const initiated_by = oneOf('initiated_by', PARTIES); const academic_status = oneOf('academic_status', ACADEMIC_STATUSES);
    const withdrawal_request = flag('withdrawal_request'); const previously_extended = flag('previously_extended');
    const account_id = cols.includes('account_id') ? str('account_id', 64, false) : null;
    const email = cols.includes('email') ? str('email', 200, false) : null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad('email', `"${email}" is not an email address.`);
    const charge_off = cols.includes('charge_off') ? str('charge_off', 200, false) : null;
    const confirmed = cols.includes('tfc_confirmed_on') ? v('tfc_confirmed_on') : '';
    if (confirmed && !realDate(confirmed)) bad('tfc_confirmed_on', `"${confirmed}" is not a real date (YYYY-MM-DD).`);
    if (confirmed && !charge_off) bad('charge_off', 'A TFC confirmation date needs the charge-off TFC confirmed.');
    if (errors.length > before) continue;
    accounts.push({ row, account_id, student: student!, email, contract_status: contract_status!, initiated_by: initiated_by!, reason: reason!,
      academic_status: academic_status!, payment_history: payment_history!, withdrawal_request: withdrawal_request!, previously_extended: previously_extended!,
      charge_off, tfc_confirmed_on: confirmed || null });
  }
  return errors.length ? fail() : { ok: true, accounts, content_hash: contentHash(text) };
}
