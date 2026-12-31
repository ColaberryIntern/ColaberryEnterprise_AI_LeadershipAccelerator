/**
 * Voice Studio website import: "needs a look" flags on a draft. A flag never drops a draft (figuresSupported in
 * siteImportDrafts.ts does that for prices and phone numbers); it moves the draft to the top of the review
 * screen, unticked, with the reason in words, so the admin reads it before approving. What is flagged:
 *   - a number in the answer that is not on its page ("24/7", "3,500 locations"): the model may have made it up;
 *   - a dollar amount the page gives as "up to $X" that the answer states without "up to" ("$80 off" from
 *     "save up to $80"). Flagged even when the page also shows the figure flat: a flag only asks for a look.
 * What is NOT caught: a name or word that is not on the page ("VISA"), wording that changes a meaning without a
 * number. Those still need the admin's eye; the screen says so. Pure.
 */

// Any number that is not part of a price: digits, optionally joined by , . / : ("2,100", "24/7", "3.5", "8:00").
const NUMBER = /(?<![$\d.,])\d+(?:[,./:]\d+)*/g;
const MONEY = /\$\s?\d[\d,]*(?:\.\d{2})?/g;
const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
const norm = (s: string) => s.toLowerCase().replace(/,/g, '').replace(/\s+/g, ' ');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const MAX_FLAGS = 3;

/** The reasons a draft needs a look, in plain words; empty when none. At most MAX_FLAGS. */
export function draftFlags(content: string, pageText: string): string[] {
  const page = norm(pageText);
  const flags: string[] = [];
  const bare = content.replace(MONEY, ' ').replace(PHONE, ' ');
  for (const m of new Set(bare.match(NUMBER) ?? [])) {
    if (!page.includes(norm(m))) flags.push(`"${m}" is not on its page.`);
  }
  for (const m of content.matchAll(MONEY)) {
    const fig = norm(m[0]).replace(/\s/g, '');
    const saysUpTo = /up\s+to\s*$/i.test(content.slice(Math.max(0, (m.index ?? 0) - 12), m.index ?? 0));
    if (!saysUpTo && new RegExp(`up to ?${escape(fig)}(?![\\d.])`).test(page)) flags.push(`The page says "up to ${m[0].replace(/\s/g, '')}".`);
  }
  return [...new Set(flags)].slice(0, MAX_FLAGS);
}
