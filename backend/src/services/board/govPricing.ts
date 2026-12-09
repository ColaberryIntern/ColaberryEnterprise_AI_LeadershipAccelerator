/**
 * govPricing (GP2 → GP2b → GP2c, CC-20261205-sch1): what counts as PRICING in a gov contract's record, so a viewer who is
 * not an approver never sees it (govProjectRecord.stripPricing, the Needs summary, the Package Brief). Pure.
 *
 * Three questions, each with its over-match guards (the grader's probes, 2026-12-08):
 *   isPricingKey(key)     a JSON key that holds pricing. Words from camelCase / snake_case / kebab / spaces, AND the key
 *                         run together (unitprice, UNITPRICE, totalcost, laborrate, NOTTOEXCEED).
 *                         Not pricing: rate limit / rateLimit, ceiling height, "not to exceed N pages", a bare "value".
 *   isPricingLabel(text)  a document, gap or section title about pricing ("Budget Narrative", "Rates", "NTE").
 *                         Not pricing: "Page limit not to exceed 20 pages", "rate limit of 100 req/s", "Ceiling height".
 *   MONEY                 money inside any string: a sign or code before or after a number ($ € £ ¥ ₹ ＄, USD EUR GBP CAD
 *                         JPY INR AUD NZD CHF CNY MXN), a number with a currency word ("250k dollars", "3 rupees"), or a
 *                         pricing word followed by a number ("Price: 40k", "fee of 40,000").
 *                         Not money: "3 pounds of paper", "rate limit of 100 req/s", "cost of 20 pages".
 * GP2d (grader, 2026-12-08): the word + number branch also takes not to exceed / NTE / ceiling / amount / total /
 * contract|award|estimated|total value / hourly ("NTE: 500,000", "Total: 48,000"), behind the same size guard ("not to exceed
 * 20 pages", "not to exceed 10 MB" stay); the keys total / grandTotal / subtotal / lineTotal are pricing; label fields
 * are matched case-insensitively (Label / LABEL), like the value fields; and a label/value pair that is a SIZE limit
 * keeps its value (see sizeLimitPair).
 * A bare "value" is deliberately NOT a pricing key: extraction and requirements JSON use it for every kind of field, so
 * hiding it would blank most of the record. A value whose LABEL names pricing ({ label: 'Total cost', value: 48000 }) is
 * dropped instead (stripPricing), and money inside any string is still caught by MONEY.
 */
export const PRICING_HIDDEN = '[pricing hidden]';

/** Words that make a KEY pricing (the label list is narrower: amount / dollar alone do not make a title pricing). */
const KEY_WORDS = new Set(['price', 'prices', 'priced', 'pricing', 'cost', 'costs', 'amount', 'amounts', 'amt', 'budget', 'budgets',
  'fee', 'fees', 'dollar', 'dollars', 'usd', 'eur', 'gbp', 'cad', 'jpy', 'inr', 'aud', 'rate', 'rates', 'ceiling', 'ceilings', 'nte',
  'salary', 'salaries', 'compensation', 'wage', 'wages', 'hourly']);
const LABEL_WORDS = new Set(['price', 'prices', 'priced', 'pricing', 'cost', 'costs', 'budget', 'budgets', 'rate', 'rates', 'fee', 'fees',
  'nte', 'ceiling', 'ceilings', 'salary', 'salaries', 'compensation', 'wage', 'wages']);
/** "rate" beside one of these is not money (rate limit, refresh rate, error rate, conversion rate ...). */
const NON_MONEY_RATE = new Set(['limit', 'limits', 'limited', 'limiting', 'limiter', 'refresh', 'frame', 'sample', 'sampling', 'bit', 'baud',
  'error', 'errors', 'success', 'failure', 'conversion', 'response', 'heart', 'retention', 'growth', 'completion', 'pass', 'click',
  'open', 'bounce', 'win', 'req', 'requests', 'request']);
/** "ceiling" beside one of these is the room's ceiling, not a price ceiling. */
const PHYSICAL_CEILING = new Set(['height', 'heights', 'tile', 'tiles', 'fan', 'fans', 'light', 'lights', 'type', 'types', 'mount', 'mounted', 'finish']);
/** A not-to-exceed beside one of these is a size limit, not money. */
const SIZE_UNITS = new Set(['page', 'pages', 'word', 'words', 'character', 'characters', 'char', 'chars', 'minute', 'minutes', 'line', 'lines',
  'slide', 'slides', 'file', 'files', 'attachment', 'attachments', 'mb', 'kb', 'gb', 'length']);

const wordsOf = (s: string): string[] =>
  String(s ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);

/** A word list that names pricing, with the companions that make "rate" and "ceiling" not money. */
function pricingWords(words: readonly string[], set: ReadonlySet<string>): boolean {
  return words.some((w) => {
    if (w === 'rate' || w === 'rates') return !words.some((x) => NON_MONEY_RATE.has(x));
    if (w === 'ceiling' || w === 'ceilings') return !words.some((x) => PHYSICAL_CEILING.has(x));
    return set.has(w);
  });
}

/** Run-together roots (the key lowercased with every separator removed). */
const STRONG_ROOT = /pric(?:e|es|ed|ing)(?!less)|costs?(?!ume)|budgets?|salar(?:y|ies)|compensation|wages?|dollars?|amounts?(?!ed)/;
const COMPOUND = /(?:unit|total|labou?r|hourly|daily|weekly|monthly|annual|yearly|base|bill(?:ing)?|pay|blended|flat|service|setup|licen[cs]e|award|funding|contract)(?:rates?|fees?|amt|ceiling)|(?:rates?|fees?)(?:card|sheet|schedule|table)/;
const NOT_MONEY_COMPACT = /rate(?:limit\w*|s?limit\w*)|ceiling(?:height|tile|fan|light|type)\w*/g;
/** GP2d: a total, run together or not (total, grandTotal, sub_total, LINETOTAL); totalPages is a count, not money. */
const TOTAL_KEY = /^(?:grand|sub|line|net|gross|overall)?totals?$/;
/** GP2e: an award on its own (award, awards, award_value) and a maximum value; awardDate / awardNumber / awardee are not money. */
const AWARD_KEY = /^awards?(?:amount|amt|value|total)?$/;
// GP4 nits (attempt 3): 'maximum value' anywhere (estimatedMaximumValue, totalMaximumValue, 'Estimated maximum value'), and
// the short 'max value' only as the whole key or label, so maxValueLength, sliderMaxValue and maxPages are not money.
const MAX_VALUE = /maximum(?:contract)?value|^max(?:contract)?values?$/;

export function isPricingKey(key: string): boolean {
  const words = wordsOf(key);
  const compact = words.join('');
  const sizeLimit = words.some((w) => SIZE_UNITS.has(w));
  const nte = (/\bnot to exceed\b/.test(words.join(' ')) || compact.includes('nottoexceed')) && !sizeLimit;
  const run = compact.replace(NOT_MONEY_COMPACT, '');
  return pricingWords(words, KEY_WORDS) || nte || STRONG_ROOT.test(run) || COMPOUND.test(run) || TOTAL_KEY.test(compact)
    || AWARD_KEY.test(compact) || MAX_VALUE.test(compact)
    || /(estimated|contract|award|total|annual)[\s_-]?value/i.test(String(key));
}

const SIZE_AFTER = String.raw`\s*\d[\d,.]*\s*(?:pages?|words?|characters?|chars?|minutes?|mins?|hours?|lines?|slides?|files?|attachments?|mb|kb|gb)\b`;
const NTE_MONEY = new RegExp(String.raw`(?:not[\s_-]to[\s_-]exceed|\bnte\b)(?!${SIZE_AFTER})`, 'i');

export function isPricingLabel(s: string): boolean {
  const text = String(s ?? '');
  const words = wordsOf(text);
  const nteCount = (text.match(/not[\s_-]to[\s_-]exceed|\bnte\b/gi) || []).length;
  // "nte" is a pricing word only when it is not a size limit; leave it to NTE_MONEY below.
  const plain = words.filter((w) => w !== 'nte');
  // GP2e: 'Award' alone (or 'Award amount / value / total'), and 'Maximum (contract) value'; 'Award date' is not pricing.
  const award = words.length > 0 && AWARD_KEY.test(words.join(''));
  return pricingWords(plain, LABEL_WORDS) || (nteCount > 0 && NTE_MONEY.test(text)) || award || MAX_VALUE.test(words.join(''));
}

const SYM = String.raw`[$€£¥₹＄]`;
const CODES = 'usd|eur|gbp|cad|jpy|inr|aud|nzd|chf|cny|mxn';
const SCALE = String.raw`(?:\s?(?:k|m|bn|thousand|million|billion)\b)?`;
const NOT_MONEY_UNIT = String.raw`\s*(?:%|percent\b|mb\b|kb\b|gb\b|tb\b|ft\b|feet\b|inch(?:es)?\b|pages?\b|words?\b|characters?\b|chars?\b|minutes?\b|mins?\b|hours?\b|hrs?\b|days?\b|weeks?\b|months?\b|years?\b|req\b|requests?\b|users?\b|seats?\b|points?\b|items?\b|lines?\b|slides?\b|people\b|staff\b)`;
export const MONEY = new RegExp([
  String.raw`${SYM}\s?\d`, // $40, € 40, ¥4000, ＄40
  String.raw`\b(?:${CODES})\s?${SYM}?\d`, // USD 250,000, CAD$40
  String.raw`\d[\d.,]*${SCALE}\s?(?:${CODES}|dollars?|euros?|pounds?(?!\s+of\b)|yen|rupees?)\b`, // 250k dollars, 40.000 EUR, 900 pounds (not "3 pounds of paper")
  String.raw`\d[\d.,]*\s?${SYM}`, // 40.000 €, 40,000€
  // A pricing word, then (":", "=", "-", "of", "is", "was", "at") a number that is not a count of pages, minutes, people ...
  // GP2d: + not to exceed / NTE / ceiling / amount / total / contract|award|estimated|total value / hourly.
  // GP2e: + award / subtotal / totals / max(imum) value ("maximum contract value" is caught by "contract value"), and "per <unit>" between the word and the number.
  String.raw`(?:\b(?:price[ds]?|pricing|costs?|fees?|budget|salary|compensation|wages?|rate|nte|ceiling|amount|totals?|subtotals?|award|hourly|(?:contract|award|estimated|total|max(?:imum)?)\s+value)\b|not[\s_-]to[\s_-]exceed)(?:\s+per\s+[a-z]+)?\s*(?::|=|-|\bof\b|\bis\b|\bwas\b|\bat\b)?\s*${SYM}?\d[\d.,]*(?![\d.,])(?:\s?(?:k|m|bn)\b)?(?!${NOT_MONEY_UNIT})`,
].join('|'), 'i');

/** Fields that NAME a value ({ label: 'Total cost', value: 48000 }) and the fields that carry it (both case-insensitive). */
const LABEL_FIELDS = new Set(['label', 'name', 'field', 'key', 'title', 'question']);
const VALUE_FIELDS = new Set(['value', 'values', 'amount', 'answer', 'number', 'val']);
const NTE_PHRASE = /not[\s_-]to[\s_-]exceed|\bnte\b/gi;
const SIZE_VALUE = new RegExp(`^${SIZE_AFTER}`, 'i');

/**
 * GP2d: is this label/value pair a SIZE limit ({ label: 'Page limit not to exceed', value: 20 }, { label: 'Proposal length not
 * to exceed', value: '20 pages' })? Only when the label is pricing BECAUSE of its not-to-exceed alone (take that phrase out
 * and nothing pricing is left) AND a size is named: a size word in the label (page, words, length ...) or a size unit in the
 * value ("20 pages"). Why an NTE label with a bare number and no size word stays pricing: in a gov record "Not to exceed" +
 * 500000 is almost always the contract's dollar ceiling, and hiding a page count by mistake costs an intern a click, while
 * showing a ceiling by mistake leaks the price.
 */
function sizeLimitPair(label: string, value: unknown): boolean {
  if (!label.match(NTE_PHRASE)) return false;
  const rest = label.replace(NTE_PHRASE, ' ');
  if (isPricingKey(rest) || isPricingLabel(rest)) return false;
  return wordsOf(label).some((w) => SIZE_UNITS.has(w)) || (typeof value === 'string' && SIZE_VALUE.test(value));
}

/** GP2d: the money masked out of a free text (a need's ask / why for a non-approver). */
export const maskMoney = (s: string): string => (MONEY.test(String(s ?? '')) ? PRICING_HIDDEN : s);

/** Deep copy without pricing: pricing keys dropped, money strings hidden, a pricing-labelled value dropped. */
export function stripPricing(v: unknown, depth = 0): unknown {
  if (depth > 40) return null;
  if (typeof v === 'string') return MONEY.test(v) ? PRICING_HIDDEN : v;
  if (Array.isArray(v)) return v.map((x) => stripPricing(x, depth + 1));
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const entries = Object.entries(o);
    const value = entries.find(([k]) => VALUE_FIELDS.has(k.toLowerCase()))?.[1];
    const labelled = entries.some(([f, x]) => LABEL_FIELDS.has(f.toLowerCase()) && typeof x === 'string'
      && (isPricingKey(x) || isPricingLabel(x)) && !sizeLimitPair(x, value));
    const out: Record<string, unknown> = {};
    for (const [k, x] of entries) {
      if (isPricingKey(k) || (labelled && VALUE_FIELDS.has(k.toLowerCase()))) continue;
      out[k] = stripPricing(x, depth + 1);
    }
    return out;
  }
  return v;
}
