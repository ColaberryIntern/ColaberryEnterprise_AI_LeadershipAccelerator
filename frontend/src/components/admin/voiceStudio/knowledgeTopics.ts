/**
 * Knowledge answers grouped by what a caller asks about, for the review and answers lists. Deterministic: the
 * title decides; the answer text counts only for a dollar figure (a price or special), because answer wording
 * misleads ("Mavis offers same-day installation at most locations" is a service, not hours). Display only: a
 * topic never changes what an agent finds on a call (that is the keyword search over title and answer).
 */
export const TOPICS = ['Prices & specials', 'Hours & locations', 'Services', 'Policies & payment', 'Booking & contact', 'Car-care tips'] as const;
export type Topic = typeof TOPICS[number];

// Checked in this order, so "Price match guarantee" is a policy and "Oil change frequency" a tip, not a price.
const RULES: ReadonlyArray<[Topic, RegExp]> = [
  ['Car-care tips', /\b(frequency|how often|interval|maintenance tips?|recommended)\b/i],
  ['Policies & payment', /\b(warrant(y|ies)|guarantee|payment|pay|financ(e|ing)|credit|polic(y|ies)|refunds?|returns?)\b/i],
  ['Prices & specials', /(\$|\b(prices?|costs?|save|savings|discounts?|deals?|offers?|coupons?|specials?|rebates?|promotions?|free)\b)/i],
  ['Hours & locations', /\b(hours?|open|closed?|locations?|address|directions|parking|states?)\b/i],
  ['Booking & contact', /\b(appointments?|schedul(e|ing)|book(ing)?|walk[- ]?ins?|contact|phone|call|email|name|about)\b/i],
];

/** The topic of one answer. Services when nothing else fits. Pure. */
export function topicOf(title: string, content: string): Topic {
  for (const [topic, re] of RULES) if (re.test(title)) return topic;
  return /\$\s?\d/.test(content) ? 'Prices & specials' : 'Services';
}

/** Items grouped by topic, in TOPICS order, empty groups left out, items keeping their order. Pure. */
export function groupByTopic<T extends { title: string; content: string }>(items: readonly T[]): Array<{ topic: Topic; items: T[] }> {
  const by = new Map<Topic, T[]>();
  for (const it of items) { const t = topicOf(it.title, it.content); by.set(t, [...(by.get(t) ?? []), it]); }
  return TOPICS.filter((t) => by.has(t)).map((topic) => ({ topic, items: by.get(topic)! }));
}
