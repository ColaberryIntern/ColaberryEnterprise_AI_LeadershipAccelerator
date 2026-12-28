import { BANNED_WORD, bareBodyLooksSigned, checkDraft, draftFollowUp, finalText, sendableBody, topicPhrase, type FollowUpDraft } from '../followUpDrafter';
import { buildRecipientCard, type RecipientCard } from '../personalizedCard';
import { offeringFit } from '../offeringFit';
import { ORIGIN_LABEL } from '../contactResearch';
import { ALI_SIGNATURE_TEXT, lintAliEmail, normalizeAliEmailText } from '../../email/aliEmailStyle';

const LINK = 'https://enterprise.colaberry.ai/ali/p/Ab3_k9Zq-1xYw2vU7tR5sQ';
const built = (over: { name?: string | null; company?: string | null; metAt?: string | null; told?: string[] } = {}) => buildRecipientCard({
  contact: { name: over.name === undefined ? 'James Okafor' : over.name, company: over.company === undefined ? 'Richardson Construction Group' : over.company, industry_id: 'construction', interests: [] },
  metAt: over.metAt === undefined ? 'the DFW Business Leadership Summit' : over.metAt,
  statements: (over.told ?? ['Loses money on change orders', 'Estimating team is overwhelmed']).map((text) => ({ text, origin: 'told' as const, label: ORIGIN_LABEL.told, page: null })),
  fit: offeringFit({ title: 'Owner', company: null, interests: [], note: null }),
});
const draftFor = (b = built()): { d: FollowUpDraft; card: RecipientCard } => ({ d: draftFollowUp({ card: b.card, topics: b.topics, link: LINK }), card: b.card });

describe('draftFollowUp: the kit pattern, filled only from the card and what they said', () => {
  it('subject and body follow the pattern and name only the topics they raised', () => {
    const { d } = draftFor();
    expect(d.subject).toBe('James, three ideas for Richardson Construction Group');
    expect(d.body).toBe([
      'James,', '',
      'Great meeting you at the DFW Business Leadership Summit. I kept thinking about our conversation around change orders and estimating.', '',
      'I put together a short interactive page showing a few ways AI could help your team. You can watch the AI employees work together and adjust the numbers yourself.', '',
      LINK, '',
      "My contact details are there too. Let's stay connected.",
    ].join('\n'));
  });

  it('the template itself passes every check, and the sent text carries the real signature exactly once', () => {
    const { d, card } = draftFor();
    expect(checkDraft(d, { card, link: LINK })).toEqual([]);
    const sent = finalText(d);
    expect(sent.split(ALI_SIGNATURE_TEXT)).toHaveLength(2);
    expect(sent.endsWith(ALI_SIGNATURE_TEXT)).toBe(true);
    expect(lintAliEmail({ subject: d.subject, text: sent }).ok).toBe(true);
    expect(d.body).not.toMatch(/\bAli\b/);
  });

  it('the trap: the private link makes the bare body look signed, so the sender must get sendableBody', () => {
    const { d } = draftFor();
    expect(bareBodyLooksSigned(d)).toBe(true);
    expect(normalizeAliEmailText(d.body)).not.toContain(ALI_SIGNATURE_TEXT);
    expect(normalizeAliEmailText(sendableBody(d)).split(ALI_SIGNATURE_TEXT)).toHaveLength(2);
    expect(sendableBody({ ...d, body: sendableBody(d) })).toBe(sendableBody(d));
  });

  it('nothing raised: no topic sentence, and nothing is made up to fill it', () => {
    const { d, card } = draftFor(built({ told: [] }));
    expect(d.body).not.toContain('conversation around');
    expect(d.body.split('\n')[2]).toBe('Great meeting you at the DFW Business Leadership Summit.');
    expect(checkDraft(d, { card, link: LINK })).toEqual([]);
  });

  it('boundary: no name, no company, no source', () => {
    const { d, card } = draftFor(built({ name: null, company: null, metAt: null, told: [] }));
    expect(d.subject).toBe('Three ideas for your team');
    expect(d.body.startsWith('Hello,\n\nGreat meeting you.\n')).toBe(true);
    expect(d.body).toContain('could help you.');
    expect(checkDraft(d, { card, link: LINK })).toEqual([]);
  });

  it('topicPhrase: at most three, de-duplicated, joined with "and"', () => {
    expect(topicPhrase([])).toBeNull();
    expect(topicPhrase(['Change orders'])).toBe('change orders');
    expect(topicPhrase(['a', 'b', 'A', 'c', 'd'])).toBe('a, b and c');
  });

  it('idempotent: the same card gives the same draft', () => {
    expect(draftFor().d).toEqual(draftFor().d);
  });
});

describe('checkDraft: an invented specific or a broken copy rule fails', () => {
  const { d, card } = draftFor();
  const ctx = { card, link: LINK };
  const withBody = (body: string): FollowUpDraft => ({ ...d, body });

  it.each([
    ['a figure', d.body.replace('your team.', 'your team save 40 hours a week.'), /number or figure/],
    ['money', d.body.replace('your team.', 'your team keep $1.2M.'), /number or figure/],
    ['a percent', d.body.replace('your team.', 'your team by half, or 50%.'), /number or figure/],
    ['a place they never mentioned', d.body.replace('change orders and estimating.', 'change orders and estimating in Dallas.'), /not from the card: Dallas/],
    ['a person they never mentioned', d.body.replace('Great meeting you', 'Great meeting you and Sarah'), /not from the card: Sarah/],
    ['a product they never mentioned', d.body.replace('your team.', 'your team with Procore.'), /not from the card: Procore/],
  ])('%s', (_n, body, expected) => {
    expect(checkDraft(withBody(body), ctx).join(' | ')).toMatch(expected);
  });

  // Verifier SC6.2 attempt 1: names at the start of a sentence or after a comma, and figures written as words.
  it.each([
    ['a product starting a sentence', d.body.replace('your team.', 'your team. Procore came up too.'), /not from the card: Procore/],
    ['a product after a comma', d.body.replace('change orders and estimating.', 'change orders and estimating, Procore included.'), /not from the card: Procore/],
    ['a person starting a line', d.body.replace("My contact details", "Sarah sends her best.\n\nMy contact details"), /not from the card: Sarah/],
    ['a place starting a sentence', d.body.replace('your team.', 'your team. Dallas was a great venue.'), /not from the card: Dallas/],
    ['a name after a colon', d.body.replace('your team.', 'your team: Procore.'), /not from the card: Procore/],
    ['a name that is also an opener word, after a comma', d.body.replace('change orders and estimating.', 'change orders and estimating, Hope included.'), /not from the card: Hope/],
    ['forty hours', d.body.replace('your team.', 'your team get forty hours a week back.'), /number or figure/],
    ['twenty percent', d.body.replace('your team.', 'your team by twenty percent.'), /number or figure/],
    ['a million dollars', d.body.replace('your team.', 'your team keep a million dollars.'), /number or figure/],
    ['three of something else', d.body.replace('your team.', 'your team of three estimators.'), /number or figure/],
  ])('%s fails', (_n, body, expected) => {
    expect(checkDraft(withBody(body), ctx).join(' | ')).toMatch(expected);
  });

  it('ordinary edits Ali might make still pass: an opener from the list, the card names, "three ideas" in the subject', () => {
    const edited = d.body.replace('your team.', 'your team. Looking forward to it. Hope Richardson Construction Group finds it useful.');
    expect(checkDraft(withBody(edited), ctx)).toEqual([]);
    expect(d.subject).toContain('three ideas');
  });

  it.each([
    ['Let', 'Let me know what you think.'], ['No', 'No pressure at all.'], ['Yes', 'Yes, it is short.'], ['Once', 'Once you look, tell me.'],
    ['Next', 'Next time we can go deeper.'], ['Sure', 'Sure thing.'], ['In', 'In short, it is quick.'], ['On', 'On your phone it works too.'],
    ['Best', 'Best of luck with the season.'], ['Cheers', 'Cheers to the busy season.'], ['Wanted', 'Wanted to follow up.'], ['Not', 'Not urgent.'], ['Now', 'Now is a good time.'],
  ])('SC6.3: an edit whose line opens with "%s" passes', (_w, line) => {
    expect(checkDraft(withBody(`${d.body}\n\n${line}`), ctx)).toEqual([]);
  });

  it('SC6.3: "Best," or "Cheers," as a sign-off is still refused (the real signature is added once)', () => {
    expect(checkDraft(withBody(`${d.body}\n\nBest,`), ctx)).toEqual(['style: no-double-signoff']);
    expect(checkDraft(withBody(`${d.body}\n\nCheers,`), ctx)).toEqual(['style: no-double-signoff']);
  });

  it('SC6.3: a phone\'s curly apostrophe reads as a straight one', () => {
    expect(checkDraft(withBody(d.body.replace("Let's", 'Let\u2019s')), ctx)).toEqual([]);
    expect(checkDraft(withBody(`${d.body}\n\nI\u2019d like that.`), ctx)).toEqual([]);
  });

  it('SC6.3: a name with an apostrophe typed curly on a phone still matches the card', () => {
    const b = built({ name: "D'Andre Hill" });
    const dd = draftFollowUp({ card: b.card, topics: b.topics, link: LINK });
    const curly = { ...dd, body: dd.body.replace("D'Andre,", 'D\u2019Andre,') };
    expect(curly.body.startsWith('D\u2019Andre,')).toBe(true);
    expect(checkDraft(curly, { card: b.card, link: LINK })).toEqual([]);
  });

  it('SC6.3: an AI- compound passes; a name beside it still fails', () => {
    expect(checkDraft(withBody(d.body.replace('your team.', 'your team with AI-powered estimating.')), ctx)).toEqual([]);
    expect(checkDraft(withBody(d.body.replace('your team.', 'your team with AI-ready Procore.')), ctx).join(' | ')).toMatch(/specific not from the card: Procore$/);
    expect(checkDraft(withBody(d.body.replace('your team.', 'your team. Procore-powered too.')), ctx).join(' | ')).toMatch(/Procore-powered/);
  });

  it('names from the card, the event and the company are allowed', () => {
    expect(checkDraft(withBody(d.body.replace('your team.', 'Richardson Construction Group.')), ctx)).toEqual([]);
  });

  it('copy rules: em dash, the banned word, and a sign-off that would double the signature', () => {
    expect(checkDraft(withBody(d.body.replace('. You can', ' \u2014 you can')), ctx)).toContain('em dash');
    expect(checkDraft({ ...d, subject: 'A free blueprint' }, ctx)).toContain(BANNED_WORD);
    expect(checkDraft(withBody(`${d.body}\n\nAli`), ctx).join(' | ')).toMatch(/sign-off/);
  });

  it('the private link must appear exactly once', () => {
    expect(checkDraft(withBody(d.body.replace(LINK, '')), ctx)).toContain('the private link is missing');
    expect(checkDraft(withBody(`${d.body}\n${LINK}`), ctx)).toContain('the private link appears more than once');
  });

  it('digits inside the link itself are not a figure', () => {
    expect(checkDraft(d, { card, link: LINK }).some((p) => p.includes('figure'))).toBe(false);
  });
});
