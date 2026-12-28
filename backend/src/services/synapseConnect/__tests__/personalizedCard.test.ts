import {
  ASKED, assertRecipientSafe, buildRecipientCard, CARD_DAYS, CARD_TOKEN, cardExpiry, contentHash, entryFor, findPrivateFields,
  isPrivateKey, mintCardToken, OFFERING_LABEL, planCard, PREPARED_BY, raisedOpportunities, RecipientPayloadError, TALKED, type CardInput,
} from '../personalizedCard';
import { offeringFit } from '../offeringFit';
import { ORIGIN_LABEL, type Statement } from '../contactResearch';

const st = (text: string, origin: Statement['origin']): Statement => ({ text, origin, label: ORIGIN_LABEL[origin], page: origin === 'website' ? 'https://x.example/' : null });
const NOTE = 'Loses money on change orders. Estimating team is overwhelmed. Thinks their partner is the real decision maker.';
const contact = { name: 'James Okafor', company: 'Richardson Construction Group', industry_id: 'construction', interests: [] as string[] };
const input = (over: Partial<CardInput> = {}): CardInput => ({
  contact,
  metAt: 'the DFW Business Leadership Summit',
  statements: [st('Loses money on change orders', 'told'), st('Estimating team is overwhelmed', 'told'), st('Owner at Richardson Construction Group', 'card'),
    st('Builds tilt-wall warehouses and follows up with customers by phone', 'website'), st('Change orders often go unbilled', 'assumption')],
  fit: offeringFit({ title: 'Owner', company: contact.company, interests: [], note: NOTE }),
  ...over,
});

describe('buildRecipientCard: the card one contact opens', () => {
  it('greets by first name, names where they met and their company, and ends with who prepared it', () => {
    const { card } = buildRecipientCard(input());
    expect(card.greeting).toBe('Great meeting you, James.');
    expect(card.intro).toBe('I enjoyed our conversation at the DFW Business Leadership Summit. I put together a few ideas for how AI could help Richardson Construction Group.');
    expect(card.company).toBe('Richardson Construction Group');
    expect(card.preparedBy).toBe(PREPARED_BY);
  });

  it('lists three opportunities: what they raised, in the order raised, tagged "We talked about this"; the rest "Common in construction"', () => {
    const { card, topics } = buildRecipientCard(input());
    expect(card.opportunities.map((o) => o.key)).toEqual(['construction.change_order_capture', 'construction.faster_estimates', 'construction.consistent_follow_up']);
    expect(card.opportunities.map((o) => o.tag)).toEqual([TALKED, TALKED, 'Common in construction']);
    expect(topics).toEqual(['change orders', 'estimating']);
  });

  it('reads only what they told Ali: a website or assumption line never makes an opportunity "We talked about this"', () => {
    const { card, topics } = buildRecipientCard(input({ statements: [st('Builds warehouses and follows up with customers by phone', 'website'), st('Change orders go unbilled', 'assumption')] }));
    expect(card.opportunities.every((o) => o.tag === 'Common in construction')).toBe(true);
    expect(topics).toEqual([]);
  });

  it('an unknown or missing industry uses the general library and says "Common in your industry", never a guessed industry', () => {
    for (const industry_id of [null, 'aerospace', 'general']) {
      const { card } = buildRecipientCard(input({ contact: { ...contact, industry_id }, statements: [] }));
      expect(card.industryName).toBeNull();
      expect(card.opportunities).toHaveLength(3);
      expect(card.opportunities.every((o) => o.tag === 'Common in your industry')).toBe(true);
      expect(entryFor(industry_id).id).toBe('general');
    }
  });

  it('more ways: the four other offerings, a stated interest first with the only reason shown, then by fit', () => {
    const { card } = buildRecipientCard(input({ contact: { ...contact, interests: ['partnership'] } }));
    expect(card.moreWays).toHaveLength(4);
    expect(card.moreWays[0]).toEqual({ offering: 'partnership', label: OFFERING_LABEL.partnership, reason: ASKED });
    expect(card.moreWays.slice(1).every((w) => w.reason === null)).toBe(true);
    expect(card.moreWays.map((w) => w.offering)).not.toContain('ai_for_business');
    const plain = buildRecipientCard(input()).card.moreWays.map((w) => w.offering);
    expect(plain[0]).toBe('training');
  });

  it('boundary: no name, no company, no source still builds a sensible card', () => {
    const { card } = buildRecipientCard(input({ contact: { name: '  ', company: null, industry_id: null, interests: [] }, metAt: null, statements: [] }));
    expect(card.greeting).toBe('Great meeting you.');
    expect(card.intro).toBe('I enjoyed our conversation. I put together a few ideas for how AI could help your team.');
    expect(card.firstName).toBeNull();
  });

  it('idempotent: the same input builds the same card', () => {
    expect(buildRecipientCard(input())).toEqual(buildRecipientCard(input()));
  });

  it('raisedOpportunities quotes the whole words they used, not the library stem', () => {
    const r = raisedOpportunities(entryFor('construction'), 'We are slow at estimating and we keep missing change orders');
    expect(r.map((x) => x.keyword)).toEqual(['estimating', 'change orders']);
  });
});

describe('the recipient payload never carries the note, fit or score', () => {
  it('the built card passes the no-private-fields check, with the note itself as the probe', () => {
    const { card } = buildRecipientCard(input());
    expect(findPrivateFields(card, NOTE)).toEqual([]);
    expect(() => assertRecipientSafe(card, NOTE)).not.toThrow();
    const text = JSON.stringify(card);
    for (const leak of ['partner is the real decision maker', 'high', 'possible', 'Owner at', 'tilt-wall', 'unbilled']) expect(text.toLowerCase()).not.toContain(leak.toLowerCase());
  });

  it.each([
    ['fit', { fit: { role: 'Investor' } }],
    ['fit alone', { fit: 'High' }],
    ['fit_ratings', { fit_ratings: [] }],
    ['fitRatings', { fitRatings: [] }],
    ['level', { moreWays: [{ offering: 'fde', level: 'high' }] }],
    ['rank', { rank: 1 }],
    ['privateNote', { privateNote: 'x' }],
    ['score', { priority_score: 80 }],
    ['ratings nested', { moreWays: [{ offering: 'fde', rating: 'high' }] }],
    ['note', { private_note: 'x' }],
    ['research', { research: [] }],
    ['email', { email: 'j@x.example' }],
  ])('a payload with %s fails the check', (_n, extra) => {
    const { card } = buildRecipientCard(input());
    expect(findPrivateFields({ ...card, ...extra }, NOTE).length).toBeGreaterThan(0);
    expect(() => assertRecipientSafe({ ...card, ...extra }, NOTE)).toThrow(RecipientPayloadError);
  });

  it('a sentence of the note copied into any value fails the check', () => {
    const { card } = buildRecipientCard(input());
    const leaked = { ...card, intro: `${card.intro} Thinks their partner is the real decision maker.` };
    expect(findPrivateFields(leaked, NOTE)).toEqual(['note text in card.intro']);
    try { assertRecipientSafe(leaked, NOTE); } catch (e) { expect((e as RecipientPayloadError).errorClass).toBe('ContractViolation'); }
  });

  it('a note sentence with changed punctuation or case still fails the check', () => {
    const { card } = buildRecipientCard(input());
    const leaked = { ...card, intro: `${card.intro} THINKS their partner is the real decision-maker!` };
    expect(findPrivateFields(leaked, NOTE)).toEqual(['note text in card.intro']);
  });

  it('isPrivateKey reads words, not letters inside a word', () => {
    for (const k of ['fit', 'fit_ratings', 'fitRatings', 'privateNote', 'priority_score', 'Email', 'PHONE']) expect(isPrivateKey(k)).toBe(true);
    for (const k of ['profitable', 'denoted', 'firstName', 'moreWays', 'preparedBy', 'industryName', 'blurb', 'frank', 'whyever']) expect(isPrivateKey(k)).toBe(false);
  });

  it('no field the card really has is mistaken for a private one', () => {
    const { card } = buildRecipientCard(input({ contact: { ...contact, interests: ['training'] } }));
    expect(findPrivateFields(card, null)).toEqual([]);
  });

  it('a short note fragment (under 12 characters) is not treated as a leak, so ordinary words do not trip it', () => {
    const { card } = buildRecipientCard(input());
    expect(card.greeting).toContain('Great');
    expect(findPrivateFields(card, 'Great. Estimating.')).toEqual([]);
  });
});

describe('token, expiry and revision', () => {
  const now = new Date('2027-02-18T15:00:00Z');
  const later = new Date('2027-03-01T15:00:00Z');
  const draft = { subject: 'James, three ideas', body: 'body' };
  const { card } = buildRecipientCard(input());

  it('a token is 128 random bits, base64url, and never repeats', () => {
    const tokens = Array.from({ length: 200 }, mintCardToken);
    expect(tokens.every((t) => CARD_TOKEN.test(t))).toBe(true);
    expect(Buffer.from(tokens[0], 'base64url')).toHaveLength(16);
    expect(new Set(tokens).size).toBe(200);
  });

  it('a first build: revision 1, expires after CARD_DAYS (90)', () => {
    const s = planCard(null, card, draft, now, CARD_DAYS, () => 'A'.repeat(22));
    expect(s).toEqual({ token: 'A'.repeat(22), expiresAt: cardExpiry(now), revision: 1, contentHash: contentHash(card, draft) });
    expect(s.expiresAt.toISOString()).toBe('2027-05-19T15:00:00.000Z');
  });

  it('idempotent: rebuilding the same content keeps token, expiry and revision', () => {
    const s = planCard(null, card, draft, now);
    expect(planCard(s, card, draft, later, CARD_DAYS, () => { throw new Error('must not mint'); })).toBe(s);
  });

  it('changed card or draft: same token, revision + 1 (an old approval no longer matches)', () => {
    const s = planCard(null, card, draft, now);
    const edited = planCard(s, card, { ...draft, body: 'edited' }, later);
    expect(edited.token).toBe(s.token);
    expect(edited.expiresAt).toEqual(s.expiresAt);
    expect(edited.revision).toBe(2);
    expect(planCard(edited, { ...card, greeting: 'Hi.' }, { ...draft, body: 'edited' }, later).revision).toBe(3);
  });

  it('a lapsed token is replaced with a fresh one and a fresh expiry; unchanged content keeps its revision', () => {
    const s = planCard(null, card, draft, now, 1);
    const after = new Date(now.getTime() + 2 * 86_400_000);
    const renewed = planCard(s, card, draft, after, CARD_DAYS, () => 'B'.repeat(22));
    expect(renewed.token).toBe('B'.repeat(22));
    expect(renewed.expiresAt).toEqual(cardExpiry(after));
    expect(renewed.revision).toBe(1);
    expect(planCard(s, card, { ...draft, body: 'x' }, after, CARD_DAYS, () => 'C'.repeat(22)).revision).toBe(2);
  });
});
