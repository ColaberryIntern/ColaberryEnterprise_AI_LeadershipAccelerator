import type { BcFeed } from './govBcFeed';

/**
 * govProjectRecord (GP2, CC-20261205-sch1): one gov contract's full proposal record for the board's Active projects card
 * and its Brief. A pure assembler over injected rows (govProjectRecordSql.ts reads them) plus the "From Basecamp" feed.
 *
 * What it never carries:
 *   - Bundle bytes or disk paths: the source ZIP list is { name, size, kind } only (stored_name is never read).
 *   - Pricing, for a viewer who is not an approver (the same rule as needsForViewer: includePricing = isApprover):
 *     pricing documents and gaps are dropped, keys that name a price/cost/amount/budget/fee are removed from the stored
 *     JSON, and any string holding a dollar amount reads "[pricing hidden]".
 *   - More than 200 KB of extraction JSON: past that, top-level keys are kept while they fit and `truncated` is true.
 * Failure: a read error propagates (the route answers 500, logged). The feed never throws (govBcFeed).
 */
export interface QualificationRow { key: string; title: string; decision: string | null; requirements: unknown; snapshot: unknown }
export interface BundleRow { filename: string; byte_size: number | string; mime: string | null }
export interface DocumentRow {
  doc_key: string; title: string; status: string; admin_only: boolean;
  version: number | null; version_at: Date | string | null; passes: boolean | null; page_count: number | null;
  gate_status: string | null; gate_at: Date | string | null; gate_name?: string | null;
}
export interface GapRow { doc_key: string; section_key: string; question: string; resolution: string; answer: string | null; resolved_at: Date | string | null }
export interface MemberRow { name: string | null; email: string; role: string }
export interface SubmissionRow {
  status: string; outcome: string | null; exported_at: Date | string | null; externally_submitted_at: Date | string | null;
  acknowledged_at: Date | string | null; outcome_note: string | null; outcome_recorded_at: Date | string | null; close_date: string | null;
}

export interface RecordRows {
  qualification: QualificationRow;
  bundles: BundleRow[];
  extraction: unknown;
  documents: DocumentRow[];
  gaps: GapRow[];
  members: MemberRow[];
  submission: SubmissionRow | null;
}

export interface RecordSource {
  qualification(projectId: string): Promise<QualificationRow | null>;
  bundles(key: string): Promise<BundleRow[]>;
  extraction(key: string): Promise<unknown>;
  documents(projectId: string): Promise<DocumentRow[]>;
  gaps(projectId: string): Promise<GapRow[]>;
  members(projectId: string): Promise<MemberRow[]>;
  submission(projectId: string): Promise<SubmissionRow | null>;
}

export interface GapView { question: string; section: string; docKey: string; answer: string | null; resolvedAt: string | null }
export interface GovProjectRecord {
  projectId: string;
  title: string;
  decision: string | null;
  dueOn: string | null;
  includesPricing: boolean;
  requirements: unknown;
  bundle: { files: Array<{ name: string; size: number; kind: string }> };
  extraction: { data: unknown; truncated: boolean; bytes: number };
  documents: Array<{ key: string; title: string; status: string;
    latestVersion: { version: number; createdAt: string | null; passes: boolean; pageCount: number | null } | null;
    gate: { name: string | null; verdict: string; at: string | null } | null }>;
  gaps: { open: GapView[]; answered: GapView[] };
  interns: Array<{ name: string; email: string; role: string }>;
  submission: { status: string; exportedAt: string | null; submittedAt: string | null; acknowledgedAt: string | null } | null;
  outcome: { result: string; note: string | null; recordedAt: string | null } | null;
  basecamp: BcFeed;
}

export const EXTRACTION_CAP_BYTES = 200 * 1024;
export const PRICING_HIDDEN = '[pricing hidden]';

// GP2b (grader probe, 2026-12-08): ceilings, not-to-exceed, labor rates and pay (salary, compensation, wage) are pricing too.
const PRICING_WORDS = new Set(['price', 'prices', 'priced', 'pricing', 'cost', 'costs', 'amount', 'amounts', 'budget', 'budgets',
  'fee', 'fees', 'dollar', 'dollars', 'usd', 'eur', 'gbp', 'rate', 'rates', 'ceiling', 'ceilings', 'nte', 'salary', 'salaries',
  'compensation', 'wage', 'wages']);
/**
 * A key names pricing when one of its words (camelCase / snake_case / kebab split) is a pricing word, it says "not to
 * exceed", or it names a contract value. A bare "value" (or "values") is deliberately NOT pricing: extraction and
 * requirements JSON use it for every kind of field (a form field's value, an evaluation criterion's value, a choice's
 * value), so hiding it would blank most of the record. Money inside such a field is still caught by MONEY below.
 */
export function isPricingKey(key: string): boolean {
  const words = String(key).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return words.some((w) => PRICING_WORDS.has(w)) || /\bnot to exceed\b/.test(words.join(' '))
    || /(estimated|contract|award|total|annual)[\s_-]?value/i.test(String(key));
}
/**
 * Money in a string: a currency sign before a number ($ € £), a currency code before a number ("USD 250,000"), or a
 * number (with an optional k / m / bn / thousand / million / billion) followed by a currency word ("250k dollars",
 * "1.5 million dollars", "48,000 USD", "40,000 euros", "900 pounds").
 */
export const MONEY = /[$\u20ac\u00a3]\s?\d|\b(?:usd|eur|gbp)\s?[$\u20ac\u00a3]?\d|\d[\d,]*(?:\.\d+)?\s?(?:k|m|bn|thousand|million|billion)?\s?(?:usd|eur|gbp|dollars?|euros?|pounds?)\b/i;
/** A document, gap or section about pricing: price / pricing / cost(s) / budget(s) / rate(s) / fee(s) / not-to-exceed / pay. */
export const isPricingLabel = (s: string): boolean =>
  /(?:^|[^a-z])(price|prices|pricing|cost|costs|budget|budgets|rate|rates|fee|fees|nte|ceiling|salary|salaries|compensation|wage|wages)(?:[^a-z]|$)/i.test(String(s ?? ''))
  || /not[\s_-]to[\s_-]exceed/i.test(String(s ?? ''));

/** Deep copy without pricing: pricing keys dropped, dollar-amount strings hidden. Approvers never go through this. */
export function stripPricing(v: unknown, depth = 0): unknown {
  if (depth > 40) return null;
  if (typeof v === 'string') return MONEY.test(v) ? PRICING_HIDDEN : v;
  if (Array.isArray(v)) return v.map((x) => stripPricing(x, depth + 1));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!isPricingKey(k)) out[k] = stripPricing(x, depth + 1);
    return out;
  }
  return v;
}

/** The extraction JSON capped at `cap` bytes: whole when it fits, else the top-level keys that fit, in order. */
export function capJson(v: unknown, cap = EXTRACTION_CAP_BYTES): { data: unknown; truncated: boolean; bytes: number } {
  if (v == null) return { data: null, truncated: false, bytes: 0 };
  const whole = Buffer.byteLength(JSON.stringify(v), 'utf8');
  if (whole <= cap) return { data: v, truncated: false, bytes: whole };
  if (typeof v !== 'object' || Array.isArray(v)) {
    const arr = Array.isArray(v) ? v : [];
    const kept: unknown[] = [];
    let used = 2;
    for (const x of arr) { const n = Buffer.byteLength(JSON.stringify(x), 'utf8') + 1; if (used + n > cap) break; kept.push(x); used += n; }
    return { data: Array.isArray(v) ? kept : null, truncated: true, bytes: whole };
  }
  const kept: Record<string, unknown> = {};
  let used = 2;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const n = Buffer.byteLength(JSON.stringify({ [k]: x }), 'utf8') - 1;
    if (used + n > cap) continue;
    kept[k] = x; used += n;
  }
  return { data: kept, truncated: true, bytes: whole };
}

const isoOrNull = (v: Date | string | null | undefined): string | null => {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** A file's kind from its name and type: zip, pdf, doc, sheet, text or other. Never the stored path. */
export function fileKind(name: string, mime: string | null): string {
  const ext = (String(name).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
  const m = String(mime ?? '').toLowerCase();
  if (ext === 'zip' || m.includes('zip')) return 'zip';
  if (ext === 'pdf' || m.includes('pdf')) return 'pdf';
  if (['doc', 'docx', 'rtf', 'odt'].includes(ext) || m.includes('word')) return 'doc';
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext) || m.includes('sheet') || m.includes('excel')) return 'sheet';
  if (['txt', 'md', 'html', 'htm'].includes(ext) || m.startsWith('text/')) return 'text';
  return 'other';
}

/** A due date from the submission, else the stored solicitation snapshot (closeDate / close_date / dueDate / due_date). */
function dueOnOf(sub: SubmissionRow | null, snapshot: unknown): string | null {
  if (sub?.close_date) return String(sub.close_date).slice(0, 10);
  const s = (snapshot && typeof snapshot === 'object' ? snapshot : {}) as Record<string, unknown>;
  for (const k of ['closeDate', 'close_date', 'dueDate', 'due_date']) {
    const d = isoOrNull(s[k] as string | null);
    if (d) return d.slice(0, 10);
  }
  return null;
}

/** PURE: the rows as the record a viewer may see. */
export function assembleRecord(projectId: string, rows: RecordRows, basecamp: BcFeed, opts: { includePricing: boolean }): GovProjectRecord {
  const p = opts.includePricing;
  const scrub = <T>(v: T): T => (p ? v : (stripPricing(v) as T));
  const text = (s: string | null): string | null => (s == null ? null : p ? s : (MONEY.test(s) ? PRICING_HIDDEN : s));
  const docs = rows.documents.filter((d) => p || (!d.admin_only && !isPricingLabel(d.doc_key) && !isPricingLabel(d.title)));
  const gaps = rows.gaps.filter((g) => p || (!isPricingLabel(g.doc_key) && !isPricingLabel(g.section_key) && !isPricingLabel(g.question)))
    .map((g) => ({ question: text(g.question) ?? '', section: g.section_key, docKey: g.doc_key, answer: text(g.answer), resolvedAt: isoOrNull(g.resolved_at),
      open: g.resolution === 'open' }));
  const sub = rows.submission;
  return {
    projectId,
    title: rows.qualification.title,
    decision: rows.qualification.decision,
    dueOn: dueOnOf(sub, rows.qualification.snapshot),
    includesPricing: p,
    requirements: scrub(rows.qualification.requirements ?? null),
    bundle: { files: rows.bundles.map((b) => ({ name: String(b.filename), size: Number(b.byte_size) || 0, kind: fileKind(b.filename, b.mime) })) },
    extraction: capJson(scrub(rows.extraction ?? null)),
    documents: docs.map((d) => ({
      key: d.doc_key, title: d.title, status: d.status,
      latestVersion: d.version == null ? null : { version: Number(d.version), createdAt: isoOrNull(d.version_at), passes: Boolean(d.passes), pageCount: d.page_count ?? null },
      gate: d.gate_status ? { name: d.gate_name ?? null, verdict: d.gate_status, at: isoOrNull(d.gate_at) } : null, // GP2b: which gate
    })),
    gaps: {
      open: gaps.filter((g) => g.open).map(({ open: _o, ...g }) => g),
      answered: gaps.filter((g) => !g.open).map(({ open: _o, ...g }) => g),
    },
    interns: rows.members.map((m) => ({ name: String(m.name || m.email), email: m.email, role: m.role })),
    submission: sub ? { status: sub.status, exportedAt: isoOrNull(sub.exported_at), submittedAt: isoOrNull(sub.externally_submitted_at),
      acknowledgedAt: isoOrNull(sub.acknowledged_at) } : null,
    outcome: sub && sub.outcome && sub.outcome !== 'pending'
      ? { result: sub.outcome, note: text(sub.outcome_note), recordedAt: isoOrNull(sub.outcome_recorded_at) } : null,
    basecamp,
  };
}

/** One contract's record for a viewer. Null: no gov qualification names this delivery project (the route's 404). */
export async function loadGovProjectRecord(projectId: string, viewer: { isApprover: boolean }, src: RecordSource,
  feed: (projectId: string) => Promise<BcFeed>): Promise<GovProjectRecord | null> {
  const qualification = await src.qualification(projectId);
  if (!qualification) return null;
  const [bundles, extraction, documents, gaps, members, submission, basecamp] = await Promise.all([
    src.bundles(qualification.key), src.extraction(qualification.key), src.documents(projectId), src.gaps(projectId),
    src.members(projectId), src.submission(projectId), feed(projectId),
  ]);
  return assembleRecord(projectId, { qualification, bundles, extraction, documents, gaps, members, submission }, basecamp,
    { includePricing: viewer.isApprover });
}
