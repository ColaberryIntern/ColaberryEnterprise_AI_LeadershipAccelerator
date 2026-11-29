/**
 * The universal search box's input (AO4.1), pure. One query, one key kind. The text is data from start to finish:
 * validated here (1 to 200 characters after trimming), passed to adapters as a bound parameter, and for name search
 * turned into a LIKE pattern with every wildcard escaped, so `%`, `_` or a quote in the box can never widen a match or
 * reach SQL as code.
 *
 *   by=auto picks the key from the text's shape:
 *     contains @                                   -> email
 *     a UUID                                       -> student_id (the platform enrollment id)
 *     TFC followed by a number ("TFC-10422")       -> tfc_contract
 *     only digits, spaces and + ( ) - . with 10+ digits -> phone
 *     anything else                                -> name
 *   A GHL contact id has no shape of its own, so it is searched with by=ghl_contact: the header search box's
 *   "Search by" selector sends it (frontend OpsSearchBox.tsx, carried to Students as ?by=).
 */
import { z } from 'zod';

export const SEARCH_KEYS = ['auto', 'name', 'email', 'phone', 'student_id', 'ghl_contact', 'tfc_contract'] as const;
export type SearchKey = Exclude<(typeof SEARCH_KEYS)[number], 'auto'>;

export const SearchParams = z.object({
  q: z.string().trim().min(1, 'Type something to search for.').max(200, 'Search is limited to 200 characters.'),
  by: z.enum(SEARCH_KEYS).default('auto'),
}).strict();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TFC = /^tfc[\s-]*(\d{3,12})$/i;

export function classify(q: string, by: (typeof SEARCH_KEYS)[number]): SearchKey {
  if (by !== 'auto') return by;
  const t = q.trim();
  if (t.includes('@')) return 'email';
  if (UUID.test(t)) return 'student_id';
  if (TFC.test(t)) return 'tfc_contract';
  if (/^[\d\s+().-]+$/.test(t) && t.replace(/\D/g, '').length >= 10) return 'phone';
  return 'name';
}

/** The contract number a TFC query names ("TFC-10422" -> "10422"); the text itself when it is already bare. */
export function tfcNumber(q: string): string {
  const m = TFC.exec(q.trim());
  return m ? m[1] : q.trim();
}

/** A LIKE pattern matching names that CONTAIN the text: lowercased, with \, % and _ escaped. null under 2 characters. */
export function likeContains(text: string): string | null {
  const t = text.trim().toLowerCase();
  if (t.length < 2) return null;
  return `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
