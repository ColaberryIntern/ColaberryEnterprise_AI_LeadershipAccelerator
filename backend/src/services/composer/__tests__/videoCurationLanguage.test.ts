/**
 * RI-14 — a non-English video can no longer be keyed to a coverage gap.
 *
 * A Tamil-language video reached Week 4 as English coverage. The detector for
 * it already existed and was unit-tested; it simply had one caller, and the
 * curriculum surface was not it. These tests cover the new call at BOTH filter
 * sites, because wiring only the gap-based one would have left Week 0's themed
 * "latest in AI" pack still able to do the same thing.
 */
import { secondsToLabel, VideoCandidate } from '../youtubeClient';
import {
  curateVideosForGaps,
  curateTopicPack,
  isEnglishCandidate,
  isOnTopic,
} from '../videoCurationService';
import { CoverageGap } from '../coverageGapEngine';

const vid = (
  id: string,
  title: string,
  channel = `ch-${id}`,
  seconds = 360,
  views = 1000,
): VideoCandidate => ({
  video_id: id,
  title,
  channel,
  url: `https://www.youtube.com/watch?v=${id}`,
  duration_seconds: seconds,
  duration_label: secondsToLabel(seconds),
  thumbnail_url: null,
  view_count: views,
});

const gap = (competency: string, label: string): CoverageGap => ({ competency, label });

describe('isEnglishCandidate', () => {
  it('rejects the ACTUAL RI-14 video — the language is in the channel, not the title', () => {
    // This is the shape that got through: an English-reading title on a
    // Tamil-language channel. A title-only check would still miss it.
    expect(isEnglishCandidate(vid('wNKTBCuuMUU', 'AI Agents Full Course', 'AI Coach John (Tamil)')))
      .toBe(false);
  });

  it('rejects a non-English TITLE on an innocuous channel', () => {
    expect(isEnglishCandidate(vid('x', 'Prompt Engineering in Hindi', 'Tech Channel'))).toBe(false);
    expect(isEnglishCandidate(vid('x', 'Yapay zeka ile kodlama', 'Tech Channel'))).toBe(false);
  });

  it('rejects a non-Latin script title', () => {
    expect(isEnglishCandidate(vid('x', 'AI エージェント入門', 'Tech'))).toBe(false);
    expect(isEnglishCandidate(vid('x', '人工智能代理', 'Tech'))).toBe(false);
  });

  it('accepts ordinary English, including punctuation and accents', () => {
    expect(isEnglishCandidate(vid('a', 'Build an AI Agent — Full Tutorial', 'Fireship'))).toBe(true);
    expect(isEnglishCandidate(vid('b', 'Claude Code: a practical guide', 'Anthropic'))).toBe(true);
    expect(isEnglishCandidate(vid('c', 'Café-style RAG in 10 minutes', 'Dev'))).toBe(true);
    expect(isEnglishCandidate(vid('d', 'MCP servers, step by step', 'Matt Pocock'))).toBe(true);
  });

  it('survives missing fields rather than throwing', () => {
    expect(isEnglishCandidate({ title: '', channel: '' })).toBe(true);
    expect(isEnglishCandidate({ title: null as any, channel: undefined as any })).toBe(true);
    expect(() => isEnglishCandidate(null as any)).not.toThrow();
  });

  it('ALSO drops an English video ABOUT a language -- a measured, chosen cost', () => {
    /*
     * The one real false-positive class, measured rather than assumed:
     * `NON_ENGLISH_LANGUAGE_WORDS` matches whole words, so an English-language video whose
     * SUBJECT is another language reads as non-English coverage and is dropped.
     *
     * This test exists so the next reader knows the behavior is chosen, not accidental. It is
     * inherited from the pre-existing guard, it fails in the direction this module already
     * declares correct ("better to leave a gap unfilled than to put a wrong video in front of a
     * student"), and the drop is NAMED in `notes` rather than silent -- so a human can see the
     * gap and go pick a video for it.
     *
     * If that cost ever stops being acceptable, the fix is in `intel/languageGuard` (requiring a
     * language word to appear WITHOUT an English-subject cue), not here -- and this test is what
     * will tell whoever makes that change that they have changed something deliberate.
     */
    expect(isEnglishCandidate(vid('x', 'Fine-tuning an LLM for Japanese translation', 'Dev'))).toBe(false);
    expect(isEnglishCandidate(vid('x', 'Building an AI tutor for Hindi speakers', 'Dev'))).toBe(false);
    expect(isEnglishCandidate(vid('x', 'Arabic NLP with transformers', 'Dev'))).toBe(false);
    // And the ordinary case is untouched, so the guard has not become a blanket refusal.
    expect(isEnglishCandidate(vid('x', 'AI agents 101', 'Dev'))).toBe(true);
  });

  it('is a SEPARATE axis from isOnTopic — neither subsumes the other', () => {
    const tamilButOnTopic = vid('x', 'AI agent tutorial', 'AI Coach John (Tamil)');
    expect(isOnTopic(tamilButOnTopic.title)).toBe(true);     // on topic
    expect(isEnglishCandidate(tamilButOnTopic)).toBe(false); // but not English

    const englishOffTopic = vid('y', 'Sourdough starter guide', 'Baking');
    expect(isOnTopic(englishOffTopic.title)).toBe(false);
    expect(isEnglishCandidate(englishOffTopic)).toBe(true);
  });
});

describe('curateVideosForGaps — the gap-based filter site', () => {
  it('does not key a non-English video to a gap, and says so in the notes', async () => {
    const res = await curateVideosForGaps(
      [gap('mcp_server', 'MCP server')],
      {},
      { search: async () => [vid('tamil1', 'MCP agent tutorial', 'AI Coach John (Tamil)')] },
    );

    expect(res.videos).toHaveLength(0);
    expect(res.filled).toEqual([]);
    expect(res.unfilled).toHaveLength(1);
    expect(res.unfilled[0].competency).toBe('mcp_server');
    // No silent drop — this module's own promise.
    expect(res.notes.join(' ')).toMatch(/non-English candidate/i);
  });

  it('prefers the English candidate over a higher-ranked non-English one', async () => {
    // The non-English video is deliberately the stronger candidate on every
    // ranking signal: exact label match and far more views. It must still lose.
    const res = await curateVideosForGaps(
      [gap('mcp_server', 'MCP server')],
      {},
      {
        search: async () => [
          vid('tamil1', 'MCP server complete guide', 'AI Coach John (Tamil)', 360, 5_000_000),
          vid('eng1', 'MCP server basics', 'Fireship', 360, 10),
        ],
      },
    );

    expect(res.videos).toHaveLength(1);
    expect(res.videos[0].video_id).toBe('eng1');
    expect(res.notes.join(' ')).toMatch(/Skipped 1 non-English candidate/i);
  });

  it('leaves English curation untouched when nothing is non-English', async () => {
    const res = await curateVideosForGaps(
      [gap('mcp_server', 'MCP server')],
      {},
      { search: async () => [vid('eng1', 'MCP server basics', 'Fireship')] },
    );
    expect(res.videos).toHaveLength(1);
    expect(res.notes.join(' ')).not.toMatch(/non-English/i);
  });
});

describe('curateTopicPack — the themed-pack filter site (Week 0)', () => {
  it('drops non-English candidates here TOO', async () => {
    // The site that would have stayed open if only the gap path were wired.
    const res = await curateTopicPack(
      ['latest in AI'],
      'ai_news',
      'Latest in AI',
      { count: 10 },
      {
        search: async () => [
          vid('tamil1', 'AI news this week', 'AI Coach John (Tamil)'),
          vid('hindi1', 'AI samachar in Hindi', 'Tech Hindi'),
          vid('eng1', 'AI news this week', 'Fireship'),
        ],
      },
    );

    expect(res.videos.map((v) => v.video_id)).toEqual(['eng1']);
    expect(res.count).toBe(1);
    expect(res.notes.join(' ')).toMatch(/Skipped 2 non-English candidates/i);
  });

  it('still reports source youtube when candidates came back but all were dropped', async () => {
    // "No candidates returned — verify YOUTUBE_API_KEY" would be a misleading
    // diagnosis when the search worked fine and the filter did its job.
    const res = await curateTopicPack(
      ['latest in AI'],
      'ai_news',
      'Latest in AI',
      { count: 10 },
      { search: async () => [vid('tamil1', 'AI news', 'AI Coach John (Tamil)')] },
    );
    expect(res.videos).toHaveLength(0);
    expect(res.source).toBe('youtube');
    expect(res.notes.join(' ')).not.toMatch(/YOUTUBE_API_KEY/);
  });
});
