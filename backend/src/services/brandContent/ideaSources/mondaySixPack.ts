/**
 * The Monday session six-pack (BE5.4, BCE-07; 05_CONTENT_SYSTEM.md "One Monday session feeds six posts").
 *
 * From one Monday Weekly Live class the engine makes the six posts of the week, each tagged with its role so the
 * planner puts it only into its own slot (planner.ts `fits`):
 *
 *   role          slot (weekly_slots.json source)     made from
 *   recap         Tue morning  monday_session.recap   the class recap (first recap idea)
 *   clip_hook     Tue afternoon                       a marked moment: a clip or a quote first
 *   clip_control  Wed afternoon                       a marked moment where a person approves or corrects the agent
 *   clip_result   Fri afternoon                       a marked moment: a demo (the finished thing working)
 *   teaser        Sun afternoon                       next Monday's topic as a question (or the open question)
 *   promo         NEXT Mon afternoon                  next Monday's topic and plan
 *
 * Clip roles missing a marked moment are filled from the class recording's transcript clip suggestions (BE5.3),
 * labelled lower confidence, as the content system says. Nothing is invented: a role with no source is NAMED in one
 * note to Ali ("Six-pack for Monday Dec 14: 5 of 6 ready. Missing: promo (next Monday's class has no plan yet)").
 *
 * TIMING. BrandIdeaSources runs Tuesday 5:00 AM Central: it makes the ideas (mondaySession.ts), then `placeSixPack`
 * plans the class's week straight away, so the recap and clips are in their slots well before 6:00 AM. The promo's
 * slot is next week's, which the Friday planner creates; until then the promo is "waiting", not missing.
 *
 * IDEMPOTENT. Every idea is keyed on its source_ref (createSourcedIdea), the placement is the planner's guarded
 * write, and the note is keyed "<session_id>:sixpack". A re-run changes nothing.
 */
import type { SixRole } from '../ideaStore';
import type { SourcedIdea } from '../ideasInbox';
import type { SessionInputs, SessionMoment, SessionRef } from './mondaySession';

export const CLIP_ROLES = ['clip_hook', 'clip_control', 'clip_result'] as const;
export type ClipRole = typeof CLIP_ROLES[number];

/** A transcript clip suggestion (clip_suggestions) on the class recording. */
export interface SessionClip { id: string; start_ms: number; end_ms: number; hook: string; problem: string }

/** The class after this one, when it exists, and its chosen topic. */
export interface NextClass { session: SessionRef; topic: { title: string; spin: string | null } | null }

export const ROLE_LABEL: Record<SixRole, string> = {
  promo: 'promo', recap: 'recap', clip_hook: 'clip: the hook', clip_control: 'clip: human in control', clip_result: 'clip: the result', teaser: 'teaser',
};

const CONTROL_NOTE = /\b(approv\w*|correct\w*|review\w*|overrid\w*|sign[- ]?off|human|person|checks?|decid\w*|in control)\b/i;
const clock = (ms: number): string => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/**
 * Which marked moment plays which clip. Control first (it is the rarest): a question, or a note about a person
 * approving or correcting. Then result: a demo. Then hook: a clip or a quote. Any role still empty takes the
 * remaining moments in the order they were marked.
 */
export function assignClipRoles(moments: readonly SessionMoment[]): Partial<Record<ClipRole, SessionMoment>> {
  const left = [...moments];
  const take = (pred: (m: SessionMoment) => boolean): SessionMoment | undefined => {
    const i = left.findIndex(pred);
    return i < 0 ? undefined : left.splice(i, 1)[0];
  };
  const out: Partial<Record<ClipRole, SessionMoment>> = {};
  const control = take((m) => m.kind === 'question' || CONTROL_NOTE.test(m.note ?? ''));
  const result = take((m) => m.kind === 'demo');
  const hook = take((m) => m.kind === 'clip' || m.kind === 'quote');
  if (hook) out.clip_hook = hook;
  if (control) out.clip_control = control;
  if (result) out.clip_result = result;
  for (const role of CLIP_ROLES) if (!out[role] && left.length) out[role] = left.shift();
  return out;
}

export interface SixPackPlan {
  /** source_ref -> role, for ideas mondaySession.ideasFrom already makes (recap, moments). */
  tags: Map<string, SixRole>;
  /** New ideas the six-pack adds: promo, teaser, and transcript clips for clip roles no moment filled. */
  extra: SourcedIdea[];
  /** source_ref of the idea for each role, or null with the reason in `missing`. */
  refs: Record<SixRole, string | null>;
  missing: Array<{ role: SixRole; why: string }>;
}

/** Pure: the six roles of one class. `ideasRefs` are the source_refs ideasFrom made for this class. */
export function planSixPack(session: SessionRef, inp: SessionInputs, next: NextClass | null, clips: readonly SessionClip[]): SixPackPlan {
  const ref = (kind: string) => `${session.id}:${kind}`;
  const plan: SixPackPlan = { tags: new Map(), extra: [], refs: { promo: null, recap: null, clip_hook: null, clip_control: null, clip_result: null, teaser: null }, missing: [] };
  const on = `Weekly Live, ${session.session_date}`;

  if (inp.recap && inp.recap.ideas.length) { plan.refs.recap = ref('recap:0'); plan.tags.set(ref('recap:0'), 'recap'); }
  else if (inp.recap && inp.recap.quote.trim()) { plan.refs.recap = ref('quote'); plan.tags.set(ref('quote'), 'recap'); }
  else plan.missing.push({ role: 'recap', why: 'the class has no recap yet' });

  const byRole = assignClipRoles(inp.moments);
  const spare = [...clips].sort((a, b) => a.start_ms - b.start_ms || a.id.localeCompare(b.id));
  for (const role of CLIP_ROLES) {
    const m = byRole[role];
    if (m) { plan.refs[role] = ref(`moment:${m.id}`); plan.tags.set(ref(`moment:${m.id}`), role); continue; }
    const c = spare.shift();
    if (c) {
      const r = ref(`clip:${c.id}`);
      plan.refs[role] = r;
      plan.extra.push({
        source: 'monday_session', source_ref: r, six_role: role, title: c.hook,
        body: `Clip from the class recording, ${clock(c.start_ms)} to ${clock(c.end_ms)} (suggested from the transcript, lower confidence).\n\n${c.hook}\n\nProblem: ${c.problem}\n\n(${on})`,
      });
      continue;
    }
    plan.missing.push({ role, why: inp.moments.length ? `only ${inp.moments.length} marked moment${inp.moments.length === 1 ? '' : 's'} and no transcript clip left` : 'no marked moments and no transcript clips' });
  }

  const topic = next?.topic ?? null;
  if (next && topic) {
    const nextOn = `Weekly Live, ${next.session.session_date}`;
    plan.refs.promo = `${next.session.id}:six:promo`;
    plan.extra.push({
      source: 'monday_session', source_ref: plan.refs.promo, six_role: 'promo', title: `This Monday: ${topic.title}`,
      body: [`${nextOn}: the build is "${topic.title}".`, topic.spin ?? ''].filter(Boolean).join('\n\n'),
    });
    plan.refs.teaser = `${next.session.id}:six:teaser`;
    plan.extra.push({
      source: 'monday_session', source_ref: plan.refs.teaser, six_role: 'teaser', title: `Next Monday: ${topic.title}?`,
      body: `Next Monday's build (${nextOn}) is "${topic.title}". Ask it as a question: what would this change for your team?`,
    });
  } else {
    plan.missing.push({ role: 'promo', why: next ? "next Monday's class has no topic yet" : 'no Weekly Live class is set for next Monday' });
    plan.refs.teaser = ref('six:teaser');
    plan.extra.push({
      source: 'monday_session', source_ref: plan.refs.teaser, six_role: 'teaser', title: "Next Monday's build: what problem should we solve?",
      body: `Ask the audience which problem next Monday's live build should solve. (${on}; next week's topic is not chosen yet.)`,
    });
  }
  return plan;
}

/** Where a role's idea ended up after the planner ran. */
export type RoleStatus = 'placed' | 'waiting' | 'taken' | 'passed' | 'missing';

export interface RoleSlot { role: SixRole; local_date: string; slot_key: string; scheduled_for: Date }
export interface SlotNow { local_date: string; slot_key: string; idea_item_id: string | null }

/**
 * Pure: the status of each role. placed = its slot holds its idea; waiting = the promo's slot (next week) is not
 * created yet; taken = the slot holds another idea; passed = the slot's time is gone; missing = no idea.
 */
export function sixPackStatus(targets: readonly RoleSlot[], slots: readonly SlotNow[], ideaIds: Partial<Record<SixRole, string>>, now: Date): Array<{ role: SixRole; status: RoleStatus; local_date: string }> {
  const at = new Map(slots.map((s) => [`${String(s.local_date).slice(0, 10)}/${s.slot_key}`, s]));
  return targets.map((t) => {
    const id = ideaIds[t.role];
    const s = at.get(`${t.local_date}/${t.slot_key}`);
    let status: RoleStatus;
    if (!id) status = 'missing';
    else if (s?.idea_item_id === id) status = 'placed';
    else if (t.scheduled_for.getTime() <= now.getTime()) status = 'passed';
    else if (!s) status = 'waiting';
    else status = s.idea_item_id ? 'taken' : 'waiting';
    return { role: t.role, status, local_date: t.local_date };
  });
}

/** The note to Ali, or null when every role is placed or waiting on its own week. */
export function sixPackNote(monday: string, rows: ReadonlyArray<{ role: SixRole; status: RoleStatus; local_date: string }>, missing: ReadonlyArray<{ role: SixRole; why: string }>): { title: string; body: string } | null {
  const bad = rows.filter((r) => r.status !== 'placed' && r.status !== 'waiting');
  if (!bad.length) return null;
  const ready = rows.length - bad.length;
  const why = (r: { role: SixRole; status: RoleStatus; local_date: string }): string => {
    if (r.status === 'missing') return missing.find((m) => m.role === r.role)?.why ?? 'no idea for it';
    if (r.status === 'taken') return `its ${r.local_date} slot already holds another post`;
    return `its ${r.local_date} slot has passed`;
  };
  return {
    title: `Six-pack for Monday ${monday}: ${ready} of ${rows.length} ready. Missing: ${bad.map((r) => ROLE_LABEL[r.role]).join(', ')}`,
    body: bad.map((r) => `- ${ROLE_LABEL[r.role]}: ${why(r)}`).join('\n'),
  };
}
