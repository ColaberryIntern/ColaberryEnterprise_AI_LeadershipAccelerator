/**
 * Enterprise cold screen, round 2 (2026-12-07, after the first 15 Red Carpet sends): no
 * "schedule" / "a 10-minute call" asks, and no subject another person already got today. The sentences below are the ones that actually went out that morning.
 */
import { buildUserPromptForTests } from '../../aiMessageService';
import { screenEnterpriseColdDraft, MAIN_SITE, enterpriseColdSystemPrompt } from '../enterpriseColdProfile';
import { draftEnterpriseCold } from '../enterpriseColdDraft';

const DEMO = 'https://enterprise.colaberry.ai/demo-pilot';
const links = [MAIN_SITE, DEMO];
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const body = (closing: string) => `<p>Hi Anne,</p><p>${words(60)}</p><p>${closing}</p>`;
const screen = (subject: string, closing: string, othersSubjects: string[] = []) =>
  screenEnterpriseColdDraft({ subject, body: body(closing), links, othersSubjects }).join(' | ');

describe('asks for a call or a booking', () => {
  it.each([
    'Would you like to schedule this first step?',
    'Every engagement starts with a 10-minute call that returns a ranked plan.',
    'Would you like to schedule that call?',
    'Could we hop on a quick call this week?',
    'Can I book some time with you?',
    'It takes ten minutes. Shall we set up a time this week?',
    'We will send the plan. When would you like to schedule the interview?',
    // 2026-12-10 sends (Factor, RingCentral): describes the meeting, but "schedule" is now banned anywhere.
    'A day later, we will schedule a 30-minute meeting to discuss our findings.',
    'Then, a day later, we’ll schedule a 30-minute meeting to discuss the findings.',
    'We rank AI options by likely payback and schedule a 30-minute meeting a day later to discuss the findings. Would you like me to send you the details for the interview?',
  ])('holds: %s', (closing) => {
    expect(screen('one process', closing)).toContain('book a call or schedule');
  });

  it.each([
    'For example, how do you handle enrollment follow-up calls?',
    'It takes about 10 minutes, now or we can call you at a time you choose.',
    'The 30-minute meeting comes a day later, with the homework done.',
    'Should I send you the link?',
    'We rank AI options by likely payback, and a 30-minute meeting follows a day later. Would you like me to send you the details for the interview?',
    // "scheduling" is a process to ask about, not a booking.
    'How does your team handle crew scheduling today?',
  ])('allows: %s', (closing) => {
    expect(screen('one process', closing)).toBe('');
  });

  it('"at no cost" stays allowed: the approved spec says it in place of "free"', () => {
    expect(screen('one process', 'It returns a ranked plan at no cost.')).toBe('');
  });
});

describe('subject another person already got today', () => {
  it('holds a repeat, ignoring case and punctuation', () => {
    expect(screen('AI process automation', 'Should I send it?', ['ai process automation'])).toContain('sent to someone else today');
    expect(screen('Automation opportunities!', 'Should I send it?', ['automation opportunities'])).toContain('sent to someone else today');
  });
  it('passes a different subject, and an empty list', () => {
    expect(screen('claims intake at Lumeris', 'Should I send it?', ['automation process'])).toBe('');
    expect(screen('one process', 'Should I send it?', [])).toBe('');
  });
  it('a subject repeated in their own series reports the series problem once, not both', () => {
    const p = screenEnterpriseColdDraft({ subject: 'one process', body: body('Should I send it?'), links, previousSubjects: ['one process'], othersSubjects: ['one process'] });
    expect(p.filter((x) => x.includes('subject "one process"'))).toHaveLength(1);
  });
});

describe('subject that opens with "ai" (2026-12-10 batch 1: "ai interview for <topic>" collided twice)', () => {
  it.each([
    'ai interview for reporting',
    'ai interview for resource planning',
    'AI options for banking',
    'AI: next steps',
    'ai-ready intake',
  ])('rewrites: %s', (subject) => {
    expect(screen(subject, 'Should I send it?')).toContain('starts with "ai"');
  });

  it.each(['bid review at suffolk', 'quote turnaround', 'aim for fewer handoffs', 'air freight quotes', 'one process'])(
    'passes: %s', (subject) => {
      expect(screen(subject, 'Should I send it?')).toBe('');
    },
  );

  it('the system rules tell the model before it writes', () => {
    const sys = enterpriseColdSystemPrompt('', '', links);
    expect(sys).toContain('Never start the subject with "ai"');
    expect(sys).toContain('"ai interview"');
  });
});

describe('wired through the draft and the prompt', () => {
  const params = (others: string[]): any => ({
    channel: 'email', ai_instructions: 'EMAIL 1 OF 7.', tone: 'consultative', lead: { name: 'Anne' },
    campaignContext: { type: 'executive_outreach', name: 'Red Carpet', system_prompt: 'You are Ali.' },
    compositeContext: {
      lead: { name: 'Anne Hollander', firstName: 'Anne', email: 'a@x.example', company: 'WinnCompanies', title: 'CIO', industry: 'real estate', notes: '', employeeCount: 900, companySize: '' },
      campaign: {
        name: 'Red Carpet: Chapter 1', type: 'executive_outreach', senderName: 'Ali Muwwakkil', step: 0, totalSteps: 7, stepGoal: 'g', promptProfile: 'enterprise_cold', allowedLinks: [DEMO],
        enterpriseCold: { seriesSubjects: [], othersSubjects: others, industry: { key: 'other', label: 'their industry', matched: false, examples: [], caseStudyIndustries: [] }, caseStudies: [] },
      },
      engagement: {}, previousMessages: [], allowedUrls: { mainSite: MAIN_SITE },
    },
  });

  it('the prompt lists the other subjects and the no-call rule', () => {
    const user = buildUserPromptForTests(params(['automation process']));
    expect(user).toContain('SUBJECTS OTHER PEOPLE GOT TODAY');
    expect(user).toContain('"automation process"');
    expect(user).toContain('NEVER ask them to schedule anything');
  });

  it('a repeated subject is rewritten once with the reason stated', async () => {
    const first = { subject: 'automation process', body: body('Should I send it?'), tokens_used: 5, model: 'm', copy_flags: [] } as any;
    const fixed = { ...first, subject: 'winncompanies leasing paperwork' };
    const gen = jest.fn().mockResolvedValue(fixed);
    const r = await draftEnterpriseCold(params(['Automation process']), first, gen);
    expect(r.ok).toBe(true);
    expect(gen.mock.calls[0][0].ai_instructions).toContain('sent to someone else today');
  });
});
