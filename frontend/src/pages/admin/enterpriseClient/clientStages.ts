import type { ClientDetail } from './clientTypes';

/**
 * 2026-12-22 page redesign (Ali approved the mockup): where one Enterprise Client stands, worked out
 * from the record alone. Pure functions so the header, the "Next step" box and the activity list
 * agree, and so each rule has a test (clientStages.test.ts).
 */

export type ClientTab = 'overview' | 'research' | 'options' | 'interview' | 'demo' | 'portal';
export const CLIENT_TABS: Array<{ key: ClientTab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'research', label: 'Research' },
  { key: 'options', label: 'Pilot options' },
  { key: 'interview', label: 'Interview' },
  { key: 'demo', label: 'Demo and build' },
  { key: 'portal', label: 'Client portal' },
];
export const isClientTab = (v: string | null): v is ClientTab => CLIENT_TABS.some((t) => t.key === v);

export type StepState = 'done' | 'now' | 'todo' | 'lost';
export interface StageStep { label: string; state: StepState; note: string }

export const centralTime = (iso: string | null | undefined): string =>
  iso ? `${new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} CT` : '';

const researchedAt = (c: ClientDetail): string | null => c.research?.dossier?.generated_at || null;

/** Form, Interview, Research, Meeting, Proposal, Signed. The first step not done is "now"; a lost deal ends in red. */
export function stageSteps(c: ClientDetail): StageStep[] {
  const meeting = c.plan?.meeting?.start || null;
  const raw: Array<{ label: string; done: boolean; note: string }> = [
    { label: 'Form', done: true, note: centralTime(c.createdAt) },
    { label: 'Interview', done: Boolean(c.interviewedAt), note: centralTime(c.interviewedAt) },
    { label: 'Research', done: Boolean(c.research), note: c.research ? centralTime(researchedAt(c)) : c.researchState === 'gave_up' ? 'Failed' : c.researchState === 'running' ? 'Running' : '' },
    { label: 'Meeting', done: Boolean(meeting), note: meeting ? `Booked ${centralTime(meeting)}` : 'Not booked' },
    { label: 'Proposal', done: Boolean(c.proposal?.sentAt), note: c.proposal?.sentAt ? `Sent ${centralTime(c.proposal.sentAt)}` : c.proposal?.draftedAt ? 'Drafted' : '' },
    { label: c.lostAt ? 'Lost' : 'Signed', done: Boolean(c.signedAt), note: centralTime(c.signedAt || c.lostAt) },
  ];
  let nowSet = false;
  return raw.map((s, i) => {
    if (i === raw.length - 1 && c.lostAt) return { label: s.label, state: 'lost', note: s.note };
    if (s.done) return { label: s.label, state: 'done', note: s.note };
    if (!nowSet && !c.lostAt) {
      nowSet = true;
      return { label: s.label, state: 'now', note: s.note || 'Next' };
    }
    return { label: s.label, state: 'todo', note: s.note };
  });
}

export interface NextStep { title: string; detail: string; tab: ClientTab | null; action: string }

/** The one thing to do next, and the tab where it is done. */
export function nextStep(c: ClientDetail): NextStep {
  if (c.lostAt) return { title: 'Closed as lost', detail: c.lostReason || 'No reason given.', tab: null, action: '' };
  if (c.signedAt) return { title: 'Signed. The work runs in the client portal', detail: 'Milestones, requests, files and billing live in the Client portal tab.', tab: 'portal', action: 'Open client portal' };
  if (!c.interviewedAt) return { title: 'Waiting for their AI interview', detail: 'Research and pilot options start a few minutes after they finish it.', tab: null, action: '' };
  if (!c.research && c.researchState === 'gave_up') {
    return { title: `Research failed after ${c.researchAttempts || 3} attempts`, detail: 'Nothing will retry it on its own. Start it again from the Research tab.', tab: 'research', action: 'Research again' };
  }
  if (!c.research) return { title: 'Research is running', detail: 'The AI researches the company a few minutes after the interview. Reload to see it.', tab: null, action: '' };
  const noMeeting = !c.plan?.meeting;
  if (!c.optionsEmail?.sentAt) {
    return {
      title: noMeeting ? 'Book the meeting and send the pilot options' : 'Send the pilot options',
      detail: 'Interview and research are done. The options email is drafted and has not been sent.',
      tab: 'options', action: 'Review options email',
    };
  }
  if (!c.proposal?.draftedAt) return { title: 'Draft the proposal', detail: `Options went out ${centralTime(c.optionsEmail.sentAt)}.`, tab: 'options', action: 'Draft proposal' };
  if (!c.proposal.sentAt) return { title: 'Add the investment and send the proposal', detail: 'The proposal is drafted and has not been sent.', tab: 'options', action: 'Open proposal' };
  return { title: 'Waiting on their decision', detail: `Proposal sent ${centralTime(c.proposal.sentAt)}. Mark it signed or lost when they answer.`, tab: 'options', action: 'Mark signed or lost' };
}

export interface ActivityItem { at: string; text: string }

/** Everything dated on the record, newest first. */
export function activity(c: ClientDetail): ActivityItem[] {
  const d = c.research?.dossier;
  const items: Array<ActivityItem | null> = [
    { at: c.createdAt, text: 'Form submitted' },
    c.interviewedAt ? { at: c.interviewedAt, text: `AI interview finished${c.interviewedVia ? ` (${c.interviewedVia === 'call' ? 'phone' : 'typed'})` : ''}` } : null,
    d?.generated_at ? { at: d.generated_at, text: `Research done: ${factTotal(d)} facts from ${d.sources.length} sources` } : null,
    c.plan?.meeting?.start ? { at: c.plan.meeting.start, text: 'Meeting with Ali' } : null,
    c.optionsEmail?.sentAt ? { at: c.optionsEmail.sentAt, text: 'Pilot options email sent' } : null,
    c.proposal?.sentAt ? { at: c.proposal.sentAt, text: 'Proposal sent' } : null,
    c.signedAt ? { at: c.signedAt, text: 'Signed' } : null,
    c.lostAt ? { at: c.lostAt, text: 'Marked lost' } : null,
  ];
  return items.filter((x): x is ActivityItem => Boolean(x && x.at)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function factTotal(d: { sections: Record<string, unknown[] | undefined> }): number {
  return Object.values(d.sections).reduce((n: number, f) => n + (f?.length || 0), 0);
}

/** The top option's hours back a year, when the AI gave one. */
export function topHoursBack(c: ClientDetail): string | null {
  const roi = c.pilotOptions?.[0]?.roi;
  if (!roi || roi.hours_low === null || roi.hours_high === null) return null;
  return `${roi.hours_low.toLocaleString('en-US')} to ${roi.hours_high.toLocaleString('en-US')}`;
}
