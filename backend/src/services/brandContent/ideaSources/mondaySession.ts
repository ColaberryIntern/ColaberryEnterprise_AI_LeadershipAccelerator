/**
 * Idea source: the Monday Weekly Live session (BE3.2, BCE-07).
 *
 * Tuesday 5:00 AM Central (BrandIdeaSources, scheduling/brandContentCrons.ts) reads the most recent
 * Monday Weekly Live class before today and turns what it has into ideas for every enabled brand:
 *   - the chosen topic (weekly_live_plans.chosen_topic_id -> weekly_live_topics)   kind "topic"
 *   - each recap idea, and the recap quote (weekly_live_recaps.summary)          kinds "recap:<n>", "quote"
 *   - each marked moment (weekly_live_moments: clip, quote, question, demo, note) kind "moment:<id>"
 * Each idea is keyed on (brand_id, session_id, kind) through source_ref "<session_id>:<kind>", so a re-run
 * makes nothing new and a dismissed idea never comes back (ideasInbox.createSourcedIdea).
 *
 * MISSING INPUTS ARE NAMED, NEVER GUESSED. A class with no chosen topic, no recap, or no marked moments
 * gets one note in the inbox ("Monday session Dec 14: recap missing"), keyed "<session_id>:gaps"; no
 * class at all gets "monday:<date>:gaps". A note is never handed to the planner.
 *
 * "Weekly Live class" is the rule handoffStore.ts uses: a live_sessions row with a Studio plan
 * (weekly_live_plans) or a curriculum week (weekly_live_session_weeks). Cancelled classes are skipped.
 * Sessions are global (no brand on them), so every enabled brand program gets the same ideas.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { listMoments } from '../../weeklyLive/moments/moments';
import { getRecap } from '../../weeklyLive/recap/recapStore';
import type { Actor } from '../../content/contentWorkflowService';
import type { ProgramView } from '../programStore';
import { addDays, isoWeekday } from '../zonedTime';
import { createSourcedIdea, defaultInboxDeps, type InboxDeps, type SourcedIdea } from '../ideasInbox';

export interface SessionRef { id: string; title: string; session_date: string }
export interface SessionMoment { id: string; kind: string; note: string | null; slideIndex: number | null; slideTitle: string | null }
export interface SessionInputs {
  topic: { title: string; spin: string | null } | null;
  recap: { headline: string; ideas: Array<{ title: string; text: string }>; quote: string } | null;
  moments: SessionMoment[];
}

export interface SessionSource {
  /** The Weekly Live class held on `monday` (YYYY-MM-DD), or null. */
  sessionOn(monday: string): Promise<SessionRef | null>;
  inputs(sessionId: string): Promise<SessionInputs>;
}

export const sqlSessionSource: SessionSource = {
  async sessionOn(monday) {
    const rows = await sequelize.query<SessionRef>(
      `SELECT s.id, s.title, s.session_date::text AS session_date
         FROM live_sessions s
        WHERE s.session_date = CAST(:monday AS DATE)
          AND s.status <> 'cancelled'
          AND (EXISTS (SELECT 1 FROM weekly_live_plans p WHERE p.live_session_id = s.id)
               OR EXISTS (SELECT 1 FROM weekly_live_session_weeks w WHERE w.session_id = s.id))
        ORDER BY s.start_time DESC, s.id
        LIMIT 1`,
      { replacements: { monday }, type: QueryTypes.SELECT },
    );
    return rows[0] ?? null;
  },
  async inputs(sessionId) {
    const [topic] = await sequelize.query<{ title: string; spin: string | null }>(
      `SELECT t.title, t.spin FROM weekly_live_plans p JOIN weekly_live_topics t ON t.id = p.chosen_topic_id
        WHERE p.live_session_id = :sessionId ORDER BY p.created_at DESC, p.id LIMIT 1`,
      { replacements: { sessionId }, type: QueryTypes.SELECT },
    );
    const recapRow = await getRecap(sessionId);
    const s = recapRow?.summary ?? null;
    const moments = await listMoments(sessionId, 50);
    return {
      topic: topic ?? null,
      recap: s ? { headline: s.headline, ideas: s.ideas.map((i) => ({ title: i.title, text: i.text })), quote: s.quote } : null,
      moments: moments.map((m) => ({ id: m.id, kind: m.kind, note: m.note, slideIndex: m.slideIndex, slideTitle: m.slideTitle })),
    };
  },
};

/** The Monday on or before the day before `today` (YYYY-MM-DD, Central): Tuesday's run reads yesterday. */
export function lastMonday(today: string): string {
  const yesterday = addDays(today, -1);
  return addDays(yesterday, -isoWeekday(yesterday)); // isoWeekday: 0 = Monday
}

const MOMENT_WORD: Record<string, string> = { clip: 'Clip', quote: 'Quote', question: 'Question', demo: 'Demo', note: 'Note' };

/** The ideas a class gives, and the inputs it lacked. Pure: no I/O. */
export function ideasFrom(session: SessionRef, inp: SessionInputs): { ideas: SourcedIdea[]; missing: string[] } {
  const ref = (kind: string) => `${session.id}:${kind}`;
  const on = `Weekly Live, ${session.session_date}`;
  const ideas: SourcedIdea[] = [];
  const missing: string[] = [];

  if (inp.topic) ideas.push({ source: 'monday_session', source_ref: ref('topic'), title: inp.topic.title, body: [`${on}: the topic was "${inp.topic.title}".`, inp.topic.spin ?? ''].filter(Boolean).join('\n\n') });
  else missing.push('topic missing');

  if (inp.recap) {
    inp.recap.ideas.forEach((i, n) => ideas.push({ source: 'monday_session', source_ref: ref(`recap:${n}`), title: i.title, body: [i.title, i.text].filter(Boolean).join('\n\n') + `\n\n(${on}, recap)` }));
    if (inp.recap.quote.trim()) ideas.push({ source: 'monday_session', source_ref: ref('quote'), title: inp.recap.quote, body: `"${inp.recap.quote.trim()}"\n\n(${on}, recap quote)` });
  } else missing.push('recap missing');

  if (inp.moments.length) {
    for (const m of inp.moments) {
      const where = m.slideTitle ?? (m.slideIndex != null ? `slide ${m.slideIndex + 1}` : 'the class');
      const title = m.note?.trim() || `${MOMENT_WORD[m.kind] ?? 'Moment'} at ${where}`;
      ideas.push({ source: 'monday_session', source_ref: ref(`moment:${m.id}`), title, body: `${MOMENT_WORD[m.kind] ?? 'Moment'} marked at ${where}${m.note ? `: ${m.note.trim()}` : ''}\n\n(${on})` });
    }
  } else missing.push('no marked moments');

  return { ideas, missing };
}

export interface MondayReport { brand_id: string; monday: string; session_id: string | null; created: number; existing: number; missing: string[] }

const JOB_ACTOR: Actor = { adminId: null, email: null };

/** One brand, one Monday. Safe to run any number of times. */
export async function runMondaySession(program: ProgramView, today: string, src: SessionSource = sqlSessionSource, d: InboxDeps = defaultInboxDeps()): Promise<MondayReport> {
  const monday = lastMonday(today);
  const session = await src.sessionOn(monday);
  const report: MondayReport = { brand_id: program.brand_id, monday, session_id: session?.id ?? null, created: 0, existing: 0, missing: [] };
  const count = (r: { already: boolean }) => { if (r.already) report.existing += 1; else report.created += 1; };

  if (!session) {
    report.missing = ['no Weekly Live class that Monday'];
    await createSourcedIdea(program, JOB_ACTOR, {
      source: 'monday_session', source_ref: `monday:${monday}:gaps`, note: true,
      title: `Monday ${monday}: no Weekly Live class found`, body: `No Weekly Live class was found for Monday ${monday}, so no ideas were made from it.`,
    }, d);
    return report;
  }

  const { ideas, missing } = ideasFrom(session, await src.inputs(session.id));
  for (const idea of ideas) count(await createSourcedIdea(program, JOB_ACTOR, idea, d));
  report.missing = missing;
  if (missing.length) {
    await createSourcedIdea(program, JOB_ACTOR, {
      source: 'monday_session', source_ref: `${session.id}:gaps`, note: true,
      title: `Monday session ${monday}: ${missing.join(', ')}`,
      body: `"${session.title}" (${monday}) had: ${missing.join(', ')}. Ideas were made only from what was there.`,
    }, d);
  }
  return report;
}
