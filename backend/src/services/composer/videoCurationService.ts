/**
 * videoCurationService — turns coverage gaps into a budget-packed set of curated
 * short videos, one per gap. The ranking + packing are PURE and deterministic
 * (injectable search dep, stable tiebreaks) so they are fully testable without
 * network. The real search is youtubeClient.searchShortVideos; tests inject a
 * fake. Budget-aware: fills highest-priority gaps first (blueprint order), stops
 * at the time budget, and records every gap it leaves unfilled (no silent drop).
 */
import { CoverageGap } from './coverageGapEngine';
import { VideoCandidate, SearchOptions, searchShortVideos } from './youtubeClient';
import { isLikelyNonEnglishText } from '../intel/languageGuard';

export interface CuratedVideo extends VideoCandidate {
  competency: string;        // canonical gap id this video fills
  competency_label: string;  // human label
}

export interface Unfilled { competency: string; label: string; reason: 'no_candidates' | 'budget' | 'search_error' }

export interface CurationResult {
  videos: CuratedVideo[];
  filled: string[];          // competencies now covered by a curated video
  unfilled: Unfilled[];
  budget_minutes: number;
  used_minutes: number;
  notes: string[];           // human log — why anything was dropped
  source: 'youtube' | 'none';
}

export interface CurationOptions {
  topic?: string;            // blueprint title/topic, sharpens the query
  budgetMinutes?: number;    // default 75
  minSeconds?: number;       // default 180
  maxSeconds?: number;       // default 600
}

export interface CurationDeps {
  search: (query: string, opts?: SearchOptions) => Promise<VideoCandidate[]>;
}

const TARGET_SECONDS = 360; // ~6 min — the sweet spot we bias ranking toward

// Relevance guard: a candidate is only acceptable if its title reads as AI/tech.
// This kills the off-domain misfires (e.g. "circuit breaker" -> electrical UPS,
// "fail closed" -> aircraft engine, "capstone" -> a construction capstone). Better
// to leave a gap unfilled than to put a wrong video in front of a student.
const TECH_ANCHORS = [
  'ai', 'a.i', 'artificial intelligence', 'claude', 'anthropic', 'llm', 'gpt', 'chatgpt',
  'mcp', 'agent', 'prompt', 'coding', 'code', 'software', 'api', 'machine learning', 'ml',
  'model', 'data', 'cloud', 'devops', 'kubernetes', 'docker', 'microservice', 'security',
  'python', 'javascript', 'typescript', 'engineering', 'automation', 'workflow', 'rag',
  'vector', 'embedding', 'neural', 'deep learning', 'database', 'backend', 'frontend',
  'system design', 'skill', 'subagent', 'context', 'token', 'fine-tun', 'openai', 'gemini',
  'architecture', 'observability', 'reliability', 'governance', 'authentication', 'jwt', 'oauth',
];
export function isOnTopic(title: string): boolean {
  const t = ` ${String(title || '').toLowerCase()} `;
  return TECH_ANCHORS.some((a) => t.includes(` ${a} `) || t.includes(`${a} `) || t.includes(` ${a}`));
}

/**
 * RI-14 — the same guard as `isOnTopic` above, for the same stated reason, on a
 * different axis: better to leave a gap unfilled than to key a video a student
 * cannot follow to the coverage it is meant to fill.
 *
 * A Tamil-language video was published into Week 4 as English coverage. The
 * detector already existed — `intel/languageGuard` is pure, unit-tested, and
 * lists `tamil` among its non-English words — but it had exactly ONE caller
 * (`intel/sources/aiVideoStreamSource`), and the curriculum surface never asked
 * it. This is that call.
 *
 * Title AND channel are both checked. RI-14's own video announced its language
 * in the channel name ("AI Coach John (Tamil)") while its title read as
 * English; the reverse — an English channel posting a non-English video — is
 * just as real.
 *
 * This is a COVERAGE decision, not a quality judgment. The video may be
 * excellent; it simply cannot stand as English-language coverage for an
 * English-language week.
 */
export function isEnglishCandidate(c: Pick<VideoCandidate, 'title' | 'channel'>): boolean {
  return !isLikelyNonEnglishText(c?.title, c?.channel);
}

/** PURE — rank candidates for a gap by title relevance, popularity, duration fit. */
export function rankCandidates(cands: VideoCandidate[], gapLabel: string): VideoCandidate[] {
  const words = gapLabel.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const maxViews = Math.max(1, ...cands.map((c) => c.view_count));
  const score = (c: VideoCandidate): number => {
    const t = c.title.toLowerCase();
    const relevance = words.length ? words.filter((w) => t.includes(w)).length / words.length : 0;
    const views = Math.log10(c.view_count + 1) / Math.log10(maxViews + 1);
    const fit = Math.max(0, 1 - Math.abs(c.duration_seconds - TARGET_SECONDS) / TARGET_SECONDS);
    return relevance * 0.5 + views * 0.3 + fit * 0.2;
  };
  return [...cands].sort((a, b) =>
    score(b) - score(a) || b.view_count - a.view_count || a.video_id.localeCompare(b.video_id));
}

/**
 * Curate one video per gap, packed within the time budget. Never throws — a
 * per-gap search failure degrades to that gap being left unfilled with a note.
 */
export async function curateVideosForGaps(
  gaps: CoverageGap[],
  opts: CurationOptions = {},
  deps: CurationDeps = { search: searchShortVideos },
): Promise<CurationResult> {
  const budgetMinutes = opts.budgetMinutes ?? 75;
  const topic = (opts.topic || '').trim();
  const budgetSeconds = budgetMinutes * 60;

  const videos: CuratedVideo[] = [];
  const unfilled: Unfilled[] = [];
  const notes: string[] = [];
  const usedVideoIds = new Set<string>();   // no video fills two gaps in the same week
  let usedSeconds = 0;
  let gotAny = false;

  for (const gap of gaps) {
    const query = (topic ? `${topic} ${gap.label}` : `${gap.label}`) + ' tutorial explained';
    let candidates: VideoCandidate[] = [];
    try {
      candidates = await deps.search(query, { minSeconds: opts.minSeconds, maxSeconds: opts.maxSeconds });
    } catch (e: any) {
      notes.push(`Search failed for "${gap.label}": ${e?.message || 'error'}.`);
      unfilled.push({ competency: gap.competency, label: gap.label, reason: 'search_error' });
      continue;
    }
    if (candidates.length) gotAny = true;
    // On-topic only (kills off-domain misfires), English only (RI-14), and no
    // repeats across gaps.
    const onTopic = rankCandidates(candidates, gap.label).filter((c) => isOnTopic(c.title) && !usedVideoIds.has(c.video_id));
    const ranked = onTopic.filter(isEnglishCandidate);
    const droppedForLanguage = onTopic.length - ranked.length;
    if (droppedForLanguage > 0) {
      // Named, not silent: this module promises "records every gap it leaves
      // unfilled (no silent drop)", and a gap left unfilled because its only
      // candidates were non-English is actionable in a way "no candidates" is
      // not -- a human can go and pick one.
      notes.push(`Skipped ${droppedForLanguage} non-English candidate${droppedForLanguage === 1 ? '' : 's'} for "${gap.label}".`);
    }
    if (!ranked.length) {
      unfilled.push({ competency: gap.competency, label: gap.label, reason: 'no_candidates' });
      continue;
    }
    const best = ranked[0];
    if (usedSeconds + best.duration_seconds > budgetSeconds) {
      unfilled.push({ competency: gap.competency, label: gap.label, reason: 'budget' });
      notes.push(`Left "${gap.label}" unfilled — a ${best.duration_label} video exceeds the remaining ${Math.round((budgetSeconds - usedSeconds) / 60)} min of budget.`);
      continue;
    }
    usedSeconds += best.duration_seconds;
    usedVideoIds.add(best.video_id);
    videos.push({ ...best, competency: gap.competency, competency_label: gap.label });
  }

  const source: CurationResult['source'] = gotAny ? 'youtube' : 'none';
  if (!gotAny && gaps.length) notes.unshift('No video candidates returned — verify YOUTUBE_API_KEY and connectivity.');

  return {
    videos,
    filled: videos.map((v) => v.competency),
    unfilled,
    budget_minutes: budgetMinutes,
    used_minutes: Math.round((usedSeconds / 60) * 10) / 10,
    notes,
    source,
  };
}

export interface TopicPackResult {
  videos: CuratedVideo[];
  used_minutes: number;
  count: number;
  notes: string[];
  source: 'youtube' | 'none';
}

/**
 * Curate a THEMED pack of short videos (e.g. Week 0's "latest in AI") — NOT
 * gap-based. Searches each theme, de-dupes by video id across themes, and
 * collects up to `count` videos (optionally within a time budget). Every video
 * is tagged with one shared competency so it still counts toward coverage. Pure
 * ranking/dedup; injectable search for testing.
 */
export async function curateTopicPack(
  themes: string[],
  competency: string,
  competencyLabel: string,
  opts: { count?: number; budgetMinutes?: number; minSeconds?: number; maxSeconds?: number } = {},
  deps: CurationDeps = { search: searchShortVideos },
): Promise<TopicPackResult> {
  const count = opts.count ?? 35;
  const budgetSeconds = (opts.budgetMinutes ?? 0) * 60; // 0 ⇒ no time cap (count is the cap)
  const seen = new Set<string>();
  const collected: CuratedVideo[] = [];
  const notes: string[] = [];
  let usedSeconds = 0;
  let gotAny = false;

  for (const theme of themes) {
    if (collected.length >= count) break;
    let cands: VideoCandidate[] = [];
    try { cands = await deps.search(theme, { minSeconds: opts.minSeconds, maxSeconds: opts.maxSeconds }); }
    catch (e: any) { notes.push(`Search failed for "${theme}": ${e?.message || 'error'}.`); continue; }
    if (cands.length) gotAny = true;
    // Same two guards as the gap path. Wiring only that one would have left
    // this themed pack -- Week 0's "latest in AI" -- still able to key a
    // non-English video to coverage.
    const themed = rankCandidates(cands, theme).filter((x) => isOnTopic(x.title));
    const english = themed.filter(isEnglishCandidate);
    if (themed.length > english.length) {
      notes.push(`Skipped ${themed.length - english.length} non-English candidate${themed.length - english.length === 1 ? '' : 's'} for "${theme}".`);
    }
    for (const c of english) {
      if (collected.length >= count) break;
      if (seen.has(c.video_id)) continue;
      if (budgetSeconds > 0 && usedSeconds + c.duration_seconds > budgetSeconds) continue;
      seen.add(c.video_id);
      usedSeconds += c.duration_seconds;
      collected.push({ ...c, competency, competency_label: competencyLabel });
    }
  }
  if (!gotAny) notes.unshift('No video candidates returned — verify YOUTUBE_API_KEY and connectivity.');
  return {
    videos: collected,
    used_minutes: Math.round((usedSeconds / 60) * 10) / 10,
    count: collected.length,
    notes,
    source: gotAny ? 'youtube' : 'none',
  };
}

/** Map a curated video to a draft PlanCard payload — tagged with the exact
 *  competency it fills so coverage moves for a real reason. */
export function curatedVideoToCard(v: CuratedVideo, week: number | null) {
  return {
    type: 'video',
    title: v.title,
    subtitle: v.channel || null,
    bucket: 'learn',
    week,
    difficulty: 'intro' as const,
    estimated_time: Math.round(v.duration_seconds / 60),
    points: { learning: 15, builder: 0, community: 0 },
    competencies: [v.competency],
    video_url: v.url,
    rationale: `Fills the "${v.competency_label}" coverage gap (${v.duration_label}, ${v.channel}).`,
  };
}
