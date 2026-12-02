import { checkPostCopy, LIMITS } from '../postCopy';

/** WL9.1: the words that get posted are checked before they post (the "$0" Sohail removed on Dec 2). */
const rules = (r: ReturnType<typeof checkPostCopy>) => r.problems.map((p) => `${p.field}:${p.rule}`);

describe('content rules on every field', () => {
  it('the Dec 2 description is caught, quoting the exact words', () => {
    const r = checkPostCopy({ platform: 'youtube', title: 'GTA 6 is too realistic', description: 'Join us Monday, $0 to attend.' });
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([expect.objectContaining({ field: 'description', rule: 'zero_price', match: '$0' })]);
  });
  it.each([['title', 'A free class'], ['description', 'No cost, no catch'], ['tags', 'no charge']])('flags zero-price words in the %s', (field, text) => {
    const copy = { platform: 'youtube' as const, title: field === 'title' ? text : 'ok', description: field === 'description' ? text : 'ok', tags: field === 'tags' ? [text] : [] };
    expect(rules(checkPostCopy(copy))).toContain(`${field}:zero_price`);
  });
  it('flags partnership wording and dashes, and allows a clock time and a sequence label', () => {
    expect(rules(checkPostCopy({ platform: 'linkedin', description: 'In partnership with Anthropic' }))).toEqual(['description:partnership']);
    expect(rules(checkPostCopy({ platform: 'linkedin', description: 'Build it — live' }))).toEqual(['description:dash']);
    expect(checkPostCopy({ platform: 'youtube', title: 'Ep 3: Monday 6:30 PM Central', description: 'Week 2 of 12' }).ok).toBe(true);
  });
  it('flags an attendee name when a guest list is passed', () => {
    const r = checkPostCopy({ platform: 'instagram', description: 'Great question from Ana tonight' }, { attendees: [{ name: 'Ana Ruiz' }] });
    expect(rules(r)).toEqual(['description:attendee_data']);
  });
});

describe('platform limits', () => {
  it('a clean YouTube Short passes', () => {
    expect(checkPostCopy({ platform: 'youtube', title: 'I built an AI for the boring missions', description: 'Weekly Live, Mondays at 6:30 PM Central.', tags: ['ai', 'gta 6'] })).toEqual({ ok: true, platform: 'youtube', problems: [] });
  });
  it('YouTube: title over 100, tags over 500 in total, and angle brackets', () => {
    expect(rules(checkPostCopy({ platform: 'youtube', title: 'x'.repeat(100) }))).toEqual([]);
    expect(rules(checkPostCopy({ platform: 'youtube', title: 'x'.repeat(101) }))).toEqual(['title:too_long']);
    const tags = Array.from({ length: 50 }, (_, i) => `tag number ${i}`);
    expect(tags.join(',').length).toBeGreaterThan(LIMITS.youtube.tags as number);
    expect(rules(checkPostCopy({ platform: 'youtube', tags }))).toEqual(['tags:too_long']);
    expect(rules(checkPostCopy({ platform: 'youtube', title: 'AI <3' }))).toEqual(['title:invalid_character']);
  });
  it('the description limit is inclusive and per platform', () => {
    expect(checkPostCopy({ platform: 'instagram', description: 'x'.repeat(2200) }).ok).toBe(true);
    expect(rules(checkPostCopy({ platform: 'instagram', description: 'x'.repeat(2201) }))).toEqual(['description:too_long']);
    expect(checkPostCopy({ platform: 'linkedin', description: 'x'.repeat(2201) }).ok).toBe(true);
  });
  it('off YouTube, hashtags count toward the caption and a title is not a field', () => {
    expect(rules(checkPostCopy({ platform: 'instagram', description: 'x'.repeat(2190), tags: ['buildwithai'] }))).toEqual(['description:too_long']);
    expect(rules(checkPostCopy({ platform: 'tiktok', title: 'Too realistic', description: 'ok' }))).toEqual(['title:not_allowed_here']);
  });
  it('Instagram allows 30 hashtags, counting caption hashtags and tags once each', () => {
    const tags = Array.from({ length: 30 }, (_, i) => `t${i}`);
    expect(checkPostCopy({ platform: 'instagram', description: '#t0 #T1 hello', tags }).ok).toBe(true);
    expect(rules(checkPostCopy({ platform: 'instagram', description: '#extra', tags }))).toEqual(['tags:too_many_hashtags']);
  });
});

describe('boundaries', () => {
  it('empty copy passes and blank tags are ignored', () => {
    expect(checkPostCopy({ platform: 'youtube' })).toEqual({ ok: true, platform: 'youtube', problems: [] });
    expect(checkPostCopy({ platform: 'youtube', tags: ['  ', ''] }).ok).toBe(true);
  });
  it('every problem is returned at once, and the same input gives the same answer', () => {
    const copy = { platform: 'youtube' as const, title: `${'x'.repeat(101)} free`, description: 'Only $0 <today>' };
    const a = checkPostCopy(copy);
    expect(rules(a).sort()).toEqual(['description:invalid_character', 'description:zero_price', 'title:too_long', 'title:zero_price']);
    expect(checkPostCopy(copy)).toEqual(a);
  });
});
