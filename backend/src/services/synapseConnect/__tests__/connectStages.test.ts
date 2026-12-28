import { draftCount, stagesFrom } from '../connectStages';

/** SC9.3: the stage line both surfaces show: opened the card, signed up, intake n of N (or sent), demo started. */
const base = { openedCard: false, signedUp: false, draft: null, intakeSent: false, demoStarted: false };
const labels = (f: Parameters<typeof stagesFrom>[0]) => stagesFrom(f).map((s) => `${s.done ? '+' : '-'}${s.label}`);

describe('stagesFrom', () => {
  it('nothing yet', () => {
    expect(labels(base)).toEqual(['-Opened the card', '-Signed up', '-Intake not started', '-Demo not started']);
  });
  it('opened and signed up, intake 3 of 4', () => {
    expect(labels({ ...base, openedCard: true, signedUp: true, draft: { done: 3, total: 4 } }))
      .toEqual(['+Opened the card', '+Signed up', '-Intake 3 of 4', '-Demo not started']);
  });
  it('sent wins over a draft count; demo started', () => {
    expect(labels({ ...base, openedCard: true, signedUp: true, draft: { done: 4, total: 4 }, intakeSent: true, demoStarted: true }))
      .toEqual(['+Opened the card', '+Signed up', '+Intake sent', '+Demo started']);
  });
  it('keys stay in order for both surfaces', () => {
    expect(stagesFrom(base).map((s) => s.key)).toEqual(['card', 'signup', 'intake', 'demo']);
  });
});

describe('draftCount', () => {
  it('counts steps done by the completeness rule (the client-site meter)', () => {
    expect(draftCount({})).toEqual({ done: 1, total: 4 });
    expect(draftCount({ fullName: 'D', email: 'd@example.com', company: 'R', process: 'P' })).toEqual({ done: 3, total: 4 });
    expect(draftCount({ fullName: 'D', email: 'd@example.com', company: 'R', process: 'P', phone: '214-555-0100', consentContact: true })).toEqual({ done: 4, total: 4 });
  });
});
