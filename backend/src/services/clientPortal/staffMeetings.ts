/**
 * Staff side of client meetings (EP1.6): see every meeting for the company, write the recap (recording link,
 * summary, decisions, actions with owners), have the AI draft it from pasted notes, and publish it. M0 Q4: the
 * AI drafts, a person publishes; the client sees a recap only once published (clientMeetingsView.ts).
 *
 * AI draft failure handling: 30 s timeout per attempt, at most 2 attempts, output validated with Zod. If every
 * attempt fails (timeout, error, malformed output) the staff member gets a blank draft and a plain note, never an
 * exception: nothing is saved, and they can write the recap by hand. Every query is scoped to the company.
 */
import { z } from 'zod';
import type { Model } from 'sequelize';
import { ClientMeeting } from '../../models';
import { staffRead } from './clientPortalReads';
import { FREE_WORD_RULE, ruleRegex } from '../content/bannedCopyRule';
import { ymd } from './staffMilestones';

export const recapSchema = z.object({
  // http(s) only: the client screen puts this in a link, so a javascript: URL must never be accepted.
  recordingUrl: z.string().trim().url().max(500).refine((u) => /^https?:\/\//i.test(u), 'Use an http(s) link').nullable().optional(),
  summary: z.string().trim().max(4000).nullable().optional(),
  decisions: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  actions: z.array(z.object({ text: z.string().trim().min(1).max(500), owner: z.string().trim().max(120).nullable().optional(), dueOn: ymd.nullable().optional() }).strict()).max(30).default([]),
}).strict();
export type Recap = z.infer<typeof recapSchema>;
export const draftSchema = z.object({ notes: z.string().trim().min(1).max(20_000) }).strict();

export class MeetingNotFound extends Error {
  readonly name = 'MeetingNotFound';
  readonly status = 404;
  constructor() { super('Meeting not found'); }
}

export class RecapMissing extends Error {
  readonly name = 'RecapMissing';
  readonly status = 409;
  constructor() { super('Write or draft the recap before publishing'); }
}

export const AI_TIMEOUT_MS = 30_000;
export const AI_ATTEMPTS = 2;
const BLANK: Recap = { recordingUrl: null, summary: null, decisions: [], actions: [] };

export interface StaffMeeting { id: string; startsAt: string; status: string; link: string | null; recap: Recap | null; recapStatus: string }
const v = (m: Model, k: string) => m.get(k) as never;
const toStaff = (m: Model): StaffMeeting => ({
  id: v(m, 'id'), startsAt: new Date(v(m, 'starts_at')).toISOString(), status: v(m, 'status'), link: v(m, 'link'), recap: v(m, 'recap'), recapStatus: v(m, 'recap_status'),
});

export async function listMeetings(orgId: string): Promise<StaffMeeting[]> {
  return (await staffRead(ClientMeeting, orgId, {}, { order: [['starts_at', 'DESC']] })).map(toStaff);
}

async function companyMeeting(orgId: string, id: string): Promise<Model> {
  const m = await ClientMeeting.findOne({ where: { id, org_id: orgId } });
  if (!m) throw new MeetingNotFound();
  return m;
}

/** Save the recap as a draft (unpublishes it if it was published: an edit is reviewed again before the client sees it). */
export async function saveRecap(orgId: string, id: string, recap: Recap): Promise<StaffMeeting> {
  const m = await companyMeeting(orgId, id);
  await m.update({ recap, recap_status: 'draft', updated_at: new Date() });
  return toStaff(m);
}

/** Publish or unpublish. Publishing needs a saved recap. */
export async function publishRecap(orgId: string, id: string, published: boolean): Promise<StaffMeeting> {
  const m = await companyMeeting(orgId, id);
  if (published && !v(m, 'recap')) throw new RecapMissing();
  await m.update({ recap_status: published ? 'published' : (v(m, 'recap') ? 'draft' : 'none'), updated_at: new Date() });
  return toStaff(m);
}

const SYSTEM = [
  'You turn a Colaberry staff member\'s raw meeting notes into a short recap for the client.',
  'Return JSON: {"summary": string, "decisions": string[], "actions": [{"text": string, "owner": string|null, "dueOn": "YYYY-MM-DD"|null}], "recordingUrl": string|null}.',
  'Use ONLY facts in the notes. Never invent a decision, owner, date or link. Plain American English, no em dashes.',
  'Never include pricing, margin, negotiation or internal-only remarks: those stay internal.',
  `Never use the word "${FREE_WORD_RULE.word}" (client copy rule).`,
].join('\n');
const BANNED = ruleRegex(FREE_WORD_RULE);

function timed<T>(p: Promise<T>): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([p.finally(() => clearTimeout(t)), new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`AI draft timed out after ${AI_TIMEOUT_MS}ms`)), AI_TIMEOUT_MS); })]);
}

/** AI draft from notes. Never throws for AI trouble: returns a blank draft and aiFailed. Does not save. */
export async function draftRecap(orgId: string, id: string, notes: string): Promise<{ recap: Recap; aiFailed: boolean }> {
  await companyMeeting(orgId, id);
  // Loaded on demand: the AI client pulls the database layer in, and this module is imported by shared route middleware.
  const { chatJson } = await import('../runtime/runtimeAi');
  for (let attempt = 1; attempt <= AI_ATTEMPTS; attempt += 1) {
    try {
      const { parsed } = await timed(chatJson('client-portal-recap', SYSTEM, `Meeting notes:\n${notes}`, undefined, 1500));
      const recap = recapSchema.safeParse(parsed);
      if (!recap.success) throw new Error('AI recap did not match the expected shape');
      if (BANNED.test(JSON.stringify(recap.data))) throw new Error('AI recap used a banned client word');
      return { recap: recap.data, aiFailed: false };
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', service: 'client-portal-meetings', event: 'client_portal_recap_draft_failed', outcome: 'failure',
        error_class: /timed out/.test(String((err as Error)?.message)) ? 'TimeoutError' : 'UpstreamUnavailable', context: { org_id: orgId, meeting_id: id, attempt, message: String((err as Error)?.message || err).slice(0, 200) } }));
    }
  }
  return { recap: BLANK, aiFailed: true };
}
