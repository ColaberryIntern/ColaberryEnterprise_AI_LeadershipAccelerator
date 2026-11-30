import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildInbox, buildThread, checkThreadDraft } from '../../services/admissionsOps/communications/commsOverview';
import { logFailure, sendValidated } from '../campusRoutes';

/**
 * Communications (AO7.2), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on each route).
 *   GET  /communications?filter=           the inbox: one thread per person over the readable channels, newest first;
 *                                           the channels not read, by name, with what each needs; the bulk rule
 *   GET  /communications/threads/:ref      a thread, messages in time order across channels, and the before-you-send
 *                                           panel (commitments, other open conversations, consent per channel)
 *   POST /communications/threads/:ref/check  check a draft before it goes to Approvals: recipients (more than one is
 *                                           level 5), the channel's opt-out, and each sensitive topic against Knowledge.
 *                                           Pure: nothing is stored or sent.
 */
const Iso = z.string().datetime({ offset: true });
const FilterQ = z.object({ filter: z.enum(['all', 'unanswered', 'email', 'sms', 'voice', 'dm']).default('all') }).strict();
const RefP = z.object({ ref: z.string().regex(/^(lead-\d{1,12}|enr-[0-9a-fA-F-]{36})$/) });
const Channel = z.enum(['email', 'sms', 'voice']);
const CheckBody = z.object({ body: z.string().trim().min(1).max(10_000), recipients: z.string().trim().min(1).max(5_000), channel: Channel.nullable().default(null) }).strict();
const NotRead = z.array(z.object({ channel: z.string(), needs: z.string() }).strict());
const Inbox = z.object({
  generated_at: Iso, window_days: z.number().int(), filter: z.string(), counts: z.object({ all: z.number().int(), unanswered: z.number().int() }).strict(),
  threads: z.array(z.object({ ref: z.string(), name: z.string(), last_at: Iso, messages: z.number().int(), channels: z.array(z.string()), unanswered: z.boolean(), days_since: z.number().int() }).strict()),
  not_read: NotRead, rule: z.string().min(1),
}).strict();
const Consent = z.object({ channel: Channel, state: z.enum(['opted_out', 'no_opt_out_on_file']), source: z.string().nullable(), since: z.string().nullable() }).strict();
const Thread = z.object({
  ref: z.string(), name: z.string(), profile: z.string().nullable(), window_days: z.number().int(),
  messages: z.array(z.object({ at: Iso, channel: z.string(), direction: z.enum(['inbound', 'outbound']), source: z.string(), subject: z.string().nullable(), text: z.string(), status: z.string() }).strict()),
  before_you_send: z.object({
    commitments: z.array(z.object({ at: Iso, channel: z.string(), direction: z.string(), sentence: z.string() }).strict()), commitments_note: z.string(),
    open: z.array(z.object({ kind: z.enum(['ticket', 'approval']), label: z.string(), since: Iso, link: z.string().nullable() }).strict()),
    consent: z.array(Consent).length(3),
  }).strict(),
}).strict();
const Policy = z.union([
  z.object({ topic: z.string(), label: z.string(), state: z.literal('covered'), policy: z.object({ doc_key: z.string(), title: z.string(), version: z.number().int(), effective_on: z.string() }).strict() }).strict(),
  z.object({ topic: z.string(), label: z.string(), state: z.literal('no_policy'), note: z.string() }).strict(),
]);
const CheckOut = z.object({ recipients: z.number().int(), level: z.union([z.literal(3), z.literal(5)]), bulk_note: z.string().nullable(), channel: Channel.nullable(),
  opted_out: z.boolean(), consent_note: z.string().nullable(), policy: z.array(Policy), clear: z.boolean() }).strict();

export async function getInbox(req: Request, res: Response): Promise<void> {
  const q = FilterQ.safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: 'Unknown filter.' }); return; }
  try { sendValidated(res, Inbox, await buildInbox(q.data.filter, new Date()), 'admissions_ops_comms_inbox'); }
  catch (err) { logFailure('admissions_ops_comms_inbox_failed', err); res.status(500).json({ error: 'Communications did not load.' }); }
}

export async function getThread(req: Request, res: Response): Promise<void> {
  const p = RefP.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Malformed thread reference.' }); return; }
  try {
    const t = await buildThread(p.data.ref, new Date());
    if (!t) { res.status(404).json({ error: 'No such person.' }); return; }
    sendValidated(res, Thread, t, 'admissions_ops_comms_thread');
  } catch (err) { logFailure('admissions_ops_comms_thread_failed', err); res.status(500).json({ error: 'The conversation did not load.' }); }
}

export async function postCheck(req: Request, res: Response): Promise<void> {
  const p = RefP.safeParse(req.params);
  const b = CheckBody.safeParse(req.body);
  if (!p.success) { res.status(400).json({ error: 'Malformed thread reference.' }); return; }
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Send body, recipients and channel.' }); return; }
  try {
    const c = await checkThreadDraft(p.data.ref, b.data, new Date());
    if (!c) { res.status(404).json({ error: 'No such person.' }); return; }
    sendValidated(res, CheckOut, c, 'admissions_ops_comms_check');
  } catch (err) { logFailure('admissions_ops_comms_check_failed', err); res.status(500).json({ error: 'The check did not finish.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/communications', requireSection('admissions_ops'), getInbox);
router.get('/api/admin/admissions-ops/communications/threads/:ref', requireSection('admissions_ops'), getThread);
router.post('/api/admin/admissions-ops/communications/threads/:ref/check', requireSection('admissions_ops'), postCheck);

export default router;
