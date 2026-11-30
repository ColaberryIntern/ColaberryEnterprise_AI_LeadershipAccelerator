/**
 * The agent's read-only actions, levels 1 and 2 (AO4.3). Each runs through POST .../agent/intents (intentService), as
 * the signed-in staff member, reads only what that person's Admissions & Ops section already shows them, changes
 * nothing, and returns every record it read so the audit row can list them. Deterministic: no model, no generated
 * text; a summary is the records restated, each statement with its source.
 *
 *   students.search        universal search (studentSearch.ts), live systems only
 *   students.filter        the Students list with filters (the sample list until Release 3, flagged sample)
 *   student360.summarize   one statement per status card, open item and unknown, each naming its system and record
 *   student360.showHistory the 360 history, optionally one source
 *   today.explainItem      one Today queue item: why it is there, what was checked, the next step
 *
 * Failure modes: a source that is down appears in the result as down (from the 360 or search payload); an unknown
 * student or item is a refusal with reason not_found; anything else throws and the intent service records 'failed'.
 */
import { getTodayPayload } from './today/todaySource';
import { allVersions } from './knowledge/knowledgeStore';
import { retrieve, type Citation } from './knowledge/knowledgeRules';
import { centralDay } from './alerts/alertEngine';
import { buildAdmissions } from './admissions/admissionsOverview';
import { readFailures } from './payments/paymentsQueries';
import { stepFor } from './payments/paymentsOverview';
import { checkOne } from './support/supportOverview';
import { z } from 'zod';
import { searchStudents } from './students/studentSearch';
import { buildStudentsSample } from './students/rosterSample';
import { buildStudent360 } from './students/student360';
import type { Student360Payload, StatusKind } from './students/student360Schema';
import type { StudentRow } from './students/studentsSchema';

export interface SourceRef { system: string; ref: string }
export interface Statement { text: string; source: SourceRef | null }

export type ReadData =
  | { kind: 'search'; query: string; hits: Array<{ system: string; system_id: string; display_name: string; enterprise_ref: string | null }>; not_connected: string[]; skipped: Array<{ system: string; error_class: string }> }
  | { kind: 'students'; rows: Array<{ ref: string; name: string; academic: string; contract: string; financial: string; placement: string; needs_attention: string | null }> }
  | { kind: 'summary'; ref: string; name: string; statements: Statement[] }
  | { kind: 'history'; ref: string; source: string | null; events: Array<{ system: string; at: string; summary: string }> }
  | { kind: 'queue_item'; id: string; statements: Statement[] }
  | { kind: 'policies'; query: string; known: boolean; matches: Citation[] }
  | { kind: 'access_check'; ref: string; first_failed: string | null; result: string; resolution: string; steps: Array<{ step: string; source: string; state: string; detail: string }> }
  | { kind: 'failures'; items: Array<{ enrollment_id: string; name: string; plan: string; what_happened: string; step: string }> }
  | { kind: 'follow_ups'; items: Array<{ lead_id: number; name: string; due_at: string; last_contact_at: string | null; channel: string | null }> };

export type ReadOutcome = { ok: true; sample: boolean; data: ReadData; sources: SourceRef[] } | { ok: false; reason: 'not_found' };

/** The actions this module runs. Anything else is not a read action. */
export const READ_ACTIONS = ['students.search', 'students.filter', 'student360.summarize', 'student360.showHistory', 'today.explainItem', 'knowledge.searchPolicies', 'admissions.listFollowUps', 'payments.listFailures', 'support.checkRecords'] as const;
export type ReadActionId = (typeof READ_ACTIONS)[number];
export const isReadAction = (id: string | undefined): id is ReadActionId => !!id && (READ_ACTIONS as readonly string[]).includes(id);

const TITLE: Record<StatusKind, string> = { academic: 'Academic', contract: 'Contract', financial: 'Financial', placement: 'Placement' };
const uniq = (s: SourceRef[]) => [...new Map(s.map((x) => [`${x.system}:${x.ref}`, x])).values()];

async function search(p: Record<string, string>): Promise<ReadOutcome> {
  const r = await searchStudents(p.query, 'auto');
  return {
    ok: true, sample: false,
    data: { kind: 'search', query: r.query, hits: r.hits.map(({ system, system_id, display_name, enterprise_ref }) => ({ system, system_id, display_name, enterprise_ref })), not_connected: r.not_connected, skipped: r.skipped },
    sources: r.hits.map((h) => ({ system: h.system, ref: h.system_id })),
  };
}

/** The four statuses are matched separately: `status` matches any one of them, never a combination. */
export function filterRows(rows: StudentRow[], p: Record<string, string>): StudentRow[] {
  const has = (v: string, want: string | undefined) => !want || v.toLowerCase().includes(want.trim().toLowerCase());
  return rows.filter((r) => has(r.program, p.program) && has(r.cohort ?? '', p.cohort) && (!p.priority || r.priority === p.priority)
    && (!p.status || [r.academic, r.contract, r.financial, r.placement].some((c) => has(c.value, p.status))));
}

function filter(p: Record<string, string>, now: Date): ReadOutcome {
  const list = buildStudentsSample(now);
  const rows = filterRows(list.rows, p);
  return {
    ok: true, sample: list.sample,
    data: { kind: 'students', rows: rows.map((r) => ({ ref: r.ref, name: r.name, academic: r.academic.value, contract: r.contract.value, financial: r.financial.value, placement: r.placement.value, needs_attention: r.needs_attention })) },
    sources: rows.map((r) => ({ system: 'sample', ref: r.ref })),
  };
}

/** Every record the 360 actually read, one entry per system record. */
function readRefs(s: Student360Payload): SourceRef[] {
  return s.systems.filter((x) => x.state === 'ok' || x.state === 'sample').flatMap((x) => x.record_ids.map((ref) => ({ system: x.system, ref })));
}

export function summarize360(s: Student360Payload): Statement[] {
  const recordOf = (system: string | null): SourceRef | null => {
    const sys = s.systems.find((x) => x.system === system);
    return system && sys?.record_ids[0] ? { system, ref: sys.record_ids[0] } : null;
  };
  const out: Statement[] = [];
  for (const k of ['academic', 'contract', 'financial', 'placement'] as StatusKind[]) {
    const c = s.cards[k];
    if (c.facts.length) {
      for (const f of c.facts) out.push({ text: `${TITLE[k]}: ${f.value}${f.detail ? ` (${f.detail})` : ''}.`, source: recordOf(f.system) });
    } else {
      out.push({ text: `${TITLE[k]}: not known. ${c.note ?? ''}`.trim(), source: c.source ? { system: c.source, ref: recordOf(c.source)?.ref ?? 'not read' } : null });
    }
  }
  for (const o of s.open_items) out.push({ text: `Open: ${o.text}`, source: o.system ? { system: o.system, ref: recordOf(o.system)?.ref ?? 'not read' } : null });
  return out;
}

async function student(p: Record<string, string>, now: Date, history: boolean): Promise<ReadOutcome> {
  const s = await buildStudent360(p.ref, now);
  if (!s) return { ok: false, reason: 'not_found' };
  const sources = readRefs(s);
  if (!history) return { ok: true, sample: s.sample, data: { kind: 'summary', ref: p.ref, name: s.identity.name, statements: summarize360(s) }, sources };
  const only = p.source?.trim() || null;
  const events = s.history.filter((e) => !only || e.system === only).map((e) => ({ system: e.system, at: e.at, summary: e.summary }));
  return { ok: true, sample: s.sample, data: { kind: 'history', ref: p.ref, source: only, events }, sources: only ? sources.filter((x) => x.system === only) : sources };
}

async function explainItem(p: Record<string, string>, now: Date): Promise<ReadOutcome> {
  // AO5.2: the same Today a person sees: live in production, the labelled sample elsewhere.
  const today = await getTodayPayload(now);
  const item = today.queue.find((q) => q.id === p.itemId);
  if (!item) return { ok: false, reason: 'not_found' };
  const src: SourceRef = { system: 'today', ref: item.id };
  const statements: Statement[] = [
    { text: `${item.subject.label}: ${item.trigger}.`, source: src },
    { text: `Why it is here: ${item.why}`, source: src },
    { text: `Checked in: ${item.systems_checked.join(', ')}.`, source: src },
    ...(item.down_systems.length ? [{ text: `Possibly out of date: ${item.down_systems.join(', ')} did not answer.`, source: src }] : []),
    { text: `Next step: ${item.next_step}${item.approval === 'read_only' ? ' (changes nothing).' : ' (needs a person to approve).'}`, source: src },
  ];
  return { ok: true, sample: today.sample, data: { kind: 'queue_item', id: item.id, statements }, sources: [src] };
}

/** Only current approved versions answer; nothing matching is "not known" (no answer is invented). */
async function searchPolicies(p: Record<string, string>, now: Date): Promise<ReadOutcome> {
  const r = retrieve(await allVersions(), p.query, centralDay(now));
  const matches = r.known ? r.matches : [];
  return { ok: true, sample: false, data: { kind: 'policies', query: p.query, known: r.known, matches }, sources: matches.map((m) => ({ system: 'knowledge', ref: `${m.doc_key}@v${m.version}` })) };
}

/** Follow-ups due within 7 days, the longest-waiting first; each lead is a record read. */
async function listFollowUps(now: Date): Promise<ReadOutcome> {
  const a = await buildAdmissions(now);
  const items = a.follow_ups.map((f) => ({ lead_id: f.lead_id, name: f.name, due_at: f.due_at, last_contact_at: f.last_contact?.at ?? null, channel: f.last_contact?.channel ?? null }));
  return { ok: true, sample: false, data: { kind: 'follow_ups', items }, sources: items.map((i) => ({ system: 'lead', ref: String(i.lead_id) })) };
}

/** Failed recurring payments with one suggested step; each student is a record read. No card or bank detail. */
async function listFailures(): Promise<ReadOutcome> {
  const items = (await readFailures()).map((f) => ({ enrollment_id: f.enrollment_id, name: f.full_name?.trim() || 'Unnamed', plan: f.plan, what_happened: f.reason?.trim() || 'Past due (no reason recorded)', step: stepFor(f.reason) }));
  return { ok: true, sample: false, data: { kind: 'failures', items }, sources: items.map((i) => ({ system: 'app_colaberry', ref: i.enrollment_id })) };
}

/** The paid-without-access check for one student: which of the three steps failed, and its source. */
async function checkRecords(p: Record<string, string>, now: Date): Promise<ReadOutcome> {
  if (!z.string().uuid().safeParse(p.ref).success) return { ok: false, reason: 'not_found' }; // the same rule as GET /support/check/:ref
  const c = await checkOne(p.ref, now);
  if (!c) return { ok: false, reason: 'not_found' };
  return { ok: true, sample: false, data: { kind: 'access_check', ref: p.ref, first_failed: c.first_failed, result: c.result, resolution: c.resolution, steps: c.steps.map((s) => ({ step: s.step, source: s.source, state: s.state, detail: s.detail })) },
    sources: [...new Set(c.steps.filter((s) => s.state !== 'not_reached').map((s) => s.source))].map((system) => ({ system, ref: p.ref })) };
}

export async function runReadAction(id: ReadActionId, params: Record<string, string>, now: Date = new Date()): Promise<ReadOutcome> {
  const out = await (async () => {
    switch (id) {
      case 'students.search': return search(params);
      case 'students.filter': return filter(params, now);
      case 'student360.summarize': return student(params, now, false);
      case 'student360.showHistory': return student(params, now, true);
      case 'today.explainItem': return explainItem(params, now);
      case 'knowledge.searchPolicies': return searchPolicies(params, now);
      case 'admissions.listFollowUps': return listFollowUps(now);
      case 'payments.listFailures': return listFailures();
      case 'support.checkRecords': return checkRecords(params, now);
      default: { const never: never = id; throw new Error(`ContractViolation: unknown read action ${String(never)}`); }
    }
  })();
  return out.ok ? { ...out, sources: uniq(out.sources) } : out;
}
