import { createHash, randomBytes } from 'crypto';
import { generalLibrary, GENERAL_ID, industryById, type LibraryEntry } from './expressLibrary';
import { rankOpportunities } from './expressMatcher';
import { OFFERINGS, type Fit, type Offering } from './offeringFit';
import type { Statement } from './contactResearch';

/**
 * personalizedCardService (SC6.2, kit PZ-1, PZ-2, 06_EXPERIENCE_SPEC.md "Personalized card"): the recipient-safe card
 * one contact opens at /ali/p/<token>, plus its token, expiry and revision. Pure apart from mintCardToken (random) and
 * the clock passed in, so the same contact and research always build the same card.
 *
 * What goes on the card, and from where:
 * - greeting and intro: the contact's first name, the lead source's name (where they met) and their company. Nothing
 *   else about the person.
 * - three opportunities from the express library (the same thirty the public card uses, so selecting one opens the
 *   same blueprint). The industry is the contact's saved industry, else the general library. An opportunity whose
 *   keyword appears in what the contact TOLD Ali is "We talked about this"; the rest are "Common in <industry>", a
 *   pattern, never a claim about them (kit ground rule 8). Ranking is the public card's rankOpportunities.
 * - more ways to work together: the other offerings, most relevant first (ordered by offeringFit), labelled with the
 *   card's own tile words. The only reason ever shown is "You asked about this", for an interest they stated.
 *
 * What never goes on it (kit ground rule 9, PZ-2): the private note, fit ratings, role, priority score, research
 * statements, the clause the contact said, email or phone. buildRecipientCard copies only the fields below, and
 * findPrivateFields is the independent check run on the finished payload (by name and by any note sentence in it).
 *
 * Token: 16 random bytes, base64url (128 bits, kit 03_ARCHITECTURE.md connect_cards.token). planCard keeps a live
 * token and its revision when the content is unchanged (a re-run of Prepare is a no-op), bumps the revision when the
 * card or the draft changed (which clears any approval, PR-7), and mints a new token only when the old one lapsed.
 */

export const CARD_DAYS = 90;
export const CARD_TOKEN = /^[A-Za-z0-9_-]{22}$/;
export const TALKED = 'We talked about this';
export const PREPARED_BY = 'Prepared by Ali Muwwakkil, Colaberry';
export const ASKED = 'You asked about this';

/** The card's own tile words for each offering (cardContent.ts tiles), so both cards say the same thing. */
export const OFFERING_LABEL: Record<Offering, string> = {
  ai_for_business: 'AI for your business',
  fde: 'Become an FDE',
  speaking: 'Book me to speak',
  training: 'Train your team',
  partnership: 'Partner with me',
};

export interface CardContact { name: string | null; company: string | null; industry_id: string | null; interests: readonly string[] }
export interface CardInput { contact: CardContact; metAt: string | null; statements: readonly Statement[]; fit: Fit }
export interface RecipientOpportunity { key: string; title: string; blurb: string; tag: string }
export interface MoreWay { offering: Offering; label: string; reason: string | null }
export interface RecipientCard {
  firstName: string | null;
  greeting: string;
  intro: string;
  company: string | null;
  metAt: string | null;
  industryName: string | null;
  opportunities: RecipientOpportunity[];
  moreWays: MoreWay[];
  preparedBy: string;
}
/** buildRecipientCard's result: the card, plus the words the contact raised (for the follow-up; never on the card). */
export interface BuiltCard { card: RecipientCard; topics: string[] }

const clean = (s: string | null | undefined): string | null => (s && s.trim() ? s.trim().replace(/\s+/g, ' ') : null);
export const firstNameOf = (name: string | null): string | null => clean(name)?.split(' ')[0] ?? null;

/** The library entry for the contact: their saved industry when it is a real one, else the general library. */
export function entryFor(industryId: string | null): LibraryEntry {
  return (industryId && industryId !== GENERAL_ID && industryById(industryId)) || generalLibrary();
}

/** The whole words around a keyword match: the library stores stems ("estimat"), the follow-up quotes "estimating". */
function wordsAt(lower: string, at: number, len: number): string {
  let start = at;
  while (start > 0 && /[a-z'-]/.test(lower[start - 1])) start -= 1;
  let end = at + len;
  while (end < lower.length && /[a-z'-]/.test(lower[end])) end += 1;
  return lower.slice(start, end);
}

/** Each opportunity whose keyword appears in what they told Ali, in the order raised, with the words they used. */
export function raisedOpportunities(entry: LibraryEntry, told: string): Array<{ key: string; keyword: string; at: number }> {
  const lower = told.toLowerCase();
  return entry.opportunities
    .map((o) => {
      const hits = o.keywords.map((k) => ({ k: k.toLowerCase(), at: lower.indexOf(k.toLowerCase()) })).filter((h) => h.at >= 0);
      hits.sort((a, b) => a.at - b.at);
      return hits.length ? { key: o.key, keyword: wordsAt(lower, hits[0].at, hits[0].k.length), at: hits[0].at } : null;
    })
    .filter((x): x is { key: string; keyword: string; at: number } => x !== null)
    .sort((a, b) => a.at - b.at);
}

const RANK = { high: 0, possible: 1, low: 2 } as const;

export function buildRecipientCard(input: CardInput): BuiltCard {
  const first = firstNameOf(input.contact.name);
  const company = clean(input.contact.company);
  const metAt = clean(input.metAt);
  const entry = entryFor(input.contact.industry_id);
  const industryName = entry.id === GENERAL_ID ? null : entry.name;
  const told = input.statements.filter((s) => s.origin === 'told').map((s) => s.text).join('. ');
  const raised = raisedOpportunities(entry, told);
  const ranked = rankOpportunities({
    industry_id: entry.id, size: null, place: null, custom_problem: null,
    problems: raised.map((r) => ({ opportunity_key: r.key, quote: r.keyword })),
  });
  const common = `Common in ${industryName ? industryName.toLowerCase() : 'your industry'}`;
  const opportunities = ranked.flatMap((p): RecipientOpportunity[] => (p.kind === 'library'
    ? [{ key: p.opportunity.key, title: p.opportunity.title, blurb: p.opportunity.blurb, tag: p.raised ? TALKED : common }]
    : []));
  const stated = new Set(input.contact.interests);
  const order = new Map(input.fit.ratings.map((r, i) => [r.offering, RANK[r.rating] * 10 + i]));
  const moreWays = OFFERINGS.filter((o) => o !== 'ai_for_business')
    .slice()
    .sort((a, b) => (stated.has(b) ? 1 : 0) - (stated.has(a) ? 1 : 0) || (order.get(a) ?? 99) - (order.get(b) ?? 99))
    .map((o): MoreWay => ({ offering: o, label: OFFERING_LABEL[o], reason: stated.has(o) ? ASKED : null }));
  const where = metAt ? `I enjoyed our conversation at ${metAt}.` : 'I enjoyed our conversation.';
  const card: RecipientCard = {
    firstName: first,
    greeting: first ? `Great meeting you, ${first}.` : 'Great meeting you.',
    intro: `${where} I put together a few ideas for how AI could help ${company ?? 'your team'}.`,
    company,
    metAt,
    industryName,
    opportunities,
    moreWays,
    preparedBy: PREPARED_BY,
  };
  return { card, topics: raised.map((r) => r.keyword) };
}

/** Field names that are private anywhere in a recipient payload (kit ground rule 9). */
export const PRIVATE_KEYS = /(^|_)(note|notes|fit|ratings?|role|why|angle|score|priority|research|statements|interests?|quote|email|phone|transcript|topics?|level|rank)(_|$)/;
/** A key is private when one of its words is (fit_ratings, fitRatings and privateNote all are; profitable is not). */
export const isPrivateKey = (k: string): boolean => PRIVATE_KEYS.test(k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase());
const MIN_NOTE_FRAGMENT = 12;
/** Letters and digits only, single-spaced, lower case: a note sentence with changed punctuation still matches. */
const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Every problem with a recipient payload: a private field name anywhere in it, or a sentence of the note in any value. */
export function findPrivateFields(payload: unknown, privateNote: string | null): string[] {
  const fragments = (privateNote ?? '').split(/[.!?\n]+/).map(squash).filter((s) => s.length >= MIN_NOTE_FRAGMENT);
  const out: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (isPrivateKey(k)) out.push(`private field ${path}.${k}`);
        walk(x, `${path}.${k}`);
      }
      return;
    }
    if (typeof v === 'string') {
      const flat = squash(v);
      if (fragments.some((f) => flat.includes(f))) out.push(`note text in ${path}`);
    }
  };
  walk(payload, 'card');
  return out;
}

export class RecipientPayloadError extends Error {
  readonly errorClass = 'ContractViolation';
  constructor(readonly problems: string[]) {
    super(`The personalized card would expose private fields: ${problems.join('; ')}`);
    this.name = 'RecipientPayloadError';
  }
}

export function assertRecipientSafe(payload: unknown, privateNote: string | null): void {
  const problems = findPrivateFields(payload, privateNote);
  if (problems.length) throw new RecipientPayloadError(problems);
}

export const mintCardToken = (): string => randomBytes(16).toString('base64url');
export const cardExpiry = (now: Date, days: number = CARD_DAYS): Date => new Date(now.getTime() + days * 86_400_000);

export interface CardState { token: string; expiresAt: Date; revision: number; contentHash: string }
export interface DraftText { subject: string; body: string }

/** A stable hash of what Ali approves: the card and the follow-up draft. */
export function contentHash(card: RecipientCard, draft: DraftText): string {
  return createHash('sha256').update(JSON.stringify({ card, draft })).digest('hex');
}

/**
 * The token, expiry and revision for a (re)built card. Same content as the previous build: everything is kept, so a
 * repeated Prepare changes nothing. Changed content: revision + 1 (an approval of the old revision no longer matches).
 * A lapsed token is replaced. A first build starts at revision 1.
 */
export function planCard(prev: CardState | null, card: RecipientCard, draft: DraftText, now: Date, days: number = CARD_DAYS, mint: () => string = mintCardToken): CardState {
  const hash = contentHash(card, draft);
  const live = prev !== null && prev.expiresAt.getTime() > now.getTime();
  if (prev && live && prev.contentHash === hash) return prev;
  return {
    token: live && prev ? prev.token : mint(),
    expiresAt: live && prev ? prev.expiresAt : cardExpiry(now, days),
    revision: prev ? (prev.contentHash === hash ? prev.revision : prev.revision + 1) : 1,
    contentHash: hash,
  };
}
