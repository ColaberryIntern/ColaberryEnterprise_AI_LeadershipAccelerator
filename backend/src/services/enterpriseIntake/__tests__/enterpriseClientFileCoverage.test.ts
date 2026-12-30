/**
 * 2026-12-22 (Ali: "make sure all this data is also passed into the Synapse E-intake ... harden the process as part
 * of the spine"): every field of the client record the admin page shows reaches the customer file the SYNAPSE
 * E-Intake tab reads. FILE_TEXT_COVERAGE is typed against ClientDetail (a new field does not compile until it is
 * placed); this test proves each "rendered" claim with a value that can only come from that field.
 */
import { FILE_TEXT_COVERAGE, renderClientFileText } from '../enterpriseClientFileText';
import type { ClientFile } from '../enterpriseClientFile';
import type { ClientDetail } from '../enterpriseClientDetail';

const DETAIL = {
  id: 'id-7f3a', company: 'CO-Kahn', fullName: 'NAME-Dana', role: 'ROLE-Service Manager', email: 'dana@kahn.test', stage: 'Options drafted',
  service: 'SVC-build', engagement: 'guide', engagementOverride: 'guide', startTiming: 'START-next quarter', peopleCount: 7, hoursPerWeek: 31, hoursPerYear: 1612,
  createdAt: new Date('2026-12-12T13:19:00Z'), interviewedAt: new Date('2026-12-12T13:20:00Z'), basecampUrl: 'https://3.basecamp.com/list-77',
  phone: 'PHONE-214', website: 'https://kahn.test', department: 'DEPT-Service', process: 'PROC-dispatch by hand', requiredReturn: 'RET-same day invoices',
  researchState: 'done', researchAttempts: 2,
  otherDeciders: 'DEC-Ownership', leadId: 4242, callConsent: true, interviewedVia: 'call',
  writeup: [{ dimension: 'pain_points', value: 'WU-missed windows' }], transcript: 'TR-hello from the interview',
  research: { summary: 'RS-family owned since 1974', open_questions: ['OQ-arrival times?'],
    dossier: { industry: 'IND-HVAC', location: 'LOC-Dallas', generated_at: '2026-12-22T20:16:00Z', dropped: 0, sources: ['https://src.test/a'],
      sections: { profile: [{ text: 'DOS-profile fact', source: 'https://src.test/a' }], unknowns: [{ text: 'UNK-response tiers', source: 'interview' }] } } },
  pilotOptions: [{ title: 'OPT-Response tracking', service: 'Build', what_it_does: 'w', success_measure: 's', first_step: 'f', why_this_fits: 'y',
    roi: { hours_low: 624, hours_high: 936, share_low: 40, share_high: 60 } }],
  optionsEmail: { subject: 'OE-Your options', body: 'b', sentAt: null },
  proposal: { subject: 'PR-Proposal', body: 'pb', draftedAt: new Date('2026-12-23T15:00:00Z'), sentAt: null },
  signedAt: null, lostAt: new Date('2026-12-30T15:00:00Z'), lostReason: 'LOST-budget', projectUrl: 'https://3.basecamp.com/project-88', pricePlaceholder: '[PRICE]',
  plan: { interviewMode: 'now', interviewScheduledFor: null, meeting: { start: new Date('2026-12-24T16:00:00Z'), end: null, link: 'https://meet.test/abc' },
    files: [{ name: 'FILE-sov.xlsx', size: 2048, chars: 10, uploadedAt: new Date('2026-12-12T13:00:00Z') }], aliBriefSentAt: null },
  businessAccount: { id: 'org-1', name: 'BA-Kahn account', status: 'active', members: 1, adminUrl: '/admin/x' },
} as unknown as ClientDetail;

const FILE: ClientFile = {
  base: DETAIL, clientResearch: null, build: { state: 'waiting', startedAt: null, reason: null, attempts: 0, failures: 0 },
  buildPlan: { running: false, notes: { kickoff: '', decisions: [] }, attempts: 0, project: false, plan: null, outline: null, published: null, storiesOnBoard: 0, pages: null },
  portal: null, emails: [], calls: [], timeline: [],
  urls: { enterprise: 'https://enterprise.test/admin/enterprise-clients/id-7f3a', basecampList: DETAIL.basecampUrl, basecampProject: DETAIL.projectUrl, website: DETAIL.website },
};

/** The text that can only have come from each field. */
const EXPECT: Partial<Record<keyof ClientDetail, string[]>> = {
  id: ['enterprise-clients/id-7f3a'], company: ['CO-Kahn'], fullName: ['NAME-Dana'], role: ['ROLE-Service Manager'], email: ['dana@kahn.test'],
  phone: ['PHONE-214'], website: ['https://kahn.test'], department: ['DEPT-Service'], stage: ['Stage: Options drafted'],
  createdAt: ['Booked: Dec 12, 2026, 7:19 AM CT'], interviewedAt: ['Interviewed: Dec 12, 2026, 7:20 AM CT'], interviewedVia: ['(phone)'],
  engagement: ['Engagement: guide'], engagementOverride: ['(set by staff)'], leadId: ['Lead: 4242'], callConsent: ['Call consent: yes'],
  service: ['SVC-build'], startTiming: ['START-next quarter'], peopleCount: ['people: 7'], hoursPerWeek: ['hoursPerWeek: 31'], hoursPerYear: ['hoursPerYear: 1612'],
  process: ['PROC-dispatch by hand'], requiredReturn: ['RET-same day invoices'], otherDeciders: ['DEC-Ownership'],
  researchState: ['Research: done'], researchAttempts: ['(2 attempts)'],
  writeup: ['WU-missed windows'], transcript: ['TR-hello from the interview'],
  research: ['RS-family owned since 1974', 'Industry: IND-HVAC', 'Location: LOC-Dallas', '- DOS-profile fact [1]', '- UNK-response tiers [interview]', '- OQ-arrival times? [interview]', '1. https://src.test/a'],
  pilotOptions: ['### 1. OPT-Response tracking [Build] (recommended)', '624 to 936 hours back a year'],
  optionsEmail: ['OE-Your options'], proposal: ['PR-Proposal'], lostAt: ['Lost Dec 30, 2026'], lostReason: ['LOST-budget'],
  plan: ['https://meet.test/abc', 'FILE-sov.xlsx'], businessAccount: ['BA-Kahn account'],
  basecampUrl: ['https://3.basecamp.com/list-77'], projectUrl: ['https://3.basecamp.com/project-88'],
};

describe('every client field reaches the SYNAPSE E-Intake file', () => {
  const text = renderClientFileText(FILE);

  it.each(Object.entries(FILE_TEXT_COVERAGE).filter(([k, where]) => where.startsWith('rendered') && k !== 'signedAt'))('%s (%s)', (key) => {
    const wants = EXPECT[key as keyof ClientDetail];
    expect(wants).toBeDefined(); // a field claimed as rendered must have a proof here
    for (const w of wants!) expect(text).toContain(w);
  });

  it('every field not rendered says why', () => {
    for (const [, where] of Object.entries(FILE_TEXT_COVERAGE)) expect(where).toMatch(/^(rendered: .+|not rendered: .{10,})$/);
  });

  // signedAt is proven on its own: the main fixture is a lost deal, and a deal is never both.
  it('signedAt: a signed deal says so', () => {
    expect(renderClientFileText({ ...FILE, base: { ...DETAIL, signedAt: new Date('2026-12-26T15:00:00Z') } as unknown as ClientDetail })).toContain('Signed Dec 26, 2026');
  });

  it('research that gave up says so plainly, with what to do', () => {
    const t = renderClientFileText({ ...FILE, base: { ...DETAIL, research: null, researchState: 'gave_up', researchAttempts: 3 } as unknown as ClientDetail });
    expect(t).toContain('Research: GAVE UP after every allowed attempt; use Research again on the admin page (3 attempts)');
  });

  it('the research is written out, never as a key dump', () => {
    expect(text).not.toMatch(/^\s*sections:/m);
    expect(text).not.toContain('[object Object]');
  });
});
