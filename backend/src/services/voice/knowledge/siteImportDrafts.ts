/**
 * Voice Studio website import, step 2: turn the pages read (siteCrawl.ts) into DRAFT knowledge answers, and
 * compare them with what the source already holds. Nothing here writes to a knowledge source: an admin
 * approves drafts on the review screen first (siteImportStore.applyDrafts).
 *
 * One model call (the repo default text model, temperature 0, JSON reply, DRAFT_TIMEOUT_MS, no retry: the admin
 * can press Import again). The pages are someone else's words, so they go to the model inside an untrusted
 * block, and the reply is kept only where it holds (keepSupported):
 *   - a fixed shape, at most MAX_DRAFTS answers, titles and answers within the knowledge entry limits;
 *   - each answer cites a page that was actually read;
 *   - every dollar amount and every phone number in an answer appears, exactly, on the page it cites.
 *     A price the model rounded, added up or invented is dropped, never shown for approval;
 *   - and each dollar amount is framed the way the page frames it: a saving ("Save $35", "$20 off") stays a
 *     saving. "Wheel alignment is $35" from a page that only says "Save $35 on wheel alignment" is dropped.
 * Failure classes: ModelUnavailable (timeout or error), ModelReplyInvalid (not the shape). Both leave no drafts.
 */
import crypto from 'crypto';
import { z } from 'zod';
import { untrustedBlock } from '../../factory/govUntrustedText';
import type { CrawledPage } from './siteCrawl';
import { draftFlags } from './siteImportFlags';

export const MAX_DRAFTS = 30;
export const DRAFT_TIMEOUT_MS = 90_000;
export const MAX_OUTPUT_TOKENS = 6000;
export const PROMPT_VERSION = 'voice-site-import-v2';

/** flags: why the admin should read this draft before approving it (siteImportFlags.ts); absent on imports made before flags. */
export interface Draft { id: string; title: string; content: string; url: string; flags?: string[] }
export type DraftState = 'new' | 'changed' | 'same';
export interface ReviewedDraft extends Draft { flags: string[]; state: DraftState; entryId: string | null; applied: boolean }

export type DraftModel = (req: { system: string; user: string; maxTokens: number }, signal: AbortSignal) => Promise<string | null>;

export const SYSTEM = [
  'You turn a business\'s own website pages into short answers a phone receptionist can read aloud to a caller.',
  'Rules:',
  '- Use ONLY facts stated in the pages. If a fact is not on a page, leave it out.',
  '- Each answer cites the url of the ONE page it came from.',
  '- Copy prices, hours, phone numbers and addresses exactly as the page writes them. Never estimate, round, add up or combine prices.',
  '- A discount is not a price. When the page says "save $X", "$X off", a rebate or a coupon amount, say it as a saving ("Save $35 on a wheel alignment"), never as what the service costs.',
  '- Cover what callers ask first: the business name, hours, locations, services, prices and specials, warranties, appointments, payment and financing, policies.',
  `- At most ${MAX_DRAFTS} answers. Title: a short topic (under 80 characters), e.g. "Oil change price". Answer: plain spoken sentences, under 600 characters.`,
  '- Reply with JSON only: {"entries":[{"title":"...","content":"...","url":"..."}]}',
].join('\n');

const Reply = z.object({ entries: z.array(z.object({ title: z.string(), content: z.string(), url: z.string() })).max(200) });

/** The model's user message: each page as url, title and text, inside one untrusted block. Pure with a nonce. */
export function draftUser(pages: readonly CrawledPage[], nonce?: string): { system: string; user: string } {
  const body = pages.map((p) => `URL: ${p.url}\nTITLE: ${p.title}\nTEXT: ${p.text}`).join('\n\n---\n\n');
  const { rule, block } = untrustedBlock(body, nonce);
  return { system: `${SYSTEM}\n${rule}`, user: block };
}

const MONEY = /\$\s?\d[\d,]*(?:\.\d{2})?/g;
const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
const digitsOf = (s: string) => s.replace(/\D/g, '');
const normMoney = (s: string) => s.replace(/[\s,]/g, '');

export type MoneyFraming = 'saving' | 'price';
// Savings words may run into the word before them in page text ("CouponsSave $35"), so no leading \b.
const SAVING_BEFORE = /(?:save|saves|saving|savings|discount|rebate|rebates)\b/gi;
const PRICE_BEFORE = /\b(?:now|only|just|from|starting|starts|priced|price|prices|cost|costs|pay)\b/gi;
const SAVING_AFTER = /^\s*(?:off|discount|savings|rebate)\b/i;
const LOOKBACK = 60;
const lastIndex = (s: string, re: RegExp) => { let at = -1; for (const m of s.matchAll(re)) at = m.index ?? at; return at; };

/**
 * How the text frames the dollar figure at [start, end): a saving when "off" (or similar) follows it, or when the
 * nearest cue before it in the same sentence (up to LOOKBACK characters) is a savings word rather than a price
 * word ("Save up to $80 on brakes ($40 per axle)": $40 is a saving; "Save $10, now $39.99": $39.99 is a price).
 * No cue means a price. Pure.
 */
export function moneyFraming(text: string, start: number, end: number): MoneyFraming {
  if (SAVING_AFTER.test(text.slice(end, end + 20))) return 'saving';
  let back = text.slice(Math.max(0, start - LOOKBACK), start);
  const sentenceEnd = lastIndex(back, /[.!?](?=\s)/g);
  if (sentenceEnd >= 0) back = back.slice(sentenceEnd + 1);
  return lastIndex(back, SAVING_BEFORE) > lastIndex(back, PRICE_BEFORE) ? 'saving' : 'price';
}

const framedMoney = (text: string) => [...text.matchAll(MONEY)].map((m) => `${normMoney(m[0])}|${moneyFraming(text, m.index ?? 0, (m.index ?? 0) + m[0].length)}`);

/** Is every price and phone number in the answer on the cited page, each dollar amount framed as the page frames it? Pure. */
export function figuresSupported(content: string, pageText: string): boolean {
  const pageMoney = new Set(framedMoney(pageText));
  if (framedMoney(content).some((m) => !pageMoney.has(m))) return false;
  const pageDigits = digitsOf(pageText);
  return (content.match(PHONE) ?? []).every((p) => pageDigits.includes(digitsOf(p).slice(-10)));
}

/**
 * The model reply, kept only where it holds (see the header). Titles de-duplicated case-insensitively (first
 * wins). Each draft gets a stable id from its title, so a re-import of an unchanged page gives the same id. Pure.
 */
export function keepSupported(raw: string | null, pages: readonly CrawledPage[]): { drafts: Draft[]; dropped: number } | null {
  let parsed: z.infer<typeof Reply>;
  try { parsed = Reply.parse(JSON.parse(raw ?? '')); } catch { return null; }
  const byUrl = new Map(pages.map((p) => [p.url, p]));
  const seen = new Set<string>();
  const drafts: Draft[] = [];
  let dropped = 0;
  for (const e of parsed.entries) {
    const title = e.title.replace(/\s+/g, ' ').trim().slice(0, 200);
    const content = e.content.replace(/\s+/g, ' ').trim();
    const page = byUrl.get(e.url.trim());
    const key = title.toLowerCase();
    if (!page || title.length < 3 || content.length < 10 || content.length > 4000 || seen.has(key) || !figuresSupported(content, `${page.title} ${page.text}`)
      || drafts.length >= MAX_DRAFTS) { dropped += 1; continue; }
    seen.add(key);
    drafts.push({ id: crypto.createHash('sha256').update(key).digest('hex').slice(0, 16), title, content, url: page.url, flags: draftFlags(content, `${page.title} ${page.text}`) });
  }
  return { drafts, dropped };
}

/** Ask the model for drafts. Throws an error named ModelUnavailable or ModelReplyInvalid. */
export async function draftAnswers(pages: readonly CrawledPage[], model: DraftModel): Promise<{ drafts: Draft[]; dropped: number }> {
  const { system, user } = draftUser(pages);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DRAFT_TIMEOUT_MS);
  let raw: string | null;
  try { raw = await model({ system, user, maxTokens: MAX_OUTPUT_TOKENS }, controller.signal); } catch (e) {
    throw Object.assign(new Error(`model call failed: ${(e as { name?: string })?.name ?? 'Error'}`), { name: 'ModelUnavailable' });
  } finally { clearTimeout(timer); }
  const kept = keepSupported(raw, pages);
  if (!kept) throw Object.assign(new Error('model reply was not the expected shape'), { name: 'ModelReplyInvalid' });
  return kept;
}

/**
 * Compare drafts with the source's ACTIVE entries by title (any case): new (no such title), changed (the title
 * exists with other wording), same (already there word for word). Pure.
 */
export function reviewDrafts(drafts: readonly Draft[], active: ReadonlyArray<{ id: string; title: string; content: string }>, applied: ReadonlySet<string>): ReviewedDraft[] {
  const byTitle = new Map(active.map((e) => [e.title.trim().toLowerCase(), e]));
  return drafts.map((d) => {
    const hit = byTitle.get(d.title.toLowerCase());
    const state: DraftState = !hit ? 'new' : hit.content.trim() === d.content ? 'same' : 'changed';
    return { ...d, flags: d.flags ?? [], state, entryId: hit?.id ?? null, applied: applied.has(d.id) };
  });
}
