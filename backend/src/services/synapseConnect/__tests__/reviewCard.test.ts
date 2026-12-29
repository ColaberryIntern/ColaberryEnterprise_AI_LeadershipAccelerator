import { cardIncludes, cardLink, fitRows, planApprove, planEdit, reviewView, type StoredCard, type StoredReview } from '../reviewCard';
import { BASE_URL, NOW, preparedReview, TOKEN } from './memoryReviewStore';

type Full = StoredReview & { card: StoredCard };
const full = (over: Parameters<typeof preparedReview>[0] = {}): Full => preparedReview(over) as Full;

describe('reviewView: what Ali sees before anything is sent', () => {
  it('labels every statement, orders fit High first with the word, and states only what the card carries', () => {
    const v = reviewView(full(), BASE_URL, NOW);
    expect(v.statements.map((s) => s.label)).toEqual(['They told you', 'From the card', 'From their website', 'Assumption']);
    expect(v.statements[2].page).toBe('https://brightline.example/about');
    const order = v.fit.map((f) => f.rating);
    expect([...order].sort((a, b) => ['high', 'possible', 'low'].indexOf(a) - ['high', 'possible', 'low'].indexOf(b))).toEqual(order);
    expect(v.fit.find((f) => f.offering === 'training')?.rating).toBe('high');
    expect(v.fit.every((f) => f.label.length > 0)).toBe(true);
    expect(v.includes).toEqual(['A personal greeting', 'Where you met', 'Three AI opportunities in construction', 'What you talked about, marked', 'More ways to work together']);
    expect(v.contact.first_name).toBe('Jordan');
    expect(v.link).toBe(`${BASE_URL}/ali/p/${TOKEN}`);
    expect(v.problems).toEqual([]);
    expect(v.approved).toBe(false);
    expect(v.expired).toBe(false);
  });

  it('the card in the review is the stored recipient payload itself (Preview is exact by construction)', () => {
    const r = full();
    expect(reviewView(r, BASE_URL, NOW).card).toBe(r.card.recipient);
  });

  it('approved only when the approval is for the current revision; expired once the card lapses', () => {
    const r = full();
    r.card.approved_revision = r.card.revision;
    expect(reviewView(r, BASE_URL, NOW).approved).toBe(true);
    r.card.revision += 1;
    expect(reviewView(r, BASE_URL, NOW).approved).toBe(false);
    expect(reviewView(full({ expiresAt: NOW }), BASE_URL, NOW).expired).toBe(true);
  });

  it('boundaries: no fit gives no rows; a card with no opportunities or more ways says less', () => {
    expect(fitRows(null)).toEqual([]);
    const card = { ...full().card.recipient, opportunities: [], moreWays: [], metAt: null };
    expect(cardIncludes(card)).toEqual(['A personal greeting']);
    const one = { ...full().card.recipient, opportunities: full().card.recipient.opportunities.slice(0, 1).map((o) => ({ ...o, tag: 'Common in construction' })) };
    expect(cardIncludes(one)).toContain('One AI opportunity in construction');
    expect(cardLink('https://x.example//', 'T')).toBe('https://x.example/ali/p/T');
    expect(cardIncludes({ ...card, industryName: null, opportunities: full().card.recipient.opportunities })).toContain('Three AI opportunities in their industry');
  });
});

describe('planEdit: an edit at the revision on screen', () => {
  const edited = (r: Full) => ({ subject: r.card.subject, body: r.card.body.replace('your team.', 'your team. Let me know what you think.') });

  it('changed text bumps the revision and keeps the token (the body carries its link)', () => {
    const r = full();
    const p = planEdit(r.card, r.card.revision, edited(r), BASE_URL, NOW);
    expect(p).toMatchObject({ kind: 'changed', problems: [] });
    if (p.kind !== 'changed') throw new Error('expected changed');
    expect(p.state.revision).toBe(r.card.revision + 1);
    expect(p.state.token).toBe(TOKEN);
    expect(p.state.contentHash).not.toBe(r.card.content_hash);
  });

  it('the same text again changes nothing (idempotent)', () => {
    const r = full();
    expect(planEdit(r.card, r.card.revision, { subject: r.card.subject, body: r.card.body }, BASE_URL, NOW)).toMatchObject({ kind: 'unchanged', state: { revision: r.card.revision } });
  });

  it('a stale screen, an expired card or a sent card is refused; an edit with problems is still saved with them listed', () => {
    const r = full();
    expect(planEdit(r.card, r.card.revision + 1, edited(r), BASE_URL, NOW).kind).toBe('stale');
    expect(planEdit(full({ expiresAt: NOW }).card, r.card.revision, edited(r), BASE_URL, NOW).kind).toBe('expired');
    expect(planEdit({ ...r.card, sent_at: NOW }, r.card.revision, edited(r), BASE_URL, NOW).kind).toBe('sent');
    const bad = planEdit(r.card, r.card.revision, { subject: r.card.subject, body: r.card.body.replace('your team.', 'your 40 installers.') }, BASE_URL, NOW);
    expect(bad.kind).toBe('changed');
    expect(bad.kind === 'changed' && bad.problems.join(' ')).toMatch(/number or figure/);
  });
});

describe('planApprove: only a clean draft, at the revision on screen, while ready', () => {
  it('ok, then already once recorded', () => {
    const r = full();
    expect(planApprove(r, r.card.revision, BASE_URL, NOW)).toEqual({ kind: 'ok' });
    r.card.approved_revision = r.card.revision;
    expect(planApprove(r, r.card.revision, BASE_URL, NOW)).toEqual({ kind: 'already' });
  });

  it('refuses problems (listed), a stale screen, an expired or sent card, and a contact not ready', () => {
    const r = full();
    expect(planApprove({ ...r, card: { ...r.card, body: r.card.body.replace('your team.', 'your 40 installers.') } }, r.card.revision, BASE_URL, NOW))
      .toMatchObject({ kind: 'problems', problems: [expect.stringMatching(/number or figure/)] });
    expect(planApprove(r, r.card.revision - 1, BASE_URL, NOW).kind).toBe('stale');
    expect(planApprove(full({ expiresAt: NOW }), r.card.revision, BASE_URL, NOW).kind).toBe('expired');
    expect(planApprove({ ...r, card: { ...r.card, sent_at: NOW } }, r.card.revision, BASE_URL, NOW).kind).toBe('sent');
    expect(planApprove(full({ status: 'preparing' }), r.card.revision, BASE_URL, NOW).kind).toBe('not_ready');
  });
});
