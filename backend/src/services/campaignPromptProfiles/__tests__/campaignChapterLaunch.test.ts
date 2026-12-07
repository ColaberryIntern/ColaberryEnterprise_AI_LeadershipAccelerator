/**
 * Launch rules for chained chapters (2026-12-07, session CC-20261125-k4vd).
 */
import { activationOrder, approvalStep, attestationValue, launchSchema, parseAttestations } from '../campaignChapterLaunch';
import { chapterSpecSchema } from '../campaignChapterSpec';

const LAUNCH = {
  sender_email: 'ali@colaberry.com', sender_name: 'Ali Muwwakkil', objective: 'Start enterprise pilots', destination_path: '/demo-pilot',
  governance: { max_unsubscribe_rate: 2, max_bounce_rate: 5, max_sms_failure_rate: 10, min_open_rate: 0.05, min_reply_rate: 0.001,
    ramp_profile: { phase_sizes: [-1], advance_threshold: 0.9, hold_threshold: 0.5, evaluation_window_hours: 24 } },
};
const step = (d: number) => ({ delay_days: d, subject: 's', step_goal: 'g', ai_instructions: 'twenty characters or more here' });
const spec = (extra: Record<string, unknown> = {}) => ({
  type: 'executive_outreach', system_prompt: 'x'.repeat(120), settings: { prompt_profile: 'enterprise_cold', ...extra },
  chapters: [{ name: 'Chapter one', campaign_key: 'ch_one', steps: [step(0), step(3)] }],
});

describe('launch spec', () => {
  it('accepts the Red Carpet launch block', () => {
    expect(launchSchema.safeParse(LAUNCH).success).toBe(true);
  });
  it('rejects a zero governance limit, a bad path and a bad sender', () => {
    expect(launchSchema.safeParse({ ...LAUNCH, governance: { ...LAUNCH.governance, max_bounce_rate: 0 } }).success).toBe(false);
    expect(launchSchema.safeParse({ ...LAUNCH, destination_path: 'demo-pilot' }).success).toBe(false);
    expect(launchSchema.safeParse({ ...LAUNCH, sender_email: 'ali' }).success).toBe(false);
  });
  it('a spec with launch needs a numeric stop rule in settings; without launch it does not', () => {
    expect(chapterSpecSchema.safeParse({ ...spec(), launch: LAUNCH }).success).toBe(false);
    expect(chapterSpecSchema.safeParse({ ...spec({ stop_rule: { max_bounce_rate_pct: 5 } }), launch: LAUNCH }).success).toBe(true);
    expect(chapterSpecSchema.safeParse(spec()).success).toBe(true);
  });
});

describe('approval and activation', () => {
  it('a draft is submitted; pending is approved only when approving; approved does nothing', () => {
    expect(approvalStep('draft', false)).toBe('submit');
    expect(approvalStep(null, false)).toBe('submit');
    expect(approvalStep('pending_approval', false)).toBe('none');
    expect(approvalStep('pending_approval', true)).toBe('approve');
    expect(approvalStep('approved', true)).toBe('none');
  });
  it('activates the last chapter first, so every move target is already active', () => {
    expect(activationOrder([{ campaign_key: 'ch1' }, { campaign_key: 'ch2' }, { campaign_key: 'ch3' }]).map((c) => c.campaign_key)).toEqual(['ch3', 'ch2', 'ch1']);
  });
});

describe('sign-offs', () => {
  it('only the two human checks can be attested', () => {
    expect(parseAttestations('claims_approved, dry_run_reviewed')).toEqual(['claims_approved', 'dry_run_reviewed']);
    expect(parseAttestations(undefined)).toEqual([]);
    expect(() => parseAttestations('approved')).toThrow(/only claims_approved/);
  });
  it('records who, when and what authorized it; refuses a missing approver or reason', () => {
    const v = attestationValue('ali@colaberry.com', 'Ali in chat: go ahead and set it up', new Date('2026-12-07T14:00:00Z'));
    expect(v).toEqual({ by: 'ali@colaberry.com', at: '2026-12-07T14:00:00.000Z', note: 'Ali in chat: go ahead and set it up' });
    expect(() => attestationValue('ali', 'reason here', new Date())).toThrow(/approver email/);
    expect(() => attestationValue('ali@colaberry.com', '', new Date())).toThrow(/authorized/);
  });
});
