/**
 * A pack's price policy (Solution Packs, med spa pack, 2026-12-30). PURE: no I/O.
 *
 * 'never' (the default when a pack has no price_policy, so every existing pack behaves exactly as before): the demo
 * never states a price, and guardReply refuses any reply that matches PRICE_PATTERN.
 *
 * 'published_only' (a med spa may publish "Botox from $N a unit" on its own site): the demo may repeat a price ONLY as
 * the visitor's website text publishes it. guardReply then lets a priced reply through when EVERY price token in it
 * also appears in the site text, and refuses anything else.
 *
 * Price tokens are normalized so "$1,200", "$1200" and "1200 dollars" compare equal, and "$12.50" equals "$12.5";
 * percentages keep their "%" ("20 %" equals "20%"). A price-by-the-unit is a dollar token too ("$12 a unit" is "$12").
 *
 * Fails CLOSED: no site text, a reply token missing from the site, or a reply PRICE_PATTERN flags but no token can be
 * read from, all count as NOT published. What this does NOT handle: it does not check that the price is attached to
 * the same treatment the site attaches it to ("$12" published for one service and quoted for another passes), and it
 * does not read written-out numbers ("twelve dollars"), which PRICE_PATTERN does not flag either. The acceptance
 * checks and the pack's own hard rules cover the wording; this is the deterministic floor.
 */
export const PRICE_POLICIES = ['never', 'published_only'] as const;
export type PricePolicy = (typeof PRICE_POLICIES)[number];

/** The policy a pack runs on: 'never' when the field is absent. */
export const pricePolicyOf = (pack: { price_policy?: PricePolicy }): PricePolicy => pack.price_policy ?? 'never';

/** The one prompt line 'published_only' adds; the pack's hard rules carry the full wording. */
export const PUBLISHED_PRICE_LINE = 'Prices: share a price only exactly as the website text publishes it, and say the final price is confirmed at the consult. Never state any other price, discount or special.';

/** The same shapes PRICE_PATTERN flags, read out as values. Kept in step with PRICE_PATTERN in packDemoPrompt.ts. */
export const PRICE_SHAPE = /\$\s?\d|\d\s?%|\b\d[\d,.]*\s?(dollars|bucks|per month|a month|\/mo)\b/i;
const DOLLAR = /\$\s?(\d[\d,]*(?:\.\d+)?)/g;
const PERCENT = /(\d[\d,]*(?:\.\d+)?)\s?%/g;
const UNIT = /\b(\d[\d,.]*)\s?(?:dollars|bucks|per month|a month|\/mo)\b/gi;

/** "1,200.00" -> "1200", "12.50" -> "12.5", "99." -> "99". */
function normalizeNumber(raw: string): string {
  let n = raw.replace(/,/g, '').replace(/\.+$/, '');
  if (n.includes('.')) n = n.replace(/0+$/, '').replace(/\.$/, '');
  return n;
}

/** Every price token in a text, normalized ("$1200", "20%"), in order of appearance, duplicates removed. */
export function priceTokens(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(DOLLAR)) out.add(`$${normalizeNumber(m[1])}`);
  for (const m of text.matchAll(PERCENT)) out.add(`${normalizeNumber(m[1])}%`);
  for (const m of text.matchAll(UNIT)) out.add(`$${normalizeNumber(m[1])}`);
  return [...out];
}

/**
 * True when every price in `text` is one the site text publishes. A text with no price is trivially true; a priced
 * text with no site text is false.
 */
export function pricesPublished(text: string, siteText: string | null | undefined): boolean {
  if (!PRICE_SHAPE.test(text)) return true;
  const tokens = priceTokens(text);
  if (!siteText || tokens.length === 0) return false;
  const published = new Set(priceTokens(siteText));
  return tokens.every((t) => published.has(t));
}

/** Whether a priced reply may stand under this policy. */
export function priceAllowed(policy: PricePolicy, reply: string, siteText: string | null | undefined): boolean {
  if (!PRICE_SHAPE.test(reply)) return true;
  return policy === 'published_only' && pricesPublished(reply, siteText);
}
