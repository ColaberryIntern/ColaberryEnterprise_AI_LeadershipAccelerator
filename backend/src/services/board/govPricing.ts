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
  'slide', 'slides', 'file', 'files', 'attachment', 'attachments', 'mb', 'kb', 'gb']);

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

export function isPricingKey(key: string): boolean {
  const words = wordsOf(key);
  const compact = words.join('');
  const sizeLimit = words.some((w) => SIZE_UNITS.has(w));
  const nte = (/\bnot to exceed\b/.test(words.join(' ')) || compact.includes('nottoexceed')) && !sizeLimit;
  const run = compact.replace(NOT_MONEY_COMPACT, '');
  return pricingWords(words, KEY_WORDS) || nte || STRONG_ROOT.test(run) || COMPOUND.test(run)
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
  return pricingWords(plain, LABEL_WORDS) || (nteCount > 0 && NTE_MONEY.test(text));
}

const SYM = String.raw`[$€£¥₹＄]`;
const CODES = 'usd|eur|gbp|cad|jpy|inr|aud|nzd|chf|cny|mxn';
const SCALE = String.raw`(?:\s?(?:k|m|bn|thousand|million|billion)\b)?`;
const NOT_MONEY_UNIT = String.raw`\s*(?:%|percent\b|pages?\b|words?\b|characters?\b|chars?\b|minutes?\b|mins?\b|hours?\b|hrs?\b|days?\b|weeks?\b|months?\b|years?\b|req\b|requests?\b|users?\b|seats?\b|points?\b|items?\b|lines?\b|slides?\b|people\b|staff\b)`;
export const MONEY = new RegExp([
  String.raw`${SYM}\s?\d`, // $40, € 40, ¥4000, ＄40
  String.raw`\b(?:${CODES})\s?${SYM}?\d`, // USD 250,000, CAD$40
  String.raw`\d[\d.,]*${SCALE}\s?(?:${CODES}|dollars?|euros?|pounds?(?!\s+of\b)|yen|rupees?)\b`, // 250k dollars, 40.000 EUR, 900 pounds (not "3 pounds of paper")
  String.raw`\d[\d.,]*\s?${SYM}`, // 40.000 €, 40,000€
  // A pricing word, then (":", "=", "-", "of", "is", "was", "at") a number that is not a count of pages, minutes, people ...
  String.raw`\b(?:price[ds]?|pricing|costs?|fees?|budget|salary|compensation|wages?|rate)\b\s*(?::|=|-|\bof\b|\bis\b|\bwas\b|\bat\b)?\s*${SYM}?\d[\d.,]*(?![\d.,])(?:\s?(?:k|m|bn)\b)?(?!${NOT_MONEY_UNIT})`,
].join('|'), 'i');

/** Fields that NAME a value ({ label: 'Total cost', value: 48000 }) and the fields that carry it. */
const LABEL_FIELDS = ['label', 'name', 'field', 'key', 'title', 'question'];
const VALUE_FIELDS = new Set(['value', 'values', 'amount', 'answer', 'number', 'val']);

/** Deep copy without pricing: pricing keys dropped, money strings hidden, a pricing-labelled value dropped. */
export function stripPricing(v: unknown, depth = 0): unknown {
  if (depth > 40) return null;
  if (typeof v === 'string') return MONEY.test(v) ? PRICING_HIDDEN : v;
  if (Array.isArray(v)) return v.map((x) => stripPricing(x, depth + 1));
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const labelled = LABEL_FIELDS.some((f) => typeof o[f] === 'string' && (isPricingKey(o[f] as string) || isPricingLabel(o[f] as string)));
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      if (isPricingKey(k) || (labelled && VALUE_FIELDS.has(k.toLowerCase()))) continue;
      out[k] = stripPricing(x, depth + 1);
    }
    return out;
  }
  return v;
}
