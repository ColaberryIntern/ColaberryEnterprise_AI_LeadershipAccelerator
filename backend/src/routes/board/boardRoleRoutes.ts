import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { sendValidated } from '../campusRoutes';
import { fail } from './boardRouteKit';
import { RoleTabError, DOMAINS_WITHOUT_ROLE } from '../../services/board/roleTabs';
import { actorFor, loadRoleView } from '../../services/board/roleService';
import { sqlProposalStore } from '../../services/agentDomain/capabilityProposalStore';
import { ProposalRefused, VERDICTS, canRequestAsManager, canSee, customKey, decideTransition, firstStop, sendTransition } from '../../services/agentDomain/capabilityProposals';
import { OverrideIn, ScoreUnavailable, applyOverride, openAiChat, scoreProposal, type Score } from '../../services/agentDomain/capabilityScore';
import { draftCapability, draftSummary } from '../../services/agentDomain/capabilityDraft';
import { parseResearchCapabilities, type CatalogEntry } from '../../services/agentDomain/researchCapabilities';
import type { ProposalRow } from '../../services/agentDomain/capabilityProposalStore';
import { viewAsReadOnly } from './viewAsReadOnly';

/**
 * SYNAPSE role tabs and the capability approval chain (AB1.1-AB1.5, CC-20261205-sch1). Behind requireBoard.
 *
 *   GET  /api/board/role[?as=<role>]              the caller's role tab + their own build's proposals (as: View as accounts only)
 *   GET  /api/board/role/catalog?domain=          a domain's capability list, to pick from (builders and its managers), each with
 *                                                 its implementation status (OWN2b: absent | partial | implemented | unknown)
 *   POST /api/board/role/proposals                the intern proposes (draft) {domainKey, capabilityKey?|title+summary}
 *   PUT  /api/board/role/proposals/:id            the intern edits a draft or sent-back proposal
 *   POST /api/board/role/proposals/:id/send       the intern sends it to their manager (or to Ali when no role covers it)
 *   POST /api/board/role/proposals/:id/decide     manager or Ali: {verdict: approve|send_back|decline, note}
 *   POST /api/board/role/proposals/:id/score      the 7-question AI score (kept once made; {rescore:true} to redo). It also runs
 *                                                 by itself when a proposal is sent on (after the answer; a failure leaves
 *                                                 "Not scored yet" and the button)
 *   POST /api/board/role/proposals/:id/override   the manager changes scores {items:[{key,score}]}
 *   POST /api/board/role/draft                    AI draft of a manager's own request {domainKey, need}
 *   POST /api/board/role/requests                 a manager's request, straight to Ali {domainKey, capabilityKey?|title+summary}
 *   POST /api/board/role/research                 the RESEARCH-5 block fills the intern's list {domainKey, markdown}
 * Every write is idempotent (see capabilityProposalStore). Refusals: 400 bad input, 403 not yours, 404 unknown id.
 * View as is READ ONLY (AB1.1): any write here carrying `as` is 403 ViewAsIsReadOnly (viewAsReadOnly.ts), nothing written.
 */
const router = Router();
router.use('/api/board/role', viewAsReadOnly);
const store = sqlProposalStore;
const Id = z.string().uuid();
const Domain = z.string().regex(/^[a-z_]{2,60}$/);
const Text = (min: number, max: number) => z.string().trim().min(min).max(max);
const NewProposal = z.union([
  z.object({ domainKey: Domain, capabilityKey: z.string().trim().min(3).max(200) }).strict(),
  z.object({ domainKey: Domain, title: Text(3, 200), summary: Text(40, 4000) }).strict(),
]);

const CapRequest = z.object({ id: z.string(), title: z.string(), kind: z.string(), status: z.string(), domainKey: z.string(), capabilityKey: z.string(),
  managerVerdict: z.string().nullable(), managerNote: z.string(), heldForManager: z.boolean() }).strict();
const ProposalOut = z.object({ id: z.string(), domainKey: z.string(), capabilityKey: z.string(), title: z.string(), summary: z.string(), source: z.string(),
  status: z.string(), statusLabel: z.string(), proposedBy: z.string(), score: z.unknown(), scoreOverride: z.unknown(), createdAt: z.string(), updatedAt: z.string(),
  waitingDays: z.number(), decisions: z.array(z.object({ stage: z.string(), verdict: z.string(), note: z.string(), decidedBy: z.string(), viewingAs: z.string().nullable(), decidedAt: z.string() }).strict()),
  // Release 2/3 (1.71.0): Paused, the L0-L4 tracker, whether L4 verified (the hand-over), and the requests filed against it.
  pausedNote: z.string().nullable(), handoverNote: z.string().nullable(), groupUrl: z.string().nullable(), tracker: z.array(z.object({ key: z.string(), label: z.string(), state: z.string(), stories: z.number(), verified: z.number() }).strict()).nullable(),
  stage: z.string().nullable(), l4Verified: z.boolean(), requests: z.array(CapRequest) }).strict();
const IMPL_STATES = ['absent', 'partial', 'implemented', 'unknown'] as const;
const CatalogOut = z.object({ domainKey: z.string(), capabilities: z.array(z.object({ capabilityKey: z.string(), title: z.string(), outcome: z.string(),
  status: z.enum(IMPL_STATES) }).strict()) }).strict();
const RoleOut = z.object({
  tab: z.object({ role: z.string(), label: z.string(), domains: z.array(z.string()), viewingAs: z.boolean(), canViewAs: z.boolean(),
    roles: z.array(z.object({ role: z.string(), label: z.string(), domains: z.array(z.string()) }).strict()) }).strict().nullable(),
  proposals: z.array(ProposalOut), mine: z.array(ProposalOut),
  domains: z.array(z.object({ domainKey: z.string(), builder: z.string().nullable(), roles: z.array(z.string()), holders: z.number() }).strict()),
  toolRequests: z.array(CapRequest),
}).strict();

function refused(res: Response, err: unknown, event: string): void {
  if (err instanceof ProposalRefused || err instanceof RoleTabError) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
  if (err instanceof ScoreUnavailable) { res.status(503).json({ error: 'The AI could not answer just now. You can still decide, or try again in a minute.', error_class: 'ScoreUnavailable' }); return; }
  fail(res, err, event);
}

/** OWN2b: the matrix's implementation_state rides along, so the picker can set aside what is already built. A record without
 *  one (older matrices, test doubles) is 'unknown', which the picker treats as requestable. */
type CatalogRow = CatalogEntry & { status: (typeof IMPL_STATES)[number] };
async function catalogFor(domainKey: string): Promise<CatalogRow[]> {
  try {
    const { loadDomainMatrix } = await import('../../services/agentDomain/capabilityRecord');
    return loadDomainMatrix(domainKey).capabilities.map((c) => ({ capability_id: c.capability_id, name: c.name, business_outcome: c.business_outcome,
      status: (IMPL_STATES as readonly string[]).includes(c.implementation_state) ? c.implementation_state : 'unknown' }));
  } catch { return []; } // a domain with no catalog file (website) has nothing to pick from; that is an answer, not a failure
}

/** Logs a background step that failed after the answer went out (the answer stands). */
function logLater(event: string, err: unknown, context: Record<string, unknown>): void {
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event, outcome: 'failure',
    error_class: err instanceof ScoreUnavailable ? 'ScoreUnavailable' : (err as Error)?.name || 'UnknownError', context }));
}

/** AB1.3: score a proposal once (kept once made). Used by the button and, by itself, when a proposal is sent on. */
export async function scoreOnce(p: ProposalRow, rescore = false): Promise<{ row: ProposalRow | null; changed: boolean }> {
  if (p.score && !rescore) return { row: p, changed: false };
  const outcome = (await catalogFor(p.domainKey)).find((c) => c.capability_id === p.capabilityKey)?.business_outcome ?? null;
  const score = await scoreProposal({ domainKey: p.domainKey, title: p.title, summary: p.summary, outcome }, openAiChat);
  return { row: await store.setScore(p.id, 'score', score), changed: true };
}

/** Fire-and-forget after the answer: the AI score, so the manager opens a scored brief. Failure = "Not scored yet" (logged). */
export function autoScore(p: ProposalRow): Promise<void> {
  return scoreOnce(p).then(() => undefined, (err) => logLater('capability_auto_score_failed', err, { proposalId: p.id }));
}

const asParam = (req: Request): string | null => (typeof req.query.as === 'string' && req.query.as ? req.query.as.slice(0, 40) : null);

router.get('/api/board/role', async (req, res) => {
  try { sendValidated(res, RoleOut, await loadRoleView(req.board!, asParam(req)), 'board_role'); } catch (err) { refused(res, err, 'board_role_failed'); }
});

router.get('/api/board/role/catalog', async (req, res) => {
  const d = Domain.safeParse(req.query.domain);
  if (!d.success) { res.status(400).json({ error: 'Name a domain.' }); return; }
  const actor = actorFor(req.board!);
  if (!canSee(actor, { domainKey: d.data })) { res.status(403).json({ error: 'That domain is not yours.', error_class: 'NotYourDomain' }); return; }
  sendValidated(res, CatalogOut, { domainKey: d.data, capabilities: (await catalogFor(d.data)).map((c) => ({ capabilityKey: c.capability_id, title: c.name, outcome: c.business_outcome, status: c.status })) }, 'board_role_catalog');
});

/** Shared by the intern's proposal and the manager's request: a catalog pick or a written one, never both.
 *  OWN2b (A35): a catalog pick that is already built is refused with 409 AlreadyBuilt, before anything is stored or scored, so
 *  no client (1.72 included) can request it. */
async function fieldsFor(body: z.infer<typeof NewProposal>): Promise<{ capabilityKey: string; title: string; summary: string } | null> {
  if ('capabilityKey' in body) {
    const c = (await catalogFor(body.domainKey)).find((x) => x.capability_id === body.capabilityKey);
    if (c && c.status === 'implemented') throw new ProposalRefused('That capability is already built, so there is nothing to request.', 409, 'AlreadyBuilt');
    return c ? { capabilityKey: c.capability_id, title: c.name.slice(0, 200), summary: c.business_outcome.slice(0, 4000) } : null;
  }
  return { capabilityKey: customKey(body.domainKey, body.title), title: body.title, summary: body.summary };
}

router.post('/api/board/role/proposals', async (req, res) => {
  const b = NewProposal.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Pick a capability, or give a title and at least 40 characters on what it does.' }); return; }
  if (!req.board!.agentDomains.includes(b.data.domainKey)) { res.status(403).json({ error: 'You propose only for the domain you build.', error_class: 'NotYourDomain' }); return; }
  try {
    const f = await fieldsFor(b.data);
    if (!f) { res.status(400).json({ error: 'That capability is not on this domain\'s list.' }); return; }
    const out = await store.create({ domainKey: b.data.domainKey, ...f, source: 'intern', status: 'draft', proposedBy: req.board!.email });
    res.status(out.created ? 201 : 200).json(out);
  } catch (err) { refused(res, err, 'board_role_propose_failed'); }
});

router.put('/api/board/role/proposals/:id', async (req, res) => {
  const id = Id.safeParse(req.params.id), b = z.object({ title: Text(3, 200), summary: Text(40, 4000) }).strict().safeParse(req.body);
  if (!id.success || !b.success) { res.status(400).json({ error: 'A title and at least 40 characters on what it does.' }); return; }
  try {
    const p = await store.get(id.data);
    if (!p) { res.status(404).json({ error: 'No such proposal.' }); return; }
    if (!req.board!.agentDomains.includes(p.domainKey)) { res.status(403).json({ error: 'Only its builder edits it.', error_class: 'NotYourDomain' }); return; }
    const row = await store.edit(id.data, b.data);
    if (!row) { res.status(409).json({ error: 'It is with your manager or Ali now; it can be edited once it comes back.' }); return; }
    res.json({ row });
  } catch (err) { refused(res, err, 'board_role_edit_failed'); }
});

router.post('/api/board/role/proposals/:id/send', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: 'Invalid proposal.' }); return; }
  try {
    const p = await store.get(id.data);
    if (!p) { res.status(404).json({ error: 'No such proposal.' }); return; }
    const t = sendTransition(actorFor(req.board!), p, DOMAINS_WITHOUT_ROLE);
    if (!t) { res.json({ row: p, changed: false }); return; }
    const out = await store.move(p.id, p.status, t.next, { stage: t.stage, verdict: 'send', note: '', by: req.board!.email, viewingAs: null });
    res.json(out);
    if (out.changed && out.row) void autoScore(out.row); // AB1.3: scored before the manager (or Ali) opens it
  } catch (err) { refused(res, err, 'board_role_send_failed'); }
});

const Decide = z.object({ verdict: z.enum(VERDICTS), note: z.string().max(2000).default('') }).strict();
router.post('/api/board/role/proposals/:id/decide', async (req, res) => {
  const id = Id.safeParse(req.params.id), b = Decide.safeParse(req.body);
  if (!id.success || !b.success) { res.status(400).json({ error: 'Approve, send back or decline, with a note when sending back or declining.' }); return; }
  try {
    const p = await store.get(id.data);
    if (!p) { res.status(404).json({ error: 'No such proposal.' }); return; }
    const t = decideTransition(actorFor(req.board!), p, b.data.verdict, b.data.note);
    if (!t) { res.json({ row: p, changed: false }); return; }
    const out = await store.move(p.id, p.status, t.next, { stage: t.stage, verdict: b.data.verdict, note: b.data.note.trim(), by: req.board!.email, viewingAs: null });
    res.json(out);
    // AB4.2: approved -> its ONE Basecamp group opens now (after the answer; never changes it). groupOnApproval logs its own
    // Basecamp failures; this catch is only for the module failing to load.
    if (out.changed && t.next === 'approved') {
      void import('../../services/board/capabilityBasecamp').then((m) => m.groupOnApproval(p)).catch((err) => logLater('capability_bc_group_load_failed', err, { proposalId: p.id }));
    }
  } catch (err) { refused(res, err, 'board_role_decide_failed'); }
});

/** Managers and Ali score and override; the builder may read the score but not make it. */
async function forDecider(req: Request, res: Response): Promise<Awaited<ReturnType<typeof store.get>> | undefined> {
  const id = Id.safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: 'Invalid proposal.' }); return undefined; }
  const p = await store.get(id.data);
  if (!p) { res.status(404).json({ error: 'No such proposal.' }); return undefined; }
  const a = actorFor(req.board!);
  if (!a.finalApprover && !a.managerDomains.includes(p.domainKey)) { res.status(403).json({ error: 'Only its manager or Ali scores it.', error_class: 'NotYourDecision' }); return undefined; }
  return p;
}

const ScoreIn = z.object({ rescore: z.boolean().optional() }).strict();
router.post('/api/board/role/proposals/:id/score', async (req, res) => {
  const b = ScoreIn.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: 'Score, or {rescore: true} to score again.', error_class: 'ValidationError' }); return; }
  try {
    const p = await forDecider(req, res);
    if (!p) return;
    res.json(await scoreOnce(p, b.data.rescore === true));
  } catch (err) { refused(res, err, 'board_role_score_failed'); }
});

router.post('/api/board/role/proposals/:id/override', async (req, res) => {
  const b = OverrideIn.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Each change is a question key and a score of 0, 1 or 2.' }); return; }
  try {
    const p = await forDecider(req, res);
    if (!p) return;
    if (!p.score) { res.status(409).json({ error: 'Score it first; the override sits beside the AI score.' }); return; }
    res.json({ row: await store.setScore(p.id, 'score_override', applyOverride(p.score as Score, b.data, req.board!.email)) });
  } catch (err) { refused(res, err, 'board_role_override_failed'); }
});

router.post('/api/board/role/draft', async (req, res) => {
  const b = z.object({ domainKey: Domain, need: Text(10, 2000) }).strict().safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Describe the need in at least 10 characters (up to 2,000).' }); return; }
  if (!canRequestAsManager(actorFor(req.board!), b.data.domainKey)) { res.status(403).json({ error: 'Only this domain\'s manager or Ali requests here.', error_class: 'NotYourDomain' }); return; }
  try {
    const draft = await draftCapability(b.data.domainKey, b.data.need, openAiChat);
    res.json({ draft, summary: draftSummary(draft) });
  } catch (err) { refused(res, err, 'board_role_draft_failed'); }
});

router.post('/api/board/role/requests', async (req, res) => {
  const b = NewProposal.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Pick a capability, or give a title and at least 40 characters on what it does.' }); return; }
  if (!canRequestAsManager(actorFor(req.board!), b.data.domainKey)) { res.status(403).json({ error: 'Only this domain\'s manager or Ali requests here.', error_class: 'NotYourDomain' }); return; }
  try {
    const f = await fieldsFor(b.data);
    if (!f) { res.status(400).json({ error: 'That capability is not on this domain\'s list.' }); return; }
    const out = await store.create({ domainKey: b.data.domainKey, ...f, source: 'manager', status: 'with_ali', proposedBy: req.board!.email });
    res.status(out.created ? 201 : 200).json(out);
    if (out.created) void autoScore(out.row); // Ali opens it scored, like a proposal sent on by an intern
  } catch (err) { refused(res, err, 'board_role_request_failed'); }
});

router.post('/api/board/role/research', async (req, res) => {
  const b = z.object({ domainKey: Domain, markdown: z.string().max(200_000) }).strict().safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Send the domain and the text of 05-three-proposed-tasks.md.' }); return; }
  if (!req.board!.agentDomains.includes(b.data.domainKey)) { res.status(403).json({ error: 'You import only for the domain you build.', error_class: 'NotYourDomain' }); return; }
  try {
    const parsed = parseResearchCapabilities(b.data.markdown, b.data.domainKey, await catalogFor(b.data.domainKey));
    if (!parsed.ok) { res.status(422).json({ error: 'Nothing was added. Fix these first.', problems: parsed.problems }); return; }
    const results = [];
    for (const i of parsed.items) results.push(await store.create({ domainKey: b.data.domainKey, capabilityKey: i.capabilityKey, title: i.title, summary: i.summary, source: 'research', status: 'draft', proposedBy: req.board!.email }));
    res.json({ added: results.filter((r) => r.created).length, existing: results.filter((r) => !r.created).length, rows: results.map((r) => r.row), firstStop: firstStop(b.data.domainKey, DOMAINS_WITHOUT_ROLE) });
  } catch (err) { refused(res, err, 'board_role_research_failed'); }
});

export default router;
