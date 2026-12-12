import { videoMixGuard, type MixBrief } from '../videoMixGuard';

const TOPICS = ['health', 'legal', 'personal finance', 'testimonials'];
let n = 0;
const b = (host: 'real' | 'avatar', over: Partial<MixBrief> = {}): MixBrief => {
  n += 1;
  return { id: `b${n}`, local_date: `2026-12-1${n % 7}`, series_name: host === 'real' ? 'Build clips' : 'The Split', host, status: 'ready', script: 'Invoices get re-keyed by hand.', hook: 'Month end', ...over };
};

describe('videoMixGuard (BE6.4, BCE-48)', () => {
  it('a plan with at least one real-Ali video, avatar at or under half and no blocked topic passes', () => {
    const r = videoMixGuard([b('real'), b('real'), b('avatar'), b('avatar')], TOPICS);
    expect(r).toMatchObject({ ok: true, videos: 4, real: 2, avatar: 2, avatar_share: 0.5, flags: [] });
  });

  it('a plan with no real-Ali video is flagged (and its avatar share too)', () => {
    const r = videoMixGuard([b('avatar'), b('avatar')], TOPICS);
    expect(r.ok).toBe(false);
    expect(r.flags.map((f) => f.rule)).toEqual(['no_real_host', 'avatar_share']);
    expect(r.flags[0].message).toMatch(/0 videos with you on camera; the rule is at least 1/);
  });

  it('an avatar share above the cap is flagged with the numbers', () => {
    const r = videoMixGuard([b('real'), b('avatar'), b('avatar')], TOPICS);
    expect(r.flags).toEqual([expect.objectContaining({ rule: 'avatar_share', message: '2 of 3 videos are avatar-led (67%); the cap is 50%.' })]);
  });

  it('an avatar video on a blocked topic is flagged by brief; a real-host one on the same topic is not', () => {
    const bad = b('avatar', { script: 'Our personal finance tips for the team.' });
    const r = videoMixGuard([b('real', { script: 'Legal intake, rebuilt.' }), bad], TOPICS);
    expect(r.flags).toEqual([expect.objectContaining({ rule: 'avatar_blocked_topic', brief_id: bad.id, message: expect.stringContaining('personal finance') })]);
  });

  it('cancelled briefs do not count, and an empty week is not flagged', () => {
    expect(videoMixGuard([b('real', { status: 'cancelled' }), b('avatar')], TOPICS).flags.map((f) => f.rule)).toEqual(['no_real_host', 'avatar_share']);
    expect(videoMixGuard([], TOPICS)).toEqual({ ok: true, videos: 0, real: 0, avatar: 0, avatar_share: 0, flags: [] });
  });

  it('respects other caps, and the same plan gives the same report (pure)', () => {
    const plan = [b('real'), b('avatar'), b('avatar')];
    expect(videoMixGuard(plan, TOPICS, { max_share: 0.7, min_real_host: 2 }).flags.map((f) => f.rule)).toEqual(['no_real_host']);
    expect(videoMixGuard(plan, TOPICS)).toEqual(videoMixGuard(plan, TOPICS));
  });
});
