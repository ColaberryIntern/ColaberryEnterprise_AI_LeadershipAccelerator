import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { InitiativeType, SourceSystem } from './evidenceLinkService';

/**
 * R6 retrieval — find the evidence that bears on one question, for ONE initiative.
 *
 * ── WHY FULL-TEXT SEARCH AND NOT EMBEDDINGS ──────────────────────────────────────────────
 *
 * The pinned correction on the ticket is explicit about the one failure this surface cannot
 * ship with: the repo's only pgvector path depends on an external Python proxy and, when that
 * proxy is unavailable, stores rows with no embedding and SILENTLY falls back to `ILIKE`. A
 * retrieval layer that quietly gets worse is far more dangerous here than one that is simply
 * less clever, because the answer above it stays just as confident either way.
 *
 * Postgres full-text search has no such mode. It is in the same transaction as the data, it
 * cannot half-work, and its ranking is reproducible in a test. `vector` IS installed on the
 * production database, so a semantic re-ranker remains available later — but it should be
 * added with evidence that recall is actually the binding constraint, and with a hard rule
 * that a failed embedding call fails the query loudly instead of degrading it.
 *
 * This is the first full-text search in this repo; there was no existing convention to match.
 *
 * ── WHY RANKING IS DONE IN SQL ───────────────────────────────────────────────────────────
 *
 * Measured on production, 2026-11-30, straight after R5's first ingestion run: the largest
 * initiative holds 199 links carrying 159 kB of retrievable text, and the second holds 57
 * links carrying 90 kB. Neither fits in a model context, so something must choose. Doing that
 * in SQL means the work stays next to the data as the corpus grows — R8 would link email
 * threads averaging 2.8 kB each out of a mirror holding 320 MB.
 *
 * NO INDEX IS ADDED, DELIBERATELY. The scan is bounded by one initiative's live links, which
 * is hundreds of rows today. A GIN index on `revenue_evidence_links` would be an index added
 * to another feature's table for no measurable gain, and the right time to add it is when a
 * measurement says the scan hurts, not before.
 */

/** One piece of evidence that matched, with everything needed to cite it. */
export interface Passage {
  linkId: string;
  sourceSystem: SourceSystem;
  sourceId: string;
  sourceUrl: string | null;
  title: string;
  observedAt: string;
  /** Title, notes and — where the source is a mirrored Basecamp todo — its body. */
  text: string;
  /** Postgres `ts_rank`. Comparable within one result set only, never across questions. */
  rank: number;
}

/** A retrieval that could not be performed. Never confused with one that found nothing. */
export class RetrievalFailed extends Error {
  readonly error_class = 'UpstreamUnavailable';
  constructor(message: string) {
    super(message);
    this.name = 'RetrievalFailed';
  }
}

export const DEFAULT_PASSAGE_LIMIT = 12;
export const DEFAULT_CONTEXT_CHARS = 12_000;
export const DEFAULT_PASSAGE_CHARS = 1_500;

/**
 * Trim a question down to something `websearch_to_tsquery` can take.
 *
 * `websearch_to_tsquery` never throws on malformed input, which is exactly why it is used
 * here rather than `to_tsquery`: a user's question is arbitrary text, and a parse error that
 * surfaced as "the system is down" would be indistinguishable from a real outage.
 */
export function toSearchText(question: string): string {
  return question
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

/**
 * True when the question carries no term worth searching for. Checked before the database is
 * touched so that "ask something with words in it" is never reported as "no evidence found".
 */
export function isSearchable(question: string): boolean {
  const text = toSearchText(question);
  return /[\p{L}\p{N}]{2,}/u.test(text);
}

/**
 * How many live documents this initiative holds, regardless of the question.
 *
 * This number is what separates the two refusals. "Nothing is linked here yet" is a fact about
 * the spine and is fixed by declaring a container; "we hold 199 documents and none of them
 * mention this" is a fact about the business and is fixed by doing the work or asking something
 * else. A single "no answer" would send the reader to the wrong remedy half the time.
 */
export async function countLinksInScope(
  initiativeType: InitiativeType,
  initiativeKey: string,
): Promise<number> {
  try {
    const rows = await sequelize.query<{ n: string | number }>(
      `SELECT count(*)::int AS n
         FROM revenue_evidence_links
        WHERE initiative_type = :initiativeType
          AND initiative_key = :initiativeKey
          AND unlinked_at IS NULL`,
      { type: QueryTypes.SELECT, replacements: { initiativeType, initiativeKey } },
    );
    return Number(rows[0]?.n ?? 0);
  } catch (err) {
    // A missing table is not an empty one — R3's third rule. Reporting zero here would render
    // as "nothing is linked to this initiative", which is a claim about the business made out
    // of a database fault.
    const message = err instanceof Error ? err.message : String(err);
    throw new RetrievalFailed(`evidence scope count failed: ${message}`);
  }
}

interface Row {
  id: string;
  source_system: SourceSystem;
  source_id: string;
  source_url: string | null;
  title: string | null;
  observed_at: Date | string;
  text: string | null;
  rank: number | string;
}

/**
 * The evidence linked to this initiative that matches this question, best first.
 *
 * Scope is enforced in the WHERE clause rather than afterwards: an initiative's Q&A can only
 * ever see rows carrying its own `(initiative_type, initiative_key)`, and `unlinked_at IS
 * NULL` means a human's unlink removes a document from the answers as well as from the
 * timeline. R3's second rule — automation never overturns a human — has to hold here too, or
 * a corrected mistake would keep being quoted back.
 */
export async function retrievePassages(
  initiativeType: InitiativeType,
  initiativeKey: string,
  question: string,
  limit: number = DEFAULT_PASSAGE_LIMIT,
): Promise<Passage[]> {
  const searchText = toSearchText(question);
  if (!isSearchable(searchText)) return [];

  let rows: Row[];
  try {
    rows = await sequelize.query<Row>(
      `WITH scoped AS (
         SELECT l.id,
                l.source_system,
                l.source_id,
                l.source_url,
                l.title,
                l.observed_at,
                concat_ws(' ', l.title, l.notes, t.description) AS text
           FROM revenue_evidence_links l
           LEFT JOIN ops_bc_todos t
             ON l.source_system = 'basecamp_todo'
            AND t.bc_id = l.source_id
          WHERE l.initiative_type = :initiativeType
            AND l.initiative_key = :initiativeKey
            AND l.unlinked_at IS NULL
       )
       SELECT s.id, s.source_system, s.source_id, s.source_url, s.title, s.observed_at, s.text,
              ts_rank(to_tsvector('english', s.text), q.query) AS rank
         FROM scoped s,
              websearch_to_tsquery('english', :searchText) AS q(query)
        WHERE to_tsvector('english', s.text) @@ q.query
        ORDER BY rank DESC, s.observed_at DESC
        LIMIT :limit`,
      { type: QueryTypes.SELECT, replacements: { initiativeType, initiativeKey, searchText, limit } },
    );
  } catch (err) {
    // Fail loudly. The caller turns this into "could not be reached", which the panel draws
    // differently from a refusal — because a broken query and an initiative with no matching
    // evidence are different facts, and showing them identically would make an outage look
    // like a quiet quarter.
    const message = err instanceof Error ? err.message : String(err);
    throw new RetrievalFailed(`evidence retrieval failed: ${message}`);
  }

  return rows.map((r) => ({
    linkId: r.id,
    sourceSystem: r.source_system,
    sourceId: r.source_id,
    sourceUrl: r.source_url,
    title: (r.title ?? '').trim() || `${r.source_system} ${r.source_id}`,
    observedAt: new Date(r.observed_at).toISOString(),
    text: (r.text ?? '').replace(/\s+/g, ' ').trim(),
    // NUMERIC and double precision both arrive from pg as strings in some driver paths.
    rank: Number(r.rank),
  }));
}

export interface BuiltContext {
  /** The numbered passages, exactly as the model will see them. */
  context: string;
  /** The passages that fit the budget, in the order their citation numbers refer to. */
  used: Passage[];
}

/**
 * Lay the passages out as numbered, citable blocks within a character budget.
 *
 * The numbering is the citation contract: the model is told to cite `[2]`, and `used[1]` is
 * the document that `[2]` means. Nothing else in this feature knows how to turn a citation
 * back into a link, so this function and the answer's validator have to agree, and they are
 * tested against each other rather than separately.
 *
 * A passage is truncated rather than dropped when it is too long: a long document that
 * mentions the answer in its first paragraph is more useful half-read than absent, and
 * dropping it silently would make the citation numbers depend on document length.
 */
export function buildContext(
  passages: Passage[],
  contextChars: number = DEFAULT_CONTEXT_CHARS,
  passageChars: number = DEFAULT_PASSAGE_CHARS,
): BuiltContext {
  const used: Passage[] = [];
  const blocks: string[] = [];
  let spent = 0;

  for (const p of passages) {
    const body = p.text.length > passageChars ? `${p.text.slice(0, passageChars)}…` : p.text;
    const block = `[${used.length + 1}] ${p.title} (${p.sourceSystem}, ${p.observedAt.slice(0, 10)})\n${body}`;
    // Always take the first passage even if it alone exceeds the budget. Returning an empty
    // context from a non-empty result set would be reported as "nothing matched", which is
    // false and unfixable by the person reading it.
    if (used.length > 0 && spent + block.length > contextChars) break;
    blocks.push(block);
    used.push(p);
    spent += block.length;
  }

  return { context: blocks.join('\n\n'), used };
}

/**
 * The citation numbers a draft answer actually used, deduplicated and in order of appearance.
 * Matches `[1]`, `[2]`, and grouped forms such as `[1][3]`.
 */
export function citedNumbers(answer: string): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const m of answer.matchAll(/\[(\d{1,2})\]/g)) {
    const n = Number(m[1]);
    if (!seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

/**
 * True when the answer cites at least one passage and every number it cites exists.
 *
 * Both halves matter and they fail for different reasons. An answer citing `[7]` out of four
 * passages is a model inventing a source, and shipping it would put a reference on screen
 * that leads nowhere. An answer citing nothing at all is worse: it is indistinguishable from
 * general knowledge, which is the exact thing this ticket exists to make impossible.
 */
export function citationsValid(answer: string, used: Passage[]): boolean {
  const cited = citedNumbers(answer);
  if (cited.length === 0) return false;
  return cited.every((n) => n >= 1 && n <= used.length);
}
