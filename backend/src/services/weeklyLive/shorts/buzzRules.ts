/**
 * Ali's buzz rules for a trend Short (2026-12-02), pure and deterministic. A trend is used only while
 * people are already talking about it ("not too early, not too late"), and only when people are already
 * watching jokes LIKE ours about it. Both parts must pass:
 *
 *   1. The topic:      at least MIN_VIDEOS videos whose title names the topic, from the last TOPIC_DAYS
 *                      days, each with MIN_VIEWS or more views.
 *   2. Videos like ours: at least MIN_VIDEOS parodies, skits or jokes that name the topic, from the last
 *                      LIKE_OURS_DAYS days, each with MIN_VIEWS or more views.
 *
 * "Like ours" is read from the title and description only, so every verdict carries HUMAN_CHECK: a
 * person opens the proof links before the Short is scripted. On Dec 2 Ali watched topic-only proof
 * (YouTube Recap explainers) and rejected it; that is the failure part 2 exists to prevent.
 *
 * The "This week in AI" Short (C) has its own rule: every story needs at least one video about it with
 * MIN_VIEWS or more, from the last NEWS_DAYS days if possible and never older than NEWS_MAX_DAYS.
 */
export const MIN_VIEWS = 100_000;
export const MIN_VIDEOS = 3;
export const TOPIC_DAYS = 3;
export const LIKE_OURS_DAYS = 14;
export const NEWS_DAYS = 7;
export const NEWS_MAX_DAYS = 14;
const PROOF_SHOWN = 5;

export const HUMAN_CHECK = 'Picked by title and description, not watched. Open the proof links before scripting.';

export interface FoundVideo {
  id: string; url: string; title: string; channel: string; description: string;
  /** null when the channel hides its count; a hidden count never counts toward the bar. */
  views: number | null;
  publishedAt: string; ageDays: number;
}
export interface BuzzPart { pass: boolean; days: number; checked: number; meeting: number; proof: FoundVideo[] }
export interface BuzzVerdict { pass: boolean; topic: BuzzPart; likeOurs: BuzzPart; reason: string; humanCheck: string }

/** Markers of a joke video in a title or description. Emoji included: 😭 and 💀 are how these titles say "funny". */
const HUMOR = /\b(parody|parodies|parodie|skit|skits|meme|memes|funny|comedy|pov|relatable|but realistic|too realistic|types of people|when you|be like|expectation vs reality|reaction)\b|[\u{1F602}\u{1F923}\u{1F62D}\u{1F480}]/iu;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The names a topic goes by ("gta 6", "gta vi") as one case-insensitive matcher. Input is escaped, so a
 * name can never act as a pattern; spaces match any spacing ("gta6" and "gta 6").
 */
export function topicMatcher(names: readonly string[]): RegExp {
  const alts = names.map((n) => n.trim()).filter(Boolean).map((n) => n.split(/\s+/).map(escapeRe).join('\\s*'));
  if (!alts.length) throw Object.assign(new Error('a topic needs at least one name'), { name: 'ValidationError' });
  return new RegExp(`(^|[^\\p{L}\\p{N}])(${alts.join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu');
}

export const namesTopic = (v: Pick<FoundVideo, 'title'>, topic: RegExp): boolean => topic.test(v.title);
export const looksLikeOurs = (v: Pick<FoundVideo, 'title' | 'description'>, topic: RegExp): boolean =>
  namesTopic(v, topic) && HUMOR.test(`${v.title}\n${v.description}`);

/** Videos in the window that pass `keep`, and those of them at the bar, biggest first. Duplicates count once. */
export function judgePart(videos: readonly FoundVideo[], days: number, keep: (v: FoundVideo) => boolean): BuzzPart {
  const seen = new Set<string>();
  const inWindow = videos.filter((v) => v.ageDays <= days && keep(v) && !seen.has(v.id) && Boolean(seen.add(v.id)));
  const big = inWindow.filter((v) => v.views !== null && v.views >= MIN_VIEWS).sort((a, b) => (b.views as number) - (a.views as number));
  return { pass: big.length >= MIN_VIDEOS, days, checked: inWindow.length, meeting: big.length, proof: big.slice(0, PROOF_SHOWN) };
}

export function judgeBuzz(topicVideos: readonly FoundVideo[], likeOursVideos: readonly FoundVideo[], topic: RegExp): BuzzVerdict {
  const t = judgePart(topicVideos, TOPIC_DAYS, (v) => namesTopic(v, topic));
  const l = judgePart([...topicVideos, ...likeOursVideos], LIKE_OURS_DAYS, (v) => looksLikeOurs(v, topic));
  const reason = t.pass && l.pass ? 'Both parts pass.'
    : !t.pass ? `Too early or too late: ${t.meeting} of the ${MIN_VIDEOS} topic videos needed from the last ${TOPIC_DAYS} days.`
      : `People are talking about it, but ${l.meeting} of the ${MIN_VIDEOS} videos like ours needed. Pick another topic or another kind of joke.`;
  return { pass: t.pass && l.pass, topic: t, likeOurs: l, reason, humanCheck: HUMAN_CHECK };
}

export interface StoryProof { label: string; pass: boolean; fresh: boolean; proof: FoundVideo | null }

/** One story for C: its biggest video that names it, fresh (NEWS_DAYS) first, else up to NEWS_MAX_DAYS. */
export function judgeStory(label: string, videos: readonly FoundVideo[], story: RegExp): StoryProof {
  const at = (days: number) => judgePart(videos, days, (v) => namesTopic(v, story)).proof.find((v) => (v.views as number) >= MIN_VIEWS) ?? null;
  const fresh = at(NEWS_DAYS);
  const proof = fresh ?? at(NEWS_MAX_DAYS);
  return { label, pass: proof !== null, fresh: fresh !== null, proof };
}
