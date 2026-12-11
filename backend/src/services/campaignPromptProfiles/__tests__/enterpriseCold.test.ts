/**
 * Enterprise cold campaign profile (2026-12-06). Pins the seven engine changes behind the
 * Red Carpet Pilot campaign: the profile replaces the general rules, the user prompt carries
 * industry/size/goal, the screen + one rewrite + hold, the reply handler, only_quiet moves,
 * and that every other campaign is unchanged.
 */
import { buildSystemPrompt, buildUserPromptForTests } from '../../aiMessageService';
import { validateGeneratedMessage } from '../../messageValidatorService';
import { readOnComplete } from '../../campaignMembership';
import {
  isEnterpriseCold, profileAllowedLinks, screenEnterpriseColdDraft, wordCount, MAIN_SITE, companySubjectWord,
} from '../enterpriseColdProfile';
import { draftEnterpriseCold } from '../enterpriseColdDraft';
import {
  handleEnterpriseColdReply, ownReplyText, isAutomaticReply, buildForward, ColdReplyDeps, FORWARD_SUBJECT_PREFIX,
} from '../enterpriseColdReply';

const DEMO = 'https://enterprise.colaberry.ai/demo-pilot';
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const goodBody = `<p>Hi Jordan,</p><p>${words(70)}</p><p>Worth a look?</p>`;

function composite(profile = 'enterprise_cold'): any {
  return {
    lead: { name: 'Jordan Lee', firstName: 'Jordan', email: 'j@northwind.example', company: 'Northwind', title: 'CTO', industry: 'IT services', notes: '', employeeCount: 600, companySize: '' },
    campaign: { name: 'Red Carpet Pilot: Chapter 1', type: 'executive_outreach', senderName: 'Ali Muwwakkil', step: 2, totalSteps: 7, stepGoal: 'Offer the 10-minute first step', promptProfile: profile, allowedLinks: [DEMO, 'https://evil.example/x'] },
    engagement: { emailsSent: 3, emailsOpened: 9, linksClicked: 4, recentClickedUrls: ['https://enterprise.colaberry.ai/x'] },
    previousMessages: [{ channel: 'email', subject: 'one process', bodyPreview: 'Hi Jordan, earlier note', sentAt: 'Dec 8', outcome: 'sent' }],
    allowedUrls: { booking: 'https://enterprise.colaberry.ai/ai-architect', landingPage: 'https://enterprise.colaberry.ai/ai-architect', mainSite: MAIN_SITE },
    cohort: { name: 'Jan cohort', startDate: 'January 5', daysUntilStart: 30, seatsRemaining: 4 },
  };
}
const params = (profile = 'enterprise_cold'): any => ({
  channel: 'email', ai_instructions: 'EMAIL 3 OF 21. Offer the first step.', tone: 'consultative', lead: { name: 'Jordan Lee' },
  campaignContext: { type: 'executive_outreach', name: 'Red Carpet Pilot', system_prompt: 'You are Ali Muwwakkil. FACT BANK: F1.' },
  compositeContext: composite(profile),
});

describe('profile prompts', () => {
  it('replaces the general rules: no 150-250 words, no team sign-off, no "do not mention Ali", no booking link', () => {
    const sys = buildSystemPrompt('email', params());
    expect(sys).toContain('You are Ali Muwwakkil. FACT BANK: F1.');
    expect(sys).toContain('ENTERPRISE COLD RULES');
    expect(sys).toContain('60-110 words');
    expect(sys).not.toMatch(/150-250|Sign off as the|do NOT mention Ali|ai-architect|Include a clear CTA/);
    expect(sys).toContain(DEMO);
    expect(sys).not.toContain('evil.example');
  });
  it('user prompt prints industry, size and goal, and drops opens, clicks, cohort and booking', () => {
    const user = buildUserPromptForTests(params());
    expect(user).toContain('Industry: IT services');
    expect(user).toContain('Company size: 600 employees');
    expect(user).toContain("THIS EMAIL'S GOAL: Offer the 10-minute first step");
    expect(user).toContain('email 3 of 7');
    expect(user).toContain('"one process"');
    expect(user).not.toMatch(/Opened|Clicked|COHORT|seats|ai-architect|RECENT CLICKS/);
  });
  it('unknown industry and first name fall back instead of inventing', () => {
    const p = params();
    p.compositeContext.lead = { ...p.compositeContext.lead, industry: '', firstName: 'j@x.com', employeeCount: null };
    const user = buildUserPromptForTests(p);
    expect(user).toContain('Industry: (unknown)');
    expect(user).toContain('Hi there,');
    expect(user).not.toContain('Company size');
  });
  it('every other campaign keeps the general rules unchanged', () => {
    const sys = buildSystemPrompt('email', params(''));
    expect(sys).toMatch(/150-250 words/);
    expect(sys).not.toContain('ENTERPRISE COLD RULES');
    expect(buildUserPromptForTests(params(''))).toContain('Booking/Strategy call');
  });
  it('sms on a cold campaign is untouched', () => {
    expect(buildSystemPrompt('sms', params())).not.toContain('ENTERPRISE COLD RULES');
  });
});

describe('links', () => {
  it('keeps only https enterprise.colaberry.ai links, plus the main site, deduped', () => {
    expect(profileAllowedLinks([DEMO, DEMO, 'http://enterprise.colaberry.ai/x', 'https://enterprise.colaberry.ai.evil.com/', 7])).toEqual([MAIN_SITE, DEMO]);
    expect(profileAllowedLinks(undefined)).toEqual([MAIN_SITE]);
  });
  it('isEnterpriseCold reads the profile and tolerates missing context', () => {
    expect(isEnterpriseCold(composite())).toBe(true);
    expect(isEnterpriseCold(composite(''))).toBe(false);
    expect(isEnterpriseCold(undefined)).toBe(false);
  });
});

describe('screen', () => {
  const links = [MAIN_SITE, DEMO];
  it('passes a clean draft', () => {
    expect(screenEnterpriseColdDraft({ subject: 'one process', body: goodBody, links })).toEqual([]);
  });
  it('accepts an allowed link with trailing punctuation', () => {
    expect(screenEnterpriseColdDraft({ subject: 'first step', body: `${goodBody}<p>${DEMO}.</p>`, links })).toEqual([]);
  });
  it('flags length, subject, links, dashes, emoji, exclamation, sign-off and banned wording', () => {
    const p = screenEnterpriseColdDraft({
      subject: 'Re: continuing our conversation about your AI plans today',
      body: `<p>Hi — there! ${words(150)} https://enterprise.colaberry.ai/ai-architect \u{1F680}</p><p>Best,<br>Ali</p>`,
      links, bannedRuleIds: ['free_word'],
    });
    const joined = p.join(' | ');
    for (const s of ['words (write 60-110)', 'subject is', 'earlier conversation', 'link not allowed', 'dash', 'emoji', 'exclamation', 'sign-off', 'banned wording (free_word)']) {
      expect(joined).toContain(s);
    }
  });
  it('a closing sentence is not a sign-off; a bare closing line is', () => {
    const body = `<p>Hi Jordan,</p><p>${words(40)}</p>`;
    expect(screenEnterpriseColdDraft({ subject: 'last note', body: `${body}<p>Thank you for reading.</p>`, links })).toEqual([]);
    expect(screenEnterpriseColdDraft({ subject: 'last note', body: `${body}<p>Thanks,<br>Ali</p>`, links }).join(' ')).toContain('sign-off');
  });
  it('boundaries: 25 and 130 words pass, 24 and 131 fail', () => {
    const at = (n: number) => screenEnterpriseColdDraft({ subject: 'ok', body: `<p>Hi ${words(n - 1)}</p>`, links });
    expect(at(25)).toEqual([]);
    expect(at(130)).toEqual([]);
    expect(at(24)[0]).toContain('24 words');
    expect(at(131)[0]).toContain('131 words');
    expect(wordCount('<p>a &amp; b</p>')).toBe(2);
  });
});

describe('subject names their company (2026-12-11: 8 of 15 held on shared "automation for <topic>" subjects)', () => {
  const links = [MAIN_SITE, DEMO];
  const screen = (subject: string, company: string | null | undefined, othersSubjects: string[] = []) =>
    screenEnterpriseColdDraft({ subject, body: goodBody, links, company, othersSubjects });

  it('the real collisions: a topic-only subject is rewritten with the company word named', () => {
    for (const [company, word] of [['Coupa', 'coupa'], ['EOS IT Solutions', 'eos'], ['Alteryx', 'alteryx']]) {
      const p = screen('automation for proposal drafting', company);
      expect(p.join(' ')).toContain(`does not name their company (put "${word}" in it`);
    }
  });
  it('the same topic with the company named passes, and no longer collides across people', () => {
    expect(screen('proposal drafting at coupa', 'Coupa', ['proposal drafting at alteryx'])).toEqual([]);
    expect(screen('Elastic renewal quotes', 'Elastic')).toEqual([]);
    expect(screen('people inc onboarding', 'People Inc.')).toEqual([]);
  });
  it('whole word only: "pros" is not found inside "prospects"', () => {
    expect(screen('prospects lists', 'PROS').join(' ')).toContain('does not name their company');
    expect(screen('pros quote reviews', 'PROS')).toEqual([]);
  });
  it('unknown company: nothing to check', () => {
    expect(screen('one process', null)).toEqual([]);
    expect(screen('one process', '')).toEqual([]);
    expect(screen('one process', 'Inc.')).toEqual([]);
  });
  it('companySubjectWord drops "The" and legal suffixes', () => {
    expect(companySubjectWord('The Vertex Group, Inc.')).toBe('vertex');
    expect(companySubjectWord('Microsoft AI')).toBe('microsoft');
    expect(companySubjectWord('Tungsten')).toBe('tungsten');
    expect(companySubjectWord(undefined)).toBeNull();
    expect(companySubjectWord('X')).toBeNull();
  });
  it('the prompt asks for it', () => {
    expect(buildSystemPrompt('email', params())).toContain('The subject names their company');
  });
});

describe('draft: one rewrite, then hold', () => {
  const ok = { subject: 'one process at northwind', body: goodBody, tokens_used: 10, model: 'm', copy_flags: [] } as any;
  const bad = { subject: 'x', body: '<p>too short</p>', tokens_used: 10, model: 'm', copy_flags: [] } as any;
  it('a clean first draft is used with no extra call', async () => {
    const gen = jest.fn();
    const r = await draftEnterpriseCold(params(), ok, gen);
    expect(r.ok).toBe(true);
    expect(gen).not.toHaveBeenCalled();
  });
  it('a failing draft is rewritten once with the problems stated', async () => {
    const gen = jest.fn().mockResolvedValue(ok);
    const r = await draftEnterpriseCold(params(), bad, gen);
    expect(r.ok).toBe(true);
    expect(r.rewrites).toBe(1);
    expect(gen).toHaveBeenCalledTimes(1);
    expect(gen.mock.calls[0][0].ai_instructions).toContain('YOUR PREVIOUS DRAFT WAS REJECTED');
    expect(r.result.tokens_used).toBe(20);
  });
  it('a rewrite that still fails is held, and never a third call', async () => {
    const gen = jest.fn().mockResolvedValue({ ...bad, copy_flags: [{ rule_id: 'free_word', text: 'free' }] });
    const r = await draftEnterpriseCold(params(), bad, gen);
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toContain('banned wording');
    expect(gen).toHaveBeenCalledTimes(1);
  });
});

describe('validator', () => {
  it('cold profile: no injected booking link and no "mentions Ali" issue', () => {
    const ctx = composite();
    ctx.campaign.stepGoal = 'Book the meeting';
    const r = validateGeneratedMessage('<p>Hi Jordan, this is Ali.</p>', ctx, 'email');
    expect(r.content).not.toContain('Book Your Strategy Call');
    expect(r.issues.join(' ')).not.toContain('mentions Ali');
  });
  it('other campaigns still get the booking link injected', () => {
    const ctx = composite('');
    ctx.campaign.stepGoal = 'Book the meeting';
    expect(validateGeneratedMessage('<p>Hi</p>', ctx, 'email').content).toContain('Book Your Strategy Call');
  });
});

describe('on_complete only_quiet', () => {
  it('is read only when true, and absent rules default to remove', () => {
    expect(readOnComplete({ on_complete: { action: 'move', move_to_campaign_key: 'k', only_quiet: true } }).only_quiet).toBe(true);
    expect(readOnComplete({ on_complete: { action: 'move', move_to_campaign_key: 'k' } })).not.toHaveProperty('only_quiet');
    expect(readOnComplete({}).action).toBe('remove');
  });
});

describe('replies', () => {
  const lead = { id: 42, name: 'Priya Raman', company: 'Lakeshore Credit Union', title: 'VP Operations', email: 'priya@lakeshore.example' };
  const body = 'Yes, send it over.\nThanks\n\nOn Mon, Dec 8, 2026 at 9:00 AM Ali Muwwakkil <ali@colaberry.com> wrote:\n> Hi Priya, the original email text';
  function deps(over: Partial<ColdReplyDeps> = {}): ColdReplyDeps & { sent: any[]; finished: string[]; recorded: string[] } {
    const sent: any[] = []; const finished: string[] = []; const recorded: string[] = [];
    return {
      sent, finished, recorded,
      findColdCampaignsForLead: async () => [{ id: 'c1', settings: {} }, { id: 'c2', settings: {} }],
      finish: async (c: string) => { finished.push(c); return true; },
      alreadyForwarded: async (_l: number, k: string) => recorded.includes(k),
      recordForward: async (_l: number, k: string) => { recorded.push(k); },
      send: async (m: unknown) => { sent.push(m); },
      log: () => undefined,
      ...over,
    } as any;
  }
  it('not in a cold campaign: untouched', async () => {
    const d = deps({ findColdCampaignsForLead: async () => [] });
    expect(await handleEnterpriseColdReply({ lead, campaignId: null, subject: 'Re: x', body }, d)).toBe('not_cold');
    expect(d.sent).toHaveLength(0);
  });
  it('a human reply ends every cold membership and forwards only their words', async () => {
    const d = deps();
    expect(await handleEnterpriseColdReply({ lead, campaignId: 'c1', subject: 'Re: first step', body, messageId: '<m1@x>' }, d)).toBe('forwarded');
    expect(d.finished).toEqual(['c1', 'c2']);
    expect(d.sent).toHaveLength(1);
    expect(d.sent[0].to).toBe('ali@colaberry.com');
    expect(d.sent[0].subject).toBe(`${FORWARD_SUBJECT_PREFIX} Priya Raman, Lakeshore Credit Union`);
    expect(d.sent[0].text).toContain('Yes, send it over.');
    expect(d.sent[0].text).not.toContain('original email text');
    expect(d.sent[0].html).toContain('/admin/leads/42');
  });
  it('is idempotent: a retried delivery is not forwarded twice', async () => {
    const d = deps();
    await handleEnterpriseColdReply({ lead, campaignId: 'c1', subject: 'Re: x', body, messageId: '<m1@x>' }, d);
    expect(await handleEnterpriseColdReply({ lead, campaignId: 'c1', subject: 'Re: x', body, messageId: '<m1@x>' }, d)).toBe('duplicate');
    expect(d.sent).toHaveLength(1);
  });
  it('an out-of-office is neither forwarded nor allowed to end the series', async () => {
    const d = deps();
    expect(await handleEnterpriseColdReply({ lead, campaignId: 'c1', subject: 'Automatic reply: first step', body: 'I am away' }, d)).toBe('auto_reply');
    expect(d.finished).toHaveLength(0);
    expect(d.sent).toHaveLength(0);
  });
  it('a failed forward is reported and the series still ends', async () => {
    const d = deps({ send: async () => { throw Object.assign(new Error('smtp down'), { name: 'UpstreamUnavailable' }); } });
    expect(await handleEnterpriseColdReply({ lead, campaignId: 'c1', subject: 'Re: x', body, messageId: '<m2@x>' }, d)).toBe('forward_failed');
    expect(d.finished).toEqual(['c1', 'c2']);
    expect(d.recorded).toHaveLength(0);
  });
  it('forward address can only be a colaberry.com address', async () => {
    const d = deps({ findColdCampaignsForLead: async () => [{ id: 'c1', settings: { reply_forward_to: 'x@gmail.com' } }] });
    await handleEnterpriseColdReply({ lead, campaignId: 'c1', subject: 'Re: x', body, messageId: '<m3@x>' }, d);
    expect(d.sent[0].to).toBe('ali@colaberry.com');
  });
  it('helpers: own words keep case; automatic replies detected by header or subject; html escaped', () => {
    expect(ownReplyText(body)).toBe('Yes, send it over.\nThanks');
    expect(isAutomaticReply('Re: hi', { 'Auto-Submitted': 'auto-replied' })).toBe(true);
    expect(isAutomaticReply('Out of Office: back Monday', {})).toBe(true);
    expect(isAutomaticReply('Re: first step', { 'Auto-Submitted': 'no' })).toBe(false);
    expect(buildForward({ lead, campaignId: 'c1', subject: '', body: '' }, '<script>').html).toContain('&lt;script&gt;');
  });
});
