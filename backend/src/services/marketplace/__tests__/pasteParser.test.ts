/** MK1.3 paste parser: fixed, hourly and JSON export; missing fields stay null; bad input is a 400-class error. */
import {
  parsePaste, parsePastedText, parseJsonExport, parseBudget, parseProposals, parsePostedAt, parseClient, parseSkills,
  upworkJobId, contentHash, PasteParseError, MAX_INPUT, toAmount,
} from '../pasteParser';
import { NOW, FIXED_URL, FIXED_TEXT, HOURLY_TEXT, LABELLED_BUDGET_TEXT, JSON_EXPORT } from './fixtures/pastedJobs';

const HOUR = 3_600_000;

describe('fixed-price paste (Upwork URL)', () => {
  const p = parsePastedText({ url: FIXED_URL, text: FIXED_TEXT }, NOW);
  it('yields title, budget 5000 fixed, skills and posted_at', () => {
    expect(p.title).toBe('Build an AI intake agent for a clinic front desk');
    expect(p).toMatchObject({ budgetType: 'fixed', budgetMin: 5000, budgetMax: 5000 });
    expect(p.skills).toEqual(['Python', 'LLM', 'RAG', 'Twilio']);
    expect(p.postedAt).toEqual(new Date(NOW.getTime() - 2 * HOUR));
  });
  it('takes the low end of the proposals range and reads the client signals', () => {
    expect(p.proposalsCount).toBe(10);
    expect(p.client).toEqual({ payment_verified: true, total_spent: 12000, hire_rate: 80, jobs_posted: 24, reviews: 4.9 });
  });
  it('uses the Upwork ~id as source_job_id, and the source is upwork', () => {
    expect(p.source).toBe('upwork');
    expect(p.sourceJobId).toBe('~01abc234def567');
  });
  it('keeps the original paste as raw and the full text as the description', () => {
    expect(p.description).toBe(FIXED_TEXT);
    expect(p.raw).toMatchObject({ kind: 'paste', url: FIXED_URL });
  });
});

describe('hourly paste (no URL)', () => {
  const p = parsePastedText({ text: HOURLY_TEXT }, NOW);
  it('yields budget_type hourly with 40 and 60', () => {
    expect(p).toMatchObject({ budgetType: 'hourly', budgetMin: 40, budgetMax: 60 });
  });
  it('reads "Less than 5" proposals as 0, unverified payment, pipe-separated skills, days ago', () => {
    expect(p.proposalsCount).toBe(0);
    expect(p.client).toEqual({ payment_verified: false });
    expect(p.skills).toEqual(['Python', 'Evaluation', 'MLOps']);
    expect(p.postedAt).toEqual(new Date(NOW.getTime() - 3 * 24 * HOUR));
  });
  it('with no URL the id is a content hash and the source is manual', () => {
    expect(p.source).toBe('manual');
    expect(p.sourceJobId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(p.url).toBeNull();
  });
});

describe('budget variants', () => {
  it.each([
    ['$40-$60/hr', 'hourly', 40, 60], ['$40.00 - $60.00 per hour', 'hourly', 40, 60], ['$35 to $50 hourly', 'hourly', 35, 50],
    ['Hourly range: $25 - $45', 'hourly', 25, 45], ['$75/hr', 'hourly', 75, 75], ['Budget: 2,500', 'fixed', 2500, 2500],
    ['Budget: $5k', 'fixed', 5000, 5000], ['Fixed price $5,000', 'fixed', 5000, 5000],
  ])('%s -> %s %p-%p', (line, type, min, max) => {
    expect(parseBudget([line])).toEqual({ budgetType: type, budgetMin: min, budgetMax: max });
  });
  it('a labelled budget with "Posted yesterday" (fixture)', () => {
    const p = parsePastedText({ text: LABELLED_BUDGET_TEXT }, NOW);
    expect(p).toMatchObject({ budgetType: 'fixed', budgetMin: 2500, postedAt: new Date(NOW.getTime() - 24 * HOUR) });
  });
  it('a budget written in words stays null (never guessed, never throws)', () => {
    expect(parseBudget(['Budget: five thousand dollars'])).toEqual({ budgetType: 'unknown', budgetMin: null, budgetMax: null });
    expect(parseBudget(['Fixed price, around five thousand'])).toEqual({ budgetType: 'fixed', budgetMin: null, budgetMax: null });
  });
  it('a client\'s total spent is never read as the job budget', () => {
    expect(parseBudget(['Fixed-price', '$12K+ total spent'])).toEqual({ budgetType: 'fixed', budgetMin: null, budgetMax: null });
  });
  it('the client panel\'s "avg hourly rate paid" never turns a fixed job hourly (verifier finding)', () => {
    const p = parsePastedText({ text: `Job\nFixed-price\n$5,000\n$35.00 /hr avg hourly rate paid\n$50K+ total spent` }, NOW);
    expect(p).toMatchObject({ budgetType: 'fixed', budgetMin: 5000, budgetMax: 5000 });
    expect(p.client).toMatchObject({ total_spent: 50000 });
  });
  it('an amount-only line beats a $ figure in the description prose', () => {
    const p = parsePastedText({ text: 'Bookkeeping bot\nWe pay $200 a month for the tool today.\nFixed-price\n$3,000' }, NOW);
    expect(p).toMatchObject({ budgetType: 'fixed', budgetMin: 3000 });
  });
  it('"work 4/5 days a week" is not a review score; "4.8 of 5 reviews" is', () => {
    expect(parseClient(['Work 4/5 days a week'])).toBeNull();
    expect(parseClient(['4.8 of 5 reviews'])).toEqual({ reviews: 4.8 });
  });
  it('toAmount handles commas and k/m suffixes', () => {
    expect(toAmount('1.2', 'k')).toBe(1200); expect(toAmount('2', 'M')).toBe(2_000_000); expect(toAmount('5,000')).toBe(5000);
  });
});

describe('missing fields stay null and never throw', () => {
  const p = parsePastedText({ text: 'Just a title and nothing else' }, NOW);
  it('fills only what it can', () => {
    expect(p).toMatchObject({
      title: 'Just a title and nothing else', budgetType: 'unknown', budgetMin: null, budgetMax: null,
      skills: [], proposalsCount: null, postedAt: null, client: null,
    });
  });
  it('each field parser returns its empty value on unrelated text', () => {
    const lines = ['nothing here'];
    expect(parseProposals(lines)).toBeNull(); expect(parsePostedAt(lines, NOW)).toBeNull();
    expect(parseClient(lines)).toBeNull(); expect(parseSkills(lines)).toEqual([]);
  });
});

describe('failure: unusable input is a PasteParseError (400 at the route)', () => {
  it.each(['', '   \n  ', null, undefined])('empty text %p', (text) => {
    expect(() => parsePastedText({ text: text as string }, NOW)).toThrow(PasteParseError);
  });
  it.each(['not a url', 'javascript:alert(1)', 'ftp://example.com/job', 'www.upwork.com/jobs/~01abc234def567'])('non-http url %p', (url) => {
    expect(() => parsePastedText({ url, text: FIXED_TEXT }, NOW)).toThrow('http(s)');
  });
  it.each(['{not json', '[1,2]', '"a string"', JSON.stringify({ description: 'no title' })])('bad JSON export %p', (json) => {
    expect(() => parseJsonExport(json)).toThrow(PasteParseError);
  });
});

describe('JSON export', () => {
  it('maps snake_case fields, the platform id and client signals', () => {
    const p = parsePaste({ json: JSON_EXPORT }, NOW);
    expect(p).toMatchObject({
      source: 'upwork', sourceJobId: '~09fedcba7654321', title: 'Chatbot for a property manager',
      budgetType: 'fixed', budgetMin: 3000, budgetMax: 3000, skills: ['LLM', 'Retrieval'], proposalsCount: 7,
      postedAt: new Date('2026-12-05T09:30:00Z'),
      client: { payment_verified: true, country: 'US', total_spent: 8000, hire_rate: 60, jobs_posted: 11, reviews: 4.7 },
    });
  });
  it('accepts the export as a JSON string and as camelCase', () => {
    const p = parsePaste({ json: JSON.stringify({ title: 'T', budgetType: 'hourly', budgetMin: 30, budgetMax: '45', proposalsCount: 3 }) }, NOW);
    expect(p).toMatchObject({ source: 'manual', budgetType: 'hourly', budgetMin: 30, budgetMax: 45, proposalsCount: 3 });
    expect(p.sourceJobId).toMatch(/^sha256:/);
  });
});

describe('boundaries', () => {
  it('caps input at 100,000 characters and still parses', () => {
    const long = `Big job\nBudget: 1,000\n${'x'.repeat(MAX_INPUT * 2)}`;
    const p = parsePastedText({ text: long }, NOW);
    expect(p.description!.length).toBe(MAX_INPUT);
    expect(p.budgetMin).toBe(1000);
  });
  it('an over-long JSON string export is refused', () => {
    expect(() => parseJsonExport(' '.repeat(MAX_INPUT + 1))).toThrow('over');
  });
  it('unicode text survives (title, skills, en dash in an hourly range)', () => {
    const p = parsePastedText({ text: 'Agente de IA para clínica 🤖\nSkills: Español, Análisis\n$30–$45/hr' }, NOW);
    expect(p.title).toBe('Agente de IA para clínica 🤖');
    expect(p.skills).toEqual(['Español', 'Análisis']);
    expect(p).toMatchObject({ budgetType: 'hourly', budgetMin: 30, budgetMax: 45 });
  });
  it('a pathological line does not hang the parser (fixed patterns, long lines skipped)', () => {
    const evil = `$${'1,'.repeat(5000)}\n${'$1 - '.repeat(3000)}`;
    const t0 = Date.now();
    parsePastedText({ text: `Title\n${evil}` }, NOW);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe('identity', () => {
  it('upworkJobId reads the ~id with or without a trailing slash, and null when absent', () => {
    expect(upworkJobId(new URL('https://www.upwork.com/jobs/Some-title_~01abc234def567'))).toBe('~01abc234def567');
    expect(upworkJobId(new URL('https://www.upwork.com/jobs/~01abc234def567/'))).toBe('~01abc234def567');
    expect(upworkJobId(new URL('https://www.upwork.com/nx/search/jobs/'))).toBeNull();
  });
  it('the content hash ignores whitespace, case, query string and trailing slash (same paste = same id)', () => {
    const a = contentHash(new URL('https://Example.com/job/1/?utm=x'), 'Hello   World');
    const b = contentHash(new URL('https://example.com/job/1'), 'hello world');
    expect(a).toBe(b);
    expect(contentHash(null, 'hello world')).not.toBe(a);
  });
  it('a non-Upwork URL uses the hash and the platform from the host', () => {
    const p = parsePastedText({ url: 'https://www.freelancer.com/projects/ai-bot', text: 'AI bot' }, NOW);
    expect(p.source).toBe('freelancer');
    expect(p.sourceJobId).toMatch(/^sha256:/);
  });
});
