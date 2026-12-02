import { judgeBuzz, judgePart, judgeStory, looksLikeOurs, MIN_VIEWS, topicMatcher, type FoundVideo } from '../buzzRules';

/** Ali's Dec 2 buzz rules, with the real readings from that day as fixtures. */
let n = 0;
const v = (title: string, views: number | null, ageDays: number, description = ''): FoundVideo =>
  ({ id: `v${n += 1}`, url: `https://www.youtube.com/watch?v=v${n}`, title, channel: 'c', description, views, publishedAt: '2026-12-01T00:00:00Z', ageDays });

const gta = topicMatcher(['gta 6', 'gta vi', 'grand theft auto vi']);

describe('topicMatcher', () => {
  it('matches the names in any case and spacing, as whole words', () => {
    expect(gta.test('GTA 6 Is "Too Realistic"')).toBe(true);
    expect(gta.test('gta6 hidden facts')).toBe(true);
    expect(gta.test('The one guy who is sick when GTA VI launches')).toBe(true);
    expect(gta.test('GTA 60 fps mod')).toBe(false);
    expect(gta.test('Vegeta 6 fusions')).toBe(false);
  });
  it('treats a name as text, never as a pattern', () => {
    expect(topicMatcher(['a.b (c)+']).test('a.b (c)+ trailer')).toBe(true);
    expect(topicMatcher(['a.b (c)+']).test('axb cc trailer')).toBe(false);
  });
  it('refuses an empty list of names', () => { expect(() => topicMatcher(['  '])).toThrow('at least one name'); });
});

describe('looksLikeOurs', () => {
  it('needs the topic named AND a joke marker in the title or description', () => {
    expect(looksLikeOurs(v('GTA 6 Is "Too Realistic" 😭', 1, 1), gta)).toBe(true);
    expect(looksLikeOurs(v('Bro could not risk losing GTA 6', 1, 1, 'This is a skit for entertainment'), gta)).toBe(true);
    expect(looksLikeOurs(v('GTA 6 Gameplay Walkthrough Part 1', 1, 1), gta)).toBe(false);
    expect(looksLikeOurs(v('Funny office skit', 1, 1), gta)).toBe(false);
  });
});

describe('judgePart', () => {
  it('counts only videos in the window, at the bar, once each; hidden counts never count', () => {
    const big = v('GTA 6 a', MIN_VIEWS, 2);
    const p = judgePart([big, big, v('GTA 6 b', MIN_VIEWS - 1, 1), v('GTA 6 c', null, 1), v('GTA 6 d', 5_000_000, 4)], 3, () => true);
    expect(p).toMatchObject({ pass: false, checked: 3, meeting: 1 });
    expect(p.proof.map((x) => x.title)).toEqual(['GTA 6 a']);
  });
});

describe('judgeBuzz (both parts must pass)', () => {
  const topicDay = [v('GTA 6 Hype', 6_500_000, 1), v('GTA 6 NPCs', 6_800_000, 2), v('Testing everything in GTA 6', 11_000_000, 2)];
  const jokes = [v('GTA 6 Is "Too Realistic" 😭', 7_647_671, 11), v('The one guy who is ACTUALLY sick when GTA VI launches #skit', 7_944_950, 12),
    v('The different types of people when GTA 6 comes out #comedy', 6_455_416, 13)];

  it('A on Dec 2: GTA 6 passes both parts, biggest proof first', () => {
    const r = judgeBuzz(topicDay, jokes, gta);
    expect(r.pass).toBe(true);
    expect(r.likeOurs.proof[0].views).toBe(7_944_950);
    expect(r.humanCheck).toMatch(/not watched/);
  });
  it('Wrapped on Dec 2: too early (best recent video had 92,328 views)', () => {
    const wrapped = topicMatcher(['spotify wrapped', 'wrapped']);
    const r = judgeBuzz([v('Spotify Wrapped therapist', 92_328, 1), v('mum spotify wrapped', 90_421, 2)], [], wrapped);
    expect(r).toMatchObject({ pass: false, topic: { pass: false, meeting: 0 } });
    expect(r.reason).toMatch(/Too early or too late/);
  });
  it('YouTube Recap on Dec 2: the topic passed, but nothing like ours did, so it fails (Ali rejected the explainers)', () => {
    const recap = topicMatcher(['youtube recap']);
    const explainers = [v('YouTube Recap 2026', 443_588, 1), v('How to find and share your 2026 YouTube Recap!', 361_922, 1), v('What I learned about my mom from YouTube Recap', 343_262, 1)];
    const r = judgeBuzz(explainers, [], recap);
    expect(r.topic.pass).toBe(true);
    expect(r.likeOurs.pass).toBe(false);
    expect(r.pass).toBe(false);
    expect(r.reason).toMatch(/videos like ours/);
  });
  it('a joke video older than 14 days does not count', () => {
    const old = jokes.map((j) => ({ ...j, id: `${j.id}-old`, ageDays: 15 }));
    expect(judgeBuzz(topicDay, old, gta).likeOurs.pass).toBe(false);
  });
});

describe('judgeStory (C)', () => {
  const huang = topicMatcher(['jensen huang']);
  it('prefers a fresh video and marks it fresh', () => {
    const r = judgeStory('Nvidia', [v('Jensen Huang Returns to Nvidia', 4_738_901, 1), v('Jensen Huang older', 9_000_000, 10)], huang);
    expect(r).toMatchObject({ pass: true, fresh: true });
    expect(r.proof?.views).toBe(4_738_901);
  });
  it('falls back to 14 days, not fresh', () => {
    expect(judgeStory('Nvidia', [v('Jensen Huang older', 900_000, 10)], huang)).toMatchObject({ pass: true, fresh: false });
  });
  it('fails without a 100k video that names the story', () => {
    expect(judgeStory('Nvidia', [v('Jensen Huang small', 99_999, 1), v('Something else', 5_000_000, 1)], huang)).toMatchObject({ pass: false, proof: null });
  });
});
