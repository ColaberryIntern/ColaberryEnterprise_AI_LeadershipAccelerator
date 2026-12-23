import { trackedSource } from './contentTouches';
import type { BrandLinkKind } from './brandUtm';
import { sequelizePerformanceStore, type Numbers, type PerformanceStore, type Published, type Snapshot, type SnapshotSource, type Subject } from './performanceStore';
import { sequelizeResultsStore, type ClickRow, type ResultsStore, type SignupRow } from './resultsStore';

/**
 * What each post and video brought (BE7.3, BCE-29 and BCE-30): clicks, sign-ups, booked calls, and the network's own numbers.
 *
 * COUNTED FROM ROWS. Every count keeps the ids of the rows behind it, and the totals are the sums of the lines shown: a
 * sign-up is credited once, to the last post or video before the form, else to the profile link, else "direct or unknown".
 *
 * CLICKS are people's clicks (known bots are left out) from the moment the post went live. Earlier ones are the approver
 * trying the link in the preview.
 */
export interface Count { n: number; rows: string[] }
export const count = (rows: readonly string[]): Count => ({ n: rows.length, rows: [...rows] });

export const keyOf = (s: Subject): string => `${s.kind}:${s.id}`;
const PROFILE = 'profile';
export const DIRECT = 'direct_or_unknown';
/** Sign-ups whose last post is not live any more. They still count. */
export const GONE = 'gone';

const linkKey = (l: { kind: BrandLinkKind; ref: string }): string =>
  l.kind === 'offer_post' ? `post:${l.ref}` : l.kind === 'profile' ? PROFILE : `video:${l.ref}`;

/** Clicks by subject key (or "profile"), each after its post went live. */
export function clicksBy(clicks: readonly ClickRow[], published: readonly Published[]): Map<string, ClickRow[]> {
  const live = new Map(published.map((p) => [keyOf(p.subject), Date.parse(p.published_at)]));
  const out = new Map<string, ClickRow[]>();
  for (const c of clicks) {
    const key = linkKey(c);
    const from = key === PROFILE ? 0 : live.get(key);
    if (from === undefined || Date.parse(c.at) < from) continue;
    out.set(key, [...(out.get(key) ?? []), c]);
  }
  return out;
}

/** Where a sign-up is credited. Exactly one place, so the lines always add up to the total. */
export function creditOf(s: SignupRow, live: ReadonlySet<string>): string {
  const last = s.attribution?.last;
  if (last) return live.has(linkKey(last)) ? linkKey(last) : GONE;
  return trackedSource(s.attribution) === 'profile' ? PROFILE : DIRECT;
}

export interface NetworkNumbers extends Numbers { id: string; source: SnapshotSource; captured_on: string; period_days: number }
/** A total to date says more than a week's numbers, so it wins; then the newest; then the longest. */
export function latestNumbers(snapshots: readonly Snapshot[], subject: Subject): NetworkNumbers | null {
  const [best] = snapshots.filter((s) => s.subject.kind === subject.kind && s.subject.id === subject.id).sort((a, b) =>
    Number(b.period_days === 0) - Number(a.period_days === 0) || b.captured_on.localeCompare(a.captured_on) || b.period_days - a.period_days);
  return best ? { ...best.numbers, id: best.id, source: best.source, captured_on: best.captured_on, period_days: best.period_days } : null;
}

export interface Line { key: string; clicks: Count; leads: Count; booked: Count }
export interface ResultRow extends Line {
  kind: Subject['kind']; id: string; title: string; url: string | null; published_at: string; pillar: string | null; format: string | null;
  /** Release 5 (W1): the post's kind tag, or null. */
  post_kind: string | null;
  /** Sign-ups this was the FIRST post or video for. Shown beside, never added to the totals. */
  first_for: Count;
  numbers: NetworkNumbers | null;
}
export interface Results { rows: ResultRow[]; profile: Line; direct: Line; gone: Line; totals: { clicks: number; leads: number; booked: number } }

export function buildResults(published: readonly Published[], clicks: readonly ClickRow[], signups: readonly SignupRow[], snapshots: readonly Snapshot[]): Results {
  const live = new Set(published.map((p) => keyOf(p.subject)));
  const byClick = clicksBy(clicks, published);
  const credited = new Map<string, SignupRow[]>();
  for (const s of signups) { const k = creditOf(s, live); credited.set(k, [...(credited.get(k) ?? []), s]); }
  const line = (key: string): Line => {
    const mine = credited.get(key) ?? [];
    return {
      key, clicks: count((byClick.get(key) ?? []).map((c) => c.id)), leads: count(mine.map((s) => String(s.lead_id))),
      booked: count(mine.flatMap((s) => (s.booked ? [s.booked] : []))),
    };
  };
  const rows = published.map((p): ResultRow => ({
    ...line(keyOf(p.subject)), kind: p.subject.kind, id: p.subject.id, title: p.title, url: p.url, published_at: p.published_at, pillar: p.pillar, format: p.format, post_kind: p.post_kind ?? null,
    first_for: count(signups.filter((s) => s.attribution?.first && linkKey(s.attribution.first) === keyOf(p.subject)).map((s) => String(s.lead_id))),
    numbers: latestNumbers(snapshots, p.subject),
  }));
  const [profile, direct, gone] = [line(PROFILE), line(DIRECT), line(GONE)];
  const all: Line[] = [...rows, profile, direct, gone];
  const sum = (k: 'clicks' | 'leads' | 'booked') => all.reduce((n, l) => n + l[k].n, 0);
  return { rows, profile, direct, gone, totals: { clicks: sum('clicks'), leads: sum('leads'), booked: sum('booked') } };
}

export async function readResults(
  brandId: string, performance: PerformanceStore = sequelizePerformanceStore, store: ResultsStore = sequelizeResultsStore,
): Promise<Results> {
  const [published, clicks, signups, snapshots] = await Promise.all([
    performance.published(brandId), store.clicks(brandId), store.signups(brandId), performance.snapshots(brandId),
  ]);
  return buildResults(published, clicks, signups, snapshots);
}
