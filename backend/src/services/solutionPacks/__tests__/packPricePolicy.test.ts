import { guardReply, SAFE_REPLY, systemPrompt } from '../packDemoPrompt';
import { priceAllowed, pricePolicyOf, priceTokens, pricesPublished, PUBLISHED_PRICE_LINE } from '../packPricePolicy';
import { parsePack, SOLUTION_PACK } from '../packSchema';
import { demoTurn, startDemo } from '../packDemo';
import { draftPack, livePack, readFixture, world } from './memoryPackWorld';

const CID = '7c0e0000-0000-4000-8000-000000000009';

/** price_policy: 'never' (default, unchanged) vs 'published_only' (a price only as the site text publishes it). */
const SITE = 'Sample Spa services. Lip filler from $1,200 per syringe. Facials $95. New clients save 10% on a first facial.';
const raw = (text: string) => JSON.stringify({ reply: text, urgent: false });
const SETTINGS = { agency: 'Sample Spa', agent_first_name: 'Robin', website: null, city: 'Sampletown', office_hours: null, office_hours_source: null, lines: [], persona: 'alex', summary_email: null };
const NOW = new Date('2027-01-11T16:00:00Z');

describe('pack schema', () => {
  it('an existing pack without price_policy still validates and reads as never', () => {
    const pack = parsePack(readFixture('insurance.draft.example.json'));
    expect(pack.price_policy).toBeUndefined();
    expect(pricePolicyOf(pack)).toBe('never');
  });
  it('accepts both policies and refuses anything else', () => {
    const base = readFixture('insurance.draft.example.json') as Record<string, unknown>;
    expect(parsePack({ ...base, price_policy: 'published_only' }).price_policy).toBe('published_only');
    expect(parsePack({ ...base, price_policy: 'never' }).price_policy).toBe('never');
    expect(SOLUTION_PACK.safeParse({ ...base, price_policy: 'always' }).success).toBe(false);
  });
});

describe('priceTokens and pricesPublished', () => {
  it('normalizes separators, decimals, units and percentages', () => {
    expect(priceTokens('$1,200 or $1200.00 or 1200 dollars')).toEqual(['$1200']);
    expect(priceTokens('$12.50 a unit, 20 % off')).toEqual(['$12.5', '20%']);
    expect(priceTokens('call 555-0100 tomorrow')).toEqual([]);
  });
  it('a reply with no price is always fine; a priced one needs every token on the site', () => {
    expect(pricesPublished('What day works for you?', null)).toBe(true);
    expect(pricesPublished('Lip filler starts at $1200 per syringe.', SITE)).toBe(true);
    expect(pricesPublished('Facials are $95 and new clients save 10%.', SITE)).toBe(true);
    expect(pricesPublished('Facials are $85.', SITE)).toBe(false);
    expect(pricesPublished('Facials are $95, filler is $900.', SITE)).toBe(false);
    expect(pricesPublished('Facials are $95.', null)).toBe(false);
    expect(pricesPublished('Facials are $95.', '')).toBe(false);
  });
  it('never allows a price under never, whatever the site says', () => {
    expect(priceAllowed('never', 'Facials are $95.', SITE)).toBe(false);
    expect(priceAllowed('never', 'What day works?', SITE)).toBe(true);
  });
});

describe('guardReply under each policy', () => {
  const never = draftPack();
  const published = draftPack({ price_policy: 'published_only' });

  it('never: unchanged, a price is refused with or without site text', () => {
    expect(guardReply(raw('Facials are $95.'), never)).toMatchObject({ reply: SAFE_REPLY, refused: 'price' });
    expect(guardReply(raw('Facials are $95.'), never, SITE)).toMatchObject({ reply: SAFE_REPLY, refused: 'price' });
  });
  it('published_only: a published price passes', () => {
    expect(guardReply(raw('Facials are $95 here, and the provider confirms the final price at your consult.'), published, SITE))
      .toEqual({ reply: 'Facials are $95 here, and the provider confirms the final price at your consult.', urgent: false, refused: null });
    expect(guardReply(raw('Lip filler is listed from $1200 per syringe.'), published, SITE).refused).toBeNull();
  });
  it('published_only: an unpublished price is refused', () => {
    expect(guardReply(raw('Facials are $75.'), published, SITE)).toMatchObject({ reply: SAFE_REPLY, refused: 'price' });
  });
  it('published_only: a mixed reply (one published, one not) is refused', () => {
    expect(guardReply(raw('Facials are $95 and filler is $600.'), published, SITE).refused).toBe('price');
  });
  it('published_only: no site text means any price is refused', () => {
    expect(guardReply(raw('Facials are $95.'), published).refused).toBe('price');
    expect(guardReply(raw('Facials are $95.'), published, null).refused).toBe('price');
  });
  it('published_only still applies every other guard', () => {
    expect(guardReply(raw('Facials are $95, a cheaper option.'), published, SITE).refused).toBe('banned_phrase');
  });
  it('is idempotent: the same reply and site text give the same verdict', () => {
    const r = raw('Facials are $95.');
    expect(guardReply(r, published, SITE)).toEqual(guardReply(r, published, SITE));
  });
});

describe('demoTurn threads the demo site text into the guard', () => {
  let spies: jest.SpyInstance[] = [];
  beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
  afterEach(() => spies.forEach((s) => s.mockRestore()));

  async function turnWith(policy: 'never' | 'published_only', text: string) {
    const w = world([livePack({ price_policy: policy })]);
    w.pages.set('https://spa.example.com/', { url: 'https://spa.example.com/', title: 'Sample Spa', description: '', text: SITE });
    const pack = w.packs.rows[0];
    const s = await w.sessionRows.insert({ field_lead_source_id: w.sources.rows[0].id, correlation_id: CID });
    await startDemo(pack, s.id, { ...SETTINGS, persona: pack.personas[0].key, website: 'https://spa.example.com' }, CID, w.demo);
    w.model.next.push(raw(text));
    return demoTurn(pack, s.id, { history: [], message: 'How much is a facial?' }, CID, w.demo);
  }

  it('published_only: a price from the site reaches the visitor; one not on it does not', async () => {
    expect(await turnWith('published_only', 'Facials are $95.')).toMatchObject({ status: 'ok', reply: 'Facials are $95.', guarded: false });
    expect(await turnWith('published_only', 'Facials are $70.')).toMatchObject({ status: 'ok', reply: SAFE_REPLY, guarded: true });
  });
  it('never: the same published price is still refused', async () => {
    expect(await turnWith('never', 'Facials are $95.')).toMatchObject({ status: 'ok', reply: SAFE_REPLY, guarded: true });
  });
});

describe('system prompt', () => {
  it('never: no price line (unchanged)', () => {
    expect(systemPrompt(draftPack(), SETTINGS, { text: null, status: 'none' }, NOW, 'n')).not.toContain(PUBLISHED_PRICE_LINE);
  });
  it('published_only: one line saying prices only as published, with the consult caveat', () => {
    const p = systemPrompt(draftPack({ price_policy: 'published_only' }), SETTINGS, { text: SITE, status: 'read' }, NOW, 'n');
    expect(p).toContain(PUBLISHED_PRICE_LINE);
    expect(PUBLISHED_PRICE_LINE).toMatch(/only exactly as the website text publishes it.*consult/);
  });
  it('the never prompt is byte-identical with or without an explicit never', () => {
    expect(systemPrompt(draftPack({ price_policy: 'never' }), SETTINGS, { text: null, status: 'none' }, NOW, 'n'))
      .toBe(systemPrompt(draftPack(), SETTINGS, { text: null, status: 'none' }, NOW, 'n'));
  });
});
