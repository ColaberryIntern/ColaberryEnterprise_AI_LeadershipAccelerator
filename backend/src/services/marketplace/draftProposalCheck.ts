/**
 * draftProposalCheck - the deterministic guardrails on an AI proposal draft (Marketplace Intake MK2.4,
 * CC-20261206-ab28). Pure: no I/O, never throws on model garbage. The model writes; this module decides what survives.
 *
 * Rules (build spec section 8, Ali 2026-12-05/06):
 *   - Every number must be grounded: in the job text, in the offer catalog (price), in the service catalog (weeks),
 *     or in a citation whose quote verifyQuotes finds VERBATIM in our approved sources. Bare counts 1 to 10 are
 *     exempt (logged assumption: "three steps" is not a claim). An ungrounded number is an invented number.
 *   - Prices only from the catalog. A milestone price not in the catalog becomes [PRICE: Ali to set]; a dollar amount
 *     in the cover letter that is not a catalog price is a violation.
 *     C0.7 phase 3: "the catalog" now means the OFFER catalog (`commercial_offers`), not the capability rows. A
 *     capability answers "can we do this" and holds one price; an offer is the thing with a price. See
 *     offerPriceGrounding for why that had to move and why it changes nothing until an offer is published.
 *   - Cover letter at most 250 words; no em or en dashes (fixed); American spelling (fixed); only allowed links.
 *   - No copied job text: Upwork job text may not outlive 24 hours (Ali 2026-12-06) and this draft goes to Basecamp,
 *     so the letter paraphrases the client's problem. Any 8-word run copied from the job is a violation.
 *   - Who does the work: only approved personnel may be named as delivering; otherwise "the Colaberry delivery team".
 * A violation (invented number, price, length, copied text) asks the caller for ONE regeneration; after that the draft
 * is returned with each offending sentence marked "[CHECK: ...]" so it cannot be pasted unread.
 */
import { verifyQuotes } from '../factory/proposal/verifyQuotes';
import { offerPrices, type GroundedOffer } from '../offerCatalog/offerPriceGrounding';
import type { GroundingCaseStudy } from '../factory/proposal/proposalGrounding';
import type { BriefService } from './marketplaceBrief';

export const MAX_WORDS = 250;
export const PRICE_PLACEHOLDER = '[PRICE: Ali to set]';
export const DEFAULT_DELIVERY = 'the Colaberry delivery team';
export const COPY_RUN_WORDS = 8;
export const SOURCE_NAMES = ['services', 'case studies', 'company facts', 'team'] as const;

export interface Person { name: string; role: string | null; summary: string | null }
export interface DraftGrounding {
  job: { platform: string; title: string; description: string };
  /** What we can do, and how long it takes. Prices are NOT read from here any more — see `offers`. */
  services: BriefService[];
  /**
   * What it costs: the active offers a person has confirmed against the matched capabilities. Required, not
   * optional, so a caller that forgets to load them fails the build rather than silently grounding no price
   * and turning every milestone into the placeholder.
   */
  offers: GroundedOffer[];
  caseStudies: GroundingCaseStudy[];
  facts: string[];
  personnel: Person[];
  proofUrl: string | null;
}
export interface Milestone { name: string; weeks: number | null; price: string }
export interface ScreeningAnswer { question: number; answer: string }
export interface Citation { claim: string; quote: string; source: string }
export interface ProposalDraft {
  coverLetter: string; milestones: Milestone[]; screeningAnswers: ScreeningAnswer[]; citations: Citation[]; deliveredBy: string;
}
export interface DraftChecks {
  wordCount: number;
  inventedNumbers: Array<{ number: string; sentence: string }>;
  priceViolations: string[];
  milestonePricesReset: number;
  droppedCitations: number;
  removedLinks: number;
  copiedJobText: boolean;
  dashesFixed: number;
  spellingFixed: number;
  aiRestriction: { restricted: boolean; overriddenBy: string | null };
  regenerated: boolean;
}

/** What the model sent, loosely typed: anything may be missing or the wrong type. */
export interface RawDraft {
  coverLetter: string; milestones: unknown[]; screeningAnswers: unknown[]; citations: unknown[]; deliveredBy: unknown[];
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Parse the model's JSON. null when it is not JSON or has no cover letter (the caller retries once). */
export function parseModelDraft(content: string | null | undefined): RawDraft | null {
  let p: Record<string, unknown>;
  try { p = JSON.parse(String(content ?? '')); } catch { return null; }
  if (!p || typeof p !== 'object' || !str(p.coverLetter).trim()) return null;
  return { coverLetter: str(p.coverLetter), milestones: arr(p.milestones), screeningAnswers: arr(p.screeningAnswers), citations: arr(p.citations), deliveredBy: arr(p.deliveredBy) };
}

// ---- AI restriction (Upwork Terms 3.2: restricted only when the client restricts it) ----
const AI = '(?:ai|a\\.i\\.|chatgpt|chat gpt|gpt|llm)';
const RESTRICTIONS: RegExp[] = [
  new RegExp(`\\b${AI}[-\\s]?(?:generated|written)\\s+(?:proposals?|bids?|applications?|responses?|cover letters?|messages?|answers?)\\b`, 'i'),
  new RegExp(`\\bno\\s+${AI}\\b(?!\\s+(?:experience|knowledge|background|skills?|expertise|required|needed))`, 'i'),
  new RegExp(`\\b(?:do\\s+not|don'?t|never|please\\s+don'?t)\\s+use\\s+${AI}`, 'i'),
  new RegExp(`\\bwithout\\s+(?:the\\s+use\\s+of\\s+|using\\s+)${AI}\\b`, 'i'),
  /\bwritten\s+by\s+a\s+(?:real\s+)?(?:human|person)\b/i,
];

/** True when the job post restricts AI-written proposals. The matched words stay here (job text never leaves). */
export function detectAiRestriction(title: string, description: string): boolean {
  const text = `${title}\n${description}`;
  return RESTRICTIONS.some((r) => r.test(text));
}

// ---- text fixes ----
const STEMS = ['organi', 'optimi', 'utili', 'prioriti', 'reali', 'recogni', 'minimi', 'maximi', 'customi', 'standardi', 'summari',
  'categori', 'moderni', 'digiti', 'speciali', 'emphasi', 'stabili', 'visuali', 'personali', 'centrali', 'normali', 'authori',
  'synchroni', 'operationali', 'moneti', 'finali', 'initiali'];
const WORDS: Array<[RegExp, string]> = [
  [/\banalys(e|ed|es|ing)\b/gi, 'analyz$1'], [/\bcolour/gi, 'color'], [/\bfavour/gi, 'favor'], [/\bbehaviour/gi, 'behavior'],
  [/\blabour/gi, 'labor'], [/\bhonour/gi, 'honor'], [/\bcentre(s?)\b/gi, 'center$1'], [/\bprogramme(s?)\b/gi, 'program$1'],
  [/\bcatalogue(s?)\b/gi, 'catalog$1'], [/\bdefence\b/gi, 'defense'], [/\blicence(s?)\b/gi, 'license$1'],
  [/\bmodelling\b/gi, 'modeling'], [/\btravelling\b/gi, 'traveling'], [/\bcancelled\b/gi, 'canceled'],
];
const STEM_RE = new RegExp(`\\b(${STEMS.join('|')})s(e|ed|es|ing|ation|ations)\\b`, 'gi');

const keepCase = (from: string, to: string): string => (from[0] === from[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to);

/** British to American spelling. Returns the text and how many words changed. */
export function americanize(text: string): { text: string; fixed: number } {
  let fixed = 0;
  let out = text.replace(STEM_RE, (m, stem: string, end: string) => { fixed++; return keepCase(m, `${stem.toLowerCase()}z${end.toLowerCase()}`); });
  for (const [re, rep] of WORDS) out = out.replace(re, (m, ...g) => { fixed++; return keepCase(m, rep.replace('$1', typeof g[0] === 'string' ? g[0] : '')); });
  return { text: out, fixed };
}

/** No em or en dashes (house rule): a dash between digits becomes a hyphen, any other becomes a comma. */
export function stripDashes(text: string): { text: string; fixed: number } {
  const fixed = (text.match(/[—–―]/g) ?? []).length;
  const out = text.replace(/(\d)\s*[–—]\s*(\d)/g, '$1-$2').replace(/\s*[—–―]\s*/g, ', ').replace(/,\s*,/g, ',');
  return { text: out, fixed };
}

const tidy = (s: string): { text: string; dashes: number; spelling: number } => {
  const d = stripDashes(s); const a = americanize(d.text);
  return { text: a.text.trim(), dashes: d.fixed, spelling: a.fixed };
};

// ---- numbers ----
const NUM_RE = /(\$)?\s?(\d[\d,]*(?:\.\d+)?)\s?(%|k\b|K\b|M\b|x\b)?/g;

interface NumToken { raw: string; value: number; money: boolean; exempt: boolean }

/** Every number in a text, normalized ($5k = 5000; "40%" = 40). Bare 1-10 with no $, %, k, M or x is exempt. */
export function numbersIn(text: string): NumToken[] {
  const out: NumToken[] = [];
  for (const m of text.matchAll(NUM_RE)) {
    const base = Number(m[2].replace(/,/g, ''));
    if (!Number.isFinite(base)) continue;
    const suffix = m[3] ?? '';
    const value = /k/i.test(suffix) ? base * 1000 : suffix === 'M' ? base * 1_000_000 : base;
    out.push({ raw: m[0].trim(), value, money: Boolean(m[1]), exempt: !m[1] && !suffix && Number.isInteger(base) && base >= 1 && base <= 10 });
  }
  return out;
}

const valuesOf = (texts: string[]): Set<number> => new Set(texts.flatMap((t) => numbersIn(t).map((n) => n.value)));

/**
 * Every amount a proposal is allowed to state, now read from the offers matched to the brief rather than from the
 * capability rows (C0.7 phase 3). The deposit belongs in the set: leaving it out meant a draft that correctly
 * quoted "$7,777 down" had that figure stripped and replaced with the placeholder - punishing the only correct
 * way to describe the offer.
 *
 * NOTE this set is global across the offers on one brief, not scoped to the offer a milestone belongs to. It is a
 * permission list, not a per-line price: once a figure is on any matched offer it may appear on any line. That
 * was equally true of the capability set it replaces, and narrowing it is a separate change.
 *
 * Kept as a thin pass-through rather than inlined at the call site: this is the name the drafter's own tests and
 * the build spec use for "the amounts a proposal may state", and the indirection is where the next narrowing
 * will land.
 */
export function catalogPrices(offers: readonly GroundedOffer[]): Set<number> {
  return offerPrices(offers);
}

const money = (n: number): string => `$${n.toLocaleString('en-US')}`;
const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const words = (text: string): string[] => text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

/** True when the letter repeats any COPY_RUN_WORDS-word run from the job text. */
export function copiesJobText(letter: string, job: string): boolean {
  const jw = words(job);
  if (jw.length < COPY_RUN_WORDS) return false;
  const runs = new Set<string>();
  for (let i = 0; i + COPY_RUN_WORDS <= jw.length; i++) runs.add(jw.slice(i, i + COPY_RUN_WORDS).join(' '));
  const lw = words(letter);
  for (let i = 0; i + COPY_RUN_WORDS <= lw.length; i++) if (runs.has(lw.slice(i, i + COPY_RUN_WORDS).join(' '))) return true;
  return false;
}

/** The source texts a citation may quote from, by name. */
export function sourceTexts(g: DraftGrounding): Array<{ name: string; text: string }> {
  return [
    { name: 'services', text: g.services.map((s) => `${s.name}. ${s.description ?? ''}`).join('\n') },
    { name: 'case studies', text: g.caseStudies.map((c) => [c.title, c.industry, c.year, c.capability, c.metricLabel && c.metricValue ? `${c.metricLabel}: ${c.metricValue}` : null].filter(Boolean).join('. ')).join('\n') },
    { name: 'company facts', text: g.facts.join('\n') },
    { name: 'team', text: g.personnel.map((p) => [p.name, p.role, p.summary].filter(Boolean).join('. ')).join('\n') },
  ];
}

const allowedLinks = (g: DraftGrounding): Set<string> =>
  new Set([...g.services.map((s) => s.demoUrl), g.proofUrl].filter((u): u is string => Boolean(u)).map((u) => u.replace(/\/+$/, '')));

/** Apply every rule. `needsRegen` is true when a violation the model must fix (not just a fix we can make) was found. */
export function checkDraft(raw: RawDraft, g: DraftGrounding, opts: { regenerated: boolean; aiRestricted: boolean; overriddenBy: string | null }): { draft: ProposalDraft; checks: DraftChecks; needsRegen: boolean } {
  let dashes = 0; let spelling = 0;
  const fix = (s: string): string => { const t = tidy(s); dashes += t.dashes; spelling += t.spelling; return t.text; };

  const citeIn = raw.citations.map((c) => (c && typeof c === 'object' ? c as Record<string, unknown> : {}))
    .map((c) => ({ statement: str(c.claim), quote: str(c.quote), document: str(c.source) }));
  const { kept, dropped } = verifyQuotes(citeIn, sourceTexts(g));
  const citations: Citation[] = kept.map((c) => ({ claim: fix(c.statement), quote: c.quote, source: c.document }));

  const prices = catalogPrices(g.offers);
  const grounded = new Set<number>([
    ...valuesOf([g.job.title, g.job.description]), ...prices,
    ...g.services.map((s) => s.typicalWeeks).filter((n): n is number => typeof n === 'number'),
    ...valuesOf(kept.map((c) => c.quote)),
  ]);

  // Links: only demo links and the proof page survive.
  const okLinks = allowedLinks(g);
  let removedLinks = 0;
  let letter = fix(raw.coverLetter).replace(/https?:\/\/[^\s)<>"]+/g, (u) => {
    const bare = u.replace(/[.,;:!?]+$/, ''); const tail = u.slice(bare.length);
    if (okLinks.has(bare.replace(/\/+$/, ''))) return u;
    removedLinks++; return tail;
  }).replace(/[ \t]{2,}/g, ' ');

  const inventedNumbers: DraftChecks['inventedNumbers'] = [];
  const priceViolations: string[] = [];
  letter = sentences(letter).map((s) => {
    const bad = numbersIn(s).filter((n) => !n.exempt && !grounded.has(n.value));
    const badMoney = numbersIn(s).filter((n) => n.money && !prices.has(n.value));
    bad.forEach((n) => inventedNumbers.push({ number: n.raw, sentence: s }));
    badMoney.forEach((n) => priceViolations.push(n.raw));
    const why = [bad.length ? 'number not in our sources' : null, badMoney.length ? 'price not in the catalog' : null].filter(Boolean).join('; ');
    return why ? `[CHECK: ${why}] ${s}` : s;
  }).join(' ');

  let milestonePricesReset = 0;
  const milestones: Milestone[] = raw.milestones.map((m) => (m && typeof m === 'object' ? m as Record<string, unknown> : {}))
    .filter((m) => str(m.name).trim()).slice(0, 8).map((m) => {
      const w = Number(m.weeks); const p = Number(m.price);
      const priced = m.price !== null && m.price !== undefined && Number.isFinite(p) && prices.has(p);
      if (m.price !== null && m.price !== undefined && !priced) milestonePricesReset++;
      return { name: fix(str(m.name)).slice(0, 200), weeks: Number.isInteger(w) && w >= 1 && w <= 52 ? w : null, price: priced ? money(p) : PRICE_PLACEHOLDER };
    });

  const screeningAnswers: ScreeningAnswer[] = raw.screeningAnswers.map((a) => (a && typeof a === 'object' ? a as Record<string, unknown> : {}))
    .filter((a) => str(a.answer).trim()).slice(0, 5).map((a, i) => {
      const q = Number(a.question);
      return { question: Number.isInteger(q) && q >= 1 && q <= 20 ? q : i + 1, answer: fix(str(a.answer)).slice(0, 1500) };
    });

  const team = new Map(g.personnel.map((p) => [p.name.trim().toLowerCase(), p]));
  const named = raw.deliveredBy.map(str).map((n) => team.get(n.trim().toLowerCase())).filter((p): p is Person => Boolean(p));
  const deliveredBy = named.length ? [...new Set(named)].map((p) => (p.role ? `${p.name} (${p.role})` : p.name)).join(', ') : DEFAULT_DELIVERY;

  const wordCount = letter.replace(/\[CHECK:[^\]]*\]/g, '').split(/\s+/).filter(Boolean).length;
  // Everything below goes to Basecamp, so every text field is checked, not only the letter.
  const copiedJobText = [letter, ...milestones.map((m) => m.name), ...screeningAnswers.map((a) => a.answer)].some((t) => copiesJobText(t, g.job.description));
  const checks: DraftChecks = {
    wordCount, inventedNumbers, priceViolations, milestonePricesReset, droppedCitations: dropped.length, removedLinks, copiedJobText,
    dashesFixed: dashes, spellingFixed: spelling, aiRestriction: { restricted: opts.aiRestricted, overriddenBy: opts.overriddenBy }, regenerated: opts.regenerated,
  };
  const needsRegen = inventedNumbers.length > 0 || priceViolations.length > 0 || wordCount > MAX_WORDS || copiedJobText;
  return { draft: { coverLetter: letter, milestones, screeningAnswers, citations, deliveredBy }, checks, needsRegen };
}

/** Plain-language problems, for the regeneration prompt and the flags list. Never repeats job text. */
export function problemsOf(c: DraftChecks): string[] {
  return [
    ...(c.inventedNumbers.length ? [`These numbers are not in the sources: ${[...new Set(c.inventedNumbers.map((n) => n.number))].join(', ')}. Remove them or cite a source that contains them.`] : []),
    ...(c.priceViolations.length ? [`These prices are not catalog prices: ${[...new Set(c.priceViolations)].join(', ')}. Use a catalog price or ${PRICE_PLACEHOLDER}.`] : []),
    ...(c.wordCount > MAX_WORDS ? [`The cover letter is ${c.wordCount} words; keep it to ${MAX_WORDS}.`] : []),
    ...(c.copiedJobText ? ['The cover letter copies the job post word for word. Describe the client problem in your own words.'] : []),
  ];
}
