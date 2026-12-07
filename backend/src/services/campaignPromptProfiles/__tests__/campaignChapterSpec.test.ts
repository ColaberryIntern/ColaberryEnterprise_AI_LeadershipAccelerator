import { chapterSpecSchema, planChapters } from '../campaignChapterSpec';

const step = (d: number) => ({ delay_days: d, subject: 'one process', step_goal: 'Get a one-line reply', ai_instructions: 'EMAIL 1 OF 21. Ask about one process.' });
const spec = (over: Record<string, unknown> = {}) => ({
  type: 'executive_outreach',
  system_prompt: 'You are Ali. '.repeat(20),
  settings: { prompt_profile: 'enterprise_cold', allowed_links: ['https://enterprise.colaberry.ai/demo-pilot'] },
  chapters: [
    { name: 'Red Carpet Pilot: 1', campaign_key: 'red_carpet_ch1', steps: [0, 3, 7, 10, 14, 17, 21].map(step) },
    { name: 'Red Carpet Pilot: 2', campaign_key: 'red_carpet_ch2', steps: [0, 3, 7].map(step) },
  ],
  ...over,
});

describe('chapter spec', () => {
  it('chains each chapter to the next with only_quiet, and the last one just ends', () => {
    const plans = planChapters(chapterSpecSchema.parse(spec()));
    expect(plans[0].settings.on_complete).toEqual({ action: 'move', move_to_campaign_key: 'red_carpet_ch2', only_quiet: true });
    expect(plans[1].settings.on_complete).toEqual({ action: 'remove' });
    expect(plans[0].settings.campaign_key).toBe('red_carpet_ch1');
    expect(plans[0].settings.prompt_profile).toBe('enterprise_cold');
    expect(plans[0].steps[6]).toMatchObject({ delay_days: 21, channel: 'email', body_template: '', ai_tone: 'consultative' });
  });
  it('is deterministic: the same spec plans the same rows', () => {
    expect(planChapters(chapterSpecSchema.parse(spec()))).toEqual(planChapters(chapterSpecSchema.parse(spec())));
  });
  it('rejects more than 12 steps, steps under 2 days apart, duplicate keys and a bad key', () => {
    const bad = (chapters: unknown[]) => chapterSpecSchema.safeParse(spec({ chapters })).success;
    expect(bad([{ name: 'abc', campaign_key: 'k_one', steps: Array.from({ length: 13 }, (_, i) => step(i * 2)) }])).toBe(false);
    expect(bad([{ name: 'abc', campaign_key: 'k_one', steps: [step(0), step(1)] }])).toBe(false);
    expect(bad([{ name: 'abc', campaign_key: 'k_one', steps: [step(0)] }, { name: 'abd', campaign_key: 'k_one', steps: [step(0)] }])).toBe(false);
    expect(bad([{ name: 'abc', campaign_key: 'Bad Key', steps: [step(0)] }])).toBe(false);
  });
  it('rejects an unknown campaign type and an empty system prompt', () => {
    expect(chapterSpecSchema.safeParse(spec({ type: 'alumni' })).success).toBe(false);
    expect(chapterSpecSchema.safeParse(spec({ system_prompt: '' })).success).toBe(false);
  });
});
