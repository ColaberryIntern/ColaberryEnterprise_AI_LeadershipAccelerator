/**
 * 2026-12-22 redesign: the stage line, the "Next step" box and the activity list all come from the record.
 * Each rule here is one the header or the Overview tab shows to staff.
 */
import { activity, factTotal, isClientTab, nextStep, stageSteps, topHoursBack } from '../clientStages';
import type { ClientDetail } from '../clientTypes';

const base = {
  id: 'x', createdAt: '2026-12-12T13:19:00Z', interviewedAt: '2026-12-12T13:20:00Z', interviewedVia: 'chat',
  research: { summary: 'S', dossier: { industry: 'HVAC', location: 'Dallas', dropped: 0, generated_at: '2026-12-22T20:16:00Z', sources: ['https://a.test/'], sections: { profile: [{ text: 'a', source: 'https://a.test/' }], unknowns: [{ text: 'b', source: 'interview' }] } } },
  plan: null, optionsEmail: { subject: 's', body: 'b', sentAt: null }, proposal: { subject: null, body: null, draftedAt: null, sentAt: null },
  signedAt: null, lostAt: null, lostReason: null,
  pilotOptions: [{ title: 'T', service: 'Build', what_it_does: '', success_measure: '', first_step: '', why_this_fits: '', roi: { hours_low: 624, hours_high: 936, share_low: 40, share_high: 60 } }],
};
const client = (over: Record<string, unknown> = {}) => ({ ...base, ...over }) as unknown as ClientDetail;
const states = (c: ClientDetail) => stageSteps(c).map((s) => `${s.label}:${s.state}`);

describe('stage line', () => {
  it('marks done steps, then exactly one "now", with Central times', () => {
    const steps = stageSteps(client());
    expect(states(client())).toEqual(['Form:done', 'Interview:done', 'Research:done', 'Meeting:now', 'Proposal:todo', 'Signed:todo']);
    expect(steps[0].note).toBe('Dec 12, 7:19 AM CT');
    expect(steps[3].note).toBe('Not booked');
  });

  it('starts at Interview before the interview (boundary: nothing but the form)', () => {
    expect(states(client({ interviewedAt: null, research: null }))).toEqual(['Form:done', 'Interview:now', 'Research:todo', 'Meeting:todo', 'Proposal:todo', 'Signed:todo']);
  });

  it('ends in red "Lost" and has no "now" when the deal is lost', () => {
    const s = states(client({ lostAt: '2026-12-23T15:00:00Z' }));
    expect(s[5]).toBe('Lost:lost');
    expect(s.some((x) => x.endsWith(':now'))).toBe(false);
  });

  it('is all done when signed', () => {
    const c = client({ plan: { meeting: { start: '2026-12-23T16:00:00Z' } }, proposal: { draftedAt: 'x', sentAt: '2026-12-24T15:00:00Z' }, signedAt: '2026-12-26T15:00:00Z' });
    expect(stageSteps(c).every((s) => s.state === 'done')).toBe(true);
  });
});

describe('next step', () => {
  it('walks the deal forward one step at a time', () => {
    expect(nextStep(client({ interviewedAt: null })).title).toBe('Waiting for their AI interview');
    expect(nextStep(client({ research: null })).title).toBe('Research is running');
    expect(nextStep(client())).toMatchObject({ title: 'Book the meeting and send the pilot options', tab: 'options' });
    expect(nextStep(client({ plan: { meeting: { start: 'x' } } })).title).toBe('Send the pilot options');
    const sent = { optionsEmail: { sentAt: '2026-12-23T15:00:00Z' } };
    expect(nextStep(client(sent)).title).toBe('Draft the proposal');
    expect(nextStep(client({ ...sent, proposal: { draftedAt: 'x', sentAt: null } })).title).toBe('Add the investment and send the proposal');
    expect(nextStep(client({ ...sent, proposal: { draftedAt: 'x', sentAt: '2026-12-24T15:00:00Z' } })).title).toBe('Waiting on their decision');
  });

  it('2026-12-22: research that gave up says so and points at Research again, instead of "running" forever', () => {
    const c = client({ research: null, researchState: 'gave_up', researchAttempts: 3 });
    expect(nextStep(c)).toMatchObject({ title: 'Research failed after 3 attempts', tab: 'research', action: 'Research again' });
    expect(stageSteps(c)[2]).toMatchObject({ label: 'Research', state: 'now', note: 'Failed' });
    expect(stageSteps(client({ research: null, researchState: 'running' }))[2].note).toBe('Running');
    expect(nextStep(client({ research: null, researchState: 'waiting' })).title).toBe('Research is running');
  });

  it('closed deals point nowhere (lost) or to the portal (signed)', () => {
    expect(nextStep(client({ lostAt: 'x', lostReason: 'Budget' }))).toMatchObject({ title: 'Closed as lost', detail: 'Budget', tab: null });
    expect(nextStep(client({ signedAt: 'x' })).tab).toBe('portal');
  });
});

describe('activity and figures', () => {
  it('lists dated events newest first and skips what has not happened', () => {
    expect(activity(client()).map((a) => a.text)).toEqual(['Research done: 2 facts from 1 sources', 'AI interview finished (typed)', 'Form submitted']);
  });

  it('counts facts across sections, including empty ones', () => {
    expect(factTotal({ sections: { a: [1, 2], b: undefined, c: [] } })).toBe(2);
  });

  it('formats the top option hours, and gives none when the AI gave none', () => {
    expect(topHoursBack(client())).toBe('624 to 936');
    expect(topHoursBack(client({ pilotOptions: [{ roi: { hours_low: null, hours_high: null } }] }))).toBeNull();
    expect(topHoursBack(client({ pilotOptions: [] }))).toBeNull();
  });

  it('accepts only known tab names from the URL', () => {
    expect(isClientTab('research')).toBe(true);
    expect(isClientTab('<script>')).toBe(false);
    expect(isClientTab(null)).toBe(false);
  });
});
